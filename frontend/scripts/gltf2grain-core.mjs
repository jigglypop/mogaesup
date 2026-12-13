// Portable GRN2 packing. The CLI and the isolated upload worker supply IO
// adapters. No host filesystem, network loader or CLI code is required here.
import { MathUtils } from '@gltf-transform/core';

const MAGIC = 0x324e5247, Q = 1 << 20, FPS = 60, HEADER = 32;
const PRIM = 24, NODE = 28, MATERIAL = 10, IMAGE = 4, CLIP = 6;
const id = [1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1];
const linear = [0, 4, 8, 1, 5, 9, 2, 6, 10];
const affine = [...linear, 12, 13, 14];
function guard(value, message) {
  if (!value) throw Error(message);
}
function q(v) {
  const n = Math.round(v * Q);
  guard(n >= -2147483648 && n < 2147483648, 'Q20 out of range: ' + v);
  return n;
}

// These functions are the executable counterparts of GrainPacking.lean.
// The conversion below uses the same functions as the Lean bridge tests.
export const packXYZ = (x,y,z) => (x | y << 11 | z << 22) >>> 0;
export const packRGB565 = (r,g,b) => (r << 11 | g << 5 | b) >>> 0;
export const packOptics = (rgb,mat,bone,flags) => (rgb | mat << 16 | bone << 22 | flags << 28) >>> 0;
export const quantGrid = (x,m,d) => d ? Math.floor((x*m + Math.floor(d/2)) / d) : 0;
const HZ = 7200;
const CHUNK = 96;
function pair(x, y) { return (x & 65535) | (y << 16); }
function put(out, n) {
  guard(Number.isSafeInteger(n) && n >= 0, 'Invalid unsigned seam integer');
  while (n >= 128) {
    out.push(n % 128 + 128);
    n = Math.floor(n / 128);
  }
  out.push(n);
}
const signed = (out, n) => put(out, n < 0 ? -2 * n - 1 : 2 * n);
function mul(a, b) {
  const m = new Array(16);
  for (let j = 0; j < 16; j += 4) for (let i = 0; i < 4; ++i) {
    m[j + i] = a[i] * b[j] + a[i + 4] * b[j + 1] + a[i + 8] * b[j + 2] + a[i + 12] * b[j + 3];
  }
  return m;
}
function rest(n) { return [...n.getTranslation(), ...n.getRotation(), ...n.getScale()]; }
const channelStart = { translation: 0, rotation: 3, scale: 7, weights: 10 };

// A source curve is represented by its initial value and the boundaries where
// the signed integer derivative changes. Adjacent equal slopes merge exactly.
// Each span D = h*q + r has 0 <= r < h, including decreasing components.
function channelData(c, initial) {
  const sampler = c.getSampler(), path = c.getTargetPath();
  const input = sampler.getInput(), output = sampler.getOutput();
  const cubic = sampler.getInterpolation() === 'CUBICSPLINE';
  const step = sampler.getInterpolation() === 'STEP';
  const width = path === 'weights' ? output.getCount() / (input.getCount() * (cubic ? 3 : 1)) : output.getElementSize();
  guard(width && Number.isSafeInteger(width) && width < 256 && input.getCount(), 'Invalid sampler');
  const read = i => path === 'weights'
    ? Array.from({ length: width }, (_, k) => output.getScalar(i * width + k))
    : output.getElement(i, []);
  const keys = [];
  for (let i = 0; i < input.getCount(); ++i) {
    const t = Math.round(input.getScalar(i) * HZ);
    const data = read(cubic ? i * 3 + 1 : i);
    let sign = 1;
    if (path === 'rotation' && keys.length && !cubic && data.reduce((v, x, j) => v + x * keys.at(-1).value[j], 0) < 0) sign = -1;
    const next = { t, value: data.map(v => q(sign * v)), source: data };
    if (cubic) {
      next.enter = read(i * 3);
      next.exit = read(i * 3 + 2);
    }
    if (keys.length && keys.at(-1).t === t) keys.pop();
    if (!cubic && keys.length >= 2) {
      const b = keys.at(-1), a = keys.at(-2);
      if (b.value.every((v, k) => step ? v === a.value[k]
        : (v - a.value[k]) * (t - b.t) === (next.value[k] - v) * (b.t - a.t))) keys.pop();
    }
    keys.push(next);
  }
  const last = keys.at(-1).t;
  if (!cubic && keys.length >= 2 && keys.at(-1).value.every((v,k) => v === keys.at(-2).value[k])) keys.pop();
  const offset = channelStart[path];
  guard(offset !== undefined, 'Unsupported target ' + path);
  const first = keys[0];
  if (keys.length === 1 && path !== 'weights' && first.value.every((v, k) => v === q(initial[offset + k]))) return { last, first };
  const data = [width, Number(step) | (Number(cubic) << 1)];
  put(data, first.t);
  for (const v of first.value) signed(data, v);
  for (let i = 1; i < keys.length; ++i) {
    const key = keys[i], prev = keys[i - 1], h = key.t - prev.t;
    guard(h > 0 && h < (1 << 25), 'Invalid transition length');
    put(data, h);
    let mask = 0;
    if (width <= 30) {
      for (let j = 0; j < width; ++j) if (key.value[j] !== prev.value[j]) mask |= 1 << j;
      put(data, mask);
    }
    for (let j = 0; j < width; ++j) {
      if (width <= 30 && !(mask & (1 << j))) continue;
      const d = key.value[j] - prev.value[j];
      const velocity = Math.floor(d / h), residual = d - velocity * h;
      signed(data, velocity);
      put(data, residual);
    }
    if (cubic) for (let j = 0; j < width; ++j) {
      signed(data, q(prev.exit[j] * h / HZ));
      signed(data, q(key.enter[j] * h / HZ));
    }
  }
  const bytes = Uint8Array.from(data);
  return { last, first, bytes, offset };
}

function animationData(root, nodes, index, initial) {
  const clips = [], tracks = [];
  let frames = 1;
  const idle = initial.map(v => v.slice());
  for (const a of root.listAnimations()) {
    const name = a.getName() || 'clip-' + clips.length;
    const start = tracks.length;
    let last = 0;
    for (const c of a.listChannels()) {
      const node = index.get(c.getTargetNode());
      const track = channelData(c, initial[node]);
      last = Math.max(last, track.last);
      const path = c.getTargetPath();
      if (name.toLowerCase() === 'idle' && path !== 'weights') {
        const offset = channelStart[path];
        for (const [j, v] of track.first.source.entries()) idle[node][offset + j] = v;
      }
      if (track.bytes) tracks.push({ node, target: track.offset, bytes: track.bytes });
    }
    const ticks = Math.max(1, Math.round(last * FPS / HZ));
    clips.push({ name, ticks, first: frames, start, count: tracks.length - start });
    frames += ticks + 1;
  }
  const parents = nodes.map(n => index.get(n.getParentNode()) ?? -1);
  const world = [];
  function visit(i) {
    if (world[i]) return world[i];
    const t = idle[i];
    const m = MathUtils.compose(t.slice(0, 3), t.slice(3, 7), t.slice(7, 10), []);
    return world[i] = parents[i] < 0 ? m : mul(visit(parents[i]), m);
  }
  return { clips, tracks, frames, parents, idle: nodes.map((_, i) => visit(i)) };
}

async function prepareTextures(root, hash, inspect) {
  const images = [], ids = new Map(), colors = new Map();
  const active = new Set();
  for (const mat of root.listMaterials()) {
    // Normals come exclusively from the deformed face topology.
    for (const tex of [mat.getBaseColorTexture(), mat.getEmissiveTexture(), mat.getMetallicRoughnessTexture(),
      mat.getOcclusionTexture()]) if (tex) active.add(tex);
  }
  const digest = new Map();
  for (const tex of active) {
    const data = tex.getImage(), mime = ['image/png', 'image/jpeg', 'image/webp'].indexOf(tex.getMimeType());
    guard(data?.length && mime >= 0, 'Missing or unsupported image');
    const key = await hash(data);
    if (digest.has(key)) { ids.set(tex, digest.get(key)); continue; }
    if (inspect && root.listMaterials().every(m => ![m.getEmissiveTexture(), m.getMetallicRoughnessTexture(), m.getOcclusionTexture()].includes(tex))) {
      const channels = await inspect(data);
      if (channels.every(ch => ch.min === ch.max)) {
        const constant = channels.map(({ min }, i) => {
          const v = min / 255;
          return i === 3 ? v : v < 0.04045 ? v / 12.92 : ((v + 0.055) / 1.055) ** 2.4;
        });
        colors.set(tex, constant);
        continue;
      }
    }
    digest.set(key, images.length);
    ids.set(tex, images.length);
    images.push({ data, mime });
  }
  return { images, ids, colors };
}

function packIndices(indices) {
  const stream = [], offsets = [];
  for (let i = 0; i < indices.length; i += CHUNK) {
    offsets.push(stream.length);
    let prev = 0;
    for (let j = i; j < Math.min(i + CHUNK, indices.length); ++j) {
      signed(stream, indices[j] - prev);
      prev = indices[j];
    }
  }
  return { stream: Uint8Array.from(stream), offsets };
}

// The six-bit physical preset is global. The primitive retains its local
// authored texture/colour slot independently. glTF extras override name hints.
const Mat = Object.freeze({Air:0,Sea:1,Sand:2,WetSand:3,Grass:4,Granite:5,Wood:6,Glass:7,Body:8,Accessory:9});
function preset(p, node, filename) {
  const material = p.getMaterial(), mesh = node.getMesh();
  for (const item of [p,material,node,mesh]) {
    const value = item?.getExtras()?.mat_id;
    if (value !== undefined) {
      guard(Number.isInteger(value) && value >= 0 && value < 64, 'Invalid global mat_id');
      return value;
    }
  }
  const slots = [material?.getName(), node.getName(), mesh.getName(), filename];
  if (slots.some(s => /(?:^|[-_ .])(accessory|bag|hat|glasses|cap|shoe[s]?|onepiece|top|bottom|blouson|hand|charm)(?:[-_ .]|$)/i.test(s))) return Mat.Accessory;
  if (node.getSkin()) return Mat.Body;
  for (const raw of slots) {
    if (!raw) continue;
    const s = raw.toLowerCase();
    if (/wet[-_ ]?sand/.test(s)) return Mat.WetSand;
    if (/sand/.test(s)) return Mat.Sand;
    if (/^(ocean|sea|water)$/.test(s)) return Mat.Sea;
    if (/bark|wood|stump|fallen[-_ ]?log|trunk/.test(s)) return Mat.Wood;
    if (/rock|granite|stone|statue|pebble|fountain|bird-bath|sundial|well|dirt/.test(s)) return Mat.Granite;
    if (/grass|leaf|leaves|crown|evergreen|moss|mint cloud|fruit|bush|fern|lily|mushroom|crop|plant|^flower-|nature-flower|hay-bale/.test(s)) return Mat.Grass;
    if (/window|glass|lamp|showcase/.test(s)) return Mat.Glass;
  }
  return Mat.Wood;
}

function packGeometry(primitive, node, skin, palette, base, idle, bounds, material, maps, matId) {
  guard(primitive.getMode() === 4, 'Expected triangle primitives');
  const attr = name => primitive.getAttribute(name);
  const p = attr('POSITION'), uv = attr('TEXCOORD_0'), color = attr('COLOR_0');
  const bone = attr('JOINTS_0'), weight = attr('WEIGHTS_0');
  guard(p && p.getCount(), 'Empty POSITION');
  guard(!skin || (bone && weight && !attr('JOINTS_1')), 'Expected four skin joints per vertex');
  const count = p.getCount();
  const source = primitive.getIndices();
  const indices = source ? Uint32Array.from(source.getArray()) : Uint32Array.from({ length: count }, (_, i) => i);
  guard(indices.length % 3 === 0 && indices.every(i => i < count), 'Invalid triangle index');
  const mat = primitive.getMaterial();
  const mapped = !!(uv && mat && [mat.getBaseColorTexture(), mat.getMetallicRoughnessTexture(),
    mat.getOcclusionTexture(), mat.getEmissiveTexture()].some(t => maps.ids.has(t)));
  const useUV = mapped ? new Uint8Array(count * 3) : null;
  const xyz = [], xy = [], joints = [], w = [];
  const min = [Infinity, Infinity, Infinity], max = [-Infinity, -Infinity, -Infinity];
  let signedUV = false;
  for (let i = 0; i < count; ++i) {
    p.getElement(i, xyz);
    for (let c = 0; c < 3; c++) {
      min[c] = Math.min(min[c], q(xyz[c])); max[c] = Math.max(max[c], q(xyz[c]));
    }
    if (mapped && !signedUV) {
      uv.getElement(i, xy); signedUV = xy[0] < 0 || xy[0] > 1 || xy[1] < 0 || xy[1] > 1;
    }
  }
  const span = max.map((v,i) => v - min[i]);
  const coord = (k, limit) => quantGrid(q(xyz[k]) - min[k],limit,span[k]);
  const data = new Uint32Array(count * 2);
  const blend = skin ? new Uint32Array(count) : undefined;
  let blended = 0;
  const matrices = palette.slice(base, base + (skin?.count ?? 1)).map(v =>
    v.bind ? mul(idle[v.node], v.bind) : idle[v.node]);
  for (let i = 0; i < count; ++i) {
    p.getElement(i, xyz);
    data[2 * i] = packXYZ(coord(0,2047),coord(1,2047),coord(2,1023));
    let flags = mapped ? 1 : 0;
    let dominant = node & 63;
    if (skin) {
      bone.getElement(i, joints); weight.getElement(i, w);
      guard(joints.every(k => k >= 0 && k < skin.count) && w.every(v => v >= 0), 'Invalid skin influence');
      const order = [0, 1, 2, 3].sort((a,b) => w[b] - w[a]);
      dominant = joints[order[0]];
      if (w[order[1]] > 0) {
        // Joint-seam coefficients are separate from the rigid vertex word.
        // The dominant joint takes the exact residual of 64 units.
        const coeff = order.slice(1).map((k,j) => Math.min(j === 2 ? 15 : 31, Math.round(w[k] * 64)));
        blend[i] = joints[order[1]] | joints[order[2]] << 6 | joints[order[3]] << 12 |
          coeff[0] << 18 | coeff[1] << 23 | coeff[2] << 28;
        ++blended;
        flags |= 2;
      }
    }
    const rgb = color ? color.getElement(i, []) : [1, 1, 1];
    const rgb565 = packRGB565(Math.round(rgb[0]*31), Math.round(rgb[1]*63), Math.round(rgb[2]*31));
    data[2 * i + 1] = packOptics(rgb565,matId,dominant,flags);
    if (useUV) {
      uv.getElement(i, xy);
      const encode = v => Math.round(signedUV ? (v - Math.floor(v)) * 4095 : v * 4095);
      const a = encode(xy[0]), b = encode(xy[1]);
      useUV[3*i] = a; useUV[3*i+1] = (a >> 8) | b << 4; useUV[3*i+2] = b >> 4;
    }
    for (let axis = 0; axis < 3; ++axis) {
      let value = 0;
      for (let k = 0; k < (skin ? 4 : 1); k++) {
        const m = matrices[skin ? joints[k] : 0];
        value += (skin ? w[k] : 1) * (m[axis] * xyz[0] + m[axis + 4] * xyz[1] + m[axis + 8] * xyz[2] + m[axis + 12]);
      }
      bounds.min[axis] = Math.min(bounds.min[axis], value);
      bounds.max[axis] = Math.max(bounds.max[axis], value);
    }
  }
  const morphs = primitive.listTargets().map(t => {
    const delta = t.getAttribute('POSITION');
    const out = [];
    if (delta) for (let i = 0; i < count; ++i) {
      const v = delta.getElement(i, []).map(q);
      if (v.some(Boolean)) out.push(i, ...v);
    }
    return Int32Array.from(out);
  });
  return { node, material, matId, indices, ...packIndices(indices), data, count,
    flags: Number(!!skin) | Number(mapped) << 1 | Number(!!blended) << 2,
    base, jointCount: skin?.count ?? 0, min, span, useUV, blend: blended ? blend : null, morphs };
}

export async function compile(doc, filename, { hash, channels }) {
  const root = doc.getRoot();
  const nodes = root.listNodes(), index = new Map(nodes.map((node, i) => [node, i]));
  const skins = new Map(), palette = [], slots = [], jointTable = [];
  for (const skin of root.listSkins()) {
    const binds = skin.getInverseBindMatrices();
    const joints = skin.listJoints();
    guard(joints.length && joints.length <= 64, 'Skin must have 1 to 64 joints');
    const base = palette.length;
    skins.set(skin, { base, count: joints.length, table: jointTable.length });
    joints.forEach((j, i) => {
      const node = index.get(j);
      slots[node] ??= palette.length;
      palette.push({ node, bind: binds?.getElement(i, []) ?? id });
      jointTable.push(node);
    });
  }
  const rigid = new Map();
  nodes.forEach((n, node) => {
    if (slots[node] == null || (n.getMesh() && !n.getSkin())) {
      rigid.set(node, palette.length);
      slots[node] ??= palette.length;
      palette.push({ node });
    }
  });
  const initial = nodes.map(rest);
  const { tracks, frames, clips, idle, parents } = animationData(root, nodes, index, initial);
  for (const track of tracks) track.key = await hash(track.bytes);
  const maps = await prepareTextures(root, hash, channels);
  const materials = [...root.listMaterials()];
  const bounds = { min: [Infinity, Infinity, Infinity], max: [-Infinity, -Infinity, -Infinity] };
  const primitives = [];
  const scene = root.getDefaultScene() ?? root.listScenes()[0];
  guard(scene, 'No default scene');
  scene.traverse(n => {
    const node = index.get(n), mesh = n.getMesh();
    if (!mesh) return;
    const skin = skins.get(n.getSkin());
    for (const p of mesh.listPrimitives()) {
      const mat = p.getMaterial();
      if (!mat && !materials.includes(null)) materials.push(null);
      guard(materials.length <= 64, 'Maximum of 64 material slots exceeded');
      const packed = packGeometry(p, node, skin, palette, skin?.base ?? rigid.get(node), idle, bounds,
        materials.indexOf(mat), maps, preset(p,n,filename));
      packed.morphWeights = n.getWeights().length ? n.getWeights() : mesh.getWeights();
      primitives.push({ ...packed, table: skin?.table ?? 0 });
    }
  });
  guard(primitives.length, 'No triangle geometry in scene');

  return { nodes, slots, palette, jointTable, initial, tracks, frames, clips, parents, maps, materials, primitives, bounds };
}

export function encode(model, dict) {
  const utf8 = new TextEncoder();
  const { nodes, slots, palette, jointTable, initial, tracks, frames, clips, parents, maps, materials, primitives, bounds } = model;
  const images = maps.images;
  const labels = new Map();
  let namesSize = 0;
  for (const label of [...nodes.map(n => n.getName()), ...clips.map(c => c.name)]) {
    if (labels.has(label)) continue;
    const bytes = utf8.encode(label);
    labels.set(label, { bytes, start: namesSize });
    namesSize += bytes.length;
  }
  let bytes = HEADER * 4;
  function alloc(size) {
    const ptr = bytes;
    bytes += Math.ceil(size / 4) * 4;
    guard(bytes <= 0x7ffffffc, 'File exceeds addressable size');
    return ptr;
  }
  const primOff = alloc(PRIM * 4 * primitives.length);
  const nodeOff = alloc(NODE * 4 * nodes.length);
  const matOff = alloc(MATERIAL * 4 * 64);
  const imageOff = alloc(IMAGE * 4 * images.length);
  const clipOff = alloc(CLIP * 4 * clips.length);
  const jointsOff = alloc(jointTable.length * 4);
  const nameOff = alloc(namesSize);
  const boundsOff = alloc(6 * 8);

  const slotOff = alloc(palette.length * 4);
  const tracksOff = alloc(tracks.length * 12);
  const curves = new Map();
  let external = false;
  for (const t of tracks) {
    if (curves.has(t.key)) continue;
    if (dict?.entries.has(t.key)) {
      external = true;
      curves.set(t.key, dict.entries.get(t.key).offset | 0x80000000);
    } else curves.set(t.key, alloc(t.bytes.length));
  }
  const geometry = primitives.map(p => ({
    v: alloc(p.data.byteLength), idx: alloc(p.stream.length), chunks: alloc(p.offsets.length * 4),
    uv: p.useUV ? alloc(p.useUV.byteLength + 4) : 0,
    blend: p.blend ? alloc(p.blend.byteLength) : 0,
    shapes: p.morphs.length ? alloc(p.morphs.length * 12) : 0,
    morphs: p.morphs.map(m => alloc(m.byteLength)),
  }));
  const encoded = images.map(image => ({ ...image, offset: alloc(image.data.length) }));
  const out = new Uint8Array(bytes);
  const words = new Int32Array(out.buffer);
  words.set([MAGIC, 2, bytes, FPS, primitives.length, primOff, nodes.length, nodeOff, materials.length, matOff,
    images.length, imageOff, clips.length, clipOff, palette.length, slotOff, frames, boundsOff, nameOff, namesSize,
    tracksOff, tracks.length, external ? dict.tag : 0, HZ, external ? dict.file.length : 0, 64, CHUNK]);
  const view = new DataView(out.buffer);
  if (model.anchors) {
    guard(model.anchors.length === 2, 'Expected halfWidth and back');
    words[27] = 1;
    model.anchors.forEach((s,i) => {
      const n = BigInt(s);
      guard(n === BigInt.asIntN(64,n), 'Q56 anchor out of range');
      view.setBigInt64(112 + 8*i, n, true);
    });
  }
  [...bounds.min, ...bounds.max].forEach((v, i) => {
    guard(Number.isFinite(v) && Math.abs(v) < 524288, 'Unexpected bounds');
    view.setBigInt64(boundsOff + i * 8, BigInt(Math.round(v * 2 ** 44)), true);
  });
  const name = label => {
    const record = labels.get(label);
    return [record.start + nameOff, record.bytes.length];
  };
  for (const record of labels.values()) out.set(record.bytes, nameOff + record.start);
  words.set(jointTable, jointsOff / 4);
  words.set(palette.map(p => p.node | (p.bind ? 0x80000000 : 0)), slotOff / 4);
  primitives.forEach((p, i) => {
    const g = geometry[i];
    words.set([g.idx, p.indices.length, g.v, p.count, p.material, p.node, p.flags, p.matId,
      p.base, p.jointCount, jointsOff + p.table * 4, p.stream.byteLength,
      ...p.min, ...p.span, g.uv, g.blend, g.chunks, g.shapes, p.morphs.length, 0], primOff / 4 + i * PRIM);
    words.set(p.data, g.v / 4);
    words.set(p.offsets, g.chunks / 4);
    out.set(p.stream, g.idx);
    if (p.useUV) out.set(p.useUV, g.uv);
    if (p.blend) words.set(p.blend, g.blend / 4);
    p.morphs.forEach((m,j) => {
      words.set([g.morphs[j], m.length / 4, q(p.morphWeights[j] ?? 0)], g.shapes / 4 + 3 * j);
      words.set(m, g.morphs[j] / 4);
    });
  });
  nodes.forEach((n, i) => {
    const record = palette[slots[i]];
    words.set([...name(n.getName()), parents[i], slots[i] | (record.bind ? 0x80000000 : 0),
      ...initial[i].map(q), 0, 0, ...affine.map(k => q((record.bind ?? id)[k]))], nodeOff / 4 + i * NODE);
  });
  const unorm = n => Math.round(Math.min(1, Math.max(0, n)) * 65535);
  const texture = x => maps.ids.get(x) ?? -1;
  materials.forEach((m, i) => {
    const flags = Number(m?.getDoubleSided() ?? false) | Number(m?.getAlphaMode() === 'BLEND') * 2;
    const strength = m?.getExtension('KHR_materials_emissive_strength')?.getEmissiveStrength() ?? 1;
    const color = maps.colors.get(m?.getBaseColorTexture());
    const base = (m?.getBaseColorFactor() ?? [1,1,1,1]).map((v,k) => unorm(v * (color?.[k] ?? 1)));
    const e = (m?.getEmissiveFactor() ?? [0,0,0]).map(unorm);
    words.set([pair(base[0],base[1]),pair(base[2],base[3]),pair(e[0],e[1]),pair(e[2],flags),q(strength),
      pair(unorm(m?.getRoughnessFactor() ?? 1), unorm(m?.getMetallicFactor() ?? 1)),
      pair(unorm(m?.getAlphaMode() === 'MASK' ? m.getAlphaCutoff() : 0),0),
      pair(texture(m?.getBaseColorTexture()), texture(m?.getEmissiveTexture())),
      pair(texture(m?.getMetallicRoughnessTexture()), texture(m?.getOcclusionTexture())),0], matOff / 4 + i * MATERIAL);
  });
  encoded.forEach(({ offset, data, mime }, i) => {
    words.set([offset, data.byteLength, mime], imageOff / 4 + i * IMAGE);
    out.set(data, offset);
  });
  clips.forEach((c, i) => words.set([...name(c.name), c.first, c.ticks, c.start, c.count], clipOff / 4 + i * CLIP));
  tracks.forEach((t, i) => {
    const address = curves.get(t.key);
    words.set([t.node | (t.target << 24), address, t.bytes.length], tracksOff / 4 + i * 3);
    if (address >= 0) out.set(t.bytes, address);
  });
  return out;
}
