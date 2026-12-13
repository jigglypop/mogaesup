/// <reference types="vitest/config" />
import { createHash } from 'node:crypto';
import { readdirSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';

import react from '@vitejs/plugin-react';
import MagicString from 'magic-string';
import { defineConfig } from 'vite';

import { gaesupAssets } from './vite/gaesupAssets.ts';
import { studioScope } from './vite/studio.ts';
import { partitionIsland, islandSeams } from './vite/islandSeams.ts';
import { islandRefit } from './vite/islandRefit.ts';
import { islandResize } from './vite/resize.ts';
import { unloadedWasm } from './vite/unloadedWasm.ts';

/** The Rust server (`server/`), which also upgrades `/api/rooms/*` to WebSocket. */
const SERVER = process.env['SERVER_URL'] ?? 'http://127.0.0.1:8080';

/**
 * A hash of the 섬's code (src/saju, its tests aside): the builds a browser keeps between visits are kept under it
 * (saju/scene/shelf), and new code builds afresh.
 */
function sajuCode(): string {
  const hash = createHash('sha256');
  const walk = (dir: string) => {
    for (const entry of readdirSync(dir, { withFileTypes: true }).sort((a, b) => a.name.localeCompare(b.name))) {
      if (entry.name === '__tests__') continue;
      const path = join(dir, entry.name);
      if (entry.isDirectory()) walk(path);
      else if (/\.tsx?$/.test(entry.name)) hash.update(entry.name).update(readFileSync(path, 'utf8').replace(/\r\n/g, '\n'));
    }
  };
  walk(fileURLToPath(new URL('./src/saju', import.meta.url)));
  return hash.digest('hex').slice(0, 16);
}

export default defineConfig(({ mode }) => ({
  optimizeDeps:{exclude:['thousand']},
  plugins: [react(), gaesupAssets(), unloadedWasm(), islandResize(), {
    name:'thousand-fixed-water-clock',
    enforce:'pre',
    transform(source,id) {
      if (id.replaceAll('\\','/').endsWith('/thousand/dist/shared-gltfLoader.js')) {
        const edit = new MagicString(source);
        partitionIsland(source,edit);
        islandRefit(source,edit);
        return {code:edit.toString(),map:edit.generateMap({hires:true,source:id,includeContent:true})};
      }
      if(!id.replaceAll('\\','/').endsWith('/thousand/dist/shared-world.js'))return;
      // SDK 0.1.0 fills WorldUniform lane 3 with elapsed milliseconds. Only this
      // island overrides the optical clock. Keep the vendor package immutable.
      const line='N[2] = this.frameIndex, N[3] = i;';
      if(source.split(line).length!==2) this.error('Review Thousand WorldUniform layout');
      const edit = new MagicString(source);
        const offset = source.indexOf(line);
        edit.overwrite(offset, offset + line.length, 'N[2] = this.frameIndex, N[3] = this.islandWaterClock?.() ?? i;');
        // Forward the actual submerged and reflected TLAS hits in the
        // water-only lanes of the existing world auxiliary buffer. The
        // optical pass can now shade them without sampling old sea colours.
        const refine = (from:string,to:string) => {
          const at=source.indexOf(from);
          if(at<0||source.indexOf(from,at+1)!==-1)this.error('Review Thousand optical source '+from);
          edit.overwrite(at,at+from.length,to);
        };
        islandSeams(source,edit,refine);
        refine('mirror: vec3<u32>, sea: SeaSurface,','mirror: vec3<u32>, sea: SeaSurface, pixel: u32,');
        refine('mirror, sample_sea(rd, wpos, t_ocean));','mirror, sample_sea(rd, wpos, t_ocean), 0xffffffffu);');
        refine('vec3<u32>(aux.yzw), load_sea(pix, g, rd));','vec3<u32>(aux.yzw), load_sea(pix, g, rd), pix);');
        refine('var bank_column = 65535u;','var bank_column = 65535u; var substrate=vec3<u32>(0u); var kind=255u;');
        refine('lighting = ((lighting * trans_sun) >> vec3<u32>(12u)) + vec3<u32>(170u, 360u, 435u);',
           'substrate=(alb * (lighting+vec3<u32>(420u,485u,520u))) >> vec3<u32>(12u); kind=select(secondary.mat_id,0u,on_sand); lighting = ((lighting * trans_sun) >> vec3<u32>(12u)) + vec3<u32>(170u, 360u, 435u);');
        refine('if ((WU.opt_flags & 1u) != 0u && depth < 5600 && WU.sun_dy > 200) {',
               'if (!mapped && (WU.opt_flags & 1u) != 0u && depth < 5600 && WU.sun_dy > 200) {');
        refine('let ripple = (sin_lut_q12(phase) * i32(shunt_band_limit_q12(635u, fp))) >> 17;',
               'let ripple = (sin_lut_q12(phase) * i32(shunt_band_limit_q12(635u, fp))) >> 20;');
        refine('let aer = ((sun_col * nl) >> vec3<u32>(12u)) + vec3<u32>(300u, 400u, 510u);',[
          'if (mapped && pixel!=0xffffffffu) {',
          'let a=min(substrate,vec3<u32>(65535u));let b=min(reflection,vec3<u32>(65535u));',
          'WORLD_AUX[pixel]=vec4<i32>(i32(a.x|(a.y<<16u)),i32(a.z|(b.x<<16u)),i32(b.y|(b.z<<16u)),i32(min(water_column,65535u)|(kind<<16u)|0x35000000u));',
          '}',
          'let aer = ((sun_col * nl) >> vec3<u32>(12u)) + vec3<u32>(300u, 400u, 510u);',
        ].join(' '));
        return { code: edit.toString(), map: edit.generateMap({ hires: true, source: id, includeContent: true }) };
    },
  }],
  css: { postcss: { plugins: [studioScope()] } },
  define: {
    'process.env.NODE_ENV': JSON.stringify(mode === 'production' ? 'production' : 'development'),
    'process.env.VITE_ENABLE_BRIDGE_LOGS': JSON.stringify(''),
    __SAJU_SCENE__: JSON.stringify(sajuCode()),
  },
  server: {
    host: '127.0.0.1',
    port: 5180,
    strictPort: true,
    proxy: {
      // The server checks Origin on writes and room upgrades; the proxy keeps the browser's.
      '/api': { target: SERVER, ws: true },
      // Catalog models copied from the character server; CloudFront serves these from S3 in production.
      '/models': { target: SERVER },
    },
  },
  build: {
    // Maps stay beside the build for local debugging; the deploy leaves them out and the bundles do not point at them.
    sourcemap: 'hidden',
    rolldownOptions: {
      output: {
        strictExecutionOrder: true,
        // Libraries go in chunks of their own, split by which routes use them: left to the default, the ones the island
        // shares with the wardrobe and studio viewers were placed in the island's own chunk, and those pages loaded it
        // (and its stylesheet) as well.
        codeSplitting: { groups: [{ name: 'vendor', test: /[\\/]node_modules[\\/]/, entriesAware: true }] },
        // Those chunks are named after every route that shares them; their files need only the hash.
        chunkFileNames: (chunk) => (chunk.name.startsWith('vendor') ? 'assets/vendor-[hash].js' : 'assets/[name]-[hash].js'),
      },
    },
  },
  test: {
    environment: 'jsdom',
  },
}));
