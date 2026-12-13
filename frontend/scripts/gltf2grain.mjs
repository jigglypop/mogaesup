#!/usr/bin/env node
// GRN2 stores quantized triangles, initial poses and integer seam derivatives.
// Motion is integrated at the requested phase, with no baked animation frames.
import { readFile, writeFile, readdir, stat, mkdir } from 'node:fs/promises';
import { join, resolve, dirname, basename } from 'node:path';
import { fileURLToPath } from 'node:url';
import sharp from 'sharp';
import { createHash } from 'node:crypto';
import { NodeIO } from '@gltf-transform/core';
import { ALL_EXTENSIONS } from '@gltf-transform/extensions';
import { MeshoptDecoder } from 'meshoptimizer';
import { compile, encode } from './gltf2grain-core.mjs';
export { packXYZ, packRGB565, packOptics, quantGrid } from './gltf2grain-core.mjs';

const DICT = 0x324d5347;
const hash = bytes => createHash('sha256').update(bytes).digest('hex');
const channels = async data => (await sharp(data).ensureAlpha().stats()).channels;
function guard(value, message) {
  if (!value) throw Error(message);
}
// Authored attachment offsets apply exclusively to byte-identical originals.
// Keep decimal strings on the host until signed i64 storage, without rounding.
const anchorMap = JSON.parse(await readFile(new URL('./guardian-anchors.json',import.meta.url),'utf8'));

function dictionary(models) {
  const counts = new Map();
  for (const { model } of models) {
    for (const t of new Map(model.tracks.map(t => [t.key,t])).values()) {
      const prior = counts.get(t.key);
      if (prior) prior.count++;
      else counts.set(t.key, { bytes: t.bytes, count: 1 });
    }
  }
  const entries = new Map();
  let size = 16;
  for (const [key, row] of counts) if (row.count > 1) {
    entries.set(key, { ...row, offset: size });
    size += row.bytes.byteLength;
  }
  if (!entries.size) return null;
  const file = new Uint8Array(size);
  for (const row of entries.values()) file.set(row.bytes, row.offset);
  const tag = parseInt(hash(file).slice(0,8),16) || 1;
  new Uint32Array(file.buffer,0,4).set([DICT,tag,size,entries.size]);
  return { entries, file, tag };
}

let io;
async function getIO() {
  await MeshoptDecoder.ready;
  return io ??= new NodeIO().registerExtensions(ALL_EXTENSIONS).registerDependencies({ 'meshopt.decoder': MeshoptDecoder });
}

async function open(source) {
  const reader = await getIO();
  const path = typeof source === 'string';
  const model = await compile(path ? await reader.read(source) : await reader.readBinary(source), path ? basename(source) : undefined, { hash, channels });
  if (!path || /\.glb$/i.test(source)) {
    const digest = hash(path ? await readFile(source) : source);
    model.anchors = anchorMap[digest];
  }
  return model;
}

export async function gltf2grain(source) { return encode(await open(source)); }

async function save(target, out) {
  await mkdir(dirname(target), { recursive: true });
  const old = await readFile(target).catch(error => {
    if (error.code !== 'ENOENT') throw error;
    return null;
  });
  if (!old?.equals(out)) await writeFile(target, out);
}

async function convertGroup(entries) {
  const compiled = [];
  for (const { source, target } of entries) {
    guard(/\.gl(?:b|tf)$/i.test(source) && /\.grain$/i.test(target), 'Expected .gltf or .glb input and .grain output');
    const begin = performance.now();
    try {
      compiled.push({ source, target, model: await open(source), ms: Math.round(performance.now() - begin) });
    } catch (e) { throw Error('Failed to convert ' + source, { cause: e }); }
  }
  const dict = dictionary(compiled);
  if (dict) await save(join(dirname(entries[0].target), '_motion.gseam'), dict.file);
  const results = [];
  for (const {source,target,model,ms} of compiled) {
    const out = encode(model, dict);
    await save(target, out);
    results.push({source, target, input: (await stat(source)).size, output: out.length, primitives:model.primitives.length,
      nodes:model.nodes.length, clips:model.clips.length, vertices:model.primitives.reduce((s,p)=>s+p.count,0),
      indices:model.primitives.reduce((s,p)=>s+p.indices.length,0), tracks:model.tracks.length, ms });
  }
  return { results, dictionary: dict?.file.length ?? 0, shared: dict?.entries.size ?? 0 };
}

export async function convertFile(source, target = source.replace(/\.gl(?:tf|b)$/i, '.grain')) {
  return (await convertGroup([{source,target}])).results[0];
}

async function cli(args) {
  if (!args.length || args.includes('--help')) {
    console.log('Usage: gltf2grain INPUT.glb|INPUT.gltf|DIRECTORY [OUTPUT.grain|OUTPUT_DIRECTORY] [--report path.json]');
    return;
  }
  const at = args.indexOf('--report');
  const report = at === -1 ? null : args.splice(at, 2)[1];
  guard(args.length === 1 || args.length === 2, 'Expected one source and optional target');
  const [src, dest] = args.map(p => resolve(p));
  const dir = (await stat(src)).isDirectory();
  const paths = dir ? (await readdir(src, { recursive: true })).filter(p => /\.gl(?:b|tf)$/i.test(p)).sort() : [basename(src)];
  const groups = new Map();
  for (const path of paths) {
    const source = dir ? join(src, path) : src;
    const target = dir ? join(dest ?? src, path.replace(/\.gl(?:b|tf)$/i, '.grain')) : dest ?? source.replace(/\.gl(?:b|tf)$/i, '.grain');
    const folder = dirname(target);
    if (!groups.has(folder)) groups.set(folder, []);
    groups.get(folder).push({source,target});
  }
  const results = [], dictionaries=[];
  for (const [folder, items] of groups) {
    const result = await convertGroup(items);
    results.push(...result.results);
    if (result.dictionary) dictionaries.push({folder,bytes:result.dictionary,tracks:result.shared});
  }
  const sums = {};
  for (const k of ['input','output','primitives','nodes','clips','tracks','vertices','indices','ms']) {
    sums[k] = results.reduce((sum, r) => sum + r[k], 0);
  }
  sums.dictionaries = dictionaries.reduce((sum,r)=>sum+r.bytes,0);
  sums.total = sums.output + sums.dictionaries;
  const summary = { files: results.length, ...sums };
  if (report) await writeFile(report, JSON.stringify({ summary, results, dictionaries }, null, 2));
  console.log(summary);
}

if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  cli(process.argv.slice(2)).catch(error => { console.error(error); process.exitCode = 1; });
}
