import { memo } from 'react';
import { getDefaultBuildingObject, useBuildingStore, type PlacedObject } from '../../vendor/island/state.js';
import { ModelInstance, useLeasedModel } from './leasedModel';
import { CuboidCollider, RigidBody } from './bodies';

export * from '../../vendor/island/state.js';

const Piece = memo(function Piece({ item }: { item: PlacedObject }) {
  const { config, type, position: p } = item;
  const catalog = config?.modelId ? getDefaultBuildingObject(config.modelId) : undefined;
  const model = useLeasedModel(type === 'model' ? config?.modelUrl ?? catalog?.modelUrl : undefined);
  const scale = type === 'model' ? config?.modelScale ?? catalog?.defaultScale ?? 1 : config?.size ?? 1;
  const tree = type === 'sakura' || type === 'tree';
  if (type === 'model' && !model) return null;
  return <group name={item.id} position={[p.x, p.y, p.z]} rotation-y={item.rotation ?? 0} scale={scale}>
    {model && <ModelInstance asset={model} tint={config?.modelColor} />}
    {tree && <>
      <mesh position-y={.75}><cylinderGeometry args={[.12,.2,1.5,8]} /><meshStandardMaterial color={config?.secondaryColor ?? '#825738'} /></mesh>
      <mesh position-y={2}><icosahedronGeometry args={[1.1,1]} />
        <meshStandardMaterial color={config?.primaryColor ?? (type === 'sakura' ? '#f8bfcc' : '#50824c')} />
      </mesh>
    </>}
    {type === 'fire' && <mesh position-y={(config?.fireHeight ?? 1) / 2}>
      <coneGeometry args={[(config?.fireWidth ?? .6) / 2, config?.fireHeight ?? 1, 6]} />
      <meshBasicMaterial color={config?.fireColor ?? '#fd8c2d'} />
    </mesh>}
    {(type === 'billboard' || type === 'flag') && <>
      <mesh position-y={1}><cylinderGeometry args={[.03, .03, 2, 8]} /><meshStandardMaterial color="#776a55" /></mesh>
      <mesh position={[type === 'flag' ? (config?.flagWidth ?? 1) / 2 : 0, 1.65, 0]}>
        <boxGeometry args={[config?.billboardWidth ?? config?.flagWidth ?? 1, config?.billboardHeight ?? config?.flagHeight ?? .7, .04]} />
        <meshStandardMaterial color={config?.billboardColor ?? config?.primaryColor ?? '#f8efde'} />
      </mesh>
    </>}
  </group>;
});

/** Only serialized scene records enter this optional editor. The live island uses its own SeamWorld. */
export function BuildingController() {
  const tiles = useBuildingStore(s => s.tileGroups);
  const walls = useBuildingStore(s => s.wallGroups);
  const objects = useBuildingStore(s => s.objects);
  const blocks = useBuildingStore(s => s.blocks);
  const materials = useBuildingStore(s => s.meshes);
  const color = (id?: string) => {
    const m = id ? materials.get(id) : undefined;
    return m?.materialParams?.color ?? m?.color;
  };
  return <group>
    <RigidBody type="fixed" colliders={false}>
      {Array.from(tiles.values(), group => group.tiles.map(tile => {
        const { x, y, z } = tile.position;
        const side = 4 * Math.max(1, tile.size ?? 1);
        const top = tile.objectConfig?.terrainColor ?? color(tile.materialId ?? group.floorMeshId);
        return <group key={tile.id} name={tile.id} position={[x, y - .1, z]} rotation-y={tile.rotation ?? 0}>
          <mesh receiveShadow><boxGeometry args={[side, .2, side]} /><meshStandardMaterial color={top} /></mesh>
          <CuboidCollider args={[side / 2, .1, side / 2]} />
        </group>;
      }))}
      {Array.from(walls.values(), group => group.walls.map(wall => {
        const p = wall.position, r = wall.rotation;
        const height = wall.wallKind === 'half' || wall.wallKind === 'railing' ? 1.2 : 3;
        return <group key={wall.id} name={wall.id} position={[p.x, p.y + height / 2, p.z]} rotation={[r.x, r.y, r.z]}>
          <mesh><boxGeometry args={[4, height, .18]} /><meshStandardMaterial color={color(wall.materialId ?? group.frontMeshId)} /></mesh>
          <CuboidCollider args={[2, height / 2, .09]} />
        </group>;
      }))}
      {blocks.map(block => {
        const { x, y, z } = block.position;
        const width = block.size?.x ?? 4, height = block.size?.y ?? 4, depth = block.size?.z ?? 4;
        return <group key={block.id} name={block.id} position={[x, y, z]}>
          <mesh><boxGeometry args={[width, height, depth]} /><meshStandardMaterial color={color(block.materialId)} /></mesh>
          <CuboidCollider args={[width / 2, height / 2, depth / 2]} />
        </group>;
      })}
    </RigidBody>
    {objects.map(item => <Piece key={item.id} item={item} />)}
  </group>;
}
