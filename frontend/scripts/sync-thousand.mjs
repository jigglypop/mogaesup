import { execFileSync } from 'node:child_process';
import { lstatSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { resolve } from 'node:path';

const frontend = resolve(import.meta.dirname, '..');
const repo = resolve(frontend, '..');
const source = resolve(process.argv[2] || process.env.THOUSAND_ROOT || resolve(repo, '../CCE-Physics'));
const pkg = resolve(source, 'packages/thousand');
const vendor = resolve(frontend, 'vendor');
const load = path => JSON.parse(readFileSync(path, 'utf8'));
const meta = load(resolve(pkg, 'package.json'));
const spec = load(resolve(frontend, 'package.json')).dependencies.thousand;
if (meta.name !== 'thousand' || spec !== 'file:vendor/thousand-' + meta.version + '.tgz') {
  throw Error('Update frontend/package.json to the matching thousand version');
}
if (!process.env.npm_execpath) throw Error('Use npm run sync:thousand -- <path-to-engine>');
execFileSync(process.execPath, ['viewer/scripts/build_world.mjs'], { cwd: source, stdio: 'inherit' });
mkdirSync(vendor, { recursive: true });
const [packed] = JSON.parse(execFileSync(process.execPath, [
  process.env.npm_execpath, 'pack', '--ignore-scripts', '--json', '--pack-destination', vendor,
], { cwd: pkg, encoding: 'utf8' }));
if (packed.name !== meta.name || !packed.files.some(f => f.path === 'dist/thousand_hand_bg.wasm')) {
  throw Error('Incomplete thousand tarball');
}
const lockPath = resolve(repo, 'package-lock.json');
const lock = load(lockPath);
lock.packages.frontend.dependencies.thousand = spec;
const { version, license, peerDependencies, peerDependenciesMeta } = meta;
lock.packages['node_modules/thousand'] = {
  version, resolved: 'file:frontend/vendor/' + packed.filename,
  integrity: packed.integrity, license, peerDependencies, peerDependenciesMeta,
};
writeFileSync(lockPath, JSON.stringify(lock, null, 2) + '\n');
const dest = resolve(repo, 'node_modules/thousand');
mkdirSync(dest, { recursive: true });
if (lstatSync(dest).isSymbolicLink()) throw Error('Refusing to overwrite a linked thousand checkout');
execFileSync('tar', ['-xzf', resolve(vendor, packed.filename), '--strip-components=1', '-C', dest]);
console.log(packed.filename, packed.integrity);
