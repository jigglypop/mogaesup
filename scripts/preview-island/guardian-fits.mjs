// Freeze the legacy attachment anchors from the original, unmodified local reference viewer.
// These are authored model-space offsets, independent of any island, position or placement.
import { chromium } from 'playwright';
import { readdirSync, readFileSync, writeFileSync } from 'node:fs';
import { createHash } from 'node:crypto';
const source=new URL('../../frontend/public/gltf/guardians/',import.meta.url);
const ids=readdirSync(source).filter(name=>name.endsWith('.glb')).map(name=>name.slice(0,-4)).sort();
const browser=await chromium.launch({channel:'chrome'});
try{
 const page=await browser.newPage();
 await page.route('**/*',r=>new URL(r.request().url()).hostname==='127.0.0.1'?r.continue():r.abort());
 await page.goto('http://127.0.0.1:19160/src/saju/scene/dogModel.ts');
 const fits=await page.evaluate(async ids=>{
   const {loadDogModel}=await import('/src/saju/scene/dogModel.ts');
   const results={};
   for(const id of ids){
     const m=await loadDogModel(id);
     results[id]=[m.halfWidth,m.back].map(value=>Math.round(value*2**56));
   }
   return results;
 },ids);
 const rows={};
 for(const id of ids){
   const hash=createHash('sha256').update(readFileSync(new URL(id+'.glb',source))).digest('hex');
   rows[hash]=fits[id].map(n=>BigInt(n).toString());
 }
 writeFileSync(new URL('../../frontend/scripts/guardian-anchors.json',import.meta.url),JSON.stringify(rows,null,2)+'\n');
 console.log(ids.length,'original fits',fits['03']);
}finally{await browser.close();}
