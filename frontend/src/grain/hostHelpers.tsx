import { useLayoutEffect, useRef, type CSSProperties, type ReactNode } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { OrbitControls as CameraControls, Vector3, type Group } from './scene';
import { useFrame, useThree } from './host';

type Labels = {
  position: readonly [number,number,number];
  className?: string;
  pointerEvents?: CSSProperties['pointerEvents'];
  center?: boolean;
  zIndexRange?: readonly [number,number];
  children: ReactNode;
};
/** Project the actual scene anchor into the canvas parent's CSS coordinates. */
export function Html({position,className,pointerEvents,center,zIndexRange=[10,0],children}: Labels) {
  const {gl} = useThree();
  const marker = useRef<Group>(null);
  const view = useRef<{root:Root; div:HTMLDivElement} | null>(null);
  const projected = useRef(new Vector3());
  useLayoutEffect(() => {
    const parent = gl.domElement.parentElement;
    if (!parent) return;
    const div = document.createElement('div');
    Object.assign(div.style,{position:'absolute',top:'0px',left:'0px',visibility:'hidden',whiteSpace:'nowrap'});
    parent.appendChild(div);
    const root = createRoot(div);
    view.current = {root,div};
    return () => {
      view.current = null;
      div.remove();
      queueMicrotask(()=>root.unmount());
    };
  },[gl]);
  useLayoutEffect(() => {
    if (!view.current) return;
    const {div,root} = view.current;
    div.className = className ?? '';
    div.style.pointerEvents = pointerEvents ?? 'auto';
    root.render(children);
  },[children,className,pointerEvents,gl]);
  useFrame(({camera,size}) => {
    if (!view.current || !marker.current) return;
    const {style} = view.current.div;
    camera.updateMatrixWorld();
    const p = marker.current.getWorldPosition(projected.current).project(camera);
    const shown = Math.abs(p.x) <= 1 && Math.abs(p.y) <= 1 && Math.abs(p.z) <= 1;
    style.visibility = shown ? 'visible' : 'hidden';
    if (!shown) return;
    style.zIndex = String(Math.round(zIndexRange[0]+(zIndexRange[1]-zIndexRange[0])*(Math.max(0,p.z))));
    style.transform = 'translate3d('+ (1+p.x)*size.width/2 +'px,' + (1-p.y)*size.height/2 + 'px,0)' +
      (center ? ' translate(-50%,-50%)' : '');
  });
  return <group ref={marker} position={position}/>;
}

type OrbitOptions = {
  target: readonly [number,number,number]; minDistance?: number; maxDistance?: number; maxPolarAngle?: number;
};
export function OrbitControls({target:[x,y,z],minDistance=.1,maxDistance=Infinity,maxPolarAngle=Math.PI}: OrbitOptions) {
  const {camera,gl,invalidate} = useThree();
  const current = useRef<CameraControls | null>(null);
  useLayoutEffect(() => {
    const canvas = gl.domElement;
    const controls = new CameraControls(camera,canvas);
    controls.target.set(x,y,z);
    controls.minDistance = minDistance;
    controls.maxDistance = maxDistance;
    controls.syncFromCamera();
    current.current = controls;
    const input = ['pointerdown','pointermove','pointerup','wheel','keydown'] as const;
    for (const event of input) canvas.addEventListener(event,invalidate);
    invalidate();
    return () => {
      for (const event of input) canvas.removeEventListener(event,invalidate);
      controls.dispose();
      current.current = null;
    };
  },[gl,camera,x,y,z,minDistance,maxDistance,invalidate]);
  useFrame(() => {
    const controls = current.current;
    if (!controls) return;
    const moved = controls.update();
    if (moved) {
      const p = camera.position;
      const radius = p.distanceTo(controls.target);
      const horizontal = Math.hypot(p.x-x,p.z-z);
      if (radius && Math.atan2(horizontal,p.y-y) > maxPolarAngle) {
        const factor = radius * Math.sin(maxPolarAngle) / (horizontal || 1);
        p.set(x + (p.x-x)*factor, y+radius*Math.cos(maxPolarAngle), z+(p.z-z)*factor);
        camera.lookAt(x,y,z);
        controls.syncFromCamera();
      }
      invalidate();
    }
  },-1);
  return null;
}
