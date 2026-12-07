"""Make a pet's 3D model from its four views, and give it the studio's standard skeleton and clips.

Paid, per pet: one Meshy multi-image-to-3D task (meshy-7 with the studio's settings; 30 credits when the studio's dogs
were made). The rig is free: the studio's own rig script, run in Blender on this machine. The key is MESHY_API_KEY, taken
from the environment or from backend/.env, read here and never printed. Run it from the repo root:

    uv run python scripts/pets/models.py --plan                     # where every pet is, and what --make would ask for
    uv run python scripts/pets/models.py --only shiba-inu --make    # one pet's model and rig, to look at first
    uv run python scripts/pets/models.py --make                     # every pet whose four views are drawn
    uv run python scripts/pets/models.py --only shiba-inu --remake  # a new model (paid again); the old one is kept
    uv run python scripts/pets/models.py --rig                      # rig again from the models there are (free)
    uv run python scripts/pets/models.py --settle                   # ask Meshy what became of requests left unknown (free)
    uv run python scripts/pets/models.py --only pug --adopt <task>  # give a request left unknown the task Meshy made for it
    uv run python scripts/pets/models.py --spent                    # the tasks and credits the receipts name

The views are the ones `views.py` drew and aligned (`<out>/<name>/front.png` ...), sent in the studio's order and with the
studio's settings (backend/src/services/animal_production.py), so a model made here is the model the studio would make
from them. Nothing here reads or writes the studio's library: its records live in the production database.

A paid request is the studio's (character_jobs): its intent is written to `<out>/<name>/model/character.json` before it
goes, and a request whose acceptance is not known is never sent again. Meshy's answer names the task, which later runs
only read (free) until the model is downloaded: stopping the script loses nothing. What became of a request left
unknown (the connection broke while it was sent) is Meshy's to say: `--settle` reads its list of tasks. When it lists
no task made since the request was written that no receipt names, the request was not accepted and `--make` asks
again; when it lists one, `--adopt` gives the request that task. A request Meshy did not take, or a task
it could not finish (refunded), is put aside in `model/attempts/` and asked again by the next `--make`. A model is made
from the views as they were: when they are redrawn, `--plan` says so and only `--remake` asks for another model.

Results, per pet: `model/generated.glb` (Meshy's model), `rig/motions-standard.glb` and `rig/standard.json` (the
standard skeleton, nine clips and the rig's report), and, for a pet that is a breed of the app
(frontend/src/pets/breeds.json) or of the roster (designs.py), `<out>/animals/<id>/`: the folder
`frontend/scripts/pets-normalize.mjs` reads. A dog's id is its studio animal's; a cat or a bird of the roster has no
studio animal, and its id is made from its name. A bird has a body of its own and a rig of its own
(bird_rig_blender.py): a skeleton without clips, which the app moves joint by joint.

    cd frontend && node scripts/pets-normalize.mjs ../scripts/pets/out/animals <studio id> ...
"""

from __future__ import annotations

import argparse
import hashlib
import json
import os
import shutil
import subprocess
import sys
import time
import uuid
from pathlib import Path

import httpx
from dotenv import dotenv_values

ROOT = Path(__file__).resolve().parents[2]
sys.path.insert(0, str(Path(__file__).resolve().parent))

import views  # noqa: E402  (puts backend/ on the path)
from designs import ROSTER  # noqa: E402
from src.services import animal_production, character_jobs  # noqa: E402
from src.services.animal_production import MESHY_OPTIONS, MESHY_TIMEOUT, RIG_TIMEOUT, VIEWS, standard_clips  # noqa: E402
from src.services.asset_delivery import inspect_glb  # noqa: E402
from src.services.asset_editor import _write_json  # noqa: E402
from src.services.character_parts import blender_executable, blender_process, stop_process  # noqa: E402
from src.services.model_providers import MESHY_BASE  # noqa: E402
from src.services.provider_http import get_with_retry  # noqa: E402

OUT = views.OUT
BREEDS = ROOT / 'frontend/src/pets/breeds.json'
RIG_SCRIPT = Path(animal_production.__file__).with_name('animal_standard_rig_blender.py')
BIRD_RIG_SCRIPT = Path(__file__).resolve().with_name('bird_rig_blender.py')
# The app lists the roster's pets after its dogs (the studio's orders end at 20).
ROSTER_ORDER = 20
# Meshy's names for the four views, in the order the studio sends them (front, left, back, right).
EXPECTED = ['front', 'side', 'back', 'opposite']
# The height the studio records for an animal (metres); Meshy is not sent it.
HEIGHT = .45
# What a task with these settings took when the studio's dogs were made. A finished task's answer says what it took.
CREDITS = 30
# Statuses of a receipt that Meshy holds nothing for: the request never arrived or was refused, or the task failed and
# its credits came back. A new request cannot pay twice.
NOTHING_HELD = ('submission_not_sent', 'submission_rejected', 'FAILED', 'CANCELED')


class Stopped(Exception):
    """This pet goes no further in this run. The message says why, and what moves it on."""


def receipt(run: Path) -> dict:
    return character_jobs.state(run) if (run / 'character.json').is_file() else {}


def pictures(out: Path, name: str) -> list[Path]:
    """The four aligned views a model is made from, in the studio's order."""
    if not views.align(out, name):
        raise Stopped('its four views are not all drawn (views.py --draw)')
    return [out / name / f'{view}.png' for view in VIEWS]


def made_from(state: dict, images: list[Path]) -> bool:
    """Whether the task was given these very pictures."""
    return [source.get('image_sha256') for source in state.get('sources') or []] == [views.digest(image) for image in images]


def task(client: httpx.Client, run: Path, images: list[Path]) -> dict:
    """The Meshy task of this model: the one its receipt names, or a new one (paid) when Meshy holds none."""
    state = receipt(run)
    if state:
        # Accepted, but the task's name reached only Meshy's saved answer: that task is read, nothing is sent.
        state = character_jobs.adopt_submitted_task(run, state)
    if state.get('status') in NOTHING_HELD:
        character_jobs.archive_attempt(run, state['status'])
        state = {}
    if not state:
        try:
            state = character_jobs.generate_multiview_part(run, images, client, isolated_part=False, height=HEIGHT,
                                                          expected_views=EXPECTED, generation_options=MESHY_OPTIONS)
        except (httpx.ConnectError, httpx.ConnectTimeout, httpx.PoolTimeout):
            raise Stopped('Meshy was not reached, so nothing was sent; --make asks again') from None
        except (httpx.HTTPError, ValueError) as reason:
            state = receipt(run)
            if not state:
                raise Stopped(f'nothing was sent: {reason}') from None
            if state.get('status') == 'submission_rejected':
                raise Stopped(f'Meshy refused the request (HTTP {state.get("http_status")}) and took nothing; '
                              '--make asks again') from None
            if not state.get('task_id'):
                # How the request broke, for whoever looks for its task at Meshy (`--adopt`).
                views.write(run / 'submission-error.json', {'error': type(reason).__name__, 'at': time.strftime('%Y-%m-%dT%H:%M:%S%z')})
    if not state.get('task_id'):
        raise Stopped('whether Meshy accepted the request is not known, so it is not sent again; --adopt looks for its '
                      'task at Meshy')
    return state


def model(run: Path) -> Path | None:
    """The downloaded model its receipt vouches for, or None."""
    saved = views.read(run / 'generation-artifacts.json').get('generated') or {}
    glb = run / 'generated.glb'
    return glb if saved.get('sha256') and glb.is_file() and views.digest(glb) == saved['sha256'] else None


def fetch(client: httpx.Client, run: Path) -> Path:
    """Download a finished task's model (free). Its links last a while only; reading the task again renews them."""
    if not model(run):
        try:
            character_jobs.download(run, 'generation')
        except Exception:
            if character_jobs.refresh(run, client).get('status') != 'SUCCEEDED':
                raise Stopped('its task is no longer finished at Meshy; --make reads it again') from None
            try:
                character_jobs.download(run, 'generation')
            except Exception as reason:
                raise Stopped(f'its model could not be downloaded ({type(reason).__name__}); --make fetches it again') from None
    glb = model(run)
    if not glb:
        raise Stopped('its model was not downloaded whole; --make fetches it again')
    return glb


def sealed(run: Path, source: str, attempt: str | None) -> dict | None:
    """The rig's report, when it is of this model and of this attempt and names the file that is there."""
    report = views.read(run / 'standard.json')
    files = report.get('files') if isinstance(report.get('files'), dict) else {}
    glb = run / 'motions-standard.glb'
    if not attempt or report.get('attempt') != attempt or report.get('source_sha256') != source:
        return None
    return report if glb.is_file() and views.digest(glb) == files.get('motions-standard.glb') else None


def rigged(run: Path, source: str) -> dict | None:
    """The report of the rig this script took for this model, or None. `rig.json` names the attempt it took: files a
    Blender worker left without being taken are no rig."""
    return sealed(run, source, views.read(run / 'rig.json').get('attempt'))


def species(name: str) -> str:
    """What kind of animal the pet is: a roster pet's own kind, a dog otherwise."""
    return ROSTER.get(name, {}).get('species', 'dog')


def rig_script(name: str) -> Path:
    """The rig a pet's body takes: a bird's own, the studio's quadruped rig for a dog or a cat."""
    return BIRD_RIG_SCRIPT if species(name) == 'bird' else RIG_SCRIPT


def blender(executable: str, run: Path, script: Path = RIG_SCRIPT) -> int:
    """A rig script in Blender, on run/input.json: the exit code. The worker starts as the studio's do,
    behind the fixed bootstrap and without this process's keys."""
    command = [executable, '--background', '--factory-startup', '--disable-autoexec', '--python-exit-code', '1',
               '--threads', '2', '--python', str(script), '--', str(run / 'input.json')]
    with blender_process(command, run / 'blender.log', run / 'runner.json', write_json=_write_json, checkpoint=False) as process:
        try:
            return process.wait(timeout=RIG_TIMEOUT)
        except subprocess.TimeoutExpired:
            stop_process(process)
            raise Stopped(f'its rig took more than {RIG_TIMEOUT // 60} minutes and was stopped (rig/blender.log)') from None


def rig(out: Path, name: str, again: bool = False) -> dict:
    """The standard skeleton and clips on the pet's model: the rig there is, or a new one. Free."""
    glb = model(out / name / 'model')
    if not glb:
        raise Stopped('it has no model yet')
    run, source = out / name / 'rig', views.digest(glb)
    script = rig_script(name)
    report = None if again else rigged(run, source)
    # A rig another script made (a bird rigged as a quadruped before it had a rig of its own) is not this pet's.
    if report and views.read(run / 'rig.json').get('script', RIG_SCRIPT.name) == script.name:
        return report
    executable = blender_executable()
    if not executable:
        raise Stopped('Blender was not found (BLENDER_EXECUTABLE)')
    run.mkdir(parents=True, exist_ok=True)
    # Nothing an earlier attempt left can pass for this one's result: its files go, and the report repeats this nonce.
    for left in ('rig.json', 'motions-standard.glb', 'standard.json', 'error.json'):
        (run / left).unlink(missing_ok=True)
    attempt = uuid.uuid4().hex
    views.write(run / 'input.json', {'source': str(glb), 'output': str(run), 'attempt': attempt})
    if blender(executable, run, script):
        error = views.read(run / 'error.json')
        raise Stopped(f'its rig failed ({error.get("code") if error.get("attempt") == attempt else "rig/blender.log"})')
    report = sealed(run, source, attempt)
    if not report or inspect_glb((run / 'motions-standard.glb').read_bytes(), budget_warnings=True)['errors']:
        raise Stopped("its rig's result could not be confirmed (rig/blender.log)")
    views.write(run / 'rig.json', {'attempt': attempt, 'source_sha256': source, 'script': script.name})
    return report


def advance(client: httpx.Client, out: Path, name: str) -> str | None:
    """Move one pet on by what can be done now: ask for its model, read its task, download the model, rig it.
    Returns what it is waiting for, or None once its rig is done."""
    images = pictures(out, name)
    run = out / name / 'model'
    state = receipt(run)
    if state.get('task_id') and not made_from(state, images):
        raise Stopped('its views changed after its model was asked for; --remake asks for a new one (paid again)')
    if not model(run):
        state = task(client, run, images)
        if state.get('status') != 'SUCCEEDED':
            state = character_jobs.refresh(run, client)
        if state.get('status') in ('FAILED', 'CANCELED'):
            character_jobs.archive_attempt(run, f'Meshy {state["status"]}')
            raise Stopped('Meshy could not make its model and gives the credits back; --make asks again')
        if state.get('status') != 'SUCCEEDED':
            return f'its model is being made ({state.get("progress") or 0}%)'
        fetch(client, run)
    rig(out, name)
    return None


def make(client: httpx.Client, out: Path, names: list[str], limit: int = 4, pause: float = 10,
         patience: float = MESHY_TIMEOUT, say=print) -> dict[str, str]:
    """Every named pet's model and rig, `limit` tasks at Meshy at a time: what became of each, by name."""
    outcome, flying, waiting, said = {}, {}, list(names), {}
    while waiting or flying:
        while waiting and len(flying) < limit:
            flying[waiting.pop(0)] = time.monotonic()
        for name, since in list(flying.items()):
            try:
                status = advance(client, out, name)
            except Stopped as reason:
                outcome[name] = f'stopped: {reason}'
            except httpx.HTTPError as reason:
                # A read that failed changes nothing at Meshy: it is asked again.
                status = f'Meshy did not answer ({type(reason).__name__})'
            except Exception as reason:  # one pet's failure leaves the others to be made
                outcome[name] = f'stopped: {type(reason).__name__}: {reason}'
            else:
                if status is None:
                    outcome[name] = 'made'
            if name not in outcome and time.monotonic() - since > patience:
                outcome[name] = f'stopped: {status} after {round(patience / 60)} minutes; --make goes on from here'
            if name in outcome:
                del flying[name]
                say(f'{name}: {outcome[name]}')
            elif said.get(name) != status:
                said[name] = status
                say(f'{name}: {status}')
        if flying:
            time.sleep(pause)
    return outcome


def unknown(run: Path) -> bool:
    """Whether the run's request went out and its acceptance is not known."""
    state = receipt(run)
    return state.get('status') == 'submission_uncertain' and not state.get('task_id')


def recent_tasks(client: httpx.Client, since: float) -> list[dict]:
    """Meshy's multi-image tasks made at or after `since` (seconds since 1970), newest first. Free reads."""
    found = []
    for page in range(1, 11):
        answer = get_with_retry(client, '/openapi/v1/multi-image-to-3d',
                                params={'page_num': page, 'page_size': 50, 'sort_by': '-created_at'}).json()
        tasks = answer if isinstance(answer, list) else answer.get('result') or []
        made = [(task.get('created_at') or 0) / 1000 for task in tasks]
        found += [task for task, at in zip(tasks, made) if at >= since]
        if len(tasks) < 50 or any(at < since for at in made):
            break
    return found


def claimed(out: Path) -> set[str]:
    """Every task a receipt under `out` names, also in the attempts and models put aside."""
    receipts = [*out.glob('*/model*/character.json'), *out.glob('*/model*/attempts/*/character.json')]
    return {task for task in (json.loads(path.read_text(encoding='utf-8')).get('task_id') for path in receipts) if task}


def settle(client: httpx.Client, out: Path, names: list[str]) -> dict[str, str]:
    """What became of the requests whose acceptance is not known, by Meshy's own list of tasks. When it lists no task
    made since such a request was written that no receipt names, none was accepted: each is put aside and `--make`
    asks again. When it lists some, they are named for `--adopt` and nothing is changed."""
    written = {name: (out / name / 'model' / 'character.json').stat().st_mtime for name in names if unknown(out / name / 'model')}
    if not written:
        return {}
    # Two minutes before the earliest: this machine's clock and Meshy's need not agree to the second.
    loose = [task for task in recent_tasks(client, min(written.values()) - 120) if task.get('id') not in claimed(out)]
    if loose:
        listed = ', '.join(f'{task.get("id")} (made {time.strftime("%H:%M:%S", time.localtime((task.get("created_at") or 0) / 1000))}, '
                           f'{task.get("status")})' for task in loose)
        return {name: f'written {time.strftime("%H:%M:%S", time.localtime(at))}; Meshy lists tasks no receipt names: {listed}. '
                      '--only <name> --adopt <task> gives a request its task' for name, at in written.items()}
    for name in written:
        character_jobs.archive_attempt(out / name / 'model', 'not accepted: Meshy lists no task made since the request was written')
    return {name: 'Meshy lists no task for it, so it was not accepted; --make asks again' for name in written}


def put_aside(out: Path, name: str) -> int | None:
    """Keep the pet's model and rig under a number, so `--remake` asks for a new model: the old task was paid for."""
    folder = out / name
    if not (folder / 'model').exists():
        return None
    number = 1
    while (folder / f'model-{number}').exists() or (folder / f'rig-{number}').exists():
        number += 1
    (folder / 'model').replace(folder / f'model-{number}')
    if (folder / 'rig').exists():
        (folder / 'rig').replace(folder / f'rig-{number}')
    return number


def breeds(path: Path = BREEDS) -> dict:
    """The app's breeds by file name; `source` is the studio animal each stands for. A pet of the roster that the app
    does not list yet is given what its entry will say: an id made from its name, its Korean name, its kind and its
    place after the dogs."""
    listed = {entry['slug']: entry for entry in json.loads(path.read_text(encoding='utf-8'))} if path.is_file() else {}
    for place, (name, pet) in enumerate(ROSTER.items(), start=1):
        listed.setdefault(name, {'slug': name, 'name': pet['name'], 'species': pet['species'], 'order': ROSTER_ORDER + place,
                                 'source': hashlib.sha256(f'scripts/pets:{name}'.encode()).hexdigest()[:24]})
    return listed


def lay_out(out: Path, name: str, breed: dict) -> Path:
    """The pet as the studio animal `pets-normalize.mjs` reads: a record, the rigged model and the front view."""
    run = out / name / 'rig'
    glb = model(out / name / 'model')
    report = rigged(run, views.digest(glb)) if glb else None
    if not report:
        raise Stopped('it has no rig of its model')
    folder = out / 'animals' / breed['source']
    folder.mkdir(parents=True, exist_ok=True)
    shutil.copyfile(run / 'motions-standard.glb', folder / 'motions-standard.glb')
    shutil.copyfile(out / name / 'front.png', folder / 'front.png')
    state = receipt(out / name / 'model')
    result = views.read(out / name / 'model' / 'generation-result.json')
    views.write(folder / 'record.json', {
        'id': breed['source'], 'name': breed['name'], 'slug': name, 'species': breed.get('species', 'dog'),
        'order': breed['order'],
        'source': {'kind': 'scripts/pets', 'pet': name},
        'stages': {
            'model': {'status': 'complete', 'provider': 'Meshy', 'task_id': state.get('task_id'),
                      'credits': result.get('consumed_credits')},
            'standard': {'status': 'complete', 'provider': 'Blender', 'bones': report.get('bones'),
                         'clips': standard_clips(report), 'fps': report.get('fps'), 'model_sha256': report['source_sha256']}},
        'files': {'front.png': views.digest(folder / 'front.png'),
                  'motions-standard.glb': views.digest(folder / 'motions-standard.glb')}})
    return folder


def where(out: Path, name: str) -> dict:
    """Where a pet is, from what is on disk: nothing is sent or read from Meshy."""
    folder = out / name
    drawn = all((folder / f'{view}-raw.png').is_file() for view in VIEWS)
    aligned = [folder / f'{view}.png' for view in VIEWS]
    run = folder / 'model'
    state = receipt(run)
    glb = model(run)
    current = all(image.is_file() for image in aligned) and made_from(state, aligned) if state.get('sources') else None
    if glb:
        made = 'made'
    elif state.get('task_id'):
        made = f'task {state.get("status")}'
    elif state.get('status') == 'submission_uncertain':
        made = 'not known whether Meshy accepted it'
    else:
        made = 'none'
    return {'views': 'drawn' if drawn else 'missing', 'model': made,
            **({'views_changed': True} if state.get('task_id') and current is False else {}),
            'triangles': (views.read(run / 'generated-quality.json').get('metrics') or {}).get('triangles') if glb else None,
            'rig': 'made' if glb and rigged(folder / 'rig', views.digest(glb))
            and views.read(folder / 'rig' / 'rig.json').get('script', RIG_SCRIPT.name) == rig_script(name).name else 'none'}


def spent(out: Path, names: list[str]) -> dict:
    """What the receipts say: Meshy tasks by status and the credits their answers name (failed tasks are refunded)."""
    tasks, credits, open_requests = {}, 0, []
    for name in names:
        runs = [path for path in (out / name).glob('model*') if path.is_dir()]
        for run in [*runs, *(attempt for run in runs for attempt in (run / 'attempts').glob('*') if attempt.is_dir())]:
            state = receipt(run)
            archived = views.read(run / 'archive.json')
            status = state.get('status') or archived.get('status')
            if not status:
                continue
            tasks[status] = tasks.get(status, 0) + 1
            if status == 'SUCCEEDED':
                credits += views.read(run / 'generation-result.json').get('consumed_credits') or 0
            elif status == 'submission_uncertain' and not state.get('task_id') and not archived:
                open_requests.append(f'{name}/{run.name}')
    return {'tasks': tasks, 'credits': credits, 'uncertain': open_requests}


def key() -> str:
    return (os.environ.get('MESHY_API_KEY') or dotenv_values(ROOT / 'backend/.env').get('MESHY_API_KEY') or '').strip()


def main() -> int:
    parser = argparse.ArgumentParser(description=__doc__.split('\n\n')[0])
    parser.add_argument('--out', type=Path, default=OUT)
    parser.add_argument('--only', nargs='+', help='names (folders of drawn views)')
    parser.add_argument('--make', action='store_true', help='the models that are missing (paid) and their rigs')
    parser.add_argument('--remake', action='store_true', help='new models (paid again); needs --only')
    parser.add_argument('--rig', action='store_true', help='rig again from the models there are (free)')
    parser.add_argument('--settle', action='store_true', help="ask Meshy's task list what became of requests left unknown (free)")
    parser.add_argument('--adopt', metavar='TASK', help='the task Meshy made for the request left unknown; needs --only with one name')
    parser.add_argument('--plan', action='store_true', help='where every pet is; nothing is sent')
    parser.add_argument('--spent', action='store_true', help='the tasks and credits the receipts name')
    parser.add_argument('--limit', type=int, default=4, help='tasks at Meshy at a time')
    arguments = parser.parse_args()

    out = arguments.out.resolve()
    names = sorted(path.name for path in out.iterdir() if path.is_dir() and (path / 'front-raw.png').is_file()) if out.is_dir() else []
    if arguments.only:
        if unknown := [name for name in arguments.only if name not in names]:
            print(f'no drawn views for: {", ".join(unknown)} (in {out})', file=sys.stderr)
            return 2
        names = list(arguments.only)
    if not names:
        print(f'no drawn views in {out}', file=sys.stderr)
        return 2
    listed = breeds()
    # The work leases of this script's paid requests and Blender workers are its own, beside its results.
    os.environ['ASSET_DATA_ROOT'] = str(out / '.studio')

    if arguments.plan:
        asking = 0
        for name in names:
            state = where(out, name)
            asking += state['views'] == 'drawn' and state['model'] == 'none'
            breed = listed.get(name)
            print(f'{name}: {json.dumps(state)}  {"animal " + breed["source"] if breed else "not a breed of the app"}')
        print(f'\n--make would ask Meshy for {asking} models ({asking * CREDITS} credits at {CREDITS} each) with '
              f'{json.dumps(MESHY_OPTIONS)}')
        return 0

    if arguments.remake and not arguments.only:
        print('--remake asks for new models of the pets named with --only', file=sys.stderr)
        return 2
    if arguments.adopt and (not arguments.only or len(names) != 1):
        print('--adopt gives one request its task: give --only with one name', file=sys.stderr)
        return 2
    outcome = {}
    if arguments.make or arguments.remake or arguments.settle or arguments.adopt:
        secret = key()
        if not secret:
            print('MESHY_API_KEY is not set (environment or backend/.env)', file=sys.stderr)
            return 2
        if arguments.remake:
            for name in names:
                put_aside(out, name)
        with httpx.Client(base_url=os.environ.get('MESHY_API_BASE_URL', MESHY_BASE),
                          headers={'Authorization': f'Bearer {secret}'}, timeout=120) as client:
            if arguments.adopt:
                try:
                    state = character_jobs.refresh(out / names[0] / 'model', client, arguments.adopt)
                    print(f'{names[0]}: its task is {state["task_id"]} ({state["status"]})')
                except (ValueError, OSError, httpx.HTTPError) as reason:
                    print(f'{names[0]}: not adopted: {reason}', file=sys.stderr)
                    return 1
            if arguments.settle:
                for name, result in settle(client, out, names).items():
                    print(f'{name}: {result}')
            if arguments.make or arguments.remake:
                outcome = make(client, out, names, limit=max(1, arguments.limit))
    elif arguments.rig:
        for name in names:
            try:
                rig(out, name, again=True)
                outcome[name] = 'made'
            except Stopped as reason:
                outcome[name] = f'stopped: {reason}'
            print(f'{name}: {outcome[name]}', flush=True)

    laid = [lay_out(out, name, listed[name]).name for name in names if name in listed and outcome.get(name) == 'made']
    if laid:
        print(f'\n{len(laid)} animals in {out / "animals"}:\n  cd frontend && node scripts/pets-normalize.mjs '
              f'{out / "animals"} {" ".join(laid)}')
    if failed := [name for name, result in outcome.items() if result != 'made']:
        print(f'not finished: {", ".join(failed)}', file=sys.stderr)
    if arguments.spent or arguments.make or arguments.remake:
        print(json.dumps(spent(out, names), ensure_ascii=False))
    return 0


if __name__ == '__main__':
    raise SystemExit(main())
