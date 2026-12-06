import { AmbientLight, Box3, Color, DirectionalLight, PerspectiveCamera, Scene, SRGBColorSpace, Vector3, WebGLRenderer } from 'three';

import { DogRig, loadDogModel } from '../saju/scene/dogModel';

/** The side of a portrait, in pixels: what the server takes to draw a card from (saju_made's PICTURE_EDGE). */
export const PORTRAIT_EDGE = 1024;

/**
 * A guardian dog's portrait: its model (`01` … `20`) standing as it idles, seen a little from one side on plain paper,
 * as a square PNG `data:` URL. Drawn off the page with a renderer of its own, let go of once the picture is taken.
 */
export async function dogPortrait(id: string): Promise<string> {
  const model = await loadDogModel(id);
  const rig = model.clips ? new DogRig(model.scene, model.clips) : null;
  rig?.rest(0);
  const figure = rig ? rig.figure : model.scene.clone();
  const scene = new Scene();
  scene.background = new Color('#f4efe6');
  scene.add(figure, new AmbientLight('#ffffff', 1.5));
  const sun = new DirectionalLight('#fff4e0', 2.4);
  sun.position.set(2, 4, 3);
  scene.add(sun);
  figure.rotation.y = -0.45;
  figure.updateMatrixWorld(true);
  const box = new Box3().setFromObject(figure, true);
  const middle = box.getCenter(new Vector3());
  const size = box.getSize(new Vector3());
  const camera = new PerspectiveCamera(28, 1, 0.1, 50);
  const away = (Math.max(size.x, size.y, size.z) * 0.62) / Math.tan((camera.fov * Math.PI) / 360);
  camera.position.set(middle.x, middle.y + size.y * 0.12, middle.z + away);
  camera.lookAt(middle);
  const canvas = document.createElement('canvas');
  canvas.width = PORTRAIT_EDGE;
  canvas.height = PORTRAIT_EDGE;
  const renderer = new WebGLRenderer({ canvas, antialias: true, preserveDrawingBuffer: true });
  try {
    renderer.outputColorSpace = SRGBColorSpace;
    renderer.setSize(PORTRAIT_EDGE, PORTRAIT_EDGE, false);
    renderer.render(scene, camera);
    return canvas.toDataURL('image/png');
  } finally {
    rig?.dispose();
    renderer.dispose();
    renderer.forceContextLoss();
  }
}
