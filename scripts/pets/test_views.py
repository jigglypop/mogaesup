"""The receipts of scripts/pets/views.py: a paid request is written down before it goes, and nothing is paid twice.

Nothing here reaches OpenAI: the client answers from a mock transport. Run it from the repo root:

    uv run pytest scripts/pets/test_views.py
"""

from __future__ import annotations

import base64
import io
import json
from pathlib import Path

import httpx
import pytest
from PIL import Image

import views


def figure(width: int, height: int, canvas: int = 256) -> bytes:
    """A view as OpenAI draws it: a figure on a transparent ground."""
    image = Image.new('RGBA', (canvas, canvas), (0, 0, 0, 0))
    left, top = (canvas - width) // 2, (canvas - height) // 2
    image.paste((230, 150, 80, 255), (left, top, left + width, top + height))
    buffer = io.BytesIO()
    image.save(buffer, format='PNG')
    return buffer.getvalue()


def receipt(path: Path) -> dict:
    return json.loads(path.read_text(encoding='utf-8'))


@pytest.fixture
def picture(tmp_path: Path) -> Path:
    path = tmp_path / 'refs' / 'shiba-inu.png'
    path.parent.mkdir()
    path.write_bytes(figure(120, 160))
    return path


class OpenAI:
    """The image edit endpoint. Every POST is a paid request and is kept; `answer` may be replaced for one test."""

    SIZES = {'front': (100, 150), 'left': (170, 140), 'back': (100, 152), 'right': (168, 141)}

    def __init__(self):
        self.posts: list[httpx.Request] = []
        self.answer = self.drawn

    def drawn(self, request: httpx.Request) -> httpx.Response:
        view = views.VIEWS[len(self.posts) - 1] if len(self.posts) <= 4 else 'front'
        image = base64.b64encode(figure(*self.SIZES[view])).decode()
        usage = {'input_tokens': 1200, 'output_tokens': 4160, 'input_tokens_details': {'text_tokens': 400, 'image_tokens': 800}}
        return httpx.Response(200, json={'data': [{'b64_json': image}], 'usage': usage})

    def handler(self, request: httpx.Request) -> httpx.Response:
        assert request.url.path == '/v1/images/edits'
        request.read()
        self.posts.append(request)
        return self.answer(request)

    def client(self) -> httpx.Client:
        return httpx.Client(base_url='https://api.openai.invalid', transport=httpx.MockTransport(self.handler))


def test_the_four_views_are_drawn_in_order_each_from_the_picture_and_the_views_before_it(tmp_path, picture):
    openai, out = OpenAI(), tmp_path / 'out'
    with openai.client() as client:
        for view in views.VIEWS:
            views.draw(client, out, 'shiba-inu', picture, view, {'worn': 'a green scarf with a round badge'})
    assert len(openai.posts) == 4
    for index, request in enumerate(openai.posts):
        body = request.content
        # The picture, then every view drawn so far.
        assert body.count(b'name="image[]"') == index + 1
        assert b'gpt-image-2.6-sunburst' in body and b'1024x1024' in body and b'transparent' in body and b'high' in body
        assert b'a green scarf with a round badge' in body
    for view in views.VIEWS:
        task = receipt(out / 'shiba-inu' / f'{view}.json')
        assert task['status'] == 'done' and task['model'] == 'gpt-image-2.6-sunburst' and task['style'] == 'plush'
        assert task['image_sha256'] == views.digest(out / 'shiba-inu' / f'{view}-raw.png')
        assert len(task['references']) == views.VIEWS.index(view) + 1

    # Run again: everything is there, nothing is sent.
    with openai.client() as client:
        for view in views.VIEWS:
            views.draw(client, out, 'shiba-inu', picture, view)
    assert len(openai.posts) == 4


def test_a_profile_is_asked_for_without_a_mouth_and_the_front_with_one():
    for view in ('left', 'right'):
        prompt = views.prompt_of(view, {})
        assert 'NO mouth line, NO nose mark and NO blush' in prompt
        assert 'true 90-degree profile' in prompt
    assert 'ONE small mouth centred under the eyes' in views.prompt_of('front', {})
    assert 'no eye, nose, mouth' in views.prompt_of('back', {})
    held = views.prompt_of('front', {'held': 'bone'})
    assert 'Remove the bone it holds' in held
    # A model is made from plush views without outlines; the picture's own rendering is kept only when asked for.
    assert 'No drawn outlines and no line art' in views.prompt_of('front', {})
    drawn = views.prompt_of('front', {}, style='original')
    assert 'Same illustration style as the original' in drawn and 'No drawn outlines' not in drawn


def test_a_request_that_may_have_been_drawn_is_never_sent_again_by_itself(tmp_path, picture):
    openai, out = OpenAI(), tmp_path / 'out'
    openai.answer = lambda request: httpx.Response(502, text='bad gateway')
    with openai.client() as client:
        with pytest.raises(RuntimeError, match='not known'):
            views.draw(client, out, 'shiba-inu', picture, 'front')
        assert receipt(out / 'shiba-inu' / 'front.json')['status'] == 'uncertain'
        openai.answer = openai.drawn
        with pytest.raises(RuntimeError, match='may have been drawn'):
            views.draw(client, out, 'shiba-inu', picture, 'front')
    assert len(openai.posts) == 1


def test_a_refused_request_is_not_charged_and_can_be_asked_again(tmp_path, picture):
    openai, out = OpenAI(), tmp_path / 'out'
    openai.answer = lambda request: httpx.Response(400, json={'error': {'message': 'background transparent is not supported'}})
    with openai.client() as client:
        with pytest.raises(RuntimeError, match='refused'):
            views.draw(client, out, 'shiba-inu', picture, 'front')
        task = receipt(out / 'shiba-inu' / 'front.json')
        assert task['status'] == 'refused' and task['http_status'] == 400 and 'not supported' in task['answer']
        assert views.spent(out, ['shiba-inu'])['images'] == 0
        openai.answer = openai.drawn
        views.draw(client, out, 'shiba-inu', picture, 'front')
    assert len(openai.posts) == 2
    assert receipt(out / 'shiba-inu' / 'front.json')['status'] == 'done'


def test_a_connection_that_never_opened_sent_nothing(tmp_path, picture):
    def refuse(request):
        raise httpx.ConnectError('no route')

    out = tmp_path / 'out'
    with httpx.Client(base_url='https://api.openai.invalid', transport=httpx.MockTransport(refuse)) as client:
        with pytest.raises(httpx.ConnectError):
            views.draw(client, out, 'shiba-inu', picture, 'front')
    assert receipt(out / 'shiba-inu' / 'front.json')['status'] == 'not_sent'


def test_a_view_waits_for_the_views_before_it(tmp_path, picture):
    openai = OpenAI()
    with openai.client() as client:
        with pytest.raises(RuntimeError, match='drawn after front'):
            views.draw(client, tmp_path / 'out', 'shiba-inu', picture, 'left')
    assert openai.posts == []


def test_the_views_are_aligned_to_one_scale_with_the_paws_on_one_line(tmp_path, picture):
    openai, out = OpenAI(), tmp_path / 'out'
    assert views.align(out, 'shiba-inu') is None
    with openai.client() as client:
        for view in views.VIEWS:
            views.draw(client, out, 'shiba-inu', picture, view)
    plan = views.align(out, 'shiba-inu')
    assert plan and set(plan['views']) == set(views.VIEWS)
    boxes = {}
    for view in views.VIEWS:
        with Image.open(out / 'shiba-inu' / f'{view}.png') as image:
            assert image.size == (1024, 1024)
            boxes[view] = image.getchannel('A').getbbox()
    # One line under every figure's paws, and one height for the two the same way round.
    assert len({box[3] for box in boxes.values()}) == 1
    assert abs((boxes['front'][3] - boxes['front'][1]) - (boxes['back'][3] - boxes['back'][1])) <= 12
    assert all(box[2] - box[0] <= 1024 * 0.92 + 1 for box in boxes.values())
    # Aligned once: the same plan the next time.
    assert views.align(out, 'shiba-inu') == plan


def test_a_redraw_keeps_the_view_it_replaces_and_counts_both(tmp_path, picture):
    openai, out = OpenAI(), tmp_path / 'out'
    with openai.client() as client:
        for view in views.VIEWS:
            views.draw(client, out, 'shiba-inu', picture, view)
        views.align(out, 'shiba-inu')
        folder = out / 'shiba-inu'
        views.archive(folder, 'left')
        assert (folder / 'left-1.json').is_file() and (folder / 'left-1-raw.png').is_file()
        assert not (folder / 'left.json').exists() and not (folder / 'front.png').exists()
        views.draw(client, out, 'shiba-inu', picture, 'left', note='the badge is on its left side')
    assert len(openai.posts) == 5
    assert b'Correction requested for this view: the badge is on its left side' in openai.posts[-1].content
    summary = views.spent(out, ['shiba-inu'])
    assert summary['images'] == 5 and summary['uncertain'] == [] and summary['suspect'] == []
    assert summary['tokens'] == {'text': 2000, 'image': 4000, 'output': 20800}
    assert summary['usd'] == round((2000 * 5 + 4000 * 8 + 20800 * 30) / 1_000_000, 2)


def test_a_redraw_that_draws_nothing_puts_the_view_back_and_keeps_its_own_receipt(tmp_path, picture):
    openai, out = OpenAI(), tmp_path / 'out'
    folder = out / 'shiba-inu'

    def cut(request):
        raise httpx.ReadError('the connection was aborted')

    with openai.client() as client:
        for view in views.VIEWS:
            views.draw(client, out, 'shiba-inu', picture, view)
        before = views.digest(folder / 'right-raw.png')
        openai.answer = cut
        kept = views.archive(folder, 'right')
        with pytest.raises(httpx.ReadError):
            views.draw(client, out, 'shiba-inu', picture, 'right', note='the bag is on its left side')
        # The request left and no answer came: it may have been drawn. How it broke is written down.
        task = receipt(folder / 'right.json')
        assert task['status'] == 'uncertain' and task['error'] == 'ReadError'
        assert views.restore(folder, 'right', kept)
    # The view it had is the view it has, and the request that may have been drawn is still named.
    assert views.digest(folder / 'right-raw.png') == before and receipt(folder / 'right.json')['status'] == 'done'
    summary = views.spent(out, ['shiba-inu'])
    assert summary['images'] == 4 and summary['uncertain'] == ['shiba-inu/right-2']
    assert views.align(out, 'shiba-inu')
    # Nothing is put back over a view that is there, or where none was kept.
    assert not views.restore(folder, 'right', kept) and not views.restore(folder, 'left', 7)


def test_the_sheet_shows_every_picture_beside_its_views(tmp_path, picture):
    openai, out = OpenAI(), tmp_path / 'out'
    with openai.client() as client:
        for view in views.VIEWS:
            views.draw(client, out, 'shiba-inu', picture, view)
    views.align(out, 'shiba-inu')
    path = views.sheet(out, {'shiba-inu': picture}, tmp_path / 'sheet.png', tile=100)
    with Image.open(path) as board:
        assert board.size == (500, 122)
        # Something is drawn in each of the five tiles.
        for column in range(5):
            tile = board.crop((column * 100, 22, column * 100 + 100, 122))
            assert len(tile.getcolors(maxcolors=100000)) > 1


def test_the_faces_sheet_enlarges_the_front_head_and_the_front_of_the_head_in_each_profile(tmp_path):
    folder = tmp_path / 'out' / 'shiba-inu'
    folder.mkdir(parents=True)
    red, blue, green, black, white = (220, 40, 40), (40, 40, 220), (40, 160, 60), (0, 0, 0), (255, 255, 255)

    def view(name: str, left: tuple, right: tuple, legs: tuple | None = None) -> None:
        image = Image.new('RGBA', (256, 256), (0, 0, 0, 0))
        image.paste((*left, 255), (48, 48, 128, 208))
        image.paste((*right, 255), (128, 48, 208, 208))
        if legs:
            image.paste((*legs, 255), (48, 168, 208, 208))
        image.save(folder / f'{name}-raw.png')

    view('front', green, green, legs=black)
    # The nose points image-left in the left view and image-right in the right view: red is the front of the head.
    view('left', red, blue)
    view('right', blue, red)
    path = views.faces(tmp_path / 'out', ['shiba-inu', 'not-drawn'], tmp_path / 'faces.png', tile=100)
    with Image.open(path) as board:
        assert board.size == (600, 122)
        colours = [{colour for _, colour in board.crop((column * 100, 22, column * 100 + 100, 122)).getcolors(maxcolors=100000)}
                   for column in range(6)]
    # The head without the legs, the half of each profile toward the nose, and nothing for a pet that is not drawn.
    assert green in colours[0] and black not in colours[0]
    assert red in colours[1] and blue not in colours[1]
    assert red in colours[2] and blue not in colours[2]
    assert colours[3:] == [{white}] * 3


def test_a_sheet_of_views_answered_for_one_view_is_named_and_not_aligned(tmp_path, picture):
    """Given the earlier views as references, the model now and then answers with all of them on one sheet: an opaque
    image whose figures reach its edges. It was paid for and is kept, named as one to redraw."""
    openai, out = OpenAI(), tmp_path / 'out'
    sheet_of_four = io.BytesIO()
    Image.new('RGBA', (256, 256), (250, 250, 250, 255)).save(sheet_of_four, format='PNG')

    def answer(request):
        if len(openai.posts) == 4:
            return httpx.Response(200, json={'data': [{'b64_json': base64.b64encode(sheet_of_four.getvalue()).decode()}]})
        return openai.drawn(request)

    openai.answer = answer
    with openai.client() as client:
        for view in views.VIEWS:
            views.draw(client, out, 'shiba-inu', picture, view)
    assert 'reaches the edge' in receipt(out / 'shiba-inu' / 'right.json')['suspect']
    assert 'suspect' not in receipt(out / 'shiba-inu' / 'left.json')
    assert views.align(out, 'shiba-inu') is None
    assert views.spent(out, ['shiba-inu'])['suspect'] == ['shiba-inu/right: ' + receipt(out / 'shiba-inu' / 'right.json')['suspect']]
    assert views.suspect(figure(100, 150)) is None
    assert views.suspect(figure(0, 0)) == 'nothing is drawn'
