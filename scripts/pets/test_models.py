"""The receipts of scripts/pets/models.py: a Meshy task is asked for once, read until it is done, and never paid twice.

Nothing here reaches Meshy or starts Blender: the client answers from a mock transport, the download and the rig are
stand-ins that write what the real ones write. Run it from the repo root:

    uv run pytest scripts/pets/test_models.py
"""

from __future__ import annotations

import base64
import hashlib
import io
import json
import time
from pathlib import Path

import httpx
import pytest
from PIL import Image

import models
import views

PET = 'shiba-inu'
BREED = {'slug': PET, 'name': '시바견', 'source': 'fa357047d711d0f6328e2f32', 'order': 7}
SIZES = {'front': (100, 150), 'left': (170, 140), 'back': (100, 152), 'right': (168, 141)}


def sha(content: bytes) -> str:
    return hashlib.sha256(content).hexdigest()


def draw(out: Path, name: str, view: str, shade: int = 150) -> None:
    """A view as views.py leaves it drawn: a figure on a transparent ground."""
    width, height = SIZES[view]
    image = Image.new('RGBA', (256, 256), (0, 0, 0, 0))
    image.paste((230, shade, 80, 255), ((256 - width) // 2, (256 - height) // 2, (256 + width) // 2, (256 + height) // 2))
    (out / name).mkdir(parents=True, exist_ok=True)
    image.save(out / name / f'{view}-raw.png')


class Meshy:
    """Meshy's multi-image-to-3D API. Every POST is a paid request and is kept; a GET reads a task."""

    def __init__(self):
        self.posts: list[dict] = []
        self.reads: list[str] = []
        self.events: list[str] = []
        self.answer = self.accepted
        # What a task answers its reads with, one status a read; the last one stays.
        self.statuses: dict[str, list[str]] = {}
        # The tasks Meshy lists, newest first.
        self.listed: list[dict] = []

    def accepted(self, request: httpx.Request) -> httpx.Response:
        return httpx.Response(202, json={'result': f'task-{len(self.posts)}'})

    def handler(self, request: httpx.Request) -> httpx.Response:
        if request.method == 'POST':
            assert request.url.path == '/openapi/v1/multi-image-to-3d'
            self.posts.append(json.loads(request.content))
            self.events.append('post')
            return self.answer(request)
        if request.url.path == '/openapi/v1/multi-image-to-3d':
            assert request.url.params['sort_by'] == '-created_at'
            self.events.append('list')
            return httpx.Response(200, json=self.listed)
        task = request.url.path.rsplit('/', 1)[1]
        assert request.url.path == f'/openapi/v1/multi-image-to-3d/{task}'
        self.reads.append(task)
        left = self.statuses.setdefault(task, ['SUCCEEDED'])
        status = left.pop(0) if len(left) > 1 else left[0]
        self.events.append(f'{task} {status}')
        return httpx.Response(200, json={'id': task, 'status': status, 'progress': 100 if status == 'SUCCEEDED' else 40,
                                         'consumed_credits': 30, 'model_urls': {'glb': f'https://assets.meshy.invalid/{task}.glb'}})

    def client(self) -> httpx.Client:
        return httpx.Client(base_url='https://api.meshy.invalid', transport=httpx.MockTransport(self.handler))


class Blender:
    """The rig script's worker: reads input.json and leaves the rigged model with its sealed report."""

    def __init__(self):
        self.runs: list[dict] = []
        # The rig script each run was given.
        self.scripts: list[str] = []
        self.result = self.rigged

    def rigged(self, run: Path, arguments: dict) -> int:
        source = sha(Path(arguments['source']).read_bytes())
        glb = b'glTF rig of ' + source.encode()
        (run / 'motions-standard.glb').write_bytes(glb)
        views.write(run / 'standard.json', {
            'bones': 24, 'fps': 24, 'clips': ['bark', 'idle', 'jump', 'lie', 'run', 'sit', 'sit_hold', 'lie_hold', 'walk', 'dance'],
            'attempt': arguments['attempt'], 'source_sha256': source, 'files': {'motions-standard.glb': sha(glb)}})
        return 0

    def __call__(self, executable: str, run: Path, script: Path = models.RIG_SCRIPT) -> int:
        arguments = json.loads((run / 'input.json').read_text(encoding='utf-8'))
        self.runs.append(arguments)
        self.scripts.append(script.name)
        return self.result(run, arguments)


def downloaded(run: Path, stage: str) -> dict:
    """The model of a finished task, as character_jobs.download saves it."""
    content = b'glTF model of ' + models.receipt(run)['task_id'].encode()
    (run / 'generated.glb').write_bytes(content)
    views.write(run / 'generated-quality.json', {'metrics': {'triangles': 120}})
    artifacts = {'generated': {'path': str(run / 'generated.glb'), 'sha256': sha(content)}}
    views.write(run / f'{stage}-artifacts.json', artifacts)
    return artifacts


@pytest.fixture
def studio(tmp_path, monkeypatch):
    for name in ('ASSET_S3_BUCKET', 'CHARACTER_DATABASE_URL', 'MESHY_API_KEY'):
        monkeypatch.delenv(name, raising=False)
    monkeypatch.setenv('ASSET_DATA_ROOT', str(tmp_path / 'studio'))
    out = tmp_path / 'out'
    for view in views.VIEWS:
        draw(out, PET, view)
    meshy, blender = Meshy(), Blender()
    monkeypatch.setattr(models.character_jobs, 'download', downloaded)
    monkeypatch.setattr(models, 'blender_executable', lambda: 'blender')
    monkeypatch.setattr(models, 'blender', blender)
    monkeypatch.setattr(models, 'inspect_glb', lambda content, **_: {'errors': []})
    monkeypatch.setattr(models.time, 'sleep', lambda seconds: None)

    def make(names=(PET,), **options):
        with meshy.client() as client:
            return models.make(client, out, list(names), say=lambda line: None, **options)

    class Studio:
        pass

    studio = Studio()
    studio.out, studio.meshy, studio.blender, studio.make = out, meshy, blender, make
    return studio


def test_a_model_is_asked_for_once_from_the_four_views_in_the_studios_order_with_its_settings(studio):
    studio.meshy.statuses['task-1'] = ['IN_PROGRESS', 'SUCCEEDED']
    assert studio.make() == {PET: 'made'}
    assert len(studio.meshy.posts) == 1
    sent = studio.meshy.posts[0]
    # Front, left, back and right as they were aligned, and what the studio asks Meshy for.
    aligned = [(studio.out / PET / f'{view}.png').read_bytes() for view in views.VIEWS]
    assert [base64.b64decode(url.removeprefix('data:image/png;base64,')) for url in sent.pop('image_urls')] == aligned
    assert sent == models.MESHY_OPTIONS and sent['ai_model'] == 'meshy-7' and 'pose_mode' not in sent
    state = models.receipt(studio.out / PET / 'model')
    assert state['task_id'] == 'task-1' and state['status'] == 'SUCCEEDED'
    assert [source['view'] for source in state['sources']] == ['front', 'side', 'back', 'opposite']
    assert [source['image_sha256'] for source in state['sources']] == [sha(content) for content in aligned]
    assert models.model(studio.out / PET / 'model').read_bytes() == b'glTF model of task-1'
    assert len(studio.blender.runs) == 1 and models.rig(studio.out, PET)['bones'] == 24
    assert models.where(studio.out, PET) == {'views': 'drawn', 'model': 'made', 'triangles': 120, 'rig': 'made'}

    # Run again: the model and its rig are there, so nothing is sent, read or rigged.
    reads = len(studio.meshy.reads)
    assert studio.make() == {PET: 'made'}
    assert (len(studio.meshy.posts), len(studio.meshy.reads), len(studio.blender.runs)) == (1, reads, 1)
    assert models.spent(studio.out, [PET]) == {'tasks': {'SUCCEEDED': 1}, 'credits': 30, 'uncertain': []}


def test_a_request_whose_acceptance_is_not_known_is_never_sent_again(studio):
    studio.meshy.answer = lambda request: httpx.Response(502, text='bad gateway')
    assert 'not known' in studio.make()[PET]
    assert models.receipt(studio.out / PET / 'model')['status'] == 'submission_uncertain'
    assert models.where(studio.out, PET)['model'] == 'not known whether Meshy accepted it'
    studio.meshy.answer = studio.meshy.accepted
    assert 'not known' in studio.make()[PET]
    assert len(studio.meshy.posts) == 1 and studio.blender.runs == []
    assert models.spent(studio.out, [PET])['uncertain'] == [f'{PET}/model']


def test_meshys_list_of_tasks_settles_a_request_left_unknown_that_it_did_not_accept(studio):
    for view in views.VIEWS:
        draw(studio.out, 'pug', view, shade=200)
    assert studio.make(('pug',)) == {'pug': 'made'}
    studio.meshy.answer = lambda request: httpx.Response(502, text='bad gateway')
    assert 'not known' in studio.make()[PET]
    assert (studio.out / PET / 'model' / 'submission-error.json').is_file()
    # Meshy lists the task a receipt names and one of an earlier day: it made nothing for this request.
    now = int(time.time() * 1000)
    studio.meshy.listed = [{'id': 'task-1', 'created_at': now, 'status': 'SUCCEEDED'},
                           {'id': 'task-of-another-day', 'created_at': now - 86_400_000, 'status': 'SUCCEEDED'}]
    with studio.meshy.client() as client:
        assert 'was not accepted' in models.settle(client, studio.out, [PET, 'pug'])[PET]
        assert models.settle(client, studio.out, [PET, 'pug']) == {}
    run = studio.out / PET / 'model'
    assert not (run / 'character.json').exists()
    assert 'Meshy lists no task' in views.read(run / 'attempts' / '1' / 'archive.json')['reason']
    studio.meshy.answer = studio.meshy.accepted
    assert studio.make() == {PET: 'made'}
    assert len(studio.meshy.posts) == 3 and models.spent(studio.out, [PET])['uncertain'] == []


def test_a_task_meshy_made_for_a_request_left_unknown_is_adopted_and_not_asked_for_again(studio):
    studio.meshy.answer = lambda request: httpx.Response(502, text='bad gateway')
    assert 'not known' in studio.make()[PET]
    run = studio.out / PET / 'model'
    studio.meshy.listed = [{'id': 'task-9', 'created_at': int(time.time() * 1000), 'status': 'IN_PROGRESS'}]
    with studio.meshy.client() as client:
        said = models.settle(client, studio.out, [PET])[PET]
        assert 'task-9' in said and '--adopt' in said
        # Nothing is changed while a task may be this request's.
        assert models.unknown(run) and not (run / 'attempts').exists()
        assert models.character_jobs.refresh(run, client, 'task-9')['task_id'] == 'task-9'
    studio.meshy.answer = studio.meshy.accepted
    assert studio.make() == {PET: 'made'}
    assert len(studio.meshy.posts) == 1 and models.model(run).read_bytes() == b'glTF model of task-9'


def test_an_accepted_task_named_only_by_meshys_saved_answer_is_read_and_not_sent_again(studio, monkeypatch):
    """Meshy accepted the request; saving the task's name failed. The saved answer names it."""
    run = studio.out / PET / 'model'
    write = models.character_jobs._write_json

    def storage_down(path, value):
        if path.name == 'character.json' and value.get('task_id'):
            raise OSError('disk full')
        return write(path, value)

    monkeypatch.setattr(models.character_jobs, '_write_json', storage_down)
    monkeypatch.setattr(models.character_jobs, 'final_write', lambda action, _: action())
    assert 'stopped' in studio.make()[PET]
    assert models.receipt(run)['status'] == 'submission_uncertain'
    monkeypatch.setattr(models.character_jobs, '_write_json', write)
    assert studio.make() == {PET: 'made'}
    assert len(studio.meshy.posts) == 1 and models.receipt(run)['task_id'] == 'task-1'


def test_a_request_meshy_did_not_take_is_put_aside_and_asked_again(studio):
    studio.meshy.answer = lambda request: httpx.Response(429, json={'message': 'too many tasks'})
    assert 'refused the request (HTTP 429)' in studio.make()[PET]
    assert models.receipt(studio.out / PET / 'model')['status'] == 'submission_rejected'
    studio.meshy.answer = studio.meshy.accepted
    assert studio.make() == {PET: 'made'}
    assert len(studio.meshy.posts) == 2
    assert views.read(studio.out / PET / 'model' / 'attempts' / '1' / 'archive.json')['status'] == 'submission_rejected'
    assert models.spent(studio.out, [PET]) == {'tasks': {'SUCCEEDED': 1, 'submission_rejected': 1}, 'credits': 30, 'uncertain': []}


def test_a_connection_that_never_opened_sent_nothing(studio):
    def refuse(request):
        raise httpx.ConnectError('no route')

    with httpx.Client(base_url='https://api.meshy.invalid', transport=httpx.MockTransport(refuse)) as client:
        assert 'nothing was sent' in models.make(client, studio.out, [PET], say=lambda line: None)[PET]
    assert models.receipt(studio.out / PET / 'model')['status'] == 'submission_not_sent'
    assert studio.make() == {PET: 'made'} and len(studio.meshy.posts) == 1


def test_a_task_meshy_could_not_finish_is_put_aside_and_the_next_run_asks_again(studio):
    studio.meshy.statuses['task-1'] = ['IN_PROGRESS', 'FAILED']
    assert 'could not make its model' in studio.make()[PET]
    assert not (studio.out / PET / 'model' / 'character.json').exists() and studio.blender.runs == []
    assert models.spent(studio.out, [PET]) == {'tasks': {'FAILED': 1}, 'credits': 0, 'uncertain': []}
    assert studio.make() == {PET: 'made'}
    assert len(studio.meshy.posts) == 2 and models.receipt(studio.out / PET / 'model')['task_id'] == 'task-2'


def test_a_task_still_being_made_is_left_for_the_next_run_to_read(studio):
    studio.meshy.statuses['task-1'] = ['IN_PROGRESS']
    assert 'being made (40%) after 0 minutes' in studio.make(patience=-1)[PET]
    studio.meshy.statuses['task-1'] = ['SUCCEEDED']
    assert studio.make() == {PET: 'made'} and len(studio.meshy.posts) == 1


def test_a_read_meshy_does_not_answer_is_asked_again(studio):
    answers = iter([httpx.Response(503), httpx.Response(503), httpx.Response(503), httpx.Response(503)])
    accepted = studio.meshy.handler

    def busy(request):
        if request.method == 'GET':
            try:
                return next(answers)
            except StopIteration:
                pass
        return accepted(request)

    studio.meshy.handler = busy
    # get_with_retry waits between its own attempts; no test waits for it.
    import src.services.provider_http as provider_http
    original, provider_http._sleep = provider_http._sleep, lambda seconds: None
    try:
        assert studio.make() == {PET: 'made'}
    finally:
        provider_http._sleep = original
    assert len(studio.meshy.posts) == 1


def test_views_redrawn_after_the_model_are_named_and_only_a_remake_asks_for_another(studio):
    assert studio.make() == {PET: 'made'}
    draw(studio.out, PET, 'right', shade=90)
    assert 'its views changed' in studio.make()[PET]
    assert len(studio.meshy.posts) == 1 and models.where(studio.out, PET)['views_changed'] is True
    assert models.put_aside(studio.out, PET) == 1
    assert studio.make() == {PET: 'made'}
    assert len(studio.meshy.posts) == 2 and len(studio.blender.runs) == 2
    # The task that was paid for stays on the record, beside the new one.
    assert models.model(studio.out / PET / 'model-1').read_bytes() == b'glTF model of task-1'
    assert (studio.out / PET / 'rig-1' / 'standard.json').is_file()
    assert models.spent(studio.out, [PET]) == {'tasks': {'SUCCEEDED': 2}, 'credits': 60, 'uncertain': []}
    assert models.put_aside(studio.out, 'not-made') is None


def test_tasks_wait_their_turn_at_meshy(studio):
    for view in views.VIEWS:
        draw(studio.out, 'pug', view, shade=200)
    studio.meshy.statuses['task-1'] = ['IN_PROGRESS', 'IN_PROGRESS', 'SUCCEEDED']
    assert studio.make((PET, 'pug'), limit=1) == {PET: 'made', 'pug': 'made'}
    events = studio.meshy.events
    assert events.index('task-1 SUCCEEDED') < [index for index, event in enumerate(events) if event == 'post'][1]
    studio.meshy.events.clear()
    for name in (PET, 'pug'):
        models.put_aside(studio.out, name)
    studio.meshy.statuses['task-3'] = ['IN_PROGRESS', 'SUCCEEDED']
    assert studio.make((PET, 'pug')) == {PET: 'made', 'pug': 'made'}
    # Both asked for before either is done.
    assert studio.meshy.events[:3] == ['post', 'task-3 IN_PROGRESS', 'post']


def test_a_rig_is_of_its_model_and_of_its_attempt(studio):
    def stale(run, arguments):
        studio.blender.rigged(run, {**arguments, 'attempt': 'an earlier attempt'})
        return 0

    studio.blender.result = stale
    assert 'could not be confirmed' in studio.make()[PET]

    def no_paws(run, arguments):
        views.write(run / 'error.json', {'attempt': arguments['attempt'], 'code': 'paws_not_found'})
        return 1

    studio.blender.result = no_paws
    assert 'its rig failed (paws_not_found)' in studio.make()[PET]
    assert not (studio.out / PET / 'rig' / 'motions-standard.glb').exists()
    studio.blender.result = studio.blender.rigged
    assert studio.make() == {PET: 'made'}
    # The model was asked for once; only the rig ran again, and a rig that is there is kept.
    assert len(studio.meshy.posts) == 1 and len(studio.blender.runs) == 3
    models.rig(studio.out, PET)
    assert len(studio.blender.runs) == 3
    models.rig(studio.out, PET, again=True)
    assert len(studio.blender.runs) == 4


def test_a_rig_whose_file_is_not_a_model_the_app_can_load_is_refused(studio, monkeypatch):
    monkeypatch.setattr(models, 'inspect_glb', lambda content, **_: {'errors': ['required joints missing']})
    assert 'could not be confirmed' in studio.make()[PET]


def test_a_pet_without_its_four_views_is_not_sent(studio):
    (studio.out / PET / 'back-raw.png').unlink()
    assert 'four views are not all drawn' in studio.make()[PET]
    assert studio.meshy.posts == [] and models.where(studio.out, PET)['views'] == 'missing'


def test_a_finished_pet_is_laid_out_as_the_studio_animal_the_app_reads(studio):
    with pytest.raises(models.Stopped, match='no rig'):
        models.lay_out(studio.out, PET, BREED)
    assert studio.make() == {PET: 'made'}
    folder = models.lay_out(studio.out, PET, BREED)
    assert folder == studio.out / 'animals' / BREED['source']
    record = json.loads((folder / 'record.json').read_text(encoding='utf-8'))
    assert (record['id'], record['name'], record['species'], record['order']) == (BREED['source'], '시바견', 'dog', 7)
    assert record['slug'] == PET
    assert record['stages']['standard']['status'] == 'complete'
    # The clips the rig makes, and nothing else its report may name.
    assert record['stages']['standard']['clips'] == ['bark', 'idle', 'jump', 'lie', 'run', 'sit', 'sit_hold', 'lie_hold', 'walk']
    assert record['stages']['model'] == {'status': 'complete', 'provider': 'Meshy', 'task_id': 'task-1', 'credits': 30}
    assert record['files'] == {'front.png': views.digest(studio.out / PET / 'front.png'),
                               'motions-standard.glb': views.digest(studio.out / PET / 'rig' / 'motions-standard.glb')}
    assert (folder / 'motions-standard.glb').read_bytes() == (studio.out / PET / 'rig' / 'motions-standard.glb').read_bytes()
    with Image.open(io.BytesIO((folder / 'front.png').read_bytes())) as front:
        assert front.size == (1024, 1024)
    # Without the app's list there are the roster's cats and birds alone, each as its entry will say.
    assert set(models.breeds(studio.out / 'no-breeds.json')) == set(models.ROSTER)


def test_a_cat_takes_the_studios_rig_and_a_bird_its_own(studio):
    for name in ('cheese-tabby', 'sparrow'):
        for view in views.VIEWS:
            draw(studio.out, name, view)
    assert studio.make(('cheese-tabby', 'sparrow')) == {'cheese-tabby': 'made', 'sparrow': 'made'}
    assert studio.blender.scripts == ['animal_standard_rig_blender.py', 'bird_rig_blender.py']
    assert models.RIG_SCRIPT.is_file() and models.BIRD_RIG_SCRIPT.is_file()
    assert (models.where(studio.out, 'sparrow')['rig'], models.where(studio.out, 'cheese-tabby')['rig']) == ('made', 'made')

    # A bird rigged before it had a rig of its own (by the quadrupeds' script) is rigged again; its model is kept.
    rig = studio.out / 'sparrow' / 'rig' / 'rig.json'
    views.write(rig, {key: value for key, value in views.read(rig).items() if key != 'script'})
    assert models.where(studio.out, 'sparrow')['rig'] == 'none'
    assert studio.make(('sparrow',)) == {'sparrow': 'made'}
    assert studio.blender.scripts[-1] == 'bird_rig_blender.py' and len(studio.meshy.posts) == 2


def test_a_roster_pet_is_laid_out_under_an_id_made_from_its_name_after_the_dogs(studio):
    listed = models.breeds(studio.out / 'no-breeds.json')
    sparrow, tabby = listed['sparrow'], listed['cheese-tabby']
    assert (sparrow['name'], sparrow['species'], tabby['name'], tabby['species']) == ('참새', 'bird', '치즈태비', 'cat')
    # An id as a studio animal's is written (24 hex), the same every run, and no two alike.
    ids = [entry['source'] for entry in listed.values()]
    assert all(len(value) == 24 and int(value, 16) >= 0 for value in ids) and len(set(ids)) == len(ids)
    assert models.breeds(studio.out / 'no-breeds.json')['sparrow']['source'] == sparrow['source']
    assert min(entry['order'] for entry in listed.values()) == models.ROSTER_ORDER + 1
    # What the app already lists keeps its own entry.
    app = studio.out / 'breeds.json'
    app.write_text(json.dumps([{**BREED}, {'slug': 'sparrow', 'name': '참새', 'species': 'bird', 'source': 'a' * 24, 'order': 30}]), encoding='utf-8')
    assert models.breeds(app)['sparrow']['source'] == 'a' * 24 and models.breeds(app)[PET] == BREED

    for view in views.VIEWS:
        draw(studio.out, 'sparrow', view)
    assert studio.make(('sparrow',)) == {'sparrow': 'made'}
    folder = models.lay_out(studio.out, 'sparrow', sparrow)
    record = json.loads((folder / 'record.json').read_text(encoding='utf-8'))
    assert folder.name == sparrow['source']
    assert (record['slug'], record['name'], record['species'], record['order']) == ('sparrow', '참새', 'bird', sparrow['order'])
