import {resolve} from 'node:path';
import assert from 'node:assert/strict';

export async function exercise(page,results,out,tag){
 const after=results.variant==='after';
 const sizes=[[1180,659],[1600,356],[410,900],[1023,619],[825,725],[680,868],[1380,460],[1177,727],[555,840],[1510,478],[896,630],[1226,728],[1360,820]];
 const next=(n=2)=>page.evaluate(n=>new Promise(done=>{const step=()=>--n?requestAnimationFrame(step):done();requestAnimationFrame(step)}),n);
 await page.evaluate(()=>{meter.inspect=true;meter.framesInfo.length=0});
 await next(6);
 for(const [width,height] of sizes){
   await page.setViewportSize({width,height});
   await page.evaluate(()=>{for(let i=0;i<6;i++)window.dispatchEvent(new Event('resize'))});
   await next(2);
 }
 await next(10);
 const css=await page.evaluate(()=>meter.framesInfo.length);
 results.burst=css;
 if(after) {
   await page.getByTestId('rewind-toggle').click();
   const picks=results.picks=[];
   const positions=[
     ['island-ball',-16384/65536,9175/65536,321126/65536],
     ['fluid:shallow-cove',317850/65536,-.3,416154/65536],
     ['building:ydh2244',0,156000/65536+.7,-239296/65536],
     ['decor:909cc8e2-4ee5-4191-90bb-fac19fed765c',536980/65536,.45,-246972/65536],
   ];
   for (const [width,height] of sizes){
     await page.setViewportSize({width,height});
     await page.waitForFunction(w=>meter.last?.view[0]===w,width,{timeout:6000});
     await next(5);
     const panelHit = await page.getByTestId('rewind-toggle').evaluate(el=>{
       const r=el.getBoundingClientRect();
       return el.contains(document.elementFromPoint(r.x+r.width/2,r.y+r.height/2));
     });
     let passed=false;
     const tries=[];
     for(const row of [...positions.slice(picks.length%2),...positions.slice(0,picks.length%2)]){
       const p=await page.evaluate(([id,x,y,z])=>{
         const {clip:m,rect:[l,t,w,h],canvas:[W,H]}=meter.last;
         const row=i=>m[i]*x+m[i+4]*y+m[i+8]*z+m[i+12];
         const X=l+w*(1+row(0)/row(3))/2,Y=t+h*(1-row(1)/row(3))/2;
         if(!Number.isFinite(X)||!(document.elementFromPoint(X,Y) instanceof HTMLCanvasElement))return null;
         const x0=Math.floor(X),y0=Math.floor(Y);
         return {x:x0,y:y0,px:[Math.floor((x0-l)*W/w),Math.floor((y0-t)*H/h)],id};
       },row);
       if(!p)continue;
       await page.mouse.click(p.x,p.y);await next(7);
       const r=await page.evaluate(()=>({id:document.querySelector('.mg-rewind')?.dataset.entityId,px:meter.last?.px,selected:meter.last?.selected}));
       tries.push({p,r});
       if(r.id===p.id&&r.px.every((v,i)=>v===p.px[i])){passed=true;break}
     }
     passed=passed&&panelHit;
     picks.push({width,height,passed,tries,panelHit});
     if(!passed||width===410||width===1600||width===1360)await page.screenshot({path:resolve(out,tag+'-'+width+'.png')});
   }
 }
 await page.evaluate(()=>{meter.inspect=false;return meter.device.queue.onSubmittedWorkDone()});await next(4);
 const stats=await page.evaluate(()=>{meter.inspect=false;return {frames:meter.framesInfo,allocations:meter.births,devices:meter.devices,errors:meter.errors}});
 results.viewport=stats;
 const mismatch=stats.frames.filter(r=>r.expected.some((v,i)=>v!==r.canvas[i])||r.targets.length!==4||r.targets.some(t=>t[0]!==r.canvas[0]||t[1]!==r.canvas[1]||t[3]!==null));
 const aspect=stats.frames.filter(r=>Math.abs(r.aspect-r.canvas[0]/r.canvas[1])>.00101);
 const blank=stats.frames.filter(r=>r.black||r.variation<3);
 const leaks=stats.allocations.filter(e=>e.death===null);
 const duplicate=stats.allocations.filter((v,i,a)=>a.some((x,j)=>j<i&&v.birth===x.birth&&v.name===x.name));
 const delayed=stats.allocations.filter((v,i,a)=>{const next=a.slice(i+1).find(e=>e.name===v.name);return next&&next.birth!==v.death});
 const summary=results.summary={frames:stats.frames.length,presented:stats.frames.filter(r=>r.variation).length,devices:stats.devices,changes:stats.allocations.filter(r=>r.name==='island shared depth').length,wrongSize:mismatch.length,aspect:aspect.length,blank:blank.length,live:leaks.length,duplicate:duplicate.length,delayed:delayed.length,picks:results.picks?.filter(p=>p.passed).length,failures:results.picks?.filter(p=>!p.passed).map(p=>p.width)};
 console.log(summary);
 if(after) {
   assert.equal(stats.devices,1);assert.equal(summary.wrongSize,0);assert.equal(summary.aspect,0);
   assert.ok(summary.presented>=sizes.length*2);assert.equal(summary.blank,0);assert.equal(summary.picks,sizes.length);
   assert.equal(summary.duplicate,0);assert.equal(summary.delayed,0);assert.equal(summary.live,4);
 }
}
