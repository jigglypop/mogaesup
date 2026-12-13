import { act, createContext, createRef, useContext } from 'react';
import { createRoot as createDomRoot } from 'react-dom/client';
import { describe, expect, it, vi } from 'vitest';
import { Canvas, createRoot, _roots, useFrame, useThree } from './host';
import { BoxGeometry, Group, Mesh, MeshBasicMaterial, PointLight, Vector3 } from './scene';
import { EdgesGeometry, IcosahedronGeometry, RingGeometry } from './shapes';

async function testHost() {
  const canvas = document.createElement('canvas');
  canvas.getBoundingClientRect = () => new DOMRect(0,0,600,400);
  const root = createRoot(canvas);
  const gl = {
    domElement: canvas, outputColorSpace:'', toneMapping:0,
    setClearColor: vi.fn(), setSize:vi.fn(), setPixelRatio:vi.fn(), render:vi.fn(), dispose:vi.fn(),
  };
  await root.configure({ gl, frameloop:'never', dpr:1, camera:{position:[0,0,5]},
    size:{width:600,height:400,left:0,top:0} });
  const state = () => _roots.get(canvas)!.store.getState();
  return { root, state, canvas, gl };
}

describe('Thousand React host', () => {
  it('mounts exact props and attachments and drives only the owner’s manual clock', async () => {
    const {root,state,canvas,gl} = await testHost();
    const child = createRef<Mesh>();
    const light = createRef<PointLight>();
    const calls: number[][] = [];
    function Slot({offset}:{offset:number}) {
      const scene = useThree(s=>s.scene);
      useFrame(({clock},dt)=>calls.push([clock.elapsedTime,dt,scene.children.length]),1);
      useFrame(()=>calls.push([-1]),-100);
      return <group position={[1,0,0]} rotation={[0,Math.PI/2,0]} scale={2}>
        <mesh ref={child} position={[0,0,offset]}><boxGeometry args={[2,3,4]}/><meshBasicMaterial color="#ff0000"/></mesh>
        <pointLight ref={light} position-y={offset}/>
      </group>;
    }
    await act(async()=>{root.render(<Slot offset={3}/>);});
    expect(state().internal.active).toBe(true);
    expect(child.current?.geometry).toBeInstanceOf(BoxGeometry);
    expect(child.current?.material).toBeInstanceOf(MeshBasicMaterial);
    expect((child.current?.material as MeshBasicMaterial).color.r).toBe(1);
    expect(child.current?.getWorldPosition(new Vector3()).x).toBeCloseTo(7,10);
    expect(light.current?.position.y).toBe(3);
    state().advance(.25,false);
    expect(calls).toEqual([[-1],[.25,.25,1]]);
    await act(async()=>{root.render(<Slot offset={2}/>);});
    expect(child.current?.getWorldPosition(new Vector3()).x).toBeCloseTo(5,10);
    state().advance(.375,false);
    expect(calls.at(-1)).toEqual([.375,.125,1]);
    expect(gl.render).not.toHaveBeenCalled();
    await act(async()=>root.unmount());
    expect(_roots.has(canvas)).toBe(false);
    expect(child.current).toBeNull();
    expect(gl.dispose).not.toHaveBeenCalled();
  });
  it('preserves keyed order, existing primitive children, and external resource ownership', async () => {
    const {root,state} = await testHost();
    const model = new Group(), mesh = new Mesh();
    model.add(mesh);
    const dispose = vi.spyOn(model,'dispose');
    const view = (ids:string[]) => <>{ids.map(key=>key==='model' ?
        <primitive key={key} object={model} name={key}/> : <group key={key} name={key}/>)}</>;
    await act(async()=>{root.render(view(['a','model','b']));});
    await act(async()=>{root.render(view(['b','model','c','a']));});
    expect(state().scene.children.map(o=>o.name)).toEqual(['b','model','c','a']);
    await act(async()=>root.unmount());
    expect(model.parent).toBeNull();
    expect(model.children).toEqual([mesh]);
    expect(dispose).not.toHaveBeenCalled();
  });
  it('bubbles hits in distance order and respects stopPropagation on overlapping objects', async () => {
    const {root,canvas,state} = await testHost();
    const near = vi.fn(), far = vi.fn();
    await act(async()=>{root.render(<>
      <group onClick={e=>{near(e.point.z);e.stopPropagation();}}>
        <mesh position={[0,0,1]}><boxGeometry/></mesh>
      </group>
      <mesh onClick={far}><boxGeometry/></mesh>
    </>);});
    state().advance(1,false);
    canvas.dispatchEvent(new MouseEvent('click',{clientX:300,clientY:200}));
    expect(near).toHaveBeenCalledTimes(1);
    expect(near.mock.calls[0]![0]).toBeCloseTo(1.5,5);
    expect(far).not.toHaveBeenCalled();
    await act(async()=>root.unmount());
  });
  it('forwards changing ancestor contexts and retires owned renderers exactly once', async () => {
    const Value = createContext('outside');
    const host = document.body.appendChild(document.createElement('div'));
    const dom = createDomRoot(host);
    const dispose = vi.fn();
    const makeRenderer = vi.fn(({ canvas }: { canvas: HTMLCanvasElement }) => ({
      domElement: canvas, outputColorSpace:'', toneMapping:0, dispose,
      setClearColor: vi.fn(), setSize: vi.fn(), setPixelRatio: vi.fn(), render: vi.fn(),
    }));
    const result = createRef<Group>();
    function Child() { return <group name={useContext(Value)} ref={result} />; }
    const tree = (name: string) => <Value.Provider value={name}>
      <Canvas gl={makeRenderer} frameloop="never"><Child /></Canvas>
    </Value.Provider>;
    try {
      await act(async () => dom.render(tree('first')));
      expect(result.current?.name).toBe('first');
      const group = result.current;
      await act(async () => dom.render(tree('second')));
      expect(result.current?.name).toBe('second');
      expect(result.current).toBe(group);
      expect(makeRenderer).toHaveBeenCalledTimes(1);
    } finally {
      await act(async () => dom.unmount());
      host.remove();
    }
    expect(dispose).toHaveBeenCalledTimes(1);
  });
  it('generates closed rings, subdivided icosahedra and only the twelve box edges', () => {
    expect(new RingGeometry(.5,1,24).index?.count).toBe(144);
    const points = new IcosahedronGeometry(.5,1).getAttribute('position')!;
    expect(points.count).toBe(240);
    for(let i=0;i<points.count;i++) expect(Math.hypot(points.getX(i),points.getY(i),points.getZ(i))).toBeCloseTo(.5,6);
    expect(new EdgesGeometry(new BoxGeometry()).getAttribute('position')?.count).toBe(24);
  });
});
