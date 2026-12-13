import { expect, it } from 'vitest';
import { BufferGeometry, InstancedInterleavedBuffer, InterleavedBufferAttribute } from './scene';

it('clones strided attributes together while isolating each copy of the geometry', () => {
  const geometry = new BufferGeometry();
  const data = new InstancedInterleavedBuffer(new Float32Array([7, 1, 2, 3, 8, 4, 5, 6]), 4, 2);
  const position = new InterleavedBufferAttribute(data, 3, 1);
  const marker = new InterleavedBufferAttribute(data, 1, 0);
  geometry.setAttribute('position', position);
  geometry.setAttribute('marker', marker);
  const clone = geometry.clone();
  const p = clone.getAttribute('position') as InterleavedBufferAttribute;
  const m = clone.getAttribute('marker') as InterleavedBufferAttribute;
  expect(p.data).toBeInstanceOf(InstancedInterleavedBuffer);
  expect((p.data as InstancedInterleavedBuffer).meshPerAttribute).toBe(2);
  expect(p.data).toBe(m.data);
  expect(p.data).not.toBe(data);
  expect(p.array).toBe(p.data.array);
  expect(p.array).not.toBe(data.array);
  expect(p.count).toBe(2);
  expect([m.getX(1), p.getX(1), p.getY(1), p.getZ(1)]).toEqual([8, 4, 5, 6]);
  p.setXYZ(1, 10, 11, 12);
  expect(Array.from(m.array)).toEqual([7, 1, 2, 3, 8, 10, 11, 12]);
  expect(Array.from(data.array)).toEqual([7, 1, 2, 3, 8, 4, 5, 6]);
  expect(position.clone().getX(1)).toBe(4);
});
