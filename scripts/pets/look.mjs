// Pictures of pet models to look at before they go to the app. For every <name>.glb in a folder, <out>/<name>.png:
// its face up close, its four sides and a three-quarter view standing, then its clips (four steps of the walk, a step
// of the run, sitting, lying, the top of the jump, barking, the two holds); and every face on one sheet,
// <out>/faces.png, where the mouths are counted.
//
//   node scripts/pets/look.mjs <folder of .glb> <out folder> [name ...]
//
// The models are the app's (frontend/public/gltf/pets, or what PETS_OUTPUT=<dir> made pets-normalize.mjs write to
// <dir>/public/gltf/pets): meshopt-compressed, standing on the origin, facing +Z. three.js draws them in headless
// Chrome (playwright) from files on this disk; no server runs and nothing leaves the machine.
import { existsSync, mkdirSync, readFileSync, readdirSync, writeFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import { dirname, extname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

const root = resolve(dirname(fileURLToPath(import.meta.url)), '../..');
const require = createRequire(join(root, 'package.json'));
const { chromium } = require('playwright');
// three's main file is build/three.cjs; its package.json is not exported.
const three = resolve(dirname(require.resolve('three')), '..');

const [folderArg, outArg, ...wanted] = process.argv.slice(2);
if (!folderArg || !outArg) throw new Error('usage: node scripts/pets/look.mjs <folder of .glb> <out folder> [name ...]');
const folder = resolve(folderArg);
const out = resolve(outArg);
const names = (wanted.length ? wanted : readdirSync(folder).filter((file) => file.endsWith('.glb')).map((file) => file.slice(0, -4))).sort();
const missing = names.filter((name) => !existsSync(join(folder, `${name}.glb`)));
if (missing.length || !names.length) throw new Error(`no model for: ${missing.join(', ') || '(none in the folder)'} in ${folder}`);

/** Square tile, px. Two rows of eight tiles a pet. */
const TILE = 420;
const TYPES = { '.js': 'text/javascript', '.glb': 'model/gltf-binary', '.html': 'text/html' };
const PAGE = `<!doctype html><meta charset="utf-8"><script type="importmap">
{"imports": {"three": "/three/build/three.module.js", "three/addons/": "/three/examples/jsm/"}}</script><body></body>`;

/** In the page: draws one model's row, and collects the faces. */
async function look(url, name, tile) {
  const THREE = await import('three');
  const { GLTFLoader } = await import('three/addons/loaders/GLTFLoader.js');
  const { MeshoptDecoder } = await import('three/addons/libs/meshopt_decoder.module.js');
  const gltf = await new GLTFLoader().setMeshoptDecoder(MeshoptDecoder).loadAsync(url);
  const scene = new THREE.Scene();
  scene.add(gltf.scene);
  scene.add(new THREE.HemisphereLight(0xffffff, 0xe8e0d4, 2.6));
  const sun = new THREE.DirectionalLight(0xffffff, 1.2);
  sun.position.set(0.5, 1, 2);
  scene.add(sun);
  const mixer = new THREE.AnimationMixer(gltf.scene);
  /** The model at `seconds` of `clip` (the share of the clip when `share` is given). */
  const pose = (clip, share = 0) => {
    mixer.stopAllAction();
    const found = gltf.animations.find((animation) => animation.name === clip);
    if (found) {
      mixer.clipAction(found).play();
      mixer.setTime(found.duration * share);
    }
    gltf.scene.updateMatrixWorld(true);
  };
  /** The box of the model as it is posed (a model without a skeleton, as Meshy makes it, as it is). */
  const measure = () => {
    const box = new THREE.Box3();
    gltf.scene.traverse((object) => {
      if (!object.isMesh) return;
      if (object.isSkinnedMesh) object.computeBoundingBox();
      else if (!object.geometry.boundingBox) object.geometry.computeBoundingBox();
      box.union((object.isSkinnedMesh ? object.boundingBox : object.geometry.boundingBox).clone().applyMatrix4(object.matrixWorld));
    });
    return box;
  };
  pose('idle');
  const standing = measure();
  const size = standing.getSize(new THREE.Vector3());
  const centre = standing.getCenter(new THREE.Vector3());
  const canvas = document.createElement('canvas');
  canvas.width = canvas.height = tile;
  const renderer = new THREE.WebGLRenderer({ canvas, antialias: true, preserveDrawingBuffer: true });
  renderer.setClearColor(0xf4f1ea, 1);
  renderer.outputColorSpace = THREE.SRGBColorSpace;
  const whole = Math.max(size.x, size.y, size.z) * 0.56;
  const sides = { front: [0, 0, 1], left: [1, 0, 0], back: [0, 0, -1], right: [-1, 0, 0], quarter: [0.62, 0.3, 0.72] };
  const whole_ = (label, clip, share, side) => ({ label, clip, share, from: sides[side], at: centre.toArray(), half: whole });
  const tiles = [
    // A face is about the middle of these dogs' height, whatever stands on the head.
    { label: 'face', clip: 'idle', from: sides.front, at: [centre.x, standing.min.y + size.y * 0.5, centre.z], half: size.y * 0.3 },
    ...['front', 'left', 'back', 'right', 'quarter'].map((side) => whole_(side, 'idle', 0, side)),
    whole_('sit_hold', 'sit_hold', 0, 'quarter'),
    whole_('lie_hold', 'lie_hold', 0, 'quarter'),
    ...[0, 0.25, 0.5, 0.75].map((share) => whole_(`walk ${share * 100}%`, 'walk', share, 'left')),
    whole_('run 25%', 'run', 0.25, 'left'),
    whole_('sit 50%', 'sit', 0.5, 'left'),
    whole_('lie 50%', 'lie', 0.5, 'left'),
    whole_('jump 45%', 'jump', 0.45, 'left'),
  ];
  const across = 8;
  const row = document.createElement('canvas');
  row.width = tile * across;
  row.height = (tile + 22) * Math.ceil(tiles.length / across);
  const pen = row.getContext('2d');
  pen.font = '13px sans-serif';
  let face;
  tiles.forEach(({ label, clip, share, from, at, half }, index) => {
    pose(clip, share);
    const camera = new THREE.OrthographicCamera(-half, half, half, -half, 0.01, 20);
    const eye = new THREE.Vector3(...from).normalize().multiplyScalar(5).add(new THREE.Vector3(...at));
    camera.position.copy(eye);
    camera.lookAt(...at);
    renderer.render(scene, camera);
    const [left, top] = [(index % across) * tile, Math.floor(index / across) * (tile + 22)];
    pen.fillStyle = '#1d1830';
    pen.fillRect(left, top, tile, 22);
    pen.drawImage(canvas, left, top + 22);
    pen.fillStyle = '#ffffff';
    pen.fillText(index ? label : `${name} · ${label}`, left + 6, top + 16);
    if (label === 'face') face = canvas.toDataURL('image/png');
  });
  renderer.dispose();
  return {
    row: row.toDataURL('image/png'),
    face,
    clips: gltf.animations.map((animation) => animation.name),
    size: size.toArray().map((value) => Number(value.toFixed(3))),
  };
}

/** In the page: the faces on one sheet, `across` a row. */
async function sheet(faces, tile, across) {
  const board = document.createElement('canvas');
  board.width = tile * Math.min(across, faces.length);
  board.height = (tile + 22) * Math.ceil(faces.length / across);
  const pen = board.getContext('2d');
  pen.fillStyle = '#ffffff';
  pen.fillRect(0, 0, board.width, board.height);
  pen.font = '13px sans-serif';
  for (const [index, { name, face }] of faces.entries()) {
    const image = new Image();
    image.src = face;
    await image.decode();
    const [left, top] = [(index % across) * tile, Math.floor(index / across) * (tile + 22)];
    pen.fillStyle = '#1d1830';
    pen.fillRect(left, top, tile, 22);
    pen.fillStyle = '#ffffff';
    pen.fillText(name, left + 6, top + 16);
    pen.drawImage(image, left, top + 22);
  }
  return board.toDataURL('image/png');
}

let browser;
try {
  browser = await chromium.launch({ channel: 'chrome', headless: true, args: ['--enable-gpu', '--use-angle=d3d11'] });
} catch {
  // No Chrome on this machine: the browser playwright installs (software WebGL).
  browser = await chromium.launch({ headless: true, args: ['--use-angle=swiftshader', '--enable-unsafe-swiftshader'] });
}
const page = await (await browser.newContext({ viewport: { width: 900, height: 700 } })).newPage();
const problems = [];
page.on('pageerror', (error) => problems.push(error.message));
await page.route('http://pets.look/**', (route) => {
  const path = decodeURIComponent(new URL(route.request().url()).pathname);
  if (path === '/') return route.fulfill({ contentType: 'text/html', body: PAGE });
  const file = path.startsWith('/three/') ? join(three, path.slice(7)) : path.startsWith('/models/') ? join(folder, path.slice(8)) : null;
  // Only files of three and of the folder asked for.
  if (!file || !(resolve(file).startsWith(three) || resolve(file).startsWith(folder)) || !existsSync(file)) return route.fulfill({ status: 404, body: '' });
  return route.fulfill({ contentType: TYPES[extname(file)] ?? 'application/octet-stream', body: readFileSync(file) });
});
await page.goto('http://pets.look/');
mkdirSync(out, { recursive: true });
const png = (data) => Buffer.from(data.split(',')[1], 'base64');
const faces = [];
for (const name of names) {
  const seen = await page.evaluate(([source, url, label, tile]) => new Function(`return (${source})`)()(url, label, tile), [look.toString(), `/models/${name}.glb`, name, TILE]);
  writeFileSync(join(out, `${name}.png`), png(seen.row));
  faces.push({ name, face: seen.face });
  console.log(`${name}: ${seen.size.join(' x ')} m, ${seen.clips.join(',')}`);
}
writeFileSync(join(out, 'faces.png'), png(await page.evaluate(([source, list, tile, across]) => new Function(`return (${source})`)()(list, tile, across), [sheet.toString(), faces, TILE, 6])));
await browser.close();
console.log(`${names.length} pets -> ${out}${problems.length ? `\nPROBLEMS: ${problems.join(' | ')}` : ''}`);
if (problems.length) process.exitCode = 1;
