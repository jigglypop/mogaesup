// Test-only access to the local Vite module. All actions use the rendered controls.
import { resolve } from 'node:path';
import assert from 'node:assert/strict';
export async function exercise(page,side,dir,save) {
  const shot=label=>page.screenshot({path:resolve(dir,side+'-'+label+'.png')});
  const button=key=>page.getByTestId('rewind-'+key);
  const tick=()=>page.evaluate(()=>probe.time.tick);
  const advance=async n=>page.waitForFunction(to=>probe.time.tick>=to,(await tick())+n,{timeout:30000});
  const snap=()=>page.evaluate(()=>{
    const w=probe.time, e=w.get(w.selected);
    return {tick:w.tick,held:w.held,selected:w.selected,age:w.age,available:w.available,
      state:e && [...e.state],memory:w.memory(), pet:[...w.entities.values()].find(e=>e.kind==='kinematic'&&!e.id.includes(':'))?.state.slice(0,3).join(),
      clocks:[...w.entities.values()].filter(e=>e.id.startsWith('guardian:')).map(e=>e.state[16])};
  });
  const select=async (id,offset=0)=>{
    const p=await page.evaluate(({id,offset})=>{
      const w=probe.time, e=w.get(id);
      if(!e) throw Error('Unknown entity '+id+' / '+[...w.entities.keys()]);
      const m=probe.clip.elements;
      const [x,y,z]=[...e.state.slice(0,3)].map(n=>n/65536);
      const row=i=>m[i]*x+m[i+4]*(y+offset)+m[i+8]*z+m[i+12];
      const rect=document.querySelector('canvas').getBoundingClientRect();
      return [rect.left+rect.width*(1+row(0)/row(3))/2,rect.top+rect.height*(1-row(1)/row(3))/2];
    },{id,offset});
    await page.mouse.click(...p);
    await advance(10);
    const after=await snap();
    console.log('selection',id,p,after.selected,after.state?.slice(0,6));
    await shot('select-'+id.replaceAll(':','-'));
    assert.equal(after.selected,id);
  };
  const hold=async ticks=>{
    const slider=button('range'),rect=await slider.boundingBox();
    await page.mouse.move(rect.x+rect.width-9,rect.y+rect.height/2);
    await page.mouse.down();
    // Use keyboard input while holding the thumb to choose an exact tick.
    await slider.press('End');
    if (!(await snap()).held) {
      await page.mouse.up();
      await page.mouse.down();
    }
    const max=Number(await slider.getAttribute('max'));
    await page.mouse.move(rect.x+9+(rect.width-18)*(1-Math.min(1,ticks/max)),rect.y+rect.height/2,{steps:12});
    await advance(7);
  };
  const check=async(label,before,after,n)=>{
    assert.notDeepEqual(before.state,after.state);
    await shot(label+'-changed');
    await hold(n);
    const restored=await snap();
    await shot(label+'-reversed');
    await advance(32);
    const held=await snap();
    save(label,{before,after,restored,held});
    assert.equal(restored.held,before.selected);
    assert.deepEqual(restored.state,before.state,label+' all integer lanes');
    assert.deepEqual(restored.state,held.state);
    assert.ok(held.tick>restored.tick);
    assert.notDeepEqual(held.clocks,restored.clocks);
    await page.mouse.up();
    await advance(10);
    assert.equal((await snap()).held,null);
    console.log('restored',label,restored.age,held.tick-restored.tick,'ticks',restored.state.length,'lanes');
  };
  await button('toggle').click();
  await advance(5);
  const ids=await page.evaluate(()=>[...probe.time.entities.keys()]);
  console.log('ids',ids);
  let initial;
  if(!side.includes('Family')){
  await select('island-ball');
  initial=await snap();
  await button('impact').click();
  await advance(65);
  const moving=await snap();
  assert.notDeepEqual(initial.state.slice(0,3),moving.state.slice(0,3));
  await button('break').click();
  await advance(33);
  const broken=await snap();
  assert.equal(broken.state[13]&1,1);
  save('motion',{initial,moving,broken});
  await check('ball',initial,broken,185);
  await select('fluid:shallow-cove',-.3);
  const water=await snap();
  await button('impact').click();
  await advance(11);
  await check('water',water,await snap(),100);
  const decor=await page.evaluate(()=>[...probe.time.entities.values()].filter(e=>e.id.startsWith('decor:')).map(e=>[e.id,...[...e.state.slice(0,3)].map(x=>x/65536)]));
  const id=decor.find(([key])=>key==='decor:909cc8e2-4ee5-4191-90bb-fac19fed765c')?.[0];
  if(id){
    await select(id,.45);
    const prop=await snap();
    await button('morph').click();
    await advance(30);
    await check('decor',prop,await snap(),120);
  }
  const building=ids.find(x=>x==='building:ydh2244');
  if(building) {
    await select(building,.7);
    const home=await snap();
    await button('morph').click();
    await advance(35);
    await check('home',home,await snap(),135);
  }
  }
  // The owner's dog idles independently of its ornaments. Use the live camera
  // and current accessory pivot on each attempt, including after a missed pick.
  const owner='guardian:ydh2244';
  const charms=await page.evaluate(id=>[...probe.time.entities.values()]
    .filter(e=>e.attachedTo===id).map(e=>e.id).sort(),owner);
  assert.ok(ids.includes(owner),'owner guardian is mounted');
  assert.ok(charms.length,'owner has an authored charm');
  const cloth=await page.evaluate(ids=>{
    const colors=[];
    probe.scene.traverseVisible(node=>{
      if(!node.geometry || !ids.includes(probe.visual.link(node)?.body.id)) return;
      const c=node.geometry.getAttribute('color');
      if (c && node.material.vertexColors) colors.push([c.getX(0),c.getY(0),c.getZ(0)]);
    });
    return colors;
  },charms);
  assert.ok(cloth.some(([r,g,b])=>r>.7 && g<.06 && b<.06),'visible red flag pigment');
  assert.ok(cloth.some(([r,g,b])=>r>.8 && g>.5 && b<.12),'visible gold flag trim');
  save('charm-colors',cloth);
  const attempts=[];
  const pickMoving=async(targets,body)=>{
    for(let attempt=0;attempt<(body?9:19);attempt++) for(const id of targets){
      const point=await page.evaluate(({id,body,attempt})=>{
        const entity=probe.time.get(id), m=probe.clip.elements;
        const p=[...entity.state.slice(0,3)].map(x=>x/65536);
        if(body) p[1]+=[.82,1.07,.6,.95,.7,1.18,.45,.84,.84][attempt];
        else if(attempt>0 && attempt<=8){
          // A ring's anchor can be in an empty hole. Also try visible mesh
          // centres of this exact charm, projected anew as it moves.
          const options=[];
          probe.scene.traverse(node=>{
            if(!node.visible || !node.geometry || probe.visual.link(node)?.body!==entity) return;
            const a=node.matrixWorld.elements;
            options.push([a[12],a[13],a[14]]);
          });
          if(options.length) p.splice(0,3,...options[(attempt-1)%options.length]);
        }
        const row=i=>m[i]*p[0]+m[i+4]*p[1]+m[i+8]*p[2]+m[i+12];
        if(row(3)<=0) return null;
        const rect=document.querySelector('canvas').getBoundingClientRect();
        let x=rect.left+rect.width*(1+row(0)/row(3))/2,y=rect.top+rect.height*(1-row(1)/row(3))/2;
        if(body && attempt>=7) x+=attempt===7?6:-6;
        if(!body && attempt>=9){
          const [dx,dy]=[[-3,-25],[0,-25],[1,-23],[-6,-24],[4,-24],[0,-3],[3,0],[-3,0],[0,3],[0,-6]][attempt-9];
          x+=dx; y+=dy;
        }
        const under=document.elementFromPoint(x,y);
        if(!under || under.closest('button,input,.mg-rewind,[role="dialog"]')) return null;
        return [x,y];
      },{id,body,attempt});
      if(!point) continue;
      await page.mouse.click(...point);
      await advance(6);
      const selected=await page.evaluate(()=>probe.time.selected);
      attempts.push({id,point,selected});
      if(targets.includes(selected)){
        await page.locator('.mg-rewind[data-entity-id="'+selected+'"]').waitFor({state:'visible',timeout:3500});
        return selected;
      }
    }
    return null;
  };
  const inspectFamily=()=>page.evaluate(({owner,charms})=>{
    const w=probe.time;
    const inspect=id=>{
      const e=w.get(id);
      return {id,matId:e.matId,attachedTo:e.attachedTo,protected:e.protected,destroyed:e.destroyed,
        detached:e.detached,state:[...e.state]};
    };
    return {tick:w.tick,selected:w.selected,held:w.held,age:w.age,dog:inspect(owner),charms:charms.map(inspect)};
  },{owner,charms});
  // A charm is only a few pixels wide in the default village overview.
  for(let i=0;i<4;i++) await page.locator('button[aria-label="확대"]').first().click();
  await advance(52);
  const charm=await pickMoving(charms,false);
  await shot('select-charm');
  save('charm-picks',{owner,charms,attempts});
  assert.ok(charm,'GPU pick on a mounted charm');
  const attached=await inspectFamily();
  const part=family=>family.charms.find(c=>c.id===charm);
  assert.equal(part(attached).matId,9);
  assert.equal(part(attached).detached,false);
  await button('impact').click();
  await advance(5);
  const flying=await inspectFamily();
  await shot('charm-detached');
  assert.ok(part(flying).detached && !part(flying).destroyed);
  assert.notDeepEqual(part(flying).state.slice(0,3),part(attached).state.slice(0,3));
  assert.ok(flying.charms.every(c=>c.id===charm || !c.detached),'other charms stay mounted');
  await hold(150);
  const rejoined=await inspectFamily();
  await shot('charm-reversed');
  await advance(28);
  const fixed=await inspectFamily();
  await page.mouse.up();
  await advance(12);
  const resumed=await inspectFamily();
  save('charm',{attached,flying,rejoined,fixed,resumed,attempts});
  assert.equal(rejoined.held,charm);
  assert.equal(part(rejoined).detached,false);
  assert.deepEqual(part(rejoined).state.slice(3,6),[0,0,0]);
  assert.deepEqual(part(rejoined).state,part(fixed).state,'all held charm lanes remain unchanged');
  assert.ok(fixed.tick>rejoined.tick);
  assert.equal(resumed.held,null);
  assert.equal(part(resumed).detached,false);

  const guardian=await pickMoving([owner],true);
  await shot('select-guardian');
  save('guardian-picks',{owner,charms,attempts});
  assert.equal(guardian,owner);
  const safe=await inspectFamily();
  assert.equal(safe.dog.matId,8);
  assert.ok(safe.dog.protected && !safe.dog.destroyed);
  assert.equal(await button('break').count(),0,'a protected actor has no fracture action');
  // Capture even a short compression between Playwright round trips. This is
  // read-only and records the exact click event, then every presented pose.
  const observation=await page.evaluateHandle(({owner,charms})=>{
    const samples=[];
    const sample=()=>{
      const w=probe.time, dog=w.get(owner);
      samples.push({tick:w.tick,flags:dog.state[13],damage:dog.state[14],deform:dog.state[15],
        recoil:[...dog.state.slice(38,41)],detached:charms.filter(id=>w.get(id).detached)});
      if(w.tick-samples[0].tick<55 && samples.length<180) requestAnimationFrame(sample);
    };
    document.querySelector('[data-testid="rewind-impact"]').addEventListener('click',()=>{
      // React delegates onClick at the root. The next microtask and RAF both
      // sample the result without invoking any simulation methods.
      queueMicrotask(sample);
    },{once:true});
    return samples;
  },{owner,charms});
  await button('impact').click();
  await advance(3);
  const impact=await inspectFamily();
  await shot('guardian-impact');
  await advance(60);
  const relaxed=await inspectFamily();
  const samples=await observation.jsonValue();
  await observation.dispose();
  await shot('guardian-recovered');
  save('guardian',{safe,impact,relaxed,samples,attempts});
  assert.ok(samples.some(s=>s.deform>0),'guardian compresses temporarily');
  assert.ok(samples.some(s=>s.recoil.some(Boolean)),'guardian recoils');
  assert.ok(samples.every(s=>!(s.flags&1) && !s.damage),'no fracture or permanent damage');
  assert.ok(impact.charms.every(c=>c.detached && !c.destroyed),'only the joints give way');
  assert.ok(relaxed.dog.protected && !relaxed.dog.destroyed);
  assert.equal(relaxed.dog.state[15],0);
  assert.deepEqual(relaxed.dog.state.slice(38,41),[0,0,0]);
  assert.ok(relaxed.charms.every(c=>c.detached && !c.destroyed));
  console.log('protected guardian',owner,'released',charms,'sampled poses',samples.length);
  for(let i=0;i<4;i++) await page.locator('button[aria-label="축소"]').first().click();
  await advance(52);
  await select('island-ball');
  initial=await snap();
  await button('impact').click();
  await advance(240);
  const rest=await snap();
  await advance(96);
  const later=await snap();
  save('settle',{initial,rest,later});
  console.log('settling',rest.state.slice(0,6),later.state.slice(0,6),later.memory);
  assert.deepEqual(rest.state.slice(0,6),later.state.slice(0,6));
  await hold(275);
}
