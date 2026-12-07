"""The receipts and prompts of scripts/pets/designs.py: a cat or a bird is described as one of the plush family, its
picture is paid for once, and what `views.py` needs to know of it is written beside the pictures.

Nothing here reaches OpenAI: the client answers from a mock transport. Run it from the repo root:

    uv run pytest scripts/pets/test_designs.py
"""

from __future__ import annotations

import json
from pathlib import Path

import httpx
import pytest

import designs
import views
from test_views import OpenAI, figure, receipt


@pytest.fixture
def out(tmp_path: Path) -> Path:
    """An out folder holding the plush dog whose front view shows the family's style."""
    folder = tmp_path / 'out'
    (folder / designs.STYLE_OF).mkdir(parents=True)
    (folder / designs.STYLE_OF / 'front.png').write_bytes(figure(120, 160))
    return folder


def test_the_roster_is_cats_and_birds_with_file_names_korean_names_and_looks():
    kinds = {pet['species'] for pet in designs.ROSTER.values()}
    assert kinds == {'cat', 'bird'}
    names = [pet['name'] for pet in designs.ROSTER.values()]
    assert len(set(names)) == len(names)
    for name, pet in designs.ROSTER.items():
        assert name == name.lower() and ' ' not in name and pet['look'].startswith('It is ')
    # A bird's entry tells views.py its body; a cat is a quadruped like the dogs.
    assert designs.design_of('sparrow') == {'worn': '', 'held': '', 'body': 'bird'}
    assert designs.design_of('cheese-tabby') == {'worn': 'a red collar with one small gold bell at the front', 'held': ''}


def test_a_cat_is_asked_for_as_a_cat_of_the_family_with_one_mouth_and_no_hood():
    prompt = designs.prompt_of('cheese-tabby')
    assert prompt.startswith('Image 1 is a STYLE REFERENCE ONLY')
    assert 'Do NOT copy the reference character itself' in prompt
    assert 'a real cat, not a costume' in prompt and 'It wears no hood' in prompt
    assert 'one small "w"-shaped mouth' in prompt and 'No whiskers' in prompt
    assert 'It wears a red collar with one small gold bell at the front.' in prompt
    assert 'ONE character only' in prompt and 'Both eyes are open' in prompt
    assert 'Correction requested: the tail is longer' in designs.prompt_of('cheese-tabby', 'the tail is longer')


def test_a_bird_is_asked_for_with_a_beak_for_a_mouth_and_its_wings_held_off_its_body():
    prompt = designs.prompt_of('sparrow')
    assert 'a real bird, not a costume' in prompt
    assert 'one small short closed beak; no mouth line is drawn' in prompt
    assert 'held a little away from the body with a clear gap' in prompt
    assert 'It stands upright on its two feet.' in prompt and 'It wears nothing.' in prompt
    assert 'KITTEN' not in prompt


def test_a_picture_is_drawn_once_from_the_style_view_and_named_in_the_design_list(out, tmp_path):
    refs = tmp_path / 'refs'
    refs.mkdir()
    views.write(refs / 'designs.json', {'shiba-inu': {'worn': 'a green scarf', 'held': ''}})
    openai = OpenAI()
    with openai.client() as client:
        picture = designs.draw(client, out, refs, 'sparrow')
        again = designs.draw(client, out, refs, 'sparrow')
    assert picture == again == refs / 'sparrow.png' and picture.is_file()
    assert len(openai.posts) == 1
    sent = openai.posts[0].content
    assert b'name="image[]"; filename="style.png"' in sent and b'a real bird, not a costume' in sent
    assert b'name="background"\r\n\r\nopaque' in sent
    task = receipt(out / 'sparrow' / 'design.json')
    assert (task['status'], task['design'], task['image_sha256']) == ('done', 'bird', views.digest(picture))
    # The list keeps the dogs' entries and gains the bird's.
    assert json.loads((refs / 'designs.json').read_text(encoding='utf-8')) == {
        'shiba-inu': {'worn': 'a green scarf', 'held': ''}, 'sparrow': {'worn': '', 'held': '', 'body': 'bird'}}
    assert designs.spent(out, ['sparrow', 'cheese-tabby']) == {
        'images': 1, 'tokens': {'text': 400, 'image': 800, 'output': 4160}, 'usd': 0.13, 'uncertain': []}


def test_a_request_that_may_have_been_drawn_is_never_sent_again_by_itself(out, tmp_path):
    refs = tmp_path / 'refs'
    openai = OpenAI()

    def broken(request: httpx.Request) -> httpx.Response:
        raise httpx.ReadError('reset', request=request)

    openai.answer = broken
    with openai.client() as client:
        with pytest.raises(httpx.ReadError):
            designs.draw(client, out, refs, 'calico')
        assert receipt(out / 'calico' / 'design.json')['status'] == 'uncertain'
        with pytest.raises(RuntimeError, match='may have been drawn'):
            designs.draw(client, out, refs, 'calico')
    assert len(openai.posts) == 1
    assert designs.spent(out, ['calico'])['uncertain'] == ['calico/design']


def test_a_refused_request_is_not_charged_and_a_redraw_keeps_what_it_replaces(out, tmp_path):
    refs = tmp_path / 'refs'
    openai = OpenAI()
    openai.answer = lambda request: httpx.Response(400, json={'error': {'message': 'not allowed'}})
    with openai.client() as client:
        with pytest.raises(RuntimeError, match='refused'):
            designs.draw(client, out, refs, 'tuxedo')
        assert receipt(out / 'tuxedo' / 'design.json')['status'] == 'refused'
        openai.answer = openai.drawn
        first = designs.draw(client, out, refs, 'tuxedo').read_bytes()
        assert len(openai.posts) == 2
        # Drawn again on purpose: the first picture and its receipt are kept under a number.
        assert designs.archive(out, refs, 'tuxedo') == 1
        designs.draw(client, out, refs, 'tuxedo', 'its bow tie is red')
    assert len(openai.posts) == 3
    assert (out / 'tuxedo' / 'design-1.png').read_bytes() == first
    assert receipt(out / 'tuxedo' / 'design-1.json')['status'] == 'done'
    assert 'Correction requested: its bow tie is red' in receipt(out / 'tuxedo' / 'design.json')['prompt']
    assert designs.spent(out, ['tuxedo'])['images'] == 2


def test_the_style_view_must_be_there(tmp_path):
    openai = OpenAI()
    with openai.client() as client, pytest.raises(RuntimeError, match='style reference is missing'):
        designs.draw(client, tmp_path / 'out', tmp_path / 'refs', 'sparrow')
    assert openai.posts == []
