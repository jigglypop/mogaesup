"""Draw a pet's four turnaround views from its picture, with OpenAI's gpt-image-2.6-sunburst.

Paid, per pet: four image edits (1024x1024, high quality, transparent ground), front, left, back and right, each drawn
from the original picture and the views drawn before it, so the four agree. The key is OPENAI_API_KEY, taken from the
environment or from backend/.env, read here and never printed. Run it from the repo root:

    uv run python scripts/pets/views.py --plan                      # what would be drawn and with which prompts; nothing sent
    uv run python scripts/pets/views.py --only shiba-inu --draw     # the four views of one pet, to look at first
    uv run python scripts/pets/views.py --draw                      # every picture in the folder
    uv run python scripts/pets/views.py --only shiba-inu --redraw left --note "the scarf's badge is on its left side"
    uv run python scripts/pets/views.py --sheet views.png           # every pet's picture and views on one sheet
    uv run python scripts/pets/views.py --faces faces.png           # every face enlarged: where the mouths are counted
    uv run python scripts/pets/views.py --spent                     # what the receipts say was drawn and used

Pictures are `<refs>/<name>.png` (default `.data/pets/refs/`); `<refs>/designs.json` may say, per name, what the pet
wears (kept in every view) and what it holds (left out: a pet on four legs holds nothing):

    {"shiba-inu": {"worn": "a green scarf with a round badge", "held": ""}}

The prompts are the studio's own (backend/src/services/animal_production.py), so a view drawn here is the view the
studio would draw: a quadruped standing on four legs, rendered as a plush toy without outlines (`--style original`
keeps the picture's own rendering instead), the face on the front view only. A profile is asked for without
mouth, nose or blush: whatever of the face a side view shows, the 3D model fuses with the front view, which is how the
first dogs got mouths three and four curves wide.

Every paid request has a receipt (`<out>/<name>/<view>.json`, default out `scripts/pets/out/`), written before the
request goes and again once it is answered, so running the script again draws only what is missing: it never pays
twice. A request whose sending could not be confirmed is left alone and named; `--redraw` draws a view again (and pays
again), keeping the one it replaces beside it (`left-1-raw.png`, `left-1.json`) and putting it back if nothing was
drawn. A request OpenAI refuses is not charged; its answer is kept in the receipt.

Results: `<out>/<name>/<view>-raw.png` as drawn, and, once all four are there, `<view>.png`: the four at one scale,
paws on one line, centred on a 1024 px canvas whose ground is cleared of the faint pixels a drawn view has round its
figure, as the studio aligns them before a model is made from them.
"""

from __future__ import annotations

import argparse
import base64
import hashlib
import io
import json
import os
import sys
from pathlib import Path

import httpx
from dotenv import dotenv_values
from PIL import Image, ImageDraw

ROOT = Path(__file__).resolve().parents[2]
sys.path.insert(0, str(ROOT / 'backend'))

from src.services.animal_production import STYLE, VIEWS, align_view, common_height, view_prompt, _figure  # noqa: E402

MODEL = 'gpt-image-2.6-sunburst'
DRAWING = {'size': '1024x1024', 'quality': 'high', 'background': 'transparent', 'output_format': 'png'}
REFS = ROOT / '.data/pets/refs'
OUT = Path(__file__).resolve().parent / 'out'
# USD per million tokens (developers.openai.com/api/docs/pricing, gpt-image-2.6): what `--spent` estimates with.
RATES = {'text': 5.0, 'image': 8.0, 'output': 30.0}


def digest(path: Path) -> str:
    return hashlib.sha256(path.read_bytes()).hexdigest()


def write(path: Path, value: dict) -> None:
    path.parent.mkdir(parents=True, exist_ok=True)
    temporary = path.with_suffix(path.suffix + '.tmp')
    temporary.write_text(json.dumps(value, ensure_ascii=False, indent=1), encoding='utf-8')
    temporary.replace(path)


def read(path: Path) -> dict:
    return json.loads(path.read_text(encoding='utf-8')) if path.is_file() else {}


def flattened(picture: Path) -> bytes:
    """The original picture on white, no larger than 2048 px: it is drawn on a transparent ground."""
    with Image.open(picture) as source:
        image = source.convert('RGBA')
    image.thumbnail((2048, 2048), Image.Resampling.LANCZOS)
    ground = Image.new('RGBA', image.size, 'white')
    ground.alpha_composite(image)
    buffer = io.BytesIO()
    ground.convert('RGB').save(buffer, format='PNG')
    return buffer.getvalue()


def suspect(raw: bytes) -> str | None:
    """Why a drawn view cannot be one figure with room round it, or None: a figure cut off by the canvas, or a ground
    that is not transparent, is what a sheet of several views looks like. Such a view was paid for; it is redrawn."""
    with Image.open(io.BytesIO(raw)) as opened:
        alpha = opened.convert('RGBA').getchannel('A').point(lambda value: 255 if value > 64 else 0)
    box = alpha.getbbox()
    if not box:
        return 'nothing is drawn'
    width, height = alpha.size
    if box[0] <= 2 or box[1] <= 2 or box[2] >= width - 2 or box[3] >= height - 2:
        return 'the figure reaches the edge of the canvas (cut off, or a sheet of several views)'
    if alpha.histogram()[255] > 0.8 * width * height:
        return 'the ground is not transparent'
    return None


def designs(refs: Path) -> dict:
    return read(refs / 'designs.json')


def prompt_of(view: str, design: dict, note: str = '', style: str = 'plush') -> str:
    return view_prompt(design, view, list(VIEWS[:VIEWS.index(view)]), note, style)


def free_number(folder: Path, view: str) -> int:
    number = 1
    while any((folder / f'{view}-{number}{suffix}').exists() for suffix in ('.json', '-raw.png')):
        number += 1
    return number


def archive(folder: Path, view: str) -> int:
    """Keep the view a redraw replaces, under the number returned: its receipt counts an image that was paid for."""
    number = free_number(folder, view)
    for name, kept in ((f'{view}.json', f'{view}-{number}.json'), (f'{view}-raw.png', f'{view}-{number}-raw.png')):
        if (folder / name).exists():
            (folder / name).replace(folder / kept)
    # The aligned views were scaled together with the one that goes.
    for name in VIEWS:
        (folder / f'{name}.png').unlink(missing_ok=True)
    (folder / 'views.json').unlink(missing_ok=True)
    return number


def restore(folder: Path, view: str, number: int) -> bool:
    """Put back the view archived under `number` when the redraw that replaced it drew nothing, so the pet keeps its
    four views. The attempt's receipt moves to a number of its own: a request whose outcome is not known stays on the
    record (`--spent` names it), and only another `--redraw` asks again."""
    kept = folder / f'{view}-{number}-raw.png'
    if (folder / f'{view}-raw.png').is_file() or not kept.is_file():
        return False
    if (folder / f'{view}.json').is_file():
        (folder / f'{view}.json').replace(folder / f'{view}-{free_number(folder, view)}.json')
    kept.replace(folder / f'{view}-raw.png')
    (folder / f'{view}-{number}.json').replace(folder / f'{view}.json')
    return True


def draw(client: httpx.Client, out: Path, item: str, picture: Path, view: str, design: dict | None = None,
         note: str = '', model: str = MODEL, style: str = 'plush') -> Path:
    """One view of the pet: the one already drawn, or a new one from the picture and the views before it."""
    folder = out / item
    receipt = folder / f'{view}.json'
    image = folder / f'{view}-raw.png'
    prompt = prompt_of(view, design or {}, note, style)
    task = read(receipt)
    if task:
        if task.get('status') == 'done' and image.is_file() and digest(image) == task.get('image_sha256'):
            return image
        if task.get('status') not in ('not_sent', 'refused'):
            raise RuntimeError(f'{item}: the {view} view may have been drawn and was not saved; '
                               f'--redraw {view} draws it again (and pays again)')
    earlier = [folder / f'{name}-raw.png' for name in VIEWS[:VIEWS.index(view)]]
    if missing := [path.name.removesuffix('-raw.png') for path in earlier if not path.is_file()]:
        raise RuntimeError(f'{item}: the {view} view is drawn after {", ".join(missing)}')
    references = [('picture.png', flattened(picture))] + [(path.name, path.read_bytes()) for path in earlier]
    request = {'model': model, **DRAWING}
    task = {'id': item, 'view': view, **request, 'style': style, 'prompt': prompt, 'picture_sha256': digest(picture),
            'references': [hashlib.sha256(data).hexdigest() for _, data in references], 'status': 'uncertain'}
    write(receipt, task)
    try:
        response = client.post('/v1/images/edits', data={**request, 'prompt': prompt, 'n': '1'},
                               files=[('image[]', (name, data, 'image/png')) for name, data in references])
    except (httpx.ConnectError, httpx.ConnectTimeout, httpx.PoolTimeout):
        # The connection never opened, so OpenAI cannot have received the request.
        write(receipt, {**task, 'status': 'not_sent'})
        raise
    except Exception as reason:
        # The connection broke with the request on its way or its answer awaited: whether it was drawn is not known.
        # How it broke is kept for whoever decides to ask again.
        write(receipt, {**task, 'error': type(reason).__name__})
        raise
    if 400 <= response.status_code < 500 and response.status_code not in (408, 409):
        # A request OpenAI will not carry out (refused, or over the rate limit) is not charged. Its answer says why
        # (never the key).
        write(receipt, {**task, 'status': 'refused', 'http_status': response.status_code, 'answer': response.text[:600]})
        raise RuntimeError(f'{item}: OpenAI refused the {view} view (HTTP {response.status_code}): {response.text[:300]}')
    if response.status_code >= 400:
        # Busy or failing on its side: whether an image was made is not known, so it is not asked again by itself.
        write(receipt, {**task, 'http_status': response.status_code})
        raise RuntimeError(f'{item}: OpenAI answered HTTP {response.status_code} for the {view} view; whether it was '
                           f'drawn is not known. --redraw {view} asks again (and may pay again)')
    body = response.json()
    encoded = ((body.get('data') or [{}])[0]).get('b64_json')
    if not encoded:
        raise RuntimeError(f'{item}: OpenAI answered without the {view} view; --redraw {view} draws it again')
    raw = base64.b64decode(encoded)
    image.write_bytes(raw)
    doubt = suspect(raw)
    write(receipt, {**task, 'status': 'done', 'image_sha256': digest(image), 'usage': body.get('usage'),
                    **({'suspect': doubt} if doubt else {})})
    return image


def align(out: Path, item: str) -> dict | None:
    """The four views at one scale, paws on one line: what a model is made from. None until all four are drawn."""
    folder = out / item
    raws = {view: folder / f'{view}-raw.png' for view in VIEWS}
    if not all(path.is_file() for path in raws.values()):
        return None
    sources = {view: digest(path) for view, path in raws.items()}
    plan = read(folder / 'views.json')
    if plan.get('sources') == sources and all((folder / f'{view}.png').is_file() for view in VIEWS):
        return plan
    contents = {view: path.read_bytes() for view, path in raws.items()}
    # A view that is not one whole figure would set a wrong scale for the other three.
    if any(suspect(content) for content in contents.values()):
        return None
    height = common_height({view: _figure(content) for view, content in contents.items()})
    for view, content in contents.items():
        (folder / f'{view}.png').write_bytes(align_view(content, height))
    plan = {'height': height, 'sources': sources, 'views': {view: digest(folder / f'{view}.png') for view in VIEWS}}
    write(folder / 'views.json', plan)
    return plan


LABEL = 22


def shown(out: Path, item: str, view: str) -> Path | None:
    """The view to look at: the aligned one, or the one as drawn while the four are not all there."""
    return next((path for path in (out / item / f'{view}.png', out / item / f'{view}-raw.png') if path.is_file()), None)


def fitted(image: Image.Image, tile: int) -> Image.Image:
    """The image at the largest size a square tile holds, centred on white."""
    scale = min(tile / image.width, tile / image.height)
    image = image.resize((max(1, round(image.width * scale)), max(1, round(image.height * scale))), Image.Resampling.LANCZOS)
    ground = Image.new('RGBA', (tile, tile), 'white')
    ground.alpha_composite(image, ((tile - image.width) // 2, (tile - image.height) // 2))
    return ground.convert('RGB')


def sheet(out: Path, pictures: dict[str, Path], path: Path, tile: int = 300) -> Path:
    """Every pet's picture and its views side by side, on white: what to look at before a model is made."""
    board = Image.new('RGB', (tile * (len(VIEWS) + 1), (tile + LABEL) * max(1, len(pictures))), 'white')
    pen = ImageDraw.Draw(board)
    for row, (item, picture) in enumerate(pictures.items()):
        top = row * (tile + LABEL)
        pen.rectangle((0, top, board.width - 1, top + LABEL - 1), fill='#1d1830')
        tiles = [('picture', picture)] + [(view, shown(out, item, view)) for view in VIEWS]
        for column, (name, source) in enumerate(tiles):
            pen.text((column * tile + 6, top + 4), f'{item} · {name}' if column == 0 else name, fill='white')
            if source is None:
                continue
            with Image.open(source) as opened:
                board.paste(fitted(opened.convert('RGBA'), tile), (column * tile, top + LABEL))
    path.parent.mkdir(parents=True, exist_ok=True)
    board.save(path)
    return path


# Where the face is in a view, as fractions of the figure's box (left, top, right, bottom): the head, which is the
# upper two thirds of a chibi figure, and in a profile the half of it toward the nose (image-left in the left view).
HEADS = {'front': (0, 0, 1, .7), 'left': (0, .12, .5, .72), 'right': (.5, .12, 1, .72)}


def faces(out: Path, items: list[str], path: Path, tile: int = 360, across: int = 2) -> Path:
    """Every pet's face, enlarged: the head of its front view and the front of its head in both profiles. This is where
    the mouths are counted before a model is made: one on the front, none on a profile."""
    rows = -(-len(items) // across)
    board = Image.new('RGB', (tile * len(HEADS) * across, (tile + LABEL) * max(1, rows)), 'white')
    pen = ImageDraw.Draw(board)
    for index, item in enumerate(items):
        top = index // across * (tile + LABEL)
        for position, (view, (x0, y0, x1, y1)) in enumerate(HEADS.items()):
            left = (index % across * len(HEADS) + position) * tile
            pen.rectangle((left, top, left + tile - 1, top + LABEL - 1), fill='#1d1830')
            pen.text((left + 6, top + 4), f'{item} · {view}', fill='white')
            source = shown(out, item, view)
            if source is None:
                continue
            with Image.open(source) as opened:
                image = opened.convert('RGBA')
            box = image.getchannel('A').point(lambda value: 255 if value > 64 else 0).getbbox()
            if not box:
                continue
            width, height = box[2] - box[0], box[3] - box[1]
            head = image.crop((box[0] + round(width * x0), box[1] + round(height * y0),
                               box[0] + round(width * x1), box[1] + round(height * y1)))
            board.paste(fitted(head, tile), (left, top + LABEL))
    path.parent.mkdir(parents=True, exist_ok=True)
    board.save(path)
    return path


def spent(out: Path, items: list[str]) -> dict:
    """What the receipts say: images drawn (redrawn ones included), tokens used, and what that costs at RATES."""
    images, tokens, open_requests, doubted = 0, {'text': 0, 'image': 0, 'output': 0}, [], []
    for item in items:
        for receipt in sorted((out / item).glob('*.json')):
            task = read(receipt)
            if receipt.name == 'views.json' or 'view' not in task:
                continue
            if task.get('status') == 'done':
                images += 1
                usage = task.get('usage') or {}
                details = usage.get('input_tokens_details') or {}
                tokens['text'] += details.get('text_tokens', 0)
                tokens['image'] += details.get('image_tokens', 0)
                tokens['output'] += usage.get('output_tokens', 0)
                # Only a view still in use is one to redraw: a replaced one is kept for the count alone.
                if task.get('suspect') and receipt.stem in VIEWS:
                    doubted.append(f'{item}/{receipt.stem}: {task["suspect"]}')
            elif task.get('status') == 'uncertain':
                open_requests.append(f'{item}/{receipt.stem}')
    usd = sum(tokens[kind] * RATES[kind] for kind in RATES) / 1_000_000
    return {'images': images, 'tokens': tokens, 'usd': round(usd, 2), 'uncertain': open_requests, 'suspect': doubted}


def key() -> str:
    return (os.environ.get('OPENAI_API_KEY') or dotenv_values(ROOT / 'backend/.env').get('OPENAI_API_KEY') or '').strip()


def main() -> int:
    parser = argparse.ArgumentParser(description=__doc__.split('\n\n')[0])
    parser.add_argument('--refs', type=Path, default=REFS, help='the folder of pictures, <name>.png')
    parser.add_argument('--out', type=Path, default=OUT)
    parser.add_argument('--only', nargs='+', help='names (picture file names without .png)')
    parser.add_argument('--draw', action='store_true', help='draw the views that are missing (paid)')
    parser.add_argument('--redraw', choices=VIEWS, help='draw one view again (paid); needs --only with one name')
    parser.add_argument('--note', default='', help='a correction for the view drawn with --redraw')
    parser.add_argument('--plan', action='store_true', help='print what --draw would send; nothing is sent')
    parser.add_argument('--sheet', type=Path, help='write every picture and its views to this PNG')
    parser.add_argument('--faces', type=Path, help='write every face, enlarged (front, left and right), to this PNG')
    parser.add_argument('--spent', action='store_true', help='print what the receipts say was drawn')
    parser.add_argument('--model', default=MODEL)
    parser.add_argument('--style', choices=sorted(STYLE), default='plush',
                        help='plush: as a model is made from (no outlines); original: as the picture is drawn. A view '
                             'already drawn stays as it is: give another --out to draw the other style')
    arguments = parser.parse_args()

    pictures = {path.stem: path for path in sorted(arguments.refs.glob('*.png'))}
    if arguments.only:
        if unknown := [name for name in arguments.only if name not in pictures]:
            print(f'no picture for: {", ".join(unknown)} (in {arguments.refs})', file=sys.stderr)
            return 2
        pictures = {name: pictures[name] for name in arguments.only}
    if not pictures:
        print(f'no pictures in {arguments.refs}', file=sys.stderr)
        return 2
    notes = designs(arguments.refs)

    if arguments.plan:
        missing = {item: [view for view in VIEWS if read(arguments.out / item / f'{view}.json').get('status') != 'done']
                   for item in pictures}
        for item, views in missing.items():
            print(f'{item}: {", ".join(views) if views else "all four drawn"}  design={json.dumps(notes.get(item, {}), ensure_ascii=False)}')
        print(f'\n{sum(len(views) for views in missing.values())} images to draw with {arguments.model} {DRAWING}')
        print('\n--- left view prompt ---\n' + prompt_of('left', notes.get(next(iter(pictures)), {}), style=arguments.style))
        return 0

    if arguments.draw or arguments.redraw:
        if arguments.redraw and len(pictures) != 1:
            print('--redraw draws one view of one pet: give --only with one name', file=sys.stderr)
            return 2
        secret = key()
        if not secret:
            print('OPENAI_API_KEY is not set (environment or backend/.env)', file=sys.stderr)
            return 2
        base = os.environ.get('OPENAI_API_BASE', 'https://api.openai.com/v1').rstrip('/').removesuffix('/v1')
        failed = []
        with httpx.Client(base_url=base, headers={'Authorization': f'Bearer {secret}'},
                          timeout=httpx.Timeout(600, connect=15)) as client:
            for item, picture in pictures.items():
                try:
                    if arguments.redraw:
                        kept = archive(arguments.out / item, arguments.redraw)
                        try:
                            draw(client, arguments.out, item, picture, arguments.redraw, notes.get(item), arguments.note,
                                 arguments.model, arguments.style)
                        except Exception:
                            if restore(arguments.out / item, arguments.redraw, kept):
                                print(f'{item}: the {arguments.redraw} view it had is back in place', file=sys.stderr, flush=True)
                            raise
                    for view in VIEWS:
                        draw(client, arguments.out, item, picture, view, notes.get(item), model=arguments.model, style=arguments.style)
                        print(f'{item}: {view}', flush=True)
                    align(arguments.out, item)
                except Exception as reason:  # one pet's failure leaves the others to be drawn
                    failed.append(item)
                    print(f'{item}: stopped: {reason}', file=sys.stderr, flush=True)
        if failed:
            print(f'not finished: {", ".join(failed)}', file=sys.stderr)

    for item in pictures:
        align(arguments.out, item)
    if arguments.sheet:
        print(sheet(arguments.out, pictures, arguments.sheet))
    if arguments.faces:
        print(faces(arguments.out, list(pictures), arguments.faces))
    if arguments.spent or arguments.draw or arguments.redraw:
        print(json.dumps(spent(arguments.out, list(pictures)), ensure_ascii=False))
    return 0


if __name__ == '__main__':
    raise SystemExit(main())
