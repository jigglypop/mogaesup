import { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { MaterialTuner } from './MaterialTuner';
import { Mat, material, Protection, resetMaterial, setMaterial } from './table';

describe('재질 조절', () => {
  let root: Root;
  let stage: HTMLDivElement;
  const find = <T extends HTMLElement>(selector: string) => {
    const node = stage.querySelector<T>(selector);
    if (!node) throw Error('Missing ' + selector);
    return node;
  };
  const toggle = () => find<HTMLButtonElement>('[data-testid="material-toggle"]').click();
  const change = (selector: string, value: string) => {
    const node = find<HTMLInputElement | HTMLSelectElement>(selector);
    const setter = Object.getOwnPropertyDescriptor(Object.getPrototypeOf(node), 'value')!.set!;
    setter.call(node, value);
    node.dispatchEvent(new Event(node instanceof HTMLSelectElement ? 'change' : 'input', { bubbles: true }));
  };
  const choose = (id: Mat) => change('select[aria-label="재질 선택"]', String(id));
  beforeEach(() => {
    stage = document.body.appendChild(document.createElement('div'));
    root = createRoot(stage);
    act(() => root.render(<MaterialTuner />));
    expect(stage.querySelector('input')).toBeNull();
    act(toggle);
  });
  afterEach(() => {
    act(() => root.unmount());
    stage.remove();
    for (let id = Mat.Air; id <= Mat.Accessory; id++) resetMaterial(id);
  });

  it('선택한 재질만 즉시 바꾸고 기본값도 한 재질만 복원한다', () => {
    const sea = material(Mat.Sea);
    expect(find<HTMLSelectElement>('select').value).toBe(String(Mat.Sea));
    act(() => change('[data-field="viscosity"]', '15000'));
    expect(material(Mat.Sea)).toEqual({ ...sea, viscosity: 15000 });
    act(() => choose(Mat.Sand));
    act(() => change('[aria-label="응집력 값"]', '5000'));
    expect(material(Mat.Sand).cohesion).toBe(5000);
    act(() => choose(Mat.Grass));
    act(() => change('[data-field="bend_stiffness"]', '400'));
    expect(material(Mat.Grass).bend_stiffness).toBe(400);
    act(() => choose(Mat.Sea));
    act(() => find<HTMLButtonElement>('.mg-material-presets button').click());
    expect(material(Mat.Sea)).toEqual(sea);
    expect(material(Mat.Sand).cohesion).toBe(5000);
    expect(material(Mat.Grass).bend_stiffness).toBe(400);
  });

  it('흡수색과 굴절률을 정수로 전달하고 본체 보호는 유지한다', () => {
    act(() => change('input[type=color]', '#06acbe'));
    act(() => change('[data-field=ior_q12]', '6000'));
    expect(material(Mat.Sea)).toMatchObject({ absorption_rgb: 0x06acbe, ior_q12: 6000 });
    act(() => setMaterial(Mat.Sea, { metallic: 201 }));
    expect(find<HTMLInputElement>('[data-field=metallic]').value).toBe('201');
    act(() => choose(Mat.Body));
    expect(find<HTMLInputElement>('[data-field=fracture_limit]').disabled).toBe(true);
    expect(find<HTMLInputElement>('input[type=checkbox]').disabled).toBe(true);
    expect(material(Mat.Body).flags & Protection.NO_FRACTURE).toBeTruthy();
    expect(material(Mat.Body).fracture_limit).toBe(65535);
  });

  it('휠을 사용해도 섬의 카메라가 움직이지 않고 Esc로 닫힌다', () => {
    const cameraZoom = vi.fn();
    stage.addEventListener('wheel', cameraZoom);
    find('[data-field=viscosity]').dispatchEvent(new WheelEvent('wheel', { bubbles: true, deltaY: 120 }));
    expect(cameraZoom).not.toHaveBeenCalled();
    act(() => { window.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape' })); });
    expect(stage.querySelector('input')).toBeNull();
  });
});
