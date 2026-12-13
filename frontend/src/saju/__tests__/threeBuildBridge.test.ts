import { afterEach, describe, expect, it } from 'vitest';
import {
  BufferAttribute, BufferGeometry, CanvasTexture, DataTexture, DoubleSide,
  Mesh, MeshStandardMaterial, Raycaster, RepeatWrapping, SRGBColorSpace, Vector3, type Intersection,
} from '../../grain/scene';
import { BufferAttribute as EyeAttribute, DataTexture as EyeDataTexture } from 'thousand/scene';
import { Builder, glowOf, setHeadlessBuildMode, setLampGain } from '../scene/build';
import { pickBuiltMesh } from '../scene/pickMesh';
import { adapterTexture, threeBuiltMesh } from '../scene/threeBuildBridge';

afterEach(() => {
  setHeadlessBuildMode(false);
  setLampGain(1);
});

describe('Thousand meshes at the R3F boundary', () => {
  it.each([true, false])('keeps painted and headless caches separate, headless first %s', (first) => {
    // Separate cache keys for the two first-use orders.
    const power = first ? 1.317 : 1.319;
    const build = (headless: boolean) => {
      setHeadlessBuildMode(headless);
      try {
        return new Builder(172)
          .box([1,1,1], [0,0,0], '#9b6320', {
            surface: 'brick', twoSided: true, rough: 0.67, metal: 0.12,
            glow: '#ff8800', opacity: 0.41, power,
          })
          .pane([1,1], [2,0,0], 'paper', power).finish().meshes;
      } finally {
        setHeadlessBuildMode(false);
      }
    };
    const a = build(first), b = build(!first);
    const [bare, painted] = first ? [a,b] : [b,a];
    expect(bare[0]!.material.map).toBeNull();
    expect(bare[1]!.material.emissiveMap).toBeNull();
    const brick = threeBuiltMesh(painted[0]!);
    const pane = threeBuiltMesh(painted[1]!);
    expect(brick.material).toBeInstanceOf(MeshStandardMaterial);
    expect(brick.material.map).toBeInstanceOf(DataTexture);
    expect(brick.material.normalMap).toBeInstanceOf(DataTexture);
    expect(brick.material.map!.colorSpace).toBe(SRGBColorSpace);
    expect(brick.material.normalMap!.colorSpace).not.toBe(SRGBColorSpace);
    expect(brick.material.map!.wrapS).toBe(RepeatWrapping);
    expect(brick.material.side).toBe(DoubleSide);
    const {r,g,b: blue} = painted[0]!.material.emissive;
    expect(brick.material.emissive.toArray()).toEqual([r,g,blue]);
    expect(brick.material.vertexColors).toBe(true);
    expect(brick.material.transparent).toBe(true);
    expect(brick.material.depthWrite).toBe(false);
    expect(brick.material.opacity).toBe(0.41);
    expect(brick.material.roughness).toBe(0.67);
    expect(brick.material.metalness).toBe(0.12);
    expect(brick.cast).toBe(false);
    expect(pane.material.map).toBeInstanceOf(CanvasTexture);
    expect(pane.material.map).toBe(pane.material.emissiveMap);
    expect(pane.geometry.getAttribute('uv').array).toBe(painted[1]!.geometry.getAttribute('uv')!.array);
    const restored = threeBuiltMesh(bare[0]!);
    expect(restored.material).toBe(brick.material);
    setLampGain(1.9);
    expect(pane.material.emissiveIntensity).toBeCloseTo(glowOf(power)*1.9,10);
    expect(brick.material.emissiveIntensity).toBeCloseTo(glowOf(power)*1.9,10);
    for (const m of [brick,pane,restored]) m.geometry.dispose();
  });

  it('shares painted bytes and refreshes a pending worker tile only while mounted', () => {
    const source = new EyeDataTexture(new Uint8Array(4),1,1);
    const texture = adapterTexture(source);
    expect(adapterTexture(source)).toBe(texture);
    expect(texture).toBeInstanceOf(DataTexture);
    const version = texture.version;
    const data = new Uint8Array([1,2,3,255]);
    source.image = {data, width:1, height:1};
    source.dispatchEvent({type:'painted'});
    expect((texture as DataTexture).image!.data).toBe(data);
    expect(texture.version).toBeGreaterThan(version);
    texture.dispose();
    const last = texture.version;
    source.dispatchEvent({type:'painted'});
    expect(texture.version).toBe(last);
    const next = adapterTexture(source);
    expect(next).not.toBe(texture);
    expect((next as DataTexture).image!.data).toBe(data);
    next.dispose();
  });

  it('preserves 32-bit index views and unindexed crowns without UVs', () => {
    const source = new Builder(1).box([1,1,1], [0,0,0], '#aabbcc').finish().meshes[0]!;
    const index = new Uint32Array(source.geometry.index!.array);
    source.geometry.setIndex(index);
    source.geometry.addGroup(0,6,0);
    const indexed = threeBuiltMesh(source);
    expect(indexed.geometry.index!.array).toBe(index);
    expect(indexed.geometry.groups).toEqual(source.geometry.groups);
    source.geometry.clearGroups();
    source.geometry.setIndex(null).deleteAttribute('uv');
    const colors = new Uint16Array(source.geometry.getAttribute('color').array.length);
    source.geometry.setAttribute('color',new EyeAttribute(colors,3,true));
    const crown = threeBuiltMesh(source);
    expect(crown.geometry.index).toBeNull();
    expect(crown.geometry.getAttribute('uv')).toBeUndefined();
    expect(crown.geometry.getAttribute('color').normalized).toBe(true);
    expect(crown.geometry.getAttribute('color').array).toBe(colors);
    expect(crown.cast).toBe(true);
    indexed.geometry.dispose();
    crown.geometry.dispose();
  });

  it('shares vertex and index arrays across independent mounts and preserves picking', () => {
    const builder = new Builder(27);
    for (let i = 0; i < 56; i++) builder.box([1,1,1], [i*2,0,0], '#94527e');
    const source = builder.finish().meshes[0]!;
    const a = threeBuiltMesh(source), b = threeBuiltMesh(source);
    expect(a.geometry).toBeInstanceOf(BufferGeometry);
    expect(a.geometry).not.toBe(b.geometry);
    expect(a.material).toBe(b.material);
    expect(a.geometry.index!.array).toBe(source.geometry.index!.array);
    expect(a.geometry.index!.count).toBeGreaterThan(128*3*4);
    for (const attr of ['position','normal','uv','color']) {
      const g = a.geometry.getAttribute(attr);
      expect(g).toBeInstanceOf(BufferAttribute);
      expect(g.array).toBe(source.geometry.getAttribute(attr)!.array);
      expect(g).not.toBe(b.geometry.getAttribute(attr));
    }
    a.geometry.dispose();
    const mesh = new Mesh(b.geometry,b.material);
    const ray = new Raycaster(new Vector3(0.1,0.2,3),new Vector3(0,0,-1));
    const hits: Intersection[] = [];
    pickBuiltMesh.call(mesh,ray,hits);
    expect(hits[0]?.object).toBe(mesh);
    expect(hits[0]?.distance).toBeCloseTo(2.5);
    expect(hits[0]?.uv).toBeDefined();
    expect(source.geometry.index!.count).toBe(56*36);
    b.geometry.dispose();
  });
});
