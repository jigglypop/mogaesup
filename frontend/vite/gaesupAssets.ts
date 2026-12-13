import { createHash } from 'node:crypto';
import { readFileSync, createReadStream, existsSync, statSync } from 'node:fs';
import { cp } from 'node:fs/promises';
import { extname, join, normalize, relative, resolve, sep } from 'node:path';
import { fileURLToPath } from 'node:url';
import type { Plugin, ResolvedConfig } from 'vite';

const root = fileURLToPath(new URL('../../.data/gaesup-assets', import.meta.url));
const assets = ['gltf', 'wasm'];
const shipped = (path: string) =>
  !/\.gl(?:b|tf)$/i.test(path) && !/^gltf[\\/](?!man\.grain$)[^\\/]+\.grain$/.test(path);

// The vendor archive is a conversion input only. Never import or evaluate its JS.
export function gaesupAssets(): Plugin {
  let config: ResolvedConfig;
  return {
    name: 'island-grain-assets',
    config: () => ({ build: { copyPublicDir: false } }),
    configResolved(resolved) { config = resolved; },
    configureServer(server) {
      server.middlewares.use((request, response, next) => {
        let pathname: string;
        try { pathname = decodeURIComponent((request.url ?? '').split('?')[0] ?? ''); }
        catch { return next(); }
        if (!assets.some(dir => pathname.startsWith('/' + dir + '/')) || pathname.includes('\0')) return next();
        if (existsSync(join(config.publicDir, pathname))) return next();
        const file = normalize(join(root, pathname));
        if (!file.startsWith(resolve(root) + sep) || !shipped(relative(root, file)) ||
            !existsSync(file) || !statSync(file).isFile()) return next();
        response.setHeader('Content-Type', extname(file) === '.wasm' ? 'application/wasm' : 'application/octet-stream');
        createReadStream(file).pipe(response);
      });
    },
    async writeBundle() {
      const out = resolve(config.root, config.build.outDir);
      await cp(config.publicDir, out, { recursive: true, filter: path => !/\.gl(?:b|tf)$/i.test(path) });
      // The island only needs the original GLB material maps. Geometry
      // stays in the lab, including the tank. Verify the exact shipped bytes.
      const dir=join(config.root,'src/saju/scene/coast');
      const manifest=JSON.parse(readFileSync(join(dir,'integrity.json'),'utf8'));
      const maps=Object.entries(manifest.maps);
      if(maps.length!==24) throw new Error('Missing island textures');
      for (const [name,digest] of [...maps,['coast.js',manifest.bundle]]){
        const path=name==='coast.js'?join(dir,name):join(out,'assets/glb',name);
        if(createHash('sha256').update(readFileSync(path)).digest('hex')!==digest)throw new Error('Island material hash mismatch '+name);
      }
      for (const dir of assets) {
        await cp(join(root, dir), join(out, dir), { recursive: true, force: false, filter: p => shipped(relative(root, p)) });
      }
      await cp(join(root, 'LICENSE.txt'), join(out, 'gltf', 'LICENSE.txt'));
      for (const file of ['wasm/gaesup_core.wasm', 'wasm/gaesup_gi.wasm', 'gltf/man.grain','gltf/guardians/02.grain']) {
        if (!existsSync(join(out, file))) throw new Error('Missing converted asset ' + file + '. Run npm run grain:prepare.');
      }
    },
  };
}
