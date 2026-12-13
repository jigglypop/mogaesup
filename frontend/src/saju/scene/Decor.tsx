import { useEffect, useMemo, useState, type ReactNode } from 'react';

import { Box3, CanvasTexture, Color, CylinderGeometry, DoubleSide, Mesh, MeshStandardMaterial, PlaneGeometry, SRGBColorSpace, Vector3, type Material, type Object3D } from '../../grain/scene';
import { clone as cloneSkinned } from '../../grain/animation';
import { AnimationMixer, SkinnedMesh } from '../../grain/scene';
import { float, positionGeometry, sin, uv, vec3 } from '../../grain/shading';
import { MeshStandardNodeMaterial } from '../../grain/surface';

import type { DecorFlag, DecorGift, DecorItem, FlagDesign, Terrain, TerrainBlock, TerrainCell } from '../../api/types';
import type { PropRef } from '../decor';
import { elementPiece } from '../elementalDecor';
import { useGround } from './levels';
import { CompatGiftObject } from './CompatGiftObject';
import type { BoardPicture } from '../ui/PhotoBoardCard';
import { BOARD_SPOT, PhotoBoard } from './PhotoBoard';
import { ElementOrnament } from './ElementOrnament';
import { barrel, bench, boat, clothesline, fence, hanging, jar, jetty, jige, lantern, parasol, pot, sawhorse, steps, stoneWall, tableSet, well, woodpile } from './arch';
import { Builder, type Build } from './build';
import { isBreakableDecor } from './decorFracture';
import { Built } from './Built';
import { loadDecorModel } from './decorModel';
import { keptBuild } from './kept';
import { bamboo, birch, bush, conifer, flowerBed, pine, reeds, rock, steppingStones, tree, willow } from './plants';
import { wind } from './sprigs';
import { usePhotoAsset } from './works';

// What its owner has placed on a 섬 (see ../decor), standing on its lawn: flags on poles waving in the sea's wind, small
// things for the garden built as the island's own are, and the owner's character from the studio.

/** The colours a flag is dyed in, by the element of its 오행국. */
const DYES: Record<FlagDesign['element'], { cloth: string; ink: string }> = {
  wood: { cloth: '#2f8a57', ink: '#f4f1e4' },
  fire: { cloth: '#c8432f', ink: '#fff3e2' },
  earth: { cloth: '#c79a2c', ink: '#3b2a12' },
  metal: { cloth: '#e7e3da', ink: '#3a3d45' },
  water: { cloth: '#27508f', ink: '#eef3fb' },
};

const POLE = new CylinderGeometry(0.028, 0.034, 1.7, 10);
POLE.translate(0, 0.85, 0);
const CLOTH = new PlaneGeometry(0.78, 0.52, 12, 4);
CLOTH.translate(0.39, 0, 0);
const poleMaterial = new MeshStandardMaterial({ color: '#6b5440', roughness: 0.8 });

/** A flag's cloth: dyed, the star's name on it, waving out from its pole more the farther from it. */
function clothOf(star: string, element: FlagDesign['element'], tint?: string): MeshStandardNodeMaterial {
  const dye = DYES[element];
  const shade = new Color(tint ?? dye.cloth);
  const canvas = document.createElement('canvas');
  canvas.width = 256;
  canvas.height = 170;
  const context = canvas.getContext('2d');
  if (context) {
    context.fillStyle = tint ?? dye.cloth;
    context.fillRect(0, 0, canvas.width, canvas.height);
    context.strokeStyle = tint ? (shade.r * 0.213 + shade.g * 0.715 + shade.b * 0.072 > 0.36 ? '#281d2e' : '#fff7ef') : dye.ink;
    context.lineWidth = 6;
    context.strokeRect(12, 12, canvas.width - 24, canvas.height - 24);
    context.fillStyle = context.strokeStyle;
    context.font = '800 76px sans-serif';
    context.textAlign = 'center';
    context.textBaseline = 'middle';
    context.fillText(star, canvas.width / 2, canvas.height / 2 + 4);
  }
  const picture = new CanvasTexture(canvas);
  picture.colorSpace = SRGBColorSpace;
  const material = new MeshStandardNodeMaterial({ map: picture, roughness: 0.85, side: DoubleSide });
  const out = uv().x;
  const wave = sin(wind.mul(4.2).sub(out.mul(5.5))).mul(out).mul(0.09).add(sin(wind.mul(2.3).sub(out.mul(3.1))).mul(out).mul(0.04));
  material.positionNode = positionGeometry.add(vec3(float(0), wave.mul(0.35), wave));
  return material;
}

function FlagPole({ design: { star, element }, tint }: { design: FlagDesign; tint?: string }) {
  const cloth = useMemo(() => clothOf(star, element, tint), [star, element, tint]);
  useEffect(() => () => { cloth.map?.dispose(); cloth.dispose(); }, [cloth]);
  return (
    <group>
      <mesh geometry={POLE} material={poleMaterial} castShadow receiveShadow />
      <mesh geometry={CLOTH} material={cloth} position={[0.03, 1.42, 0]} castShadow />
    </group>
  );
}

/** A small thing for the garden, built as the island's own are (see build), about its middle. */
export function propBuild(ref: PropRef, tint?: string): Build {
  const b = new Builder(ref.length * 97 + ref.charCodeAt(0));
  b.trackPrimitives = isBreakableDecor(ref);
  switch (ref) {
    case 'lantern':
      lantern(b, [0, 0, 0], { kind: 'stone' });
      break;
    case 'bench':
      bench(b, [0, 0, 0]);
      break;
    case 'jar':
      jar(b, [-0.25, 0, 0], 1.1);
      jar(b, [0.3, 0, 0.1], 0.8);
      break;
    case 'pot':
      pot(b, [0, 0, 0], 1.2, ['#4f8a3c', '#62a04a', '#3f7a33'], ['#f2a5c0', '#ffd36e', '#f6f0e4']);
      break;
    case 'barrel':
      barrel(b, [0, 0, 0], 1.1);
      break;
    case 'woodpile':
      woodpile(b, [0, 0, 0]);
      break;
    case 'table':
      tableSet(b, [0, 0, 0], 2);
      break;
    case 'parasol':
      parasol(b, [0, 0, 0]);
      break;
    case 'well':
      well(b, [0, 0, 0], { cover: { kind: 'shingle', shingles: ['#6e5440', '#7d604a', '#634b39'] } });
      break;
    case 'bush':
      bush(b, [0, 0, 0], 0.55, ['#4f8a3c', '#62a04a', '#3f7a33', '#6fae54'], { colors: ['#f6c7d6', '#fff2f2'], count: 10 });
      break;
    case 'rock':
      rock(b, [0, 0, 0], 0.7, '#a59c8e', 0.65);
      break;
    case 'tree':
      tree(b, [0, 0, 0], { height: 3.2, spread: 2.4, bark: '#5a4034', leaves: ['#5f9a45', '#76ad52', '#4e8a3b', '#8cbd5c'], lobes: 4 });
      break;
    case 'pine':
      pine(b, [0, 0, 0], { height: 3.6, spread: 2.8, needles: ['#3d6b3c', '#4e7d46', '#335c35', '#5d8a4f'] });
      break;
    case 'blossom':
      tree(b, [0, 0, 0], { height: 3, spread: 2.8, bark: '#4d3b38', leaves: ['#f2b8c9', '#f7cdd9', '#eaa3b9', '#fbe0e8'], lobes: 5, blooms: { colors: ['#fff5f8', '#ffd6e2'], share: 0.45 } });
      break;
    case 'maple':
      tree(b, [0, 0, 0], { height: 3.1, spread: 2.6, bark: '#56403a', leaves: ['#d2492c', '#e56c35', '#c13a2a', '#eb9a3c'], lobes: 5 });
      break;
    case 'bamboo':
      bamboo(b, [0, 0, 0], { canes: 9, height: 3.8, reach: 0.65 });
      break;
    case 'stones':
      for (const [x, z, size] of [[-0.32, 0.1, 0.34], [0.18, -0.2, 0.28], [0.3, 0.26, 0.22], [-0.05, -0.34, 0.18], [-0.4, -0.24, 0.16]] as const) rock(b, [x, 0, z], size, '#aaa194', 0.62);
      break;
    case 'boulder':
      rock(b, [0, 0, 0], 1.45, '#9d968a', 0.62);
      rock(b, [0.82, 0, 0.42], 0.42, '#a59c8e', 0.6);
      rock(b, [-0.7, 0, 0.55], 0.3, '#b0a798', 0.6);
      break;
    case 'stepping':
      steppingStones(b, [[-1.1, 0], [1.1, 0]], 0.5, ['#b9b0a1', '#a89f91', '#c4bcae']);
      break;
    case 'path-stone':
      // 판석: flat slabs, two across and five along, a little out of line as a laid path is.
      for (let along = 0; along < 5; along++) {
        for (const across of [-0.27, 0.27]) {
          const size = b.between(0.44, 0.5);
          b.box([size, 0.07, size * b.between(0.86, 1)], [along * 0.5 - 1 + b.between(-0.03, 0.03), 0.035, across + b.between(-0.03, 0.03)], b.pick(['#b9b0a1', '#a89f91', '#c4bcae']), { surface: 'stone', rough: 0.9, vary: 0.08 }, [0, b.between(-0.08, 0.08), 0]);
        }
      }
      break;
    case 'path-wood':
      // 마루길: planks across two runners.
      for (const across of [-0.4, 0.4]) b.box([2.4, 0.08, 0.1], [0, 0.04, across], '#6f5237', { surface: 'wood', rough: 0.85 });
      for (let plank = 0; plank < 12; plank++) b.box([0.18, 0.05, 1.05], [plank * 0.2 - 1.1, 0.105, 0], b.pick(['#9a7650', '#a7825a', '#8d6b48']), { surface: 'wood', rough: 0.8, vary: 0.1 });
      break;
    case 'fence-wood':
      fence(b, [-1, 0], [1, 0], { kind: 'picket', height: 0.62, color: '#8a6648' });
      break;
    case 'fence-bamboo':
      fence(b, [-1, 0], [1, 0], { kind: 'bamboo', height: 0.78, color: '#9cb16c' });
      break;
    case 'stone-wall':
      stoneWall(b, [-1, 0], [1, 0], 0.62, ['#b5ab98', '#a39988', '#c2b8a6'], '#5f5c5a');
      break;
    case 'fence-rail':
      fence(b, [-1, 0], [1, 0], { kind: 'rail', height: 0.7, color: '#7d5f44' });
      break;
    case 'lamp-post':
      lantern(b, [0, 0, 0], { kind: 'post' });
      break;
    case 'path-light':
      lantern(b, [0, 0, 0], { kind: 'path' });
      break;
    case 'campfire':
      // Stones in a ring, three logs leaning together, and the fire between them.
      for (let stone = 0; stone < 9; stone++) {
        const angle = (stone / 9) * Math.PI * 2;
        b.ball(b.between(0.085, 0.11), [Math.cos(angle) * 0.36, 0.05, Math.sin(angle) * 0.36], b.pick(['#9d968a', '#a59c8e', '#8e877c']), { scale: [1, 0.7, 1], surface: 'stone', rough: 0.95, detail: 8 });
      }
      for (let log = 0; log < 3; log++) {
        const angle = (log / 3) * Math.PI * 2 + 0.4;
        b.limb([[Math.cos(angle) * 0.24, 0.04, Math.sin(angle) * 0.24], [Math.cos(angle) * -0.04, 0.3, Math.sin(angle) * -0.04]], [0.05, 0.04], b.pick(['#6f4f36', '#7a5639']), { sides: 7, surface: 'bark', rough: 0.95 });
      }
      b.cone(0.13, 0.34, [0, 0.25, 0], '#ff9a3c', { sides: 7, glow: '#ff8a2a', power: 2.2, shadowless: true });
      b.cone(0.07, 0.22, [0.02, 0.3, 0.01], '#ffe08a', { sides: 6, glow: '#ffd66e', power: 2.6, shadowless: true });
      b.lamp([0, 0.4, 0], '#ff9a4a', 1.3, 5, true);
      break;
    case 'jar-stand':
      // 장독대: a low stone stand and the jars kept on it, the large ones behind.
      b.box([1.7, 0.12, 1.1], [0, 0.06, 0], '#b5ab98', { surface: 'stone', rough: 0.9, vary: 0.06 });
      for (const [x, z, size] of [[-0.55, -0.25, 1.25], [0, -0.28, 1.4], [0.56, -0.24, 1.2], [-0.32, 0.26, 0.9], [0.3, 0.28, 0.85]] as const) jar(b, [x, 0.12, z], size, b.pick(['#5b3d2c', '#4f3527', '#664534']));
      break;
    case 'pepper-rack':
      // Two posts and a bar, strings of red peppers and garlic hung from it to dry.
      for (const x of [-0.75, 0.75]) b.cyl(0.035, 1.3, [x, 0.65, 0], '#7a5a42', { sides: 8, surface: 'wood', rough: 0.85 });
      b.box([1.62, 0.05, 0.05], [0, 1.28, 0], '#8a6648', { surface: 'wood', rough: 0.85 });
      for (const [x, kind] of [[-0.5, 'pepper'], [-0.25, 'pepper'], [0, 'garlic'], [0.25, 'pepper'], [0.5, 'pepper']] as const) hanging(b, [x, 1.25, 0], 0.7, kind);
      break;
    case 'clothesline':
      clothesline(b, [-1.1, 0], [1.1, 0], ['#f6f0e4', '#a9c8e8', '#f2b8c9', '#ffe08a']);
      break;
    case 'jige':
      jige(b, [0, 0, 0]);
      break;
    case 'sawhorse':
      sawhorse(b, [0, 0, 0]);
      break;
    case 'boat':
      boat(b, [0, 0.06, 0]);
      break;
    case 'deck':
      jetty(b, [0, 0.14, -1.1], 2.2, 1.3, { lamp: false });
      break;
    case 'willow':
      willow(b, [0, 0, 0], { height: 3.6, spread: 2.9, leaves: ['#8fb85a', '#a3c76a', '#7ba64c', '#b4d27c'] });
      break;
    case 'birch':
      birch(b, [0, 0, 0], { height: 3.8, leaves: ['#9cc45e', '#b2d270', '#86b04e', '#c9de86'] });
      break;
    case 'fir':
      conifer(b, [0, 0, 0], { height: 3.4, radius: 1.05, needles: ['#3f6f45', '#4c7f50', '#356139', '#5b8d5a'] });
      break;
    case 'hedge':
      for (const x of [-0.75, -0.25, 0.25, 0.75]) bush(b, [x, 0, 0], 0.36, ['#3f7a33', '#4f8a3c', '#467f37', '#5a9644'], undefined, 0.95);
      break;
    case 'flowerbed':
      flowerBed(b, [0, 0], [0.95, 0.6], 26, ['#f2a5c0', '#ffd36e', '#f6f0e4', '#c9a4f0', '#ff9a7a']);
      break;
    case 'reeds':
      reeds(b, [0, 0, 0], 34, 0.6);
      break;
    case 'stone-steps':
      steps(b, [0, 0, 0.4], 1.2, 4, { rise: 0.11, tread: 0.26, color: '#c4bcae' });
      break;
  }
  const build = b.finish();
  if (tint) {
    const paint = new Color(tint);
    const dye = (colors: Float32Array) => {
      for (let i = 0; i < colors.length; i += 3) {
        const light = Math.min(1.3, 0.28 + Math.sqrt(Math.max(colors[i]!, colors[i + 1]!, colors[i + 2]!)));
        colors[i] = paint.r * light;
        colors[i + 1] = paint.g * light;
        colors[i + 2] = paint.b * light;
      }
    };
    for (const mesh of build.meshes) {
      const colors = mesh.geometry.getAttribute('color')?.array;
      if (colors instanceof Float32Array) dye(colors);
    }
    for (const sprigs of build.sprigs) dye(sprigs.colors);
  }
  return build;
}

function PropItem({ name, tint }: { name: PropRef; tint?: string }) {
  const [build, setBuild] = useState<Build | null>(null);
  // One that cannot be built is not waited for: a picture of the island is taken without it.
  const [failed, setFailed] = useState(false);
  usePhotoAsset(!!build || failed);
  useEffect(() => {
    let live = true;
    void Promise.resolve().then(() => keptBuild(`decor|${name}|${tint ?? ''}`, () => propBuild(name, tint))).then((made) => {
      if (live) setBuild(made);
    }, () => {
      if (live) setFailed(true);
    });
    return () => {
      live = false;
    };
  }, [name, tint]);
  return build && <Built build={build} origin={[0, 0, 0]} />;
}

/** How tall the owner's character stands on the island, in metres: as tall as the house's door. */
const CHARACTER_HEIGHT = 1.05;
const box = new Box3();
const size = new Vector3();

export function IslandFigure({ url, tint, height = CHARACTER_HEIGHT, pose, fallback }: {
  url: string; tint?: string; height?: number; pose?: string; fallback?: ReactNode;
}) {
  const [model, setModel] = useState<Object3D | null>(null);
  // A character whose model cannot be had (a look taken away) is not waited for either.
  const [failed, setFailed] = useState(false);
  usePhotoAsset(!!model || failed);
  useEffect(() => {
    let live = true;
    const skinned = new Set<SkinnedMesh['skeleton']>();
    const dyed = new Map<Material, Material>();
    const materialOf = (material: Material) => {
      if (!tint || !(material instanceof MeshStandardMaterial)) return material;
      let copy = dyed.get(material);
      if (!copy) {
        const colored = material.clone();
        colored.color.set(tint);
        dyed.set(material, colored);
        copy = colored;
      }
      return copy;
    };
    loadDecorModel(url).then(
      (scene) => {
        if (!live) return;
        const copy = cloneSkinned(scene);
        const clip = pose && (scene.animations as import("../../grain/animation").AnimationClip[]).find(item => item.name.toLowerCase() === pose);
        if (clip) {
          const mixer = new AnimationMixer(copy);
          mixer.clipAction(clip).play();
          mixer.setTime(0);
          copy.updateMatrixWorld(true);
        }
        box.setFromObject(copy).getSize(size);
        const scale = size.y > 0 ? height / size.y : 1;
        copy.scale.setScalar(scale);
        box.setFromObject(copy);
        copy.position.y -= box.min.y;
        copy.traverse((part) => {
          if (part instanceof SkinnedMesh) skinned.add(part.skeleton);
          part.castShadow = true;
          part.receiveShadow = true;
          if (part instanceof Mesh && tint) part.material = Array.isArray(part.material) ? part.material.map(materialOf) : materialOf(part.material);
        });
        setModel(copy);
      },
      () => {
        if (live) setFailed(true);
      },
    );
    return () => {
      live = false;
      for (const skeleton of skinned) skeleton.dispose();
      for (const material of dyed.values()) material.dispose();
    };
  }, [url, tint, height, pose]);
  return model ? <primitive object={model} /> : failed ? fallback : null;
}

/** The things built of stones alone, and the unseen round that a press on one of them meets: its middle and its size. */
export const PICKED_BY: Partial<Record<string, { at: [number, number, number]; size: [number, number, number] }>> = {
  rock: { at: [0, 0.09, 0], size: [0.66, 0.4, 0.66] },
  stones: { at: [0, 0.06, 0], size: [0.62, 0.22, 0.56] },
  boulder: { at: [0.05, 0.3, 0.12], size: [1.25, 0.75, 1.05] },
  stepping: { at: [0, 0.04, 0], size: [1.3, 0.12, 0.36] },
  flowerbed: { at: [0, 0.2, 0], size: [0.95, 0.3, 0.6] },
  reeds: { at: [0, 0.5, 0], size: [0.6, 0.6, 0.6] },
};

/** What is placed on the 섬 whose island stands at the village's middle. */
export type IslandDecor = { items: readonly DecorItem[]; flags: readonly DecorFlag[]; gifts?: readonly DecorGift[]; terrain?: Terrain; tiles?: readonly TerrainCell[]; blocks?: readonly TerrainBlock[]; own: FlagDesign | null; character: string | null; photoBoard?: BoardPicture | null };
export function DecorLayer({ items, flags, gifts, own, character, selectedId, photoBoard }: IslandDecor & { selectedId: string | null }) {
  // A board its owner has not placed stands where boards stood before they could be moved.
  const boardPlaced = items.some((item) => item.kind === 'board');
  // A thing placed on a cell with blocks stacked on it stands on top of them.
  const ground = useGround();
  return (
    <group>
      {photoBoard && !boardPlaced && (
        <group position={[BOARD_SPOT.x, ground(BOARD_SPOT.x, BOARD_SPOT.z), BOARD_SPOT.z]} rotation={[0, BOARD_SPOT.turn, 0]}>
          <PhotoBoard key={photoBoard.url} photo={photoBoard} />
        </group>
      )}
      {items.map((item) => {
        let shown = null;
        if (item.kind === 'flag') {
          const design = item.ref === 'mine' ? own : (flags.find((flag) => flag.id === item.ref)?.design ?? null);
          shown = design && <FlagPole design={design} tint={item.color} />;
        } else if (item.kind === 'prop') {
          const piece = elementPiece(item.ref);
          shown = piece ? <ElementOrnament piece={piece} color={item.color} /> : <PropItem name={item.ref as PropRef} tint={item.color} />;
        } else if (item.kind === 'gift') {
          const gift = gifts?.find((one) => one.id === item.ref);
          shown = gift && <CompatGiftObject design={gift.design} tint={item.color} />;
        } else if (item.kind === 'character' && character) {
          shown = <IslandFigure key={character} url={character} tint={item.color} />;
        } else if (item.kind === 'board' && photoBoard) {
          shown = <PhotoBoard key={photoBoard.url} photo={photoBoard} tint={item.color} />;
        }
        return (
          shown && (
            <group key={item.id} position={[item.x, ground(item.x, item.z), item.z]} rotation={[0, item.turn, 0]} scale={item.scale ?? 1} userData={{ decorId: item.id, decorRef: item.kind === 'prop' ? item.ref : undefined }}>
              {shown}
              {/* Stones are drawn entirely as shader instances, which the scene's solid-mesh picker passes through. */}
              {item.kind === 'prop' && PICKED_BY[item.ref] && <mesh position={PICKED_BY[item.ref]!.at} scale={PICKED_BY[item.ref]!.size}>
                <sphereGeometry args={[1, 8, 6]} />
                <meshBasicMaterial visible={false} />
              </mesh>}
              {item.id === selectedId && <mesh position={[0, 0.025, 0]} rotation={[-Math.PI / 2, 0, 0]} renderOrder={20} raycast={() => {}}>
                <ringGeometry args={[0.76, 0.86, 64]} />
                <meshBasicMaterial color="#ece5ff" transparent opacity={0.95} depthTest={false} depthWrite={false} />
              </mesh>}
            </group>
          )
        );
      })}
    </group>
  );
}
