import { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { RewindControls, mode } from './controls';
import { Q, S } from './index';
import { timeWorld } from './island';

let root: Root;
let panel: HTMLDivElement;
function element<T extends HTMLElement = HTMLButtonElement>(name: string) {
  const node = panel.querySelector<T>('[data-testid="rewind-' + name + '"]');
  if (!node) throw Error('Missing control ' + name);
  return node;
}
function advance(count: number) {
  for (let i=0; i<count; i++) timeWorld.step();
  vi.advanceTimersByTime(40);
}
beforeEach(() => {
  vi.useFakeTimers();
  panel = document.createElement('div');
  document.body.appendChild(panel);
  root = createRoot(panel);
  act(()=>root.render(<RewindControls/>));
  act(()=>element('toggle').click());
});
afterEach(() => {
  act(()=>root.unmount());
  panel.remove();
  for (const id of timeWorld.entities.keys()) timeWorld.remove(id);
  vi.useRealTimers();
});

it('drags a selected prop backward and forward through a break, then branches at the pointer release pose', () => {
  const prop = timeWorld.add({id:'fence',kind:'static',x:0,y:0,z:0});
  act(()=>{ mode.pick(prop.id); advance(60); });
  expect(element('toggle').getAttribute('aria-pressed')).toBe('true');
  act(()=>{ element('morph').click(); advance(24); });
  expect(prop.state[S.DEFORM]).toBe(Q >> 1);
  act(()=>{ element('break').click(); advance(24); });
  expect(prop.destroyed).toBe(true);
  const slider = element<HTMLInputElement>('range');
  const slide = (v: number) => {
    const set = Object.getOwnPropertyDescriptor(HTMLInputElement.prototype,'value')!.set!;
    set.call(slider, String(v));
    slider.dispatchEvent(new Event('input',{bubbles:true}));
  };
  act(()=>slider.dispatchEvent(new Event('pointerdown',{bubbles:true})));
  act(()=>slide(20));
  expect(timeWorld.held).toBe(prop.id);
  expect(prop.state[S.DEFORM]).toBe(0);
  expect(prop.destroyed).toBe(false);
  act(()=>slide(84));
  expect(prop.state[S.DEFORM]).toBe(Q >> 1);
  expect(timeWorld.age).toBe(24);
  act(()=>slider.dispatchEvent(new Event('pointerup',{bubbles:true})));
  expect(timeWorld.held).toBeNull();
  advance(50);
  expect(prop.state[S.DEFORM]).toBe(Q >> 1);
  expect(prop.destroyed).toBe(false);
});

it('rewinds a wave by wheel without zooming its parent, then releases after the burst', () => {
  const water = timeWorld.add({id:'lake',kind:'fluid',x:0,y:0,z:0,rows:8,cols:8,cellSize:Q>>2});
  act(()=>{ mode.pick(water.id); advance(60); });
  const rest = water.state.slice();
  act(()=>{ element('impact').click(); advance(4); });
  expect(water.state).not.toEqual(rest);
  const wheel = new WheelEvent('wheel',{deltaY:80,cancelable:true,bubbles:true});
  const parentWheel = vi.fn();
  panel.addEventListener('wheel',parentWheel);
  act(()=>element('range').dispatchEvent(wheel));
  expect(parentWheel).not.toHaveBeenCalled();
  expect(wheel.defaultPrevented).toBe(true);
  expect(timeWorld.age).toBe(6);
  expect(water.state).toEqual(rest);
  act(()=>vi.advanceTimersByTime(300));
  expect(timeWorld.held).toBeNull();
  expect(water.state).toEqual(rest);
});

it('replays at the forward tick rate, then closes cleanly even during a wheel gesture', () => {
  const prop = timeWorld.add({id:'post',kind:'static',x:0,y:0,z:0});
  act(()=>{ mode.pick(prop.id); advance(15); });
  act(()=>{ element('morph').click(); advance(30); });
  const state = prop.state.slice();
  act(()=>element('play').click());
  expect(timeWorld.age).toBe(45);
  expect(prop.state[S.DEFORM]).toBe(0);
  act(()=>vi.advanceTimersByTime(200));
  expect(timeWorld.age).toBe(45);
  act(()=>advance(20));
  expect(timeWorld.age).toBe(25);
  expect(prop.state[S.DEFORM]).toBeGreaterThan(0);
  act(()=>advance(25));
  expect(timeWorld.held).toBeNull();
  expect(prop.state).toEqual(state);
  act(()=>{ mode.scrub(2); });
  expect(timeWorld.held).toBe(prop.id);
  act(()=>element('toggle').click());
  expect(mode.enabled).toBe(false);
  expect(timeWorld.selected).toBeNull();
  expect(timeWorld.held).toBeNull();
});
