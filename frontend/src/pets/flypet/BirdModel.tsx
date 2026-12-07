// A bird drawn from its model file and moved through the bird rig (`birdRig.ts`): each frame the pose the species'
// solver wrote (`poseRef`) is put on the model's own joints. It is placed, turned and lifted by the group round it.
import { useFrame } from '@react-three/fiber';
import { useEffect, useState, type RefObject } from 'react';
import type { Object3D } from 'three';
import { MeshoptDecoder } from 'three/addons/libs/meshopt_decoder.module.js';
import { GLTFLoader } from 'three/addons/loaders/GLTFLoader.js';
import { clone as cloneSkinned } from 'three/addons/utils/SkeletonUtils.js';

import { adaptBirdRig, applyPhenotypeToBirdRig, type BirdRig } from './birdRig';
import type { PetPhenotype } from './flypetClient';
import type { SpeciesDefinition } from './speciesRegistry';
import type { SpeciesPose } from './speciesRig';

const loadModel = (url: string): Promise<Object3D> =>
  new GLTFLoader()
    .setMeshoptDecoder(MeshoptDecoder)
    .loadAsync(url)
    .then((gltf) => gltf.scene);

export function BirdModel({
  url,
  height,
  species,
  poseRef,
  phenotype,
  phenotypeRef,
  load = loadModel,
  onReady,
}: {
  url: string;
  /** How tall the bird stands, in the scene's units. */
  height: number;
  species: SpeciesDefinition;
  poseRef: RefObject<SpeciesPose | null>;
  phenotype?: PetPhenotype | null;
  phenotypeRef?: RefObject<PetPhenotype | null>;
  /** How the model file is read: the scene's own loader where it keeps one. The scene it gives is copied, not kept. */
  load?: (url: string) => Promise<Object3D>;
  onReady?: () => void;
}) {
  const [rig, setRig] = useState<BirdRig | null>(null);
  useEffect(() => {
    let live = true;
    let made: BirdRig | null = null;
    load(url).then(
      (scene) => {
        if (!live) return;
        const copy = cloneSkinned(scene);
        copy.traverse((part) => {
          part.castShadow = true;
          part.receiveShadow = true;
        });
        made = adaptBirdRig(copy, { height });
        if (!made) return;
        applyPhenotypeToBirdRig(made, phenotypeRef?.current ?? phenotype, 1);
        setRig(made);
        onReady?.();
      },
      () => undefined,
    );
    return () => {
      live = false;
      made?.dispose();
      setRig((current) => (current === made ? null : current));
    };
  }, [url, height, load, onReady]);

  useEffect(() => {
    if (rig) {
      applyPhenotypeToBirdRig(rig, phenotypeRef?.current ?? phenotype, 1);
    }
  }, [rig, phenotype, phenotypeRef]);

  useFrame((_, elapsed) => {
    const pose = poseRef.current;
    if (!rig || !pose) return;
    const dt = Math.min(0.1, elapsed);
    const { minY, maxY } = species.habitat;
    rig.pose(pose, dt, (pose.altitudeY - minY) / Math.max(0.2, maxY - minY));
    applyPhenotypeToBirdRig(rig, phenotypeRef?.current ?? phenotype, 1 - Math.exp(-dt * 8));
  });

  return rig ? <primitive object={rig.object} /> : null;
}
