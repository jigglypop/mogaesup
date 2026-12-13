import assert from 'node:assert/strict';
import {resolve} from 'node:path';
export async function exercise(page,side,dir,save){
  const shot=key=>page.screenshot({path:resolve(dir,side+'-'+key+'.png')});
  const wait=async n=>page.waitForFunction(t=>probe.time.tick>=t,await page.evaluate(n=>probe.time.tick+n,n));
  const toggle=page.getByTestId('material-toggle');
  await toggle.click();
  await wait(6);
  const rows=[];
  await page.evaluate(()=>{probe.originalField=probe.field;probe.originalTime=probe.time;});
  const status=()=>page.evaluate(()=>({tick:probe.time.tick,field:probe.field===probe.originalField,
    sameWorld:probe.time===probe.originalTime,writes:probe.lut.slice(),canvas:document.querySelectorAll('canvas').length}));
  for(const [id,key,value] of [[1,'viscosity',15000],[2,'cohesion',5000],[4,'bend_stiffness',1800]]){
    await page.locator('.mg-material-presets select').selectOption(String(id));
    const slider=page.locator('input[type="range"][data-field="'+key+'"]');
    const before=await status();
    await page.locator('.mg-material-example').click();
    await wait(14);
    assert.equal(Number(await slider.inputValue()),value);
    const after=await status();
    console.log('live material',key,after.writes.at(-1));
    assert.ok(after.field&&after.sameWorld&&after.tick>before.tick&&after.canvas===1);
    assert.equal(after.writes.length,before.writes.length+1);
    assert.deepEqual(after.writes.at(-1).slice(1),[32*id,32]);
    await shot(key);
    rows.push({id,key,value,before,after});
    await slider.press('ArrowRight');
    await wait(4);
    assert.equal(Number(await slider.inputValue()),value+1);
    await page.locator('.mg-material-presets button').click();
    await wait(4);
  }
  save('live',{rows,end:await status()});
  await toggle.click();
  await wait(10);
}
