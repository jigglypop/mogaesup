// node --experimental-transform-types frontend/scripts/gltf2grain-gpu.mjs [path-to-webgpu/index.js] [asset.grain ...]
// Optional native Dawn validation. The shipping CLI and app do not depend on this test package.
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { pathToFileURL } from 'node:url';
import { dirname } from 'node:path';
import { GrainInstance, parseGrain, needsDictionary, Q20 } from '../src/grain/assets/index.ts';

const [native, ...files] = process.argv.slice(2);
const { create, globals } = await import(native ? pathToFileURL(native).href : 'webgpu');
Object.assign(globalThis, globals);
const gpu = create(process.platform === 'win32' ? ['backend=d3d12'] : []);
const adapter = await gpu.requestAdapter();
assert(adapter);
const device = await adapter.requestDevice();
let errors = 0;
device.addEventListener('uncapturederror', e => { console.error(e.error.message); errors++; });
const original = device.createShaderModule.bind(device);
const compilation = [];
device.createShaderModule = desc => {
  const module = original(desc);
  compilation.push(module.getCompilationInfo().then(info => {
    for (const msg of info.messages) {
      if (msg.type === 'error') errors++;
      console.error(msg.type, msg.message, 'line', msg.lineNum);
    }
  }));
  return module;
};
const samples = files.length ? files : ['frontend/public/gltf/pets/samoyed.grain', 'frontend/public/gltf/guardians/01.grain'];
const reports = [];
const timings = [[-1, 0], ['idle', 0], ['idle', 27], ['run', 13], ['jump', 18]];
const assets = await Promise.all(samples.map(async file => {
  const b = await readFile(file);
  const buffer=b.buffer.slice(b.byteOffset,b.byteOffset+b.byteLength);
  const side=needsDictionary(buffer)?await readFile(dirname(file)+'/_motion.gseam'):null;
  return parseGrain(buffer,side?.buffer.slice(side.byteOffset,side.byteOffset+side.byteLength));
}));
// An in-memory copy of the first model exercises every RGB565 shift,
// including cases absent from the white, textured actors. Never written.
const probe=assets[0].buffer.slice(0);
const probeWords=new Uint32Array(probe);
for(const p of assets[0].primitives)for(let i=0;i<p.vertexCount;i++) {
  const at=p.offset+2*i+1;
  const pattern=[0xf800,0x07e0,0x001f,0x0000,0xffff,0x5555,0xaaaa];
  probeWords[at]=(probeWords[at]&0xffff0000)|(pattern[i]??((i*31337)&65535));
}
const probeDict=needsDictionary(probe)?await readFile(dirname(samples[0])+'/_motion.gseam'):null;
assets.push(parseGrain(probe,probeDict?.buffer.slice(probeDict.byteOffset,probeDict.byteOffset+probeDict.byteLength)));
samples.push('in-memory RGB565 probe');
const size = assets.reduce((bytes,asset) => bytes + asset.primitives.reduce((sum,p) => sum + p.vertexCount * 48, 0), 0);
const idxBytes = assets.reduce((sum,a)=>sum+4*a.indexCount,0);
const dst = device.createBuffer({ size: size * timings.length + idxBytes, usage: 9 });
const checks = [];
let offset = 0;
for (const [index, file] of samples.entries()) {
  const asset = assets[index];
  {
    const format='q20';
    const rig = new GrainInstance(device, asset);
    await Promise.all(compilation);
    assert.equal(errors, 0);
    checks.push({ file, asset, offset, rig, format });
    for (const [clip, tick] of timings) {
      const enc = device.createCommandEncoder();
      const draws = rig.encode(enc, clip, tick);
      draws.forEach(({ vertex, first, count }, i) => {
        assert.equal(first, asset.primitives[i].first);
        assert.equal(count, asset.primitives[i].indices.length);
        enc.copyBufferToBuffer(vertex, 0, dst, offset, vertex.size);
        offset += vertex.size;
      });
      if (clip === 'jump') {
        enc.copyBufferToBuffer(draws[0].index,0,dst,offset,4*asset.indexCount);
        offset += 4 * asset.indexCount;
      }
      device.queue.submit([enc.finish()]);
    }
  }
}
await dst.mapAsync(1);
const data = dst.getMappedRange();
for (const { file, asset, offset: start, rig, format } of checks) {
    let tested = 0, normals=0;
    const rendered = new Int32Array(data);
    const words=new Uint32Array(asset.buffer);
    const raw=new Uint8Array(asset.buffer);
    offset = start / 4;
    for (const [clip, tick] of timings) {
      for (const [i, prim] of asset.primitives.entries()) {
        for (let j = 0; j < prim.vertexCount; ++j) {
          const point = asset.vertexQ20(i, j, clip, tick);
          for (let k = 0; k < 3; ++k) {
            const expected = point[k];
            const actual = rendered[offset + j * 12 + k];
            if (actual !== expected) throw Error([file, format, clip, tick, i, j, k, actual, expected].join(' '));
          }
          const v = offset + j * 12;
          const squared=rendered[v+3]**2+rendered[v+4]**2+rendered[v+5]**2;
          if (squared*100 > 211*Q20*Q20) throw Error('Invalid normal at '+j);
          if (squared*100 > 88*Q20*Q20) normals++;
          const c=words[prim.offset+2*j+1];
          const norm=(a,b)=>Math.floor((a*Q20+(b>>1))/b);
          assert.equal(rendered[v+8],norm((c>>>11)&31,31));
          assert.equal(rendered[v+9],norm((c>>>5)&63,63));
          assert.equal(rendered[v+10],norm(c&31,31));
          assert.equal(rendered[v+11],Q20);
          const u=prim.uv+3*j;
          const uv=prim.uv?(raw[u]|raw[u+1]<<8|raw[u+2]<<16):0;
          assert.equal(rendered[v+6],norm(uv&4095,4095));
          assert.equal(rendered[v+7],norm(uv>>>12,4095));
          tested++;
        }
        offset += prim.vertexCount * 12;
      }
    }
    const index = new Uint32Array(data,offset*4,asset.indexCount);
    for (const p of asset.primitives) assert.deepEqual(index.subarray(p.first,p.first+p.indexCount),p.indices);
    assert(normals * 5 > tested * 4, 'Unexpected number of degenerate normals');
    rig.dispose();
    assert.equal(errors, 0);
    reports.push({ file, format, frames: timings.length, vertices: tested, normals, indices:index.length });
}
dst.unmap();
dst.destroy();
device.destroy();
console.log(JSON.stringify({ gpu: adapter.info?.architecture, errors, reports }, null, 2));
