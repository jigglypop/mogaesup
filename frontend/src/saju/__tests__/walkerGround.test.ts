import { needsDictionary } from '../../grain/assets/binary';
// @vitest-environment node
import { readFileSync } from 'node:fs';
import {
  AnimationMixer, Bone, Box3, BoxGeometry, BufferGeometry, Float32BufferAttribute, Group, Mesh,
  MeshBasicMaterial, PlaneGeometry, Skeleton, SkinnedMesh, Uint16BufferAttribute, Vector3,
} from '../../grain/scene';
import { GrainModelLoader } from '../../grain/model';
import { describe, expect, it, vi } from 'vitest';
import { placeWalkerBody, walkerShadowMap, walkerSole } from '../scene/walkerGround';

describe('Thousand-Eye 캐릭터의 접지와 그림자', () => {
  it('두 발 중 아래쪽을 따라가고, 점프 중에도 그림자는 블록 위에 남는다', () => {
    const geometry = new BufferGeometry();
    geometry.setAttribute('position', new Float32BufferAttribute([-0.1, 0, 0, 0.1, 0, 0, 0, -0.2, 0], 3));
    geometry.setAttribute('skinIndex', new Uint16BufferAttribute([0, 0, 0, 0, 1, 0, 0, 0, 2, 0, 0, 0], 4));
    geometry.setAttribute('skinWeight', new Float32BufferAttribute([1, 0, 0, 0, 1, 0, 0, 0, 1, 0, 0, 0], 4));
    const left = new Bone(), right = new Bone(), tail = new Bone();
    left.name = 'LeftToeBase';
    right.name = 'RightFoot';
    tail.name = 'Tail';
    const skin = new SkinnedMesh(geometry);
    skin.add(left, right, tail);
    skin.bind(new Skeleton([left, right, tail]));
    const figure = new Group().add(skin);
    const sole = walkerSole(figure);
    const body = new Group().add(figure);
    body.scale.setScalar(1.3);
    const shadow = new Mesh(new PlaneGeometry(), new MeshBasicMaterial());
    const holder = new Group().add(body, shadow);
    holder.position.set(-7, 1.5, 3);
    holder.rotation.y = 1.1;
    const height = (index: number) => skin.getVertexPosition(index, new Vector3()).applyMatrix4(skin.matrixWorld).y;
    left.position.y = 0.08;
    right.position.y = -0.02;
    expect(sole()).toBeCloseTo(-0.02, 6);
    placeWalkerBody(body, shadow, sole(), 0, false);
    holder.updateMatrixWorld(true);
    expect(height(1)).toBeCloseTo(1.5, 6);
    const opacity = shadow.material.opacity;
    const width = shadow.scale.x;
    const ground = shadow.getWorldPosition(new Vector3()).y;
    expect(ground).toBeGreaterThan(1.512);
    expect(ground).toBeLessThan(1.52);
    left.position.y = 0.1;
    right.position.y = 0.18;
    expect(sole()).toBeCloseTo(0.1, 6);
    placeWalkerBody(body, shadow, sole(), 0.9, false);
    holder.updateMatrixWorld(true);
    expect(height(0)).toBeCloseTo(2.4, 6);
    expect(shadow.getWorldPosition(new Vector3()).y).toBeCloseTo(ground, 6);
    expect(shadow.material.opacity).toBeLessThan(opacity);
    expect(shadow.scale.x).toBeGreaterThan(width);
    placeWalkerBody(body, shadow, sole(), 0, true);
    expect(shadow.visible).toBe(false);
    placeWalkerBody(body, shadow, sole(), 0, false);
    holder.updateMatrixWorld(true);
    expect(height(0)).toBeCloseTo(1.5, 6);
    expect(shadow.visible).toBe(true);
  });

  it('배포된 02.grain의 실제 스키닝된 보행 자세에서 발이 높이 보정 후 지면에 닿는다', async () => {
    vi.stubGlobal('self', globalThis);
    vi.stubGlobal('createImageBitmap', async () => ({ width: 1, height: 1, close() {} }));
    try {
      const bytes = readFileSync(new URL('../../../public/gltf/guardians/02.grain', import.meta.url));
      const loader = new GrainModelLoader();
      const buffer = Uint8Array.from(bytes).buffer;
      const dictionary = needsDictionary(buffer)
        ? Uint8Array.from(readFileSync(new URL('../../../public/gltf/guardians/_motion.gseam', import.meta.url))).buffer
        : undefined;
      const { scene, animations } = await loader.parseAsync(buffer, '', dictionary);
      const sole = walkerSole(scene);
      const mixer = new AnimationMixer(scene);
      mixer.clipAction(animations.find((clip) => clip.name === 'walk')!).play();
      const body = new Group().add(scene);
      body.scale.setScalar(1.3);
      const shadow = new Mesh(new PlaneGeometry(), new MeshBasicMaterial());
      const holder = new Group().add(body, shadow);
      holder.position.y = 0.5;
      for (const time of [0, 0.4, 0.8, 1.2]) {
        mixer.setTime(time);
        placeWalkerBody(body, shadow, sole(), 0, false);
        holder.updateMatrixWorld(true);
        expect(new Box3().setFromObject(scene, true).min.y).toBeCloseTo(0.5, 5);
      }
    } finally {
      vi.unstubAllGlobals();
    }
  });

  it('정적 모델의 원점 오차도 보정하고 그림자의 가장자리를 투명하게 만든다', () => {
    const model = new Mesh(new BoxGeometry(1, 1, 1));
    model.position.y = 0.7;
    expect(walkerSole(model)()).toBeCloseTo(0.2);
    const { width, height, data } = walkerShadowMap().image!;
    const alpha = (x: number) => data![((height / 2) * width + x) * 4 + 3]!;
    expect(alpha(0)).toBe(0);
    expect(alpha(width / 4)).toBeGreaterThan(0);
    expect(alpha(width / 4)).toBeLessThan(alpha(width / 2));
  });
});
