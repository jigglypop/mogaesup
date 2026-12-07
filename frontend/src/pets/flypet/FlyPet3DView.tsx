// The lab's 3D view: the pet the connectome is driving, as the island draws it. A four-legged species stands on the
// rig adapter (its model file) and is moved by the motion layer; a bird is drawn from its model file by the bird rig.
// It loads on first use, so the lab's 2D room is up at once.
import { Canvas, useFrame, useThree } from '@react-three/fiber';
import { useCallback, useEffect, useMemo, useRef, useState, type RefObject } from 'react';
import { useRendererRecovery } from 'gaesup-world';
import { Group, Mesh, MeshStandardMaterial, NeutralToneMapping, SRGBColorSpace, SphereGeometry, Vector3 } from 'three';
import { MeshoptDecoder } from 'three/addons/libs/meshopt_decoder.module.js';
import { GLTFLoader } from 'three/addons/loaders/GLTFLoader.js';

import { createWorldRenderer } from '../../rendering/worldRenderer';
import type { FlyPetSnapshot, PetPhenotype } from './flypetClient';
import { PetMotion, computeEmergentChannelDelta, drivePetRig } from './petMotion';
import { adaptGlbRig, applyPhenotypeToGlbRig, dropFromMouth, holdInMouth, type PetRigAdapter } from './petRig';
import { BirdModel } from './BirdModel';
import { stridesOf } from './petStride';
import { getSpecies, type SpeciesDefinition, type SpeciesId } from './speciesRegistry';
import type { SpeciesPose } from './speciesRig';

/** A point of the lab's room, in the engine's metres. */
interface Spot {
  x: number;
  y: number;
}

export interface FlyPet3DViewProps {
  speciesId: SpeciesId;
  /** The model file the pet is drawn from (e.g. `/gltf/pets/shiba-inu.glb`); the species' own where left out. */
  modelUrl?: string | null;
  snapRef: RefObject<FlyPetSnapshot | null>;
  poseRef: RefObject<SpeciesPose | null>;
  phenotype?: PetPhenotype | null;
  phenotypeRef?: RefObject<PetPhenotype | null>;
  ownerRef: RefObject<Spot>;
  absentRef: RefObject<boolean>;
  toyRef: RefObject<{ active: boolean; x: number; y: number }>;
  bowl: Spot;
  pad: Spot;
  door: Spot;
  /** Optional click handler on the 3D food bowl to toggle filling/emptying. */
  onToggleBowl?: () => void;
}

/** How tall a dog stands in the room; a species stands its own share of that (`size`). */
const PET_HEIGHT = 0.62;
const TOY = new SphereGeometry(0.07, 16, 12);

/** The room's floor plan lies with the engine's +y away from the viewer: the scene's -z. Turns then run the same way in both. */
const place = (spot: Spot, y = 0): [number, number, number] => [spot.x, y, -spot.y];
const yawOf = (heading: number) => Math.atan2(Math.cos(heading), -Math.sin(heading));
const shortest = (to: number, from: number) => Math.atan2(Math.sin(to - from), Math.cos(to - from));

function Pet({
  species,
  modelUrl,
  snapRef,
  poseRef,
  phenotype,
  phenotypeRef,
  toyRef,
  onRig,
}: {
  species: SpeciesDefinition;
  modelUrl?: string | null;
  snapRef: RefObject<FlyPetSnapshot | null>;
  poseRef: RefObject<SpeciesPose | null>;
  phenotype?: PetPhenotype | null;
  phenotypeRef?: RefObject<PetPhenotype | null>;
  toyRef: FlyPet3DViewProps['toyRef'];
  onRig: (kind: string) => void;
}) {
  const isQuadruped = species.rigType === 'quadruped';
  const resolvedGlbUrl = modelUrl ?? species.modelConfig.glb.url;
  const height = PET_HEIGHT * species.size;
  // A four-legged pet's model goes through the rig adapter here; a bird's is read by `BirdModel`.
  const model = isQuadruped ? species.modelConfig : null;
  const [rig, setRig] = useState<PetRigAdapter | null>(null);
  const motion = useMemo(() => (model?.gait ? new PetMotion(model.gait, 7) : null), [model]);
  const birdReady = useCallback(() => onRig('bird'), [onRig]);
  const holder = useRef<Group>(null);
  const body = useRef<Group>(null);
  const room = useRef<Group>(null);
  const yaw = useRef<number | null>(null);
  const affBlend = useRef({ belly: 0, cuddle: 0, nudge: 0 });
  const toy = useMemo(() => {
    const ball = new Mesh(TOY, new MeshStandardMaterial({ color: '#ec4899', roughness: 0.6 }));
    ball.visible = false;
    return ball;
  }, []);
  useEffect(() => {
    room.current?.add(toy);
    return () => {
      toy.removeFromParent();
      toy.material.dispose();
    };
  }, [toy]);

  // Always load the real local Meshy AI `.glb` model when available (even with Primarch/Gen 2+ genetics),
  // applying genetic proportions & soft pastel tint live onto the GLB rig instead of reverting to spheres!
  useEffect(() => {
    if (!model) return undefined;
    let live = true;
    const made: PetRigAdapter[] = [];
    const show = (next: PetRigAdapter) => {
      if (!live) {
        next.dispose();
        return;
      }
      made.push(next);
      setRig(next);
      onRig(next.kind);
    };
    const sourceBones = model.glb.url === resolvedGlbUrl ? model.glb.bones : undefined;
    const sourceClips = model.glb.url === resolvedGlbUrl ? model.glb.clips : undefined;
    new GLTFLoader()
      .setMeshoptDecoder(MeshoptDecoder)
      .loadAsync(resolvedGlbUrl)
      .then(
        (gltf) => {
          if (!live) return;
          gltf.scene.traverse((part) => {
            part.castShadow = true;
            part.receiveShadow = true;
          });
          const adapted = adaptGlbRig(gltf.scene, {
            height,
            animations: gltf.animations,
            bones: sourceBones,
            clips: sourceClips,
            strides: stridesOf(resolvedGlbUrl),
          });
          applyPhenotypeToGlbRig(adapted, phenotypeRef?.current ?? phenotype, 1);
          show(adapted);
        },
        () => {
          if (live) onRig('none');
        },
      );
    return () => {
      live = false;
      for (const each of made) each.dispose();
      setRig(null);
    };
    // The phenotype is put on the rig as it changes (below), not by loading the model again.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [model, resolvedGlbUrl, height, onRig]);

  // v4.2 Immediate refresh hook: sync GLB shader uniforms & bone/FFD scales the instant apply_primarch or breed_with_peer runs!
  useEffect(() => {
    if (rig && rig.kind === 'glb') {
      applyPhenotypeToGlbRig(rig, phenotypeRef?.current ?? phenotype, 1);
    }
  }, [rig, phenotype, phenotypeRef]);

  useFrame(({ clock }, elapsed) => {
    const group = holder.current;
    const snap = snapRef.current;
    if (!group || !snap) return;
    const delta = Math.min(0.1, elapsed);
    const t = clock.elapsedTime;
    const altitude = species.rigType === 'avian' ? (poseRef.current?.altitudeY ?? 0) : 0;
    group.position.set(snap.x, altitude, -snap.y);
    const facing = yawOf(snap.heading);
    yaw.current = yaw.current === null ? facing : yaw.current + shortest(facing, yaw.current) * Math.min(1, delta * (snap.is_darting ? 16 : 10));
    group.rotation.y = yaw.current;
    const aff = snap.affection_behavior ?? 'none';
    const rate = 1 - Math.exp(-delta * 8.0);
    affBlend.current.belly += ((aff === 'belly_up' ? 1 : 0) - affBlend.current.belly) * rate;
    affBlend.current.cuddle += ((aff === 'cuddle' ? 1 : 0) - affBlend.current.cuddle) * rate;
    affBlend.current.nudge += ((aff === 'nudge' ? 1 : 0) - affBlend.current.nudge) * rate;
    const bb = affBlend.current.belly;
    const cb = affBlend.current.cuddle;
    const poke = affBlend.current.nudge * (0.5 + 0.5 * Math.sin(t * 6.8));
    const livePheno = phenotypeRef?.current ?? phenotype;
    const geneChub = livePheno?.morphology.chubbiness ?? 0.5;
    const geneVigor = livePheno?.neural.vigor ?? 0.5;

    if (rig && motion) {
      const walkScale = bb > 0.15 ? Math.max(0, 1 - (bb - 0.15) / 0.35) : 1;
      const strideScale = livePheno?.morphology.stride_scale ?? 1;
      drivePetRig(
        rig,
        motion,
        delta,
        {
          ...snap,
          speed: snap.speed * walkScale * strideScale,
          belly_blend: bb,
          cuddle_blend: cb,
          gene_chubbiness: geneChub,
          gene_vigor: geneVigor,
        },
        { turnSign: 1 },
      );
      if (rig.kind === 'glb') {
        applyPhenotypeToGlbRig(rig, livePheno, rate);
      }
    }

    // v4.2 Apply additive 4-channel kinetics + jelly squash-stretch onto the bird too
    const inner = body.current;
    if (inner && species.rigType === 'quadruped') {
      inner.position.set(0, 0, poke * 0.09);
      inner.rotation.set(poke * 0.15, 0, 0);
      inner.scale.setScalar(1);
    } else if (inner) {
      const ch = computeEmergentChannelDelta({
        ...snap,
        gene_chubbiness: geneChub,
        gene_vigor: geneVigor,
      });
      const sqY = ch.squashY;
      const sqXZ = 1 / Math.sqrt(sqY);
      inner.position.set(ch.offsetX, ch.offsetY * 0.45, ch.offsetZ);
      inner.rotation.set(ch.bodyPitch * 0.7, ch.bodyYaw, ch.bodyRoll, 'YXZ');
      inner.scale.set(sqXZ, sqY, sqXZ);
    }

    // The toy: in the mouth while it is held, on the floor where the room has it otherwise.
    const thrown = toyRef.current;
    if (snap.holding_toy || thrown.active) {
      toy.visible = true;
      if (!(snap.holding_toy && rig && holdInMouth(rig, toy))) {
        if (room.current) dropFromMouth(toy, room.current);
        toy.position.set(snap.holding_toy ? snap.toy_x : thrown.x, 0.07, snap.holding_toy ? -snap.toy_y : -thrown.y);
      }
    } else {
      toy.visible = false;
    }
  });

  return (
    <>
      <group ref={holder}>
        <mesh rotation={[-Math.PI / 2, 0, 0]} position={[0, 0.003, 0]} visible={species.rigType === 'quadruped'}>
          <circleGeometry args={[PET_HEIGHT * 0.36, 24]} />
          <meshBasicMaterial color="#1d1830" transparent opacity={0.1} depthWrite={false} />
        </mesh>
        <group ref={body}>
          {species.rigType === 'avian' ? (
            <BirdModel
              url={resolvedGlbUrl}
              height={height}
              species={species}
              poseRef={poseRef}
              phenotype={phenotype}
              phenotypeRef={phenotypeRef}
              onReady={birdReady}
            />
          ) : rig ? (
            <primitive object={rig.object} />
          ) : null}
        </group>
      </group>
      <group ref={room} />
    </>
  );
}

/** The camera keeps to the pet's front quarter, coming round slowly as it turns. */
function Follow({ snapRef, poseRef, species }: { snapRef: RefObject<FlyPetSnapshot | null>; poseRef: RefObject<SpeciesPose | null>; species: SpeciesDefinition }) {
  const camera = useThree((state) => state.camera);
  const kept = useRef<{ round: number | null; at: Vector3 }>({ round: null, at: new Vector3() });
  useFrame((_, elapsed) => {
    const snap = snapRef.current;
    if (!snap) return;
    const delta = Math.min(0.1, elapsed);
    const lifted = species.rigType === 'avian' ? (poseRef.current?.altitudeY ?? 0) + 0.2 : PET_HEIGHT * 0.5;
    const state = kept.current;
    const wanted = yawOf(snap.heading) + 0.62;
    if (state.round === null) {
      state.round = wanted;
      state.at.set(snap.x, lifted, -snap.y);
    } else {
      state.round += shortest(wanted, state.round) * Math.min(1, delta * 0.9);
      state.at.x += (snap.x - state.at.x) * Math.min(1, delta * 6);
      // A bird climbs faster than a camera that eases this slowly can follow: it left the picture.
      state.at.y += (lifted - state.at.y) * Math.min(1, delta * (species.rigType === 'avian' ? 10 : 4));
      state.at.z += (-snap.y - state.at.z) * Math.min(1, delta * 6);
    }
    // Nearer to a smaller pet.
    const reach = 1.0 + 0.75 * species.size;
    camera.position.set(state.at.x + Math.sin(state.round) * reach, state.at.y + 0.42 * (0.5 + 0.5 * species.size), state.at.z + Math.cos(state.round) * reach);
    camera.lookAt(state.at);
  });
  return null;
}

function Owner({ ownerRef, absentRef }: { ownerRef: RefObject<Spot>; absentRef: RefObject<boolean> }) {
  const marker = useRef<Group>(null);
  useFrame(() => {
    if (!marker.current) return;
    marker.current.visible = !absentRef.current;
    marker.current.position.set(ownerRef.current.x, 0, -ownerRef.current.y);
  });
  return (
    <group ref={marker}>
      <mesh rotation={[-Math.PI / 2, 0, 0]} position={[0, 0.004, 0]}>
        <ringGeometry args={[0.13, 0.18, 32]} />
        <meshStandardMaterial color="#6a4de0" roughness={0.7} />
      </mesh>
      <mesh rotation={[-Math.PI / 2, 0, 0]} position={[0, 0.004, 0]}>
        <circleGeometry args={[0.06, 20]} />
        <meshStandardMaterial color="#6a4de0" roughness={0.7} />
      </mesh>
    </group>
  );
}

const KIBBLE_OFFSETS: ReadonlyArray<readonly [number, number, number, string]> = [
  [0.0, 0.028, 0.0, '#c88342'],
  [0.036, 0.022, 0.018, '#a8642d'],
  [-0.034, 0.022, 0.022, '#be793b'],
  [0.022, 0.022, -0.034, '#a8642d'],
  [-0.028, 0.022, -0.026, '#c88342'],
  [0.052, 0.014, -0.012, '#9a5824'],
  [-0.052, 0.014, 0.006, '#b87236'],
  [0.008, 0.016, 0.048, '#a8642d'],
];

/** Interactive 3D food bowl whose kibble mound smoothly scales with `snapRef.current.food_amount`. */
function Bowl3D({
  bowl,
  snapRef,
  onToggleBowl,
}: {
  bowl: Spot;
  snapRef: RefObject<FlyPetSnapshot | null>;
  onToggleBowl?: () => void;
}) {
  const kibbleRef = useRef<Group>(null);
  useFrame(() => {
    const kibble = kibbleRef.current;
    if (!kibble) return;
    const amt = Math.max(0, Math.min(1, snapRef.current?.food_amount ?? 0));
    if (amt <= 0.01) {
      kibble.visible = false;
    } else {
      kibble.visible = true;
      const sx = 0.62 + 0.38 * amt;
      const sy = 0.25 + 0.75 * amt;
      kibble.scale.set(sx, sy, sx);
    }
  });
  return (
    <group
      position={place(bowl, 0)}
      onClick={
        onToggleBowl
          ? (event) => {
              event.stopPropagation();
              onToggleBowl();
            }
          : undefined
      }
    >
      <mesh position={[0, 0.032, 0]}>
        <cylinderGeometry args={[0.115, 0.138, 0.064, 24]} />
        <meshStandardMaterial color="#6dada9" roughness={0.75} />
      </mesh>
      <mesh position={[0, 0.06, 0]}>
        <cylinderGeometry args={[0.095, 0.095, 0.012, 24]} />
        <meshStandardMaterial color="#3d5c59" roughness={0.9} />
      </mesh>
      <group ref={kibbleRef} position={[0, 0.058, 0]} visible={false}>
        <mesh scale={[1, 0.42, 1]} position={[0, 0.008, 0]}>
          <sphereGeometry args={[0.086, 16, 12]} />
          <meshStandardMaterial color="#b8763b" roughness={0.9} />
        </mesh>
        {KIBBLE_OFFSETS.map(([kx, ky, kz, color], idx) => (
          <mesh key={idx} position={[kx, ky, kz]} scale={[1.15, 0.72, 1.0]}>
            <sphereGeometry args={[0.018, 8, 6]} />
            <meshStandardMaterial color={color} roughness={0.88} />
          </mesh>
        ))}
      </group>
    </group>
  );
}

export default function FlyPet3DView({ speciesId, modelUrl, snapRef, poseRef, phenotype, phenotypeRef, ownerRef, absentRef, toyRef, bowl, pad, door, onToggleBowl }: FlyPet3DViewProps) {
  const species = getSpecies(speciesId);
  const canvasKey = useRendererRecovery();
  const [rigKind, setRigKind] = useState('');
  return (
    <div className="flypet-3d" data-flypet-3d={species.id} data-rig={rigKind}>
      <Canvas
        key={canvasKey}
        gl={createWorldRenderer}
        dpr={[1, 1.5]}
        camera={{ fov: 32, near: 0.05, far: 60, position: [2, 1.2, 2.4] }}
        onCreated={({ gl }) => {
          gl.outputColorSpace = SRGBColorSpace;
          gl.toneMapping = NeutralToneMapping;
          gl.setClearColor(0x000000, 0);
        }}
      >
        <ambientLight intensity={0.7} />
        <hemisphereLight args={[0xfffaf2, 0xd9d0e6, 2.2]} />
        <directionalLight position={[2.5, 5, 3.5]} intensity={1.9} />
        <directionalLight position={[-4, 2.5, -2]} intensity={0.7} />
        <mesh rotation={[-Math.PI / 2, 0, 0]} position={[0, -0.002, 0]}>
          <planeGeometry args={[7.6, 4.8]} />
          <meshStandardMaterial color="#ece7f6" roughness={1} />
        </mesh>
        <Bowl3D bowl={bowl} snapRef={snapRef} onToggleBowl={onToggleBowl} />
        <mesh position={place(pad, 0.008)}>
          <boxGeometry args={[0.56, 0.016, 0.4]} />
          <meshStandardMaterial color="#bae6fd" roughness={0.9} />
        </mesh>
        {/* The door, as a mat on the floor: a standing pane hid the pet from a camera behind it. */}
        <mesh position={place(door, 0.006)}>
          <boxGeometry args={[0.34, 0.012, 0.7]} />
          <meshStandardMaterial color="#b9b0cf" roughness={0.9} />
        </mesh>
        <Owner ownerRef={ownerRef} absentRef={absentRef} />
        <Pet key={species.id} species={species} modelUrl={modelUrl} snapRef={snapRef} poseRef={poseRef} phenotype={phenotype} phenotypeRef={phenotypeRef} toyRef={toyRef} onRig={setRigKind} />
        <Follow snapRef={snapRef} poseRef={poseRef} species={species} />
      </Canvas>
    </div>
  );
}
