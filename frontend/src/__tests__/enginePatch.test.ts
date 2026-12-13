import { readFileSync } from 'node:fs';
import { dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

import { describe, expect, it } from 'vitest';

const frontend = resolve(dirname(fileURLToPath(import.meta.url)), '../..');
const read = (path: string) => readFileSync(resolve(frontend, path), 'utf8');
const engine = read('vendor/island/state.js');

describe('섬 런타임', () => {
  it('패치한 데이터 모듈과 Thousand 엔진을 쓰고 외부 장면 렌더러는 포함하지 않는다', () => {
    const { dependencies } = JSON.parse(read('package.json'));
    expect(dependencies.thousand).toMatch(/^file:vendor\/thousand-/);
    expect(Object.keys(dependencies).filter(key => /^(three|@react-three\/|gaesup-world)/.test(key))).toEqual([]);
    expect(engine).toContain('1.7.0-mogaesup.2');
    expect(engine).not.toMatch(/from ['"](?:three|@react-three|gaesup-world)/);
    expect(engine).toContain('../../src/grain/scene');
    expect(engine).toContain('../../src/grain/host');
  });

  it('로컬 데이터 모듈에 패치가 더한 아바타 회전과 색상 옵션이 있다', () => {
    const config = read('vendor/island/state.d.ts');
    for (const option of ['visualRotationRef', 'tintCharacter', 'materialPolicy']) {
      expect(config).toContain(option);
      expect(engine + read('src/grain/runtime.tsx')).toContain(option);
    }
  });
});
