// Read back the exact production textures, screenshot hashes and timing ledger.
import assert from 'node:assert/strict';
import {readFileSync,readdirSync} from 'node:fs';
import {createHash} from 'node:crypto';
import {join,resolve} from 'node:path';
const root=resolve(import.meta.dirname,'../../frontend');
const folder=resolve(process.argv[2]);
const json=p=>JSON.parse(readFileSync(p,'utf8'));
const sha=p=>createHash('sha256').update(readFileSync(p)).digest('hex');
const assets=join(root,'dist/assets/glb');
const src=join(root,'src/saju/scene/coast');
const contract=json(join(src,'integrity.json'));
assert.equal(contract.bundle,sha(join(src,'coast.js')));
assert.deepEqual(readdirSync(assets).sort(),Object.keys(contract.maps).sort(),'Unexpected assets in island build');
for(const [name,digest] of Object.entries(contract.maps))assert.equal(sha(join(assets,name)),digest);
assert.equal(Object.keys(contract.maps).length,24);
const r=json(join(folder,'results.json'));
assert(r.ok&&!r.quick);
assert.deepEqual(r.errors,[]);
assert.deepEqual(r.entry.canvas,[1920,1080]);
for(const [name] of Object.entries(contract.maps)){
 assert(r.network.some(([code,path])=>code===200&&path==='/assets/glb/'+name),'Missing '+name);
}
const frames=r.screenshots;
for(const f of frames){
 const path=join(folder,f.file);
 assert.equal(sha(path),f.sha256,f.file);
 const bytes=readFileSync(path);
 assert.equal(bytes.readUInt32BE(16),1920);
 assert.equal(bytes.readUInt32BE(20),1080);
}
const cozy=Object.hasOwn(r.measurements,'grass-closeup');
const shoreline=Object.hasOwn(r.measurements,'beach');
let peak=0;
if(shoreline){
  const proof=json(join(folder,'beach-proof.json'));
  assert(proof.ok && proof.count===1048576 && proof.ticks>=25);
  for(const point of [proof.first,proof.last]){
    assert.equal(point.finite,proof.count);
    assert.equal(point.distinctXYZ,proof.count);
    assert.equal(point.orderedVisibleIDs,point.submittedInstances);
  }
  const seen=key=>frames.find(f=>f.shot===key);
  const visible=(cozy?['beach','foam','stones']:['sandLow','sandMid','sandHigh']).map(k=>seen(k).sandDrawn);
  if(cozy){
    assert(r.nativeIds.length>0 && !r.nativeIds.some(id=>id.startsWith('building:')));
    for(const prefix of ['bridge:stones:','lantern:'])assert(r.nativeIds.some(id=>id.startsWith(prefix)),prefix);
    assert(r.nativeIds.some(id=>id.startsWith('bridge:')&&!id.startsWith('bridge:stones:')));
    assert(visible.every(n=>n>0));
    for(const key of ['yard','grass-closeup','well','grove','maple','orchard','bonsai','hull'])assert(seen(key),key);
    for(const key of ['beach','foam','hull','stones'])assert(seen(key).waterPixels>0,key);
  }else assert(visible[0]===0 && visible[0]<visible[1] && visible[1]<visible[2]);
  for(const f of frames)assert.equal(f.pathPixels,f.waterPixels,f.file);
  assert(seen('ocean').waterPixels>0 && seen('pond').waterPixels>0);
  console.log('Verified individual grains',proof.count,'and submitted LOD instances',visible);
}else{
const sequence=frames.filter(f=>f.shot==='splash'&&f.tick>=26&&f.tick<=43);
assert.deepEqual(sequence.map(f=>f.tick),Array.from({length:18},(_,i)=>i+26));
peak=Math.max(...sequence.map(f=>f.sprayPixels));
assert(peak>0,'No verified visible airborne water');
}
const windows=readFileSync(join(folder,'raw.ndjson'),'utf8').trim().split('\n').map(v=>JSON.parse(v)).filter(w=>w.type==='window');
for(const key of cozy ? ['yard','grass-closeup','beach','foam','well'] : shoreline ? ['wide','beach','foam','grains','ocean','pond','meadow','brazier'] : ['wide','medium','close','splash','ocean','grove','sand']){
 const dt=[],counts=[];
 for(const w of windows.filter(w=>w.shot===key)){
   for(let i=1;i<w.rows.length;i++){
     const a=w.rows[i-1],b=w.rows[i];
     assert.equal(b.row.shot,key);
     assert.equal(b.row.photons,1048576);assert.equal(b.row.sites,12582912);
     assert.equal(b.counts.calls,b.counts.draw+b.counts.drawIndexed+b.counts.drawIndirect+b.counts.drawIndexedIndirect);
     if(key==='splash')assert(b.row.tick>=26&&b.row.tick<=53);
     dt.push(b.row.now-a.row.now);counts.push(b.counts.calls);
   }
 }
 const m=r.measurements[key];
 const mean=a=>a.reduce((n,v)=>n+v,0)/a.length;
 const near=(a,b)=>assert(Math.abs(a-b)<1e-6,key+' '+a+' vs '+b);
 assert(dt.length>=120);assert.equal(m.intervals,dt.length);near(m.ms,mean(dt));
 near(m.fps,1000/mean(dt));near(m.drawsPerFrame,mean(counts));
 near(m.low1FPS,1000/mean(dt.sort((a,b)=>b-a).slice(0,Math.ceil(dt.length*.01))));
}
console.log(JSON.stringify({valid:true,webBundle:contract.bundle,assets:24,photos:frames.length,peakSprayPixels:shoreline?null:peak,
  frames:Object.values(r.measurements).reduce((s,m)=>s+m.intervals,0),windows:windows.length}));
