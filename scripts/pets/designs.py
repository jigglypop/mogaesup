"""Draw the picture a new pet is made from: a cat or a bird of the app's plush family, with OpenAI's
gpt-image-2.6-sunburst.

The app's dogs were drawn from pictures the owner gave. A cat or a bird has no such picture, so one is drawn here from
its description (ROSTER) and from a plush dog's front view, which is given for its style alone: the material, the
proportions and the marks of the face. The picture goes where `views.py` reads pictures (`<refs>/<name>.png`, default
`.data/pets/refs/`), and `<refs>/designs.json` is given the pet's entry: what it wears and, for a bird, its body.

Paid, per pet: one image edit (1024x1024, high quality). The key is OPENAI_API_KEY, taken from the environment or from
backend/.env, read here and never printed. Run it from the repo root:

    uv run python scripts/pets/designs.py --plan                          # what would be drawn; nothing sent
    uv run python scripts/pets/designs.py --only cheese-tabby --draw      # one picture, to look at first
    uv run python scripts/pets/designs.py --draw                          # every picture of the roster that is missing
    uv run python scripts/pets/designs.py --only sparrow --redraw --note "the wings are open, away from the body"
    uv run python scripts/pets/designs.py --sheet designs.png             # every picture of the roster on one sheet
    uv run python scripts/pets/designs.py --spent                         # what the receipts say was drawn and used

Every paid request has a receipt (`<out>/<name>/design.json`, default out `scripts/pets/out/`), written before the
request goes and again once it is answered, so running the script again draws only what is missing: it never pays
twice. A request whose sending could not be confirmed is left alone and named; `--redraw` draws a picture again (and
pays again), keeping the one it replaces beside it (`design-1.png`, `design-1.json`).
"""

from __future__ import annotations

import argparse
import base64
import hashlib
import json
import os
import sys
from pathlib import Path

import httpx
from PIL import Image, ImageDraw

sys.path.insert(0, str(Path(__file__).resolve().parent))

import views  # noqa: E402

ROOT = views.ROOT
# The plush dog whose front view shows the family's style. It is one of the app's own models' views.
STYLE_OF = 'shiba-inu'
DRAWING = {'size': '1024x1024', 'quality': 'high', 'background': 'opaque', 'output_format': 'png'}

FAMILY = (
    'Image 1 is a STYLE REFERENCE ONLY: one soft plush toy from a family of chibi pet toys. Draw a NEW member of the '
    'same toy family, in exactly the same style: the same soft felt-like plush with gentle, even shading and no drawn '
    'outlines; the same chibi proportions (a very large round head, a small round body, very short legs); and the same '
    'marks on the face: two small dark-brown oval eyes set wide apart, each with one white highlight dot, and under '
    'each eye a soft pink blush oval with three short darker-pink diagonal strokes. Do NOT copy the reference '
    'character itself: not its hood, its scarf, its badge, its colours or its dog features.'
)
SPECIES = {
    'cat': (
        'The new character is a KITTEN: a real cat, not a costume. It wears no hood; its head is covered with its own '
        'fur. {look} Its face is flat like a plush toy, with no muzzle sticking out: a tiny pink triangle nose just '
        'above one small "w"-shaped mouth, centred between the eyes. No whiskers and no whisker lines. A long cat tail '
        'rises from its rump and curves up behind it. It stands on all four short legs.'
    ),
    'bird': (
        'The new character is a small round BIRD: a real bird, not a costume. Its head and body are one soft round '
        'ball with no neck. {look} In the middle of its face, where a mouth would be, is one small short closed beak; '
        'no mouth line is drawn. It has two small rounded wings, one at each side of its body, held a little away from '
        'the body with a clear gap and the tips pointing down; a short tail sticking out behind; and two short legs '
        'with small three-toed feet under its body. It stands upright on its two feet.'
    ),
}
SCENE = (
    'ONE character only, its whole body in the picture with margin round it, seen from a three-quarter front angle '
    '(turned about 30 degrees to its own left) at its own eye height. Both eyes are open. Plain white background, '
    'soft even studio lighting, no cast shadow, no ground, no text.'
)

# Each pet of the roster: the app's file name, its Korean name, its species, what it looks like, and what it wears
# (kept in every view). The order is the order the app lists them in after the dogs.
ROSTER = {
    'cheese-tabby': {
        'name': '치즈태비', 'species': 'cat',
        'look': 'It is an orange tabby: warm orange fur with a few slightly darker orange stripes on the top of its '
                'head, on its back and round its tail; the lower half of its face, its chest, its belly and its four '
                'paws are cream-white. Upright triangular ears, pink inside.',
        'worn': 'a red collar with one small gold bell at the front',
    },
    'mackerel-tabby': {
        'name': '고등어태비', 'species': 'cat',
        'look': 'It is a silver mackerel tabby: light silver-grey fur with bold dark-grey stripes on the top of its '
                'head, on its back and round its tail; the lower half of its face, its chest, its belly and its four '
                'paws are white. Upright triangular ears, pink inside.',
        'worn': 'a sky-blue collar with one small round silver tag at the front',
    },
    'calico': {
        'name': '삼색이', 'species': 'cat',
        'look': 'It is a calico: white fur with large soft patches of orange and of black: an orange patch over its '
                'own left ear and that side of the top of its head, a black patch over its own right ear, and orange '
                'and black patches on its back and tail; its face below the eyes, its chest, its belly and its four '
                'paws are white. Upright triangular ears, pink inside.',
        'worn': 'a small pink flower on its collar at the front',
    },
    'tuxedo': {
        'name': '턱시도', 'species': 'cat',
        'look': 'It is a tuxedo cat: black fur on the top of its head, its ears, its back and its tail; its whole '
                'face from above the eyes down is white (the eyes and the blush sit on white fur), and so are its '
                'chest, its belly, its four paws and the tip of its tail. Upright triangular ears, pink inside.',
        'worn': 'a small red bow tie at its neck',
    },
    'russian-blue': {
        'name': '러시안블루', 'species': 'cat',
        'look': 'It is a Russian Blue: plain, soft blue-grey fur all over, a little lighter on the lower half of its '
                'face and on its chest, with no stripes or patches. Upright triangular ears, pink inside.',
        'worn': 'a mint-green ribbon tied in a small bow at its neck',
    },
    'siamese': {
        'name': '샴', 'species': 'cat',
        'look': 'It is a Siamese: cream fur with dark chocolate-brown ears, four dark-brown paws and a dark-brown '
                'tail, and one small soft-brown patch in the middle of its face round the nose and mouth (the eyes and '
                'the blush stay on cream fur). Upright triangular ears.',
        'worn': 'a thin navy collar with one small gold star charm at the front',
    },
    'persian': {
        'name': '페르시안', 'species': 'cat',
        'look': 'It is a white Persian: long, very fluffy snow-white fur, a fluffy ruff round its face and a big '
                'fluffy plume of a tail. Small rounded ears, pink inside, half hidden in the fur.',
        'worn': 'a small pink ribbon bow on top of its head, beside its own left ear',
    },
    'scottish-fold': {
        'name': '스코티시폴드', 'species': 'cat',
        'look': 'It is a Scottish Fold: warm milk-tea beige fur on the top of its head, its back and its tail, with '
                'the lower half of its face, its chest, its belly and its four paws cream-white. Its small ears are '
                'folded forward and down, lying flat against its very round head.',
        'worn': 'a small yellow scarf round its neck, knotted at the front',
    },
    'long-tailed-tit': {
        'name': '흰머리오목눈이', 'species': 'bird',
        'look': 'It is a long-tailed tit, like a snowball: fluffy snow-white head and body, wings that are black '
                'with a band of soft brown, a straight black tail, a tiny black beak and small dark-grey feet.',
        'worn': '',
    },
    'sparrow': {
        'name': '참새', 'species': 'bird',
        'look': 'It is a tree sparrow: a chestnut-brown cap on the top of its head, white cheeks, a cream-white '
                'belly, brown wings with darker brown streaks and one thin white bar, a short brown tail, a small '
                'dark-grey beak and small pink-orange feet.',
        'worn': '',
    },
    'budgie': {
        'name': '사랑앵무', 'species': 'bird',
        'look': 'It is a budgerigar: a bright yellow head, a fresh light-green body, yellow wings with fine dark-grey '
                'scallop marks, a blue-green tail, a small rounded cream-orange beak with a tiny blue band above it, '
                'and small pink-grey feet.',
        'worn': '',
    },
    'cockatiel': {
        'name': '왕관앵무', 'species': 'bird',
        'look': 'It is a cockatiel: a pale yellow head with a small upright yellow crest of three soft feathers on '
                'top, a soft light-grey body, grey wings with one white band, a grey tail, a small pale-grey rounded '
                'beak and small pink-grey feet. Its blush ovals are round and orange instead of pink.',
        'worn': '',
    },
    'java-sparrow': {
        'name': '문조', 'species': 'bird',
        'look': 'It is a white Java sparrow: smooth pure-white head, body, wings and tail, a thick rounded '
                'coral-pink beak, and small pink feet.',
        'worn': '',
    },
    'bluebird': {
        'name': '파랑새', 'species': 'bird',
        'look': 'It is a bluebird: a bright sky-blue head, back, wings and tail, a warm orange chest, a white belly, '
                'a small dark-grey beak and small dark-grey feet.',
        'worn': '',
    },
}


def prompt_of(name: str, note: str = '') -> str:
    pet = ROSTER[name]
    worn = f' It wears {pet["worn"]}.' if pet['worn'] else ' It wears nothing.'
    parts = [FAMILY, SPECIES[pet['species']].format(look=pet['look']) + worn, SCENE]
    if note:
        parts.append(f'Correction requested: {note}')
    return ' '.join(parts)


def design_of(name: str) -> dict:
    """The pet's entry in `<refs>/designs.json`: what `views.py` keeps in every view."""
    pet = ROSTER[name]
    return {'worn': pet['worn'], 'held': '', **({'body': 'bird'} if pet['species'] == 'bird' else {})}


def style(out: Path) -> Path:
    return out / STYLE_OF / 'front.png'


def free_number(folder: Path) -> int:
    number = 1
    while any((folder / f'design-{number}{suffix}').exists() for suffix in ('.json', '.png')):
        number += 1
    return number


def record(refs: Path, name: str) -> None:
    """The pet's entry in designs.json, beside the entries the owner's pictures have."""
    path = refs / 'designs.json'
    listed = views.read(path)
    if listed.get(name) != design_of(name):
        views.write(path, {**listed, name: design_of(name)})


def draw(client: httpx.Client, out: Path, refs: Path, name: str, note: str = '', model: str = views.MODEL) -> Path:
    """The pet's picture: the one already drawn, or a new one."""
    folder, picture = out / name, refs / f'{name}.png'
    receipt = folder / 'design.json'
    task = views.read(receipt)
    if task:
        if task.get('status') == 'done' and picture.is_file() and views.digest(picture) == task.get('image_sha256'):
            record(refs, name)
            return picture
        if task.get('status') not in ('not_sent', 'refused'):
            raise RuntimeError(f'{name}: its picture may have been drawn and was not saved; --redraw draws it again '
                               '(and pays again)')
    reference = style(out)
    if not reference.is_file():
        raise RuntimeError(f'the style reference is missing: {reference}')
    prompt = prompt_of(name, note)
    request = {'model': model, **DRAWING}
    data = views.flattened(reference)
    task = {'id': name, 'design': ROSTER[name]['species'], **request, 'prompt': prompt,
            'references': [hashlib.sha256(data).hexdigest()], 'status': 'uncertain'}
    views.write(receipt, task)
    try:
        response = client.post('/v1/images/edits', data={**request, 'prompt': prompt, 'n': '1'},
                               files=[('image[]', ('style.png', data, 'image/png'))])
    except (httpx.ConnectError, httpx.ConnectTimeout, httpx.PoolTimeout):
        views.write(receipt, {**task, 'status': 'not_sent'})
        raise
    except Exception as reason:
        views.write(receipt, {**task, 'error': type(reason).__name__})
        raise
    if 400 <= response.status_code < 500 and response.status_code not in (408, 409):
        views.write(receipt, {**task, 'status': 'refused', 'http_status': response.status_code, 'answer': response.text[:600]})
        raise RuntimeError(f'{name}: OpenAI refused its picture (HTTP {response.status_code}): {response.text[:300]}')
    if response.status_code >= 400:
        views.write(receipt, {**task, 'http_status': response.status_code})
        raise RuntimeError(f'{name}: OpenAI answered HTTP {response.status_code}; whether its picture was drawn is not '
                           'known. --redraw asks again (and may pay again)')
    body = response.json()
    encoded = ((body.get('data') or [{}])[0]).get('b64_json')
    if not encoded:
        raise RuntimeError(f'{name}: OpenAI answered without a picture; --redraw draws it again')
    refs.mkdir(parents=True, exist_ok=True)
    picture.write_bytes(base64.b64decode(encoded))
    views.write(receipt, {**task, 'status': 'done', 'image_sha256': views.digest(picture), 'usage': body.get('usage')})
    record(refs, name)
    return picture


def archive(out: Path, refs: Path, name: str) -> int | None:
    """Keep the picture a redraw replaces, under the number returned: its receipt counts an image that was paid for."""
    folder, picture = out / name, refs / f'{name}.png'
    if not (folder / 'design.json').exists() and not picture.exists():
        return None
    number = free_number(folder)
    if (folder / 'design.json').exists():
        (folder / 'design.json').replace(folder / f'design-{number}.json')
    if picture.exists():
        folder.mkdir(parents=True, exist_ok=True)
        picture.replace(folder / f'design-{number}.png')
    return number


def sheet(refs: Path, names: list[str], path: Path, tile: int = 420, across: int = 4) -> Path:
    """Every picture of the roster on white, by name: what to look at before the views are drawn."""
    rows = -(-len(names) // across)
    board = Image.new('RGB', (tile * across, (tile + views.LABEL) * max(1, rows)), 'white')
    pen = ImageDraw.Draw(board)
    for index, name in enumerate(names):
        left, top = index % across * tile, index // across * (tile + views.LABEL)
        pen.rectangle((left, top, left + tile - 1, top + views.LABEL - 1), fill='#1d1830')
        pen.text((left + 6, top + 4), name, fill='white')
        picture = refs / f'{name}.png'
        if picture.is_file():
            with Image.open(picture) as opened:
                board.paste(views.fitted(opened.convert('RGBA'), tile), (left, top + views.LABEL))
    path.parent.mkdir(parents=True, exist_ok=True)
    board.save(path)
    return path


def spent(out: Path, names: list[str]) -> dict:
    """What the receipts say: pictures drawn (redrawn ones included), tokens used, and what that costs at RATES."""
    images, tokens, open_requests = 0, {'text': 0, 'image': 0, 'output': 0}, []
    for name in names:
        for receipt in sorted((out / name).glob('design*.json')):
            task = views.read(receipt)
            if task.get('status') == 'done':
                images += 1
                usage = task.get('usage') or {}
                details = usage.get('input_tokens_details') or {}
                tokens['text'] += details.get('text_tokens', 0)
                tokens['image'] += details.get('image_tokens', 0)
                tokens['output'] += usage.get('output_tokens', 0)
            elif task.get('status') == 'uncertain':
                open_requests.append(f'{name}/{receipt.stem}')
    usd = sum(tokens[kind] * views.RATES[kind] for kind in views.RATES) / 1_000_000
    return {'images': images, 'tokens': tokens, 'usd': round(usd, 2), 'uncertain': open_requests}


def main() -> int:
    parser = argparse.ArgumentParser(description=__doc__.split('\n\n')[0])
    parser.add_argument('--refs', type=Path, default=views.REFS, help='the folder the pictures go to, <name>.png')
    parser.add_argument('--out', type=Path, default=views.OUT)
    parser.add_argument('--only', nargs='+', help='names of the roster')
    parser.add_argument('--draw', action='store_true', help='draw the pictures that are missing (paid)')
    parser.add_argument('--redraw', action='store_true', help='draw one picture again (paid); needs --only with one name')
    parser.add_argument('--note', default='', help='a correction for the picture drawn with --redraw')
    parser.add_argument('--plan', action='store_true', help='print what --draw would send; nothing is sent')
    parser.add_argument('--sheet', type=Path, help='write every picture of the roster to this PNG')
    parser.add_argument('--spent', action='store_true', help='print what the receipts say was drawn')
    parser.add_argument('--model', default=views.MODEL)
    arguments = parser.parse_args()

    names = list(ROSTER)
    if arguments.only:
        if unknown := [name for name in arguments.only if name not in ROSTER]:
            print(f'not in the roster: {", ".join(unknown)}', file=sys.stderr)
            return 2
        names = list(arguments.only)

    if arguments.plan:
        missing = [name for name in names if views.read(arguments.out / name / 'design.json').get('status') != 'done']
        for name in names:
            print(f'{name}: {ROSTER[name]["name"]} ({ROSTER[name]["species"]}) '
                  f'{"to draw" if name in missing else "drawn"}  design={json.dumps(design_of(name), ensure_ascii=False)}')
        print(f'\n{len(missing)} pictures to draw with {arguments.model} {DRAWING}, in the style of {style(arguments.out)}')
        if names:
            print(f'\n--- {names[0]} ---\n{prompt_of(names[0])}')
        return 0

    if arguments.draw or arguments.redraw:
        if arguments.redraw and len(names) != 1:
            print('--redraw draws one picture: give --only with one name', file=sys.stderr)
            return 2
        secret = views.key()
        if not secret:
            print('OPENAI_API_KEY is not set (environment or backend/.env)', file=sys.stderr)
            return 2
        base = os.environ.get('OPENAI_API_BASE', 'https://api.openai.com/v1').rstrip('/').removesuffix('/v1')
        failed = []
        with httpx.Client(base_url=base, headers={'Authorization': f'Bearer {secret}'},
                          timeout=httpx.Timeout(600, connect=15)) as client:
            for name in names:
                try:
                    if arguments.redraw:
                        archive(arguments.out, arguments.refs, name)
                    draw(client, arguments.out, arguments.refs, name, arguments.note if arguments.redraw else '',
                         arguments.model)
                    print(f'{name}: drawn', flush=True)
                except Exception as reason:  # one pet's failure leaves the others to be drawn
                    failed.append(name)
                    print(f'{name}: stopped: {reason}', file=sys.stderr, flush=True)
        if failed:
            print(f'not finished: {", ".join(failed)}', file=sys.stderr)

    if arguments.sheet:
        print(sheet(arguments.refs, names, arguments.sheet))
    if arguments.spent or arguments.draw or arguments.redraw:
        print(json.dumps(spent(arguments.out, names), ensure_ascii=False))
    return 0


if __name__ == '__main__':
    raise SystemExit(main())
