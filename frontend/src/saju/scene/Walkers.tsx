import { useContext, useEffect, useMemo, useRef, useState, type RefObject } from 'react';
import { PassengerHull, type BoatRide } from './BeachBoat';
import { SEAT_HEIGHT } from './surfBeach';

import { useFrame, useThree } from '../../grain/host';
import { AnimationMixer, CanvasTexture, DoubleSide, LoopOnce, LoopRepeat, MeshStandardMaterial, SRGBColorSpace, Vector3, type AnimationAction, type AnimationClip, type Group, type Object3D } from '../../grain/scene';
import { clone as cloneSkinned } from '../../grain/animation';

import { balloonElement } from '../../minihome/balloons/dom';
import { DEFAULT_BALLOON, PERSON_COLORS, balloonOf, readableInk } from '../../minihome/balloons/designs';
import '../../minihome/balloons/balloons.css';
import { SELF, type Action, type VillageRoom } from '../live';
import { loadDogModel, type DogModel } from './dogModel';
import { climbed, useGround } from './levels';
import { makeAhead } from './look';
import { placeWalkerBody, walkerShadowMap, walkerSole, WalkerGroundingContext, type WalkerShadow } from './walkerGround';
import { seaWalker, support, walkBasis, walkStep, walkerCapture, type Drive, type WalkArea } from './seaWalker';
import { WATER_LEVEL } from './waterLevel';

/** A stable name-tag fill for someone who is not the viewer, from the same six colours the live room uses. */
function tagColor(id: string): string {
  return PERSON_COLORS[[...id].reduce((sum, char) => sum + char.charCodeAt(0), 0) % PERSON_COLORS.length]!;
}

// The people in a home's room, each as their own guardian dog about its island: the viewer's own, which walks (or, a
// long way off, runs) where they press the ground, a flag showing where it is going, and jumps, waves, cheers and
// dances when asked; and everyone else's, eased toward where they last said they were, doing what they said. Over each
// head their name, and what they say in a cloud for a while (a layer of the page's own, placed every frame).

/** How tall a walker stands, in metres (a home's own dog is 1.44); how fast one walks and runs (metres a second). */
const HEIGHT = 1.3;
/** A jump: how high, and how long it is in the air (seconds). */
const JUMP_HEIGHT = 0.9;
const JUMP_TIME = 0.62;
/** How long a move played once lasts when its dog has no clip for it (seconds). */
const MOVE_TIME = 1.6;
/** How quickly another walker is eased toward where they said they were, and turned. */
const FOLLOW = 10;
/** How high over the ground a walker's name and cloud are. */
const OVER = HEIGHT + 0.25;

/** What the page can ask of the viewer's own dog, and where it is (`at`, null while it is not on the island). */
export type WalkerControl = {
  goal: [number, number, number] | null;
  drive?: Drive | null;
  area?: WalkArea;
  run: boolean;
  asked: { action: Action; at: number } | null;
  at?: readonly [number, number, number] | null;
  /** Optional world `(x, z)` to turn the viewer's dog toward when starting a one-shot move (e.g. calling the pet). */
  face?: readonly [number, number] | null;
  /** Timestamp (`performance.now()`) of the last pet call, driving expanding golden call ripples around the viewer. */
  callPulseAt?: number;
};
const GOING = new Set<Action>(['walk', 'run']);
const ONCE = new Set<Action>(['jump', 'wave', 'cheer', 'dance']);

const dogs = new Map<string, DogModel>();

/** Dog `id`'s model once it has arrived; null until then (or if it cannot be had). */
/** Whether `object`'s shaders have been made, in the background (see makeAhead), since there was something to make. */
function useMadeAhead(object: Object3D | null): boolean {
  const gl = useThree((state) => state.gl);
  const scene = useThree((state) => state.scene);
  const [made, setMade] = useState<Object3D | null>(null);
  useEffect(() => {
    if (!object) return undefined;
    let live = true;
    void makeAhead(gl, object, scene).then(() => live && setMade(object));
    return () => {
      live = false;
    };
  }, [object, gl, scene]);
  return !!object && made === object;
}

function useDogModel(id: string): DogModel | null {
  const [model, setModel] = useState<DogModel | null>(() => dogs.get(id) ?? null);
  useEffect(() => {
    let live = true;
    const known = dogs.get(id);
    if (known) {
      setModel(known);
      return undefined;
    }
    loadDogModel(id).then(
      (loaded) => {
        dogs.set(id, loaded);
        if (live) setModel(loaded);
      },
      () => undefined,
    );
    return () => {
      live = false;
    };
  }, [id]);
  return model;
}

/** A clip held to its place: its root's way across the ground taken out, so a dog moves only as the page moves it. */
function inPlace(clip: AnimationClip): AnimationClip {
  const held = clip.clone();
  const root = held.tracks.find((track) => track.name.endsWith('.position'));
  if (root) {
    const values = root.values;
    const [x, z] = [values[0]!, values[2]!];
    for (let at = 0; at < values.length; at += 3) {
      values[at] = x;
      values[at + 2] = z;
    }
  }
  return held;
}

/** One dog as a walker: its own copy of the model, playing what `action()` says (a move once, each time `moves()` counts one). */
function Figure({ seamId, dog, action, moves, holder, aboard = false }: { seamId: string; dog: string; action: () => Action; moves: () => number; holder: RefObject<Group | null>; aboard?: boolean }) {
  const model = useDogModel(dog);
  const grounded = useContext(WalkerGroundingContext);
  const body = useRef<Group>(null);
  const shadow = useRef<WalkerShadow>(null);
  const made = useMemo(() => {
    if (!model) return null;
    const figure: Object3D = model.clips ? cloneSkinned(model.scene) : model.scene.clone();
    figure.traverse((part) => {
      part.castShadow = true;
      part.frustumCulled = false;
    });
    const mixer = model.clips ? new AnimationMixer(figure) : null;
    const actions = new Map<Action, AnimationAction>();
    if (mixer && model.clips) {
      for (const [name, clip] of Object.entries(model.clips) as [Action, AnimationClip | undefined][]) {
        if (!clip) continue;
        const played = mixer.clipAction(inPlace(clip));
        if (ONCE.has(name)) {
          played.setLoop(LoopOnce, 1);
          played.clampWhenFinished = true;
        } else played.setLoop(LoopRepeat, Infinity);
        actions.set(name, played);
      }
      actions.get('idle')?.play();
    }
    return { figure, mixer, actions, sole: grounded ? walkerSole(figure) : null };
  }, [model, grounded]);
  // Shown once its shaders are made, in the background: one who comes into the room stalled everyone's picture for a
  // quarter of a second in the frame they were first drawn.
  const ready = useMadeAhead(made?.figure ?? null);
  const state = useRef({ action: 'idle' as Action, moves: -1, playing: null as AnimationAction | null, since: 0, hop: 0 });
  useFrame((_, elapsed) => {
    if (!made) return;
    const delta = Math.min(0.1, elapsed);
    const now = action();
    const count = moves();
    const was = state.current;
    if (was.moves < 0) was.moves = count;
    const fresh = ONCE.has(now) && count !== was.moves;
    if (now !== was.action || fresh) {
      const next = made.actions.get(now) ?? (now === 'run' ? made.actions.get('walk') : undefined) ?? made.actions.get('idle');
      if (next && next !== was.playing) {
        next.reset().play();
        if (was.playing) was.playing.crossFadeTo(next, now === 'jump' ? 0.08 : 0.2, false);
        else made.actions.get('idle')?.crossFadeTo(next, 0.2, false);
      } else if (next && fresh) next.reset().play();
      if (next) next.timeScale = now === 'run' && !made.actions.has('run') ? 1.8 : 1;
      was.playing = next ?? null;
      was.action = now;
      was.since = 0;
      if (now === 'jump') was.hop = 0;
    }
    was.moves = count;
    was.since += delta;
    made.mixer?.update(delta);
    // A move played once goes back to standing when it is over.
    const done = was.playing && ONCE.has(was.action) && !was.playing.isRunning();
    if (done || (ONCE.has(was.action) && !was.playing && was.since > MOVE_TIME)) {
      const idle = made.actions.get('idle');
      if (idle && was.playing) {
        idle.reset().play();
        was.playing.crossFadeTo(idle, 0.25, false);
      }
      was.playing = idle ?? null;
      was.action = 'idle';
    }
    // In the air while it jumps; a dog without clips hops as it goes, or nods/bounces when waving to call its pet.
    let lift = 0;
    let leanX = 0;
    if (was.action === 'jump' && was.since < JUMP_TIME) {
      const t = was.since / JUMP_TIME;
      lift = 4 * JUMP_HEIGHT * t * (1 - t);
    } else if (was.action === 'wave' && !made.actions.has('wave') && was.since < MOVE_TIME) {
      const env = Math.sin((was.since / MOVE_TIME) * Math.PI);
      lift = Math.abs(Math.sin(was.since * 9.5)) * 0.14 * env;
      leanX = 0.14 * Math.sin(was.since * 9.5) * env;
    } else if (!made.mixer && GOING.has(was.action)) {
      was.hop += delta * (was.action === 'run' ? 18 : 11);
      lift = Math.abs(Math.sin(was.hop)) * 0.12;
    }
    const wet = holder.current?.userData['immersion'];
    const immersion = typeof wet === 'number' ? wet : 0;
    if (immersion > 0 && now !== 'jump') {
      // Transition continuously from dry stepping to paddling as the feet
      // leave the bottom. The same rig and action still drive the limbs.
      const phase = was.since * (GOING.has(now) ? 7.5 : 3.1);
      leanX += immersion * ((GOING.has(now) ? .13 : .04) + .035 * Math.sin(phase));
      lift = lift * (1-immersion) + immersion * (.023 + .023 * Math.sin(phase));
    }
    made.figure.rotation.x = leanX;
    if (made.sole) {
      if (body.current && shadow.current) {
        placeWalkerBody(body.current, shadow.current, made.sole(), lift, aboard || now === 'sail' || immersion > 0);
      }
    } else made.figure.position.y = lift / HEIGHT;
  });
  useEffect(() => () => void made?.mixer?.stopAllAction(), [made]);
  if (!made || !ready) return null;
  return (
    <group ref={holder} userData={{seamId}}>
      {aboard && <PassengerHull />}
      {grounded && (
        <mesh ref={shadow} position={[0, 0, 0.05]} rotation={[-Math.PI / 2, 0, 0]} raycast={() => undefined}>
          <planeGeometry args={[1.12, 0.88]} />
          <meshBasicMaterial map={walkerShadowMap()} color="#172637" transparent opacity={0.34} depthWrite={false} toneMapped={false} />
        </mesh>
      )}
      <group ref={body} scale={HEIGHT}>
        <primitive object={made.figure} />
      </group>
    </group>
  );
}

const poleMaterial = new MeshStandardMaterial({ color: '#5c4636', roughness: 0.72 });
const finialMaterial = new MeshStandardMaterial({ color: '#e6c27a', roughness: 0.32, metalness: 0.55 });
const ringMaterial = new MeshStandardMaterial({ color: '#e6c27a', roughness: 0.45, transparent: true, opacity: 0.55, emissive: '#e6c27a', emissiveIntensity: 0.25 });

/** A swallowtail pennant, drawn once: cloth, a dark edge, a mark. */
function pennantMaterial(): MeshStandardMaterial {
  const canvas = document.createElement('canvas');
  canvas.width = 160;
  canvas.height = 96;
  const context = canvas.getContext('2d');
  const material = new MeshStandardMaterial({ color: '#d85a48', roughness: 0.62, side: DoubleSide });
  if (!context) return material;
  context.fillStyle = '#f3e2c4';
  context.beginPath();
  context.moveTo(4, 8);
  context.lineTo(150, 48);
  context.lineTo(4, 88);
  context.closePath();
  context.fill();
  context.strokeStyle = '#8c3d32';
  context.lineWidth = 6;
  context.stroke();
  context.fillStyle = '#8c3d32';
  context.beginPath();
  context.arc(46, 48, 9, 0, Math.PI * 2);
  context.fill();
  const map = new CanvasTexture(canvas);
  map.colorSpace = SRGBColorSpace;
  material.map = map;
  material.color.set('#ffffff');
  return material;
}

/** The flag where the viewer's dog is going, planted with a little bounce, the ring on the ground pulsing. */
function GoalFlag({ control }: { control: RefObject<WalkerControl> }) {
  const ground = useGround();
  const flag = useRef<Group>(null);
  const cloth = useRef<Group>(null);
  const ring = useRef<Group>(null);
  const clothMaterial = useMemo(() => pennantMaterial(), []);
  useEffect(() => () => {
    clothMaterial.map?.dispose();
    clothMaterial.dispose();
  }, [clothMaterial]);
  const gl = useThree((state) => state.gl);
  const scene = useThree((state) => state.scene);
  // Its shaders are made now, in the background, not in the frame a press first sets it down (that stalled the walk a
  // few hundred milliseconds).
  useEffect(() => {
    if (flag.current) void makeAhead(gl, flag.current, scene);
  }, [gl, scene]);
  const placed = useRef<{ x: number; z: number; at: number } | null>(null);
  useFrame(() => {
    const group = flag.current;
    if (!group) return;
    const goal = control.current.goal;
    if (!goal) {
      group.visible = false;
      placed.current = null;
      return;
    }
    const now = performance.now() / 1000;
    if (!placed.current || placed.current.x !== goal[0] || placed.current.z !== goal[2]) placed.current = { x: goal[0], z: goal[2], at: now };
    const since = now - placed.current.at;
    group.visible = true;
    // On top of the blocks stacked where it is going.
    const foot = ground(goal[0], goal[2]) || Math.max(WATER_LEVEL,control.current.area?.height(goal[0],goal[2]) ?? 0);
    group.position.set(goal[0], foot, goal[2]);
    // Dropped in: down from a little above, settling with a bounce.
    const drop = Math.max(0, 1 - since / 0.25);
    const settle = since < 0.5 ? Math.sin(since * 25) * 0.08 * (1 - since / 0.5) : 0;
    group.scale.setScalar(1 + settle);
    group.position.y = foot + drop * drop * 0.6;
    if (cloth.current) cloth.current.rotation.y = Math.sin(now * 5) * 0.25;
    if (ring.current) ring.current.scale.setScalar(0.85 + 0.25 * ((now * 1.5) % 1));
  });
  return (
    <group ref={flag} visible={false}>
      {/* No shadow: a marker comes and goes, and a shadow's own shaders would be made the first time it came. */}
      <mesh material={poleMaterial} position={[0, 0.52, 0]}>
        <cylinderGeometry args={[0.012, 0.02, 1.05, 8]} />
      </mesh>
      <mesh material={finialMaterial} position={[0, 1.08, 0]}>
        <sphereGeometry args={[0.038, 12, 8]} />
      </mesh>
      <group ref={cloth} position={[0.02, 0.9, 0]}>
        <mesh material={clothMaterial} position={[0.2, 0, 0]}>
          <planeGeometry args={[0.42, 0.26]} />
        </mesh>
      </group>
      <group ref={ring}>
        <mesh material={ringMaterial} position={[0, 0.02, 0]} rotation={[-Math.PI / 2, 0, 0]}>
          <ringGeometry args={[0.28, 0.36, 32]} />
        </mesh>
      </group>
    </group>
  );
}

const CALL_WAVE_DURATION = 1.4;

/** Expanding golden sound-wave rings around the viewer's feet whenever they call their pet. */
function CallWave({ control }: { control: RefObject<WalkerControl> }) {
  const ground = useGround();
  const outer = useRef<Group>(null);
  const ring1 = useRef<Group>(null);
  const ring2 = useRef<Group>(null);
  const mat1 = useMemo(
    () =>
      new MeshStandardMaterial({
        color: '#f5b942',
        emissive: '#f5b942',
        emissiveIntensity: 0.45,
        roughness: 0.35,
        transparent: true,
        opacity: 0.75,
        depthWrite: false,
      }),
    [],
  );
  const mat2 = useMemo(
    () =>
      new MeshStandardMaterial({
        color: '#f5b942',
        emissive: '#f5b942',
        emissiveIntensity: 0.35,
        roughness: 0.35,
        transparent: true,
        opacity: 0.55,
        depthWrite: false,
      }),
    [],
  );
  useEffect(() => () => {
    mat1.dispose();
    mat2.dispose();
  }, [mat1, mat2]);

  useFrame(() => {
    const group = outer.current;
    if (!group) return;
    const pulseAt = control.current.callPulseAt;
    const at = control.current.at;
    if (!pulseAt || !at) {
      group.visible = false;
      return;
    }
    const elapsed = (performance.now() - pulseAt) / 1000;
    if (elapsed < 0 || elapsed > CALL_WAVE_DURATION) {
      group.visible = false;
      return;
    }
    group.visible = true;
    const foot = ground(at[0], at[2]) || Math.max(WATER_LEVEL,control.current.area?.height(at[0],at[2]) ?? 0);
    group.position.set(at[0], foot + 0.03, at[2]);

    const p1 = Math.min(1, elapsed / (CALL_WAVE_DURATION * 0.8));
    if (ring1.current) {
      ring1.current.scale.setScalar(0.75 + p1 * 3.1);
      mat1.opacity = (1 - p1) * 0.78;
    }
    const p2 = Math.max(0, Math.min(1, (elapsed - 0.24) / (CALL_WAVE_DURATION * 0.8)));
    if (ring2.current) {
      ring2.current.visible = elapsed >= 0.24;
      ring2.current.scale.setScalar(0.75 + p2 * 3.1);
      mat2.opacity = (1 - p2) * 0.62;
    }
  });

  return (
    <group ref={outer} visible={false}>
      <group ref={ring1}>
        <mesh material={mat1} rotation={[-Math.PI / 2, 0, 0]}>
          <ringGeometry args={[0.38, 0.5, 36]} />
        </mesh>
      </group>
      <group ref={ring2} visible={false}>
        <mesh material={mat2} rotation={[-Math.PI / 2, 0, 0]}>
          <ringGeometry args={[0.38, 0.48, 36]} />
        </mesh>
      </group>
    </group>
  );
}

const point = new Vector3();

/**
 * Everyone in `room` on the island, the viewer's own dog (`own`) from `start`, as `control` asks (where to go, a move
 * to make); names and what they say placed in `layer`.
 */
export function Walkers({
  room,
  own,
  name,
  start,
  control,
  ride = null,
  layer,
  balloon = DEFAULT_BALLOON,
  avatar = null,
}: {
  room: VillageRoom;
  own: string | null;
  name: string;
  /** The viewer's profile picture, shown with their name. */
  avatar?: string | null;
  start: [number, number, number];
  control: RefObject<WalkerControl>;
  ride?: BoatRide | null;
  layer: RefObject<HTMLDivElement | null>;
  /** The viewer's balloon design (`HomeProfile.balloon`); others talk in glass until the room carries theirs. */
  balloon?: string;
}) {
  const camera = useThree((state) => state.camera);
  const size = useThree((state) => state.size);
  const grounded = useContext(WalkerGroundingContext);
  // The ground under a walker: the blocks stacked on the island raise it, and a walker steps up onto them. Where a
  // walker says it is stays on the lawn's level (the room counts their steps along the ground); how high they stand
  // there is read from the island by everyone who sees them.
  const ground = useGround();
  /** How high the viewer's own dog stands over the lawn; none until it has stood somewhere. */
  const lift = useRef<number | null>(null);
  // A move asked before this island's walk began (another island's, or before placing something) is not played again.
  const mine = useRef({ position: [...start] as [number, number, number], facing: 0, action: 'idle' as Action, moves: 0, asked: control.current.asked?.at ?? 0, busy: 0 });
  const shown = useRef(new Map<string, { position: Vector3; facing: number; lift: number }>());
  const landing = useRef<[number, number, number] | null>(null);
  /** The labels' parts, found once each time the labels change (`labelled` counts the changes). */
  const labelled = useRef(0);
  const tags = useRef<{ of: HTMLElement | null; version: number; list: { id: string; element: HTMLElement; cloud: HTMLElement | null; words: Element | null }[] }>({ of: null, version: -1, list: [] });
  const holders = useRef(new Map<string, RefObject<Group | null>>());
  const holderOf = (id: string) => {
    let holder = holders.current.get(id);
    if (!holder) {
      holder = { current: null };
      holders.current.set(id, holder);
    }
    return holder;
  };
  useEffect(() => {
    mine.current = { position: [...start] as [number, number, number], facing: 0, action: 'idle', moves: 0, asked: control.current.asked?.at ?? 0, busy: 0 };
    control.current.goal = null;
    lift.current = null;
    // `start` is where the viewer stands as they come to an island (its key stands for it).
  }, [start.join(',')]); // eslint-disable-line react-hooks/exhaustive-deps
  // Off the island, the viewer's dog is nowhere the camera could follow.
  useEffect(() => {
    const held = control.current;
    return () => {
      held.at = null;
      held.drive = null;
      seaWalker.state = 'inactive';
      seaWalker.ready = false;
      const bench = walkerCapture();
      if (bench) delete bench.walker;
    };
  }, [control, own]);

  useFrame((_, elapsed) => {
    const delta = Math.min(0.1, elapsed);
    const floorAt = (x:number,z:number) => ground(x,z) || control.current.area?.height(x,z) || 0;
    // The viewer's own: a move asked for, else toward the ground pressed, turning to face the way.
    if (own) {
      const me = mine.current;
      const ask = control.current;
      const basis = camera.matrixWorld.elements;
      const forward = walkBasis(basis[0]!,basis[2]!);
      const bench = walkerCapture();
      if (bench?.walkerStart && !ride) {
        const seed = bench.walkerStart;
        delete bench.walkerStart;
        if (Number.isFinite(seed.x) && Number.isFinite(seed.z)) {
          me.position = [seed.x,0,seed.z];
          me.facing = Number.isFinite(seed.facing) ? seed.facing! : 0;
          me.busy = 0;
          ask.goal = null;
        }
      }
      if (landing.current && !ride) {
        me.position = [...landing.current];
        landing.current = null;
      }
      if (!ride && ask.asked && ask.asked.at !== me.asked) {
        me.asked = ask.asked.at;
        me.action = ask.asked.action;
        me.moves += 1;
        me.busy = ask.asked.action === 'jump' ? JUMP_TIME : ask.asked.action === 'dance' ? 4 : MOVE_TIME;
        // Waving, cheering and dancing stand still; a jump goes on where it was going.
        if (ask.asked.action !== 'jump') ask.goal = null;
        if (ask.face) {
          const fdx = ask.face[0] - me.position[0];
          const fdz = ask.face[1] - me.position[2];
          if (Math.hypot(fdx, fdz) > 0.08) me.facing = Math.atan2(fdx, fdz);
          ask.face = null;
        }
      }
      me.busy = Math.max(0, me.busy - delta);
      const target = ask.goal;
      let going: Action | null = null;
      if (ride) {
        const pose = ride.pose();
        me.position = [pose.x, pose.y + SEAT_HEIGHT, pose.z];
        me.facing = pose.facing;
        me.busy = 0;
        ask.goal = null;
        me.asked = ask.asked?.at ?? me.asked;
        going = 'sail';
        landing.current = ride.landing;
      } else if ((target || ask.drive) && delta > 0 && (me.busy === 0 || me.action === 'jump')) {
        const initial = support(floorAt(me.position[0],me.position[2]));
        const running = ask.run || !!(target && me.action === 'run' && Math.hypot(target[0]-me.position[0],target[2]-me.position[2]) > 1);
        const next = walkStep(me.position,target,ask.drive ?? null,forward,running,delta,initial.immersion,ask.area);
        if (!next) ask.goal = null;
        else {
          me.position = [next.x,0,next.z];
          me.facing = next.facing;
          going = next.running ? 'run' : 'walk';
        }
      }
      if (me.busy === 0 || (going && me.action !== 'jump')) me.action = going ?? (ONCE.has(me.action) && me.busy > 0 ? me.action : 'idle');
      room.move(me.position, me.facing, me.action, me.moves);
      ask.at = me.position;
      const contact = support(ride ? 0 : floorAt(me.position[0],me.position[2]));
      const under = contact.y;
      lift.current = grounded || lift.current === null ? under : climbed(lift.current, under, delta);
      const holder = holders.current.get(SELF)?.current;
      if (holder) {
        holder.position.set(me.position[0], me.position[1] + lift.current, me.position[2]);
        holder.rotation.y = me.facing;
        holder.userData['immersion'] = contact.immersion;
      }
      seaWalker.x = me.position[0]; seaWalker.z = me.position[2];
      seaWalker.y = me.position[1]+lift.current;
      seaWalker.action = me.action; seaWalker.facing = me.facing;
      seaWalker.depth = contact.depth;
      seaWalker.state = ride ? 'sail' : contact.state;
      seaWalker.forwardX = forward.x; seaWalker.forwardZ = forward.z;
      seaWalker.ready = !!holder;
      seaWalker.frame++;
      if (bench) bench.walker = { ...seaWalker };
    }
    // Everyone else, eased toward where they last were.
    const ease = 1 - Math.exp(-delta * FOLLOW);
    for (const [id, walker] of room.others) {
      let at = shown.current.get(id);
      if (!at) {
        at = { position: new Vector3(...walker.position), facing: walker.facing, lift: ground(walker.position[0], walker.position[2]) };
        shown.current.set(id, at);
      }
      at.position.lerp(point.set(...walker.position), ease);
      const contact = support(walker.action === 'sail' ? 0 : floorAt(at.position.x,at.position.z));
      const under = contact.y;
      at.lift = grounded ? under : climbed(at.lift, under, delta);
      const turn = Math.atan2(Math.sin(walker.facing - at.facing), Math.cos(walker.facing - at.facing));
      at.facing += turn * ease;
      const holder = holders.current.get(id)?.current;
      if (holder) {
        holder.position.set(at.position.x, at.position.y + at.lift, at.position.z);
        holder.rotation.y = at.facing;
        holder.userData['immersion'] = contact.immersion;
      }
    }
    for (const id of shown.current.keys()) {
      if (room.others.has(id)) continue;
      shown.current.delete(id);
      holders.current.delete(id);
    }
    // Names and clouds over their heads (the labels' parts found again only when the labels change, see Labels).
    const host = layer.current;
    if (!host) return;
    if (tags.current.of !== host || tags.current.version !== labelled.current) {
      tags.current = {
        of: host,
        version: labelled.current,
        list: [...host.querySelectorAll<HTMLElement>('[data-walker]')].map((element) => {
          const cloud = element.querySelector<HTMLElement>('.mg-balloon');
          return { id: element.dataset['walker']!, element, cloud, words: cloud?.querySelector('b') ?? null };
        }),
      };
    }
    const now = Date.now();
    for (const { id, element, cloud, words } of tags.current.list) {
      if (id === SELF) {
        const at = mine.current.position;
        point.set(at[0], at[1] + (lift.current ?? 0) + OVER, at[2]);
      } else {
        const at = shown.current.get(id)?.position;
        if (!at) {
          element.style.visibility = 'hidden';
          continue;
        }
        const stood = shown.current.get(id)?.lift ?? 0;
        point.set(at.x, at.y + stood + OVER, at.z);
      }
      point.project(camera);
      const x = (point.x * 0.5 + 0.5) * size.width;
      const y = (-point.y * 0.5 + 0.5) * size.height;
      element.style.transform = `translate(${x.toFixed(1)}px, ${y.toFixed(1)}px) translate(-50%, -100%)`;
      element.style.visibility = point.z > 1 ? 'hidden' : '';
      const said = room.said.get(id);
      if (cloud && words) {
        const showing = !!said && said.until > now;
        if (showing && words.textContent !== said.text) words.textContent = said.text;
        cloud.hidden = !showing;
      }
    }
  }, grounded ? -1 : 0);

  const design = balloonOf(balloon);
  return (
    <>
      {own && <Figure seamId="walker" key={`self:${own}`} dog={own} action={() => mine.current.action} moves={() => mine.current.moves} holder={holderOf(SELF)} />}
      {own && <GoalFlag control={control} />}
      {own && <CallWave control={control} />}
      {room.present.map((id) => {
        const walker = room.others.get(id);
        return walker ? (
          <Figure seamId={"visitor:"+id} key={`${id}:${walker.dog}`} dog={walker.dog} action={() => room.others.get(id)?.action ?? 'idle'} moves={() => room.others.get(id)?.moves ?? 0} holder={holderOf(id)} aboard={walker.action === 'sail'} />
        ) : null;
      })}
      <Labels
        layer={layer}
        ids={[...(own && name ? [SELF] : []), ...room.present]}
        names={(id) => (id === SELF ? name : (room.others.get(id)?.name ?? ''))}
        faces={(id) => (id === SELF ? avatar : (room.others.get(id)?.avatarUrl ?? null))}
        design={design}
        onChange={() => {
          labelled.current += 1;
        }}
      />
    </>
  );
}

/** Keeps one label (a name and a balloon) in `layer` for each of `ids`. */
export function Labels({
  layer,
  ids,
  names,
  faces,
  design,
  onChange,
}: {
  layer: RefObject<HTMLDivElement | null>;
  ids: string[];
  names: (id: string) => string;
  /** Each one's profile picture, or null. */
  faces: (id: string) => string | null;
  design: string;
  /** Told once the labels in `layer` were made again (the frame loop finds their parts anew). */
  onChange: () => void;
}) {
  // A name changed (someone renamed themselves while here) is a change too.
  const key = `${ids.map((id) => `${id}=${names(id)}=${faces(id) ?? ''}`).join('|')}|${design}`;
  useEffect(() => {
    const host = layer.current;
    if (!host) return;
    const wanted = new Set(ids);
    for (const element of [...host.querySelectorAll<HTMLElement>('[data-walker]')]) if (!wanted.has(element.dataset['walker']!)) element.remove();
    for (const id of ids) {
      let element = host.querySelector<HTMLElement>(`[data-walker="${CSS.escape(id)}"]`);
      if (!element) {
        element = document.createElement('div');
        element.className = 'mg-saju-walker';
        element.dataset['walker'] = id;
        element.style.visibility = 'hidden';
        const cloud = balloonElement('', id === SELF ? design : DEFAULT_BALLOON);
        cloud.hidden = true;
        const tag = document.createElement('span');
        tag.className = 'mg-saju-walker-name';
        element.append(cloud, tag);
        host.append(element);
      }
      const tag = element.querySelector<HTMLElement>('.mg-saju-walker-name')!;
      const face = faces(id);
      if (face) {
        const picture = document.createElement('img');
        picture.className = 'mg-saju-walker-face';
        picture.src = face;
        picture.alt = '';
        tag.replaceChildren(picture, document.createTextNode(names(id)));
      } else {
        tag.textContent = names(id);
      }
      if (id === SELF) {
        element.dataset['own'] = '';
        tag.style.removeProperty('--tag');
        tag.style.removeProperty('--tag-ink');
      } else {
        delete element.dataset['own'];
        const fill = tagColor(id);
        tag.style.setProperty('--tag', fill);
        tag.style.setProperty('--tag-ink', readableInk(fill));
      }
      const cloud = element.querySelector<HTMLElement>('.mg-balloon');
      if (cloud) cloud.dataset['design'] = id === SELF ? design : DEFAULT_BALLOON;
    }
    onChange();
  }, [key]); // eslint-disable-line react-hooks/exhaustive-deps
  // Leaving takes the walkers' own labels away and nothing else: the layer is shared (a pet's speech bubble is laid in
  // it too, see CareGarden), and emptying it took the pets' bubbles for good each time the viewer's walker left the
  // picture (placing something, holding a tile brush).
  useEffect(
    () => () => {
      for (const element of [...(layer.current?.querySelectorAll('[data-walker]') ?? [])]) element.remove();
    },
    [layer],
  );
  return null;
}
