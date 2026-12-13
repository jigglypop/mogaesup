import MagicString from 'magic-string';
import type { Plugin } from 'vite';

/**
 * SDK 0.1.0 sizes its swap chain only in init(). Expose three synchronous
 * hooks to our island host. Do not replace the vendor RAF, shaders, camera
 * controller or scene upload. Refuse a silent no-op after an SDK upgrade.
 */
export function patchIslandViewport(source: string, id: string) {
  const edit = new MagicString(source);
  function once(anchor: string) {
    const i = source.indexOf(anchor);
    if (i < 0 || source.lastIndexOf(anchor) !== i) {
      throw new Error('Review Thousand Eye viewport ABI at ' + anchor);
    }
    return i;
  }
  const initial = once('this.canvas.width = this.nativeW, this.canvas.height = this.nativeH;');
  const attach = once('if (this.customScene) this.commitCustomScene(this.customScene);');
  const frame = once('let l = this.updateCamera(Math.min(t * .001, .05), r);');
  once('this.hdrHistory = new ft(n, le, this.nativeW, this.nativeH,');
  if (!/this\.cameraPostBGs\.push\(n\.createBindGroup\(\{\s*layout: x,/.test(source)) {
    throw new Error('Review Thousand Eye camera post bind group layout');
  }
  edit.appendLeft(initial,'this.islandViewport?.initial(this), ');
  edit.appendLeft(attach,'this.islandViewport?.ready(ft, le, x);\n\t\t');
  edit.appendLeft(frame,'this.islandViewport?.frame(this);\n\t\t');
  return { code: edit.toString(), map: edit.generateMap({ hires:true, source:id, includeContent:true }) };
}

export function islandResize(): Plugin {
  return {
    name:'thousand-island-viewport',
    enforce:'pre',
    transform(source,id) {
      if (!id.replaceAll('\\','/').split('?')[0]!.endsWith('/thousand/dist/shared-world.js')) return;
      return patchIslandViewport(source,id);
    },
  };
}
