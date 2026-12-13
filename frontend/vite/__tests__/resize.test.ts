// @vitest-environment node
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { parseAst } from 'vite';
import { expect, it } from 'vitest';
import { patchIslandViewport } from '../resize';

it('hooks the installed SDK before sizing and before each submitted camera with no extra RAF',()=>{
  const path=fileURLToPath(new URL('../../../node_modules/thousand/dist/shared-world.js',import.meta.url));
  const source=readFileSync(path,'utf8');
  const {code}=patchIslandViewport(source,path);
  parseAst(code);
  expect(code.match(/islandViewport\?\.\w+/g)).toEqual(['islandViewport?.initial','islandViewport?.ready','islandViewport?.frame']);
  expect(code.indexOf('islandViewport?.initial')).toBeLessThan(code.indexOf('this.canvas.width = this.nativeW'));
  expect(code.indexOf('islandViewport?.frame')).toBeLessThan(code.indexOf('let l = this.updateCamera(Math.min(t * .001, .05), r);'));
  expect(code.match(/requestAnimationFrame\(/g)).toHaveLength(source.match(/requestAnimationFrame\(/g)!.length);
  expect(()=>patchIslandViewport(source.replace('this.hdrHistory = new ft(','this.hdrHistory = new replacement('),path))
    .toThrow('Review Thousand Eye viewport ABI');
});
