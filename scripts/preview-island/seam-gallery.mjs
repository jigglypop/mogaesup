// From a folder containing profile-seams results, run
// node <checkout>/scripts/preview-island/seam-gallery.mjs before after [throughput]
// All statistics are read at generation time. The resulting file works over file://.
import {readFileSync,writeFileSync,realpathSync,existsSync} from 'node:fs';
import {join,dirname} from 'node:path';
import {createHash} from 'node:crypto';
import assert from 'node:assert/strict';

const root=realpathSync(process.cwd());
const folders=process.argv.slice(2);
assert(folders.length===2||folders.length===3,'node seam-gallery.mjs <기준 폴더> <변경 폴더> [처리량 폴더]');
const shots=[
 ['yard','집과 마당',41,'기와의 윤곽과 마당의 그림자, 화로와 연못 주변을 살펴보세요.'],
 ['grass-closeup','풀숲 근접',42,'가까운 풀잎 끝과 그 사이로 보이는 흙, 잎이 겹치는 경계를 비교하세요.'],
 ['beach','모래사장',12,'모래의 결, 바위가 물에 닿는 부분과 배 아래의 물빛을 비교하세요.'],
 ['foam','물가 포말',17,'얕은 물 아래의 모래와 젖은 땅으로 이어지는 거품의 가장자리를 살펴보세요.'],
];
const esc=s=>String(s??'').replace(/[&<>"']/g,c=>({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[c]));
const fmt=(v,d=0)=>Number.isFinite(v)?v.toLocaleString('ko-KR',{minimumFractionDigits:d,maximumFractionDigits:d}):'—';
const sum=a=>a.reduce((s,x)=>s+x,0);
const mean=a=>a.length?sum(a)/a.length:null;
const med=a=>{
 if(!a.length)return null;
 const v=[...a].sort((a,b)=>a-b);
 return (v[(v.length-1)>>1]+v[v.length>>1])/2;
};
const digest=b=>createHash('sha256').update(b).digest('hex');
const data=folders.map((name,i)=>{
 assert(/^[a-zA-Z0-9_-]+$/.test(name),'하위 폴더의 이름만 입력하세요.');
 const dir=realpathSync(join(root,name));
 assert.equal(dirname(dir),root);
 const p=JSON.parse(readFileSync(join(dir,'profile.json'),'utf8').replace(/^\uFEFF/,''));
 assert(p.ok===true&&!p.errors?.length&&!p.environment?.errors?.length,name+' 측정이 완료되지 않았거나 오류가 있습니다.');
 const env=p.environment;
 assert(env.size?.length===2&&env.dpr>0,name+' 화면 정보가 없습니다.');
 const entries={};
 for(const [key] of shots){
   const s=p.shots[key];
   if(!s&&i===2)continue;
   const loc=name+'/'+key;
   assert(s?.dt?.length>0 && s.dt.every(x=>Number.isFinite(x)&&x>0),loc+' 프레임 기록 누락');
   const low=1000/mean([...s.dt].sort((a,b)=>b-a).slice(0,Math.ceil(s.dt.length*.01)));
   assert(Math.abs(s.fps-1000/mean(s.dt))<.0001 && Math.abs(low-s.low)<.0001,loc+' FPS와 원시 프레임 시간 불일치');
   const png=readFileSync(join(dir,key+'.png'));
   assert.equal(digest(png),s.png,loc+' PNG 해시 불일치');
   assert.deepEqual([png.readUInt32BE(16),png.readUInt32BE(20)],env.size,loc+' 이미지 크기 불일치');
   const runs=(s.gpu??[]).filter(g=>g.tag===key&&g.rows?.length&&g.rows.every(r=>Number.isFinite(r.ms)&&r.ms>=0));
   const gpu=filter=>med(runs.map(g=>sum(g.rows.filter(filter).map(r=>r.ms))));
   const shadow=s.shadow;
   entries[key]={...s,renderMs:gpu(r=>r.pass==='Render'),computeMs:gpu(r=>r.pass==='Compute'),
     gpuMs:gpu(()=>true),shadowMs:shadow?gpu(r=>r.label===shadow.label):null,
     worldMs:gpu(r=>r.pass==='Compute'&&[r.label,...(r.pipelines??[])].some(x=>x?.startsWith('zg-world-'))),
     sampleCount:runs.length,heap:existsSync(join(dir,key+'.heap.json'))?loc+'.heap.json':null,
     alloc:Number.isFinite(s.allocSampleBytes)?s.allocSampleBytes/1024:null,
     shadowSize:shadow?.depth?.slice(1,3).join(' × ')||'—',image:loc+'.png'};
 }
 assert(Object.keys(entries).length>0,name+' 비교할 장면이 없습니다.');
 return {name,label:['최적화 전','최적화 후','별도 측정'][i],env,entries,browser:p.browser,html:p.html,uncapped:p.uncapped===true};
});
const [before,after,extra]=data;
const pair=data.slice(0,2);
const signature=r=>JSON.stringify([r.env.size,r.env.dpr,r.browser,r.env.gpu?.vendor,r.env.gpu?.arch,r.uncapped]);
const matched=signature(before)===signature(after);
const ratio=(a,b)=>a>0&&Number.isFinite(b)?(b/a-1)*100:null;
const change=(a,b)=>{
 const v=ratio(a,b);
 return Number.isFinite(v)?(v>0?'+':'')+fmt(v,1)+'%':'—';
};
const table=(head,body)=>'<div class="scroll" tabindex="0"><table><thead><tr>'+head.map(x=>'<th scope="col">'+x+'</th>').join('')+'</tr></thead><tbody>'+body+'</tbody></table></div>';
const tr=(values,style='')=>'<tr class="'+style+'">'+values.map((x,i)=>i===0?'<th scope="row">'+x+'</th>':'<td>'+x+'</td>').join('')+'</tr>';
const series=fn=>shots.map(([k,title])=>pair.map((r,i)=>tr([title,r.label,...fn(r.entries[k],r)],i?'after':'before')).join('')).join('');
const meta=r=>[esc(r.env.gpu?.vendor??'GPU 미기록'),esc(r.env.gpu?.arch),r.env.size.join(' × '),'DPR '+fmt(r.env.dpr,1),'Chrome '+esc(r.browser)].filter(Boolean).join(' · ');
const cap=r=>r.uncapped?'수직 동기화·프레임 제한 해제 옵션':'브라우저 기본 설정';
const link=(href,text)=>'<a href="'+esc(href)+'" target="_blank" rel="noopener">'+esc(text)+'</a>';
const tiles=shots.map(([k,name,tick,tip],i)=>{
 const a=before.entries[k],b=after.entries[k];
 const metrics=[['평균 FPS',a.fps,b.fps,2],['하위 1% FPS',a.low,b.low,2],['프레임 시간 · ms',a.ms,b.ms,2],['GPU 패스 합 · ms',a.gpuMs,b.gpuMs,2],['JS 실행 · ms',a.js,b.js,2],['드로 콜',a.draws,b.draws,0],['삼각형 추정치',a.triangles,b.triangles,0],['JS 할당 · KiB',a.alloc,b.alloc,1]];
 return {k,name,tick,tip,before:a.image,after:b.image,index:i,
   panel:'<p class="eyebrow">고정 시점 · '+tick+'틱</p><h2>'+name+'</h2><p class="tip">'+tip+'</p>'+
   '<div class="stat"><span>평균 FPS 변화</span><strong>'+change(a.fps,b.fps)+'</strong></div>'+
   '<table class="pair"><thead><tr><th>프레임당</th><th>전</th><th>후</th></tr></thead><tbody>'+
   metrics.map(([label,l,r,d])=>tr([label,fmt(l,d),fmt(r,d)])).join('')+'</tbody></table>'+
   '<div class="links">'+link(a.image,'이전 원본 ↗')+link(b.image,'이후 원본 ↗')+'</div>'};
});
const nav=tiles.map(t=>'<button class="shot" data-shot="'+t.index+'" aria-pressed="'+(t.index===0)+'"><img alt="" src="'+t.after+'"><span>'+t.name+'</span></button>').join('');
const frameTable=table(['장면','실행','프레임 수','평균 FPS','하위 1% FPS','평균 ms','JS ms','작업 ms','드로 콜','삼각형 추정치','DPR'],
 series((x,r)=>[fmt(x.dt.length),fmt(x.fps,2),fmt(x.low,2),fmt(x.ms,2),fmt(x.js,2),fmt(x.task,2),fmt(x.draws),fmt(x.triangles),fmt(r.env.dpr,1)]));
const gpuTable=table(['장면','실행','렌더 패스','계산 패스','렌더 ms','계산 ms','패스 합 ms','월드 추적 ms','GPU 표본','그림자 ms','그림자 드로','그림자 버퍼','그림자 해상도'],
 series(x=>[fmt(x.passes),fmt(x.compute),fmt(x.renderMs,3),fmt(x.computeMs,3),fmt(x.gpuMs,3),fmt(x.worldMs,3),fmt(x.sampleCount),fmt(x.shadowMs,3),fmt(x.shadow?.draw),fmt(x.shadow?.meshBuffers),esc(x.shadowSize)]));
const heapTable=table(['장면','실행','JS 할당 KiB/프레임','할당 표본 프레임','소규모 GC','대규모 GC','GC 합계 ms','할당 기록'],
 series(x=>[fmt(x.alloc,1),fmt(x.allocFrames),fmt(x.gc?.filter(g=>g[0]==='MinorGC').length),fmt(x.gc?.filter(g=>g[0]==='MajorGC').length),fmt(x.gc?sum(x.gc.map(g=>g[1])):null,2),x.heap?link(x.heap,'힙 JSON ↗'):'—']));
const extraTable=extra?'<section><h2>별도 처리량 측정</h2><p>'+esc(cap(extra))+' · '+meta(extra)+'</p><p>기본 전후 비교와 분리한 실행입니다. '+(extra.html===after.html?'최적화 후 실행과 페이지 HTML 해시가 같습니다.':'최적화 후 실행과 페이지 HTML 해시가 다릅니다.')+'</p>'+
 table(['장면','프레임 수','평균 FPS','하위 1% FPS','프레임 ms','작업 ms','GPU 패스 합 ms','드로 콜','삼각형 추정치','원본'],
 shots.map(([k,title])=>{const s=extra.entries[k];return !s?'':tr([title,fmt(s.dt.length),fmt(s.fps,2),fmt(s.low,2),fmt(s.ms,2),fmt(s.task,2),fmt(s.gpuMs,3),fmt(s.draws),fmt(s.triangles),link(s.image,'PNG ↗')]);}).join(''))+'</section>':'';
const fences='<section><h2>GPU 완료 알림 교차 확인</h2><p>최적화 후에는 제출과 별도로 GPU 큐의 완료 알림이 브라우저에 도착하는 간격도 기록했습니다. 스크립트의 대기 시간과 운영체제의 알림 지연이 포함되며 모니터에 표시된 순간과 다를 수 있습니다. 기준선에는 이 기록이 없습니다.</p>'+
table(['장면','환경','평균 FPS','하위 1% FPS'],data.slice(1).map(r=>shots.filter(([k])=>r.entries[k]?.completedFps).map(([k,name])=>tr([name,cap(r),fmt(r.entries[k].completedFps,2),fmt(r.entries[k].completedLow,2)])).join('')).join(''))+'</section>';
// Optionally include a longer default-refresh recording for the same build.
const longFolder=process.env.SEAM_LONG_RUN;
let sustained='';
if(longFolder){
 assert(/^[A-Za-z0-9_-]+$/.test(longFolder));
 const long=JSON.parse(readFileSync(join(root,longFolder,'profile.json'),'utf8'));
 assert(long.ok&&!long.uncapped&&long.errors.length===0&&long.html===after.html&&long.browser===after.browser);
 assert.deepEqual(long.environment.size,after.env.size);assert.equal(long.environment.dpr,after.env.dpr);
 const detail=shots.filter(([k])=>long.shots[k]).map(([k,title])=>{
  const q=long.shots[k],dt=q.dt, p=mean(dt),low=1000/mean([...dt].sort((a,b)=>b-a).slice(0,Math.ceil(.01*dt.length)));
  assert(Math.abs(1000/p-q.fps)<.0001 && Math.abs(low-q.low)<.0001);
  return tr([title,fmt(dt.length),fmt(q.fps,3),fmt(q.low,2),fmt(q.ms,3),fmt(q.task,2),fmt(q.draws),fmt(q.completedFps,2),fmt(q.completedLow,2)]);
 });
 sustained='<section><h2>기본 주사율 연속 측정</h2><p>같은 빌드와 해상도에서 측정 구간을 늘렸습니다. 하위 1%는 300프레임에서는 가장 느린 3개, 1,200프레임에서는 가장 느린 12개로 계산합니다. '+link(longFolder+'/profile.json','원시 구간 ↗')+'</p>'+
 table(['장면','프레임 수','평균 FPS','하위 1% FPS','평균 ms','작업 ms','드로 콜','완료 알림 FPS','완료 알림 하위 1%'],detail.join(''))+'</section>';
}
const references=data.map(r=>'<article><b>'+r.label+' · '+esc(r.name)+'</b>'+link(r.name+'/profile.json','원시 JSON ↗')+'<p>'+meta(r)+'<br>'+cap(r)+'</p><small>HTML SHA-256</small><code>'+esc(r.html)+'</code></article>').join('');
const notice=!matched?'<p class="notice">두 실행의 화면 또는 브라우저 조건이 다릅니다. 하단의 측정 환경을 함께 확인하세요.</p>':'';
const sameBuild=path=>existsSync(join(root,path,'results.json')) && JSON.parse(readFileSync(join(root,path,'results.json'),'utf8')).entrySha256===after.html;
const qaPath=join(root,after.name,'visual.json');
const qa=existsSync(qaPath)?JSON.parse(readFileSync(qaPath,'utf8')):[];
const evidence=(qa.length?'<section><h2>밝기와 형태 비교</h2><p>원본 두 장의 밝기 평균과 8×8 픽셀 영역별 구조 유사도(SSIM)입니다. 그림자 변화나 움직임에 민감하므로 사진과 함께 확인해 주세요.</p>'+
 table(['장면','기준 밝기 / 255','수정 밝기 / 255','평균 절댓값 차이','SSIM'],
 qa.map((x,i)=>tr([esc(x.name),fmt(x.baseline,2),fmt(x.optimized,2),fmt(x.meanAbsoluteDelta,2),fmt(x.ssim,3)])).join(''))+'</section>':'')+
(sameBuild('seamMoves')?'<section><h2>바람과 수면의 움직임</h2><div class="refs">'+
 [['grass-closeup','잔디와 나무'],['brazier','화로'],['beach','물결과 요트']].map(([file,title])=>'<article><b>'+title+'</b><video style="width:100%;border-radius:9px;margin-top:10px" controls muted loop playsinline preload="metadata" src="seamMoves/'+file+'.webm"></video></article>').join('')+'</div></section>':'')+
(sameBuild('seamCheck')?'<section><h2>추가 시점</h2><div class="refs">'+
 [['wide-034','섬 전체'],['maple-044','단풍나무'],['pond-035','연못'],['well-028','우물'],['hull-032','선체 접촉부'],['ocean-037','먼 바다']].map(([file,title])=>'<article><a href="seamCheck/'+file+'.png"><img loading="lazy" style="width:100%;border-radius:9px" alt="'+title+'" src="seamCheck/'+file+'.png">'+title+'</a></article>').join('')+'</div></section>':'');
const asJson=JSON.stringify(tiles).replace(/</g,'\\u003c');
const html=`<!doctype html><html lang="ko"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1">
<title>섬 렌더링 전후 비교</title>
<style>
:root{color-scheme:light;--ink:#173932;--muted:#526962;--line:#d2dbd3;--accent:#14695c;--paper:#f6f5ee}
*{box-sizing:border-box}body{margin:0;color:var(--ink);background:var(--paper);font:15px/1.6 "Pretendard","Apple SD Gothic Neo","Malgun Gothic",system-ui,sans-serif;word-break:keep-all;font-variant-numeric:tabular-nums}
main{width:min(1450px,94%);margin:0 auto;padding:32px 0 56px}header,.head,.bar,.links,.stat{display:flex;align-items:center;justify-content:space-between;gap:12px;flex-wrap:wrap}
h1,h2,p{margin:0}h1{font-size:clamp(25px,3vw,42px);letter-spacing:-.055em;line-height:1.25}h2{font-size:23px;letter-spacing:-.04em}p{color:var(--muted);font-size:14px}header p{margin-top:6px}
.eyebrow{color:var(--accent);font-weight:700;font-size:13px;letter-spacing:.02em;margin-bottom:4px}a{color:var(--accent);text-underline-offset:4px;text-decoration-thickness:1px}a:hover{color:#994719}button{font:inherit;color:inherit;cursor:pointer;background:#fffdf8;border:1px solid var(--line);padding:7px 12px;border-radius:8px}button:hover{border-color:var(--accent)}:focus-visible{outline:3px solid #ce8135;outline-offset:3px}
nav{display:grid;gap:10px;grid-template-columns:repeat(4,1fr);margin:24px 0 15px}.shot{display:flex;align-items:center;gap:16px;text-align:left;font-weight:700;padding:6px;border-radius:12px}.shot img{display:block;width:84px;aspect-ratio:16/9;object-fit:cover;border-radius:7px}.shot[aria-pressed=true]{background:var(--ink);color:white;border-color:var(--ink)}
.gallery{display:grid;grid-template-columns:minmax(0,1fr) minmax(285px,24%);gap:20px}.photo{--cut:50%;position:relative;aspect-ratio:16/9;overflow:hidden;border-radius:14px;background:#ccd7cc;touch-action:pan-y;isolation:isolate}.photo:focus-within{outline:3px solid #ce8135}.photo img{position:absolute;inset:0;width:100%;height:100%;pointer-events:none;user-select:none}#left{clip-path:inset(0 calc(100% - var(--cut)) 0 0)}
.split{position:absolute;left:var(--cut);height:100%;top:0;border-left:2px solid white;pointer-events:none;filter:drop-shadow(0 1px 3px #10281d66)}.split:after{position:absolute;display:grid;place-items:center;content:"‹  ›";left:-22px;top:calc(50% - 21px);width:42px;height:42px;border-radius:50%;background:white;font:bold 24px system-ui;line-height:1}
.photo input{position:absolute;width:100%;height:100%;margin:0;inset:0;opacity:0;cursor:ew-resize;touch-action:pan-y}.tag{position:absolute;top:12px;padding:5px 12px;border-radius:6px;background:#132e28d9;color:white;font-size:13px;pointer-events:none}.a{left:12px}.b{right:12px}.bar{padding-top:12px}.bar button{font-size:13px}.bar p{font-size:13px}
aside,article{border:1px solid var(--line);border-radius:14px;padding:20px;background:#fffefa}.tip{min-height:48px;margin-top:5px}.stat{margin:12px 0 10px;border-block:1px solid var(--line);padding:6px 0;font-size:14px}.stat strong{font-size:26px;letter-spacing:-1px}
table{width:100%;border-collapse:collapse;text-align:right;font-size:14px;white-space:nowrap}th,td{padding:10px;border-bottom:1px solid var(--line)}th:first-child,td:first-child{text-align:left}thead{background:#e7eee8;color:#284940}tbody th{font-weight:600}.after{background:#ebf5ef}.after td{font-weight:600;color:#155e50}
.pair th,.pair td{font-size:13px;padding:5px 3px;border:none}.pair thead{background:transparent}.pair td:last-child{color:var(--accent);font-weight:700}.links{margin-top:14px;font-size:13px}
section{margin-top:36px}section h2{margin-bottom:4px}section p{margin-top:6px;max-width:100ch}.scroll{overflow:auto;background:#fffefa;border:1px solid var(--line);border-radius:12px;margin:14px 0 9px}.scroll tr:last-child>*{border-bottom:none}.scroll th:first-child{position:sticky;left:0;background:#f8f8f1}.scroll thead th:first-child{background:#e7eee8}
.refs{display:grid;grid-template-columns:repeat(auto-fit,minmax(260px,1fr));gap:12px;margin-top:14px}article a{float:right}article p{margin:10px 0}code{display:block;font-size:12px;word-break:break-all;color:#47625b}.notice{padding:10px 14px;background:#fce5c9;border-radius:12px;margin-top:16px;color:#753e0b}
@media(max-width:1020px){.gallery{grid-template-columns:1fr}.shot{gap:8px;font-size:14px}.shot img{width:56px}.tip{min-height:0}.pair td,.pair th{padding:6px 14px;font-size:14px}.pair tr:nth-child(even){background:#f2f6ef}}
@media(max-width:620px){main{padding-top:16px;width:94%}nav{grid-template-columns:1fr 1fr;margin-top:14px;gap:6px}.shot{font-size:13px}.bar{gap:6px}.bar p{font-size:12px}.tag{font-size:11px;padding:4px 7px;top:7px}.a{left:7px}.b{right:7px}aside{padding:14px}.pair th,.pair td{padding:5px;font-size:13px}.scroll table{font-size:13px}section{margin-top:24px}}
</style></head><body><main>
<header><div><h1>섬 렌더링 전후 비교</h1><p>WebGPU · ${meta(after)}</p></div><a href="#frames">장면별 측정표 ↓</a></header>${notice}
<nav aria-label="비교 장면">${nav}</nav>
<div class="gallery"><div>
<div class="photo" id="photo">
<img id="right" src="${tiles[0].after}" alt="최적화 후 집과 마당"><img id="left" src="${tiles[0].before}" alt="최적화 전 집과 마당">
<span class="tag a">최적화 전</span><span class="tag b">최적화 후</span>
<div class="split" aria-hidden="true"></div><input type="range" min="0" max="100" value="50" id="cut" aria-label="최적화 전 사진이 차지하는 비율">
</div><div class="bar"><div><button data-cut="100">전만 보기</button> <button data-cut="50">반씩 보기</button> <button data-cut="0">후만 보기</button></div><p>경계선을 드래그하세요. 숫자 1–4로 장면을 바꿀 수 있습니다.</p></div>
</div><aside id="panel" aria-live="polite">${tiles[0].panel}</aside></div>
<section id="frames"><h2>프레임 성능과 렌더링 작업량</h2>
<p>장면마다 48프레임을 예열한 뒤 렌더 명령을 제출하는 간격을 연속으로 측정했습니다. 평균 FPS는 평균 프레임 시간의 역수입니다. 하위 1% FPS는 가장 느린 1% 프레임의 평균 시간을 기준으로 계산했습니다.</p>${frameTable}
<p>JS 시간은 Chrome의 ScriptDuration입니다. GPU의 완료 알림을 받은 직후 이어서 처리하는 작업 일부는 이 값에 빠질 수 있습니다. 작업 시간은 TaskDuration으로 측정한 메인 스레드 전체 시간입니다.</p>
<p>드로 콜은 렌더 패스에 기록된 호출 수입니다. 삼각형은 마지막 GPU 표본의 직접 드로 수량에 보이는 모래알의 평균 개수 × 2를 더한 추정치입니다. 나머지 간접 드로와 광선 추적 대상 삼각형은 제외됩니다.</p></section>
<section><h2>GPU 패스와 그림자</h2>
<p>섬의 기본 지형과 건물은 계산 패스에서 광선을 추적합니다. 캐릭터·그림자·해변의 모래알은 래스터화 경로를 거칩니다. 드로 콜과 삼각형 수만으로는 전체 GPU 부하를 설명할 수 없습니다.</p>${gpuTable}
<p>렌더·계산 패스 수는 마지막 표본의 값입니다. 시간은 별도로 수집한 표본마다 해당 패스의 GPU 타임스탬프를 더한 뒤 중앙값을 구했습니다. 월드 추적은 zg-world- 계열 계산 패스이며, 그림자 시간은 island sun visibility 렌더 패스입니다.</p>
<p>GPU 패스 합에는 패스 밖의 복사와 대기가 포함되지 않습니다. 각 항목의 중앙값은 서로 더해도 전체 중앙값과 다를 수 있습니다. JS 실행 시간과 GPU 작업은 겹칠 수 있습니다.</p></section>
<section><h2>프레임당 메모리 할당</h2>
<p>Chrome 힙 샘플러로 추정한 JS 할당량입니다. GC 횟수와 시간은 별도 할당 표본 구간 전체의 기록입니다. 측정값이 없는 칸은 —로 표시했습니다.</p>${heapTable}</section>
${extraTable}
<section><h2>비교할 때 참고할 점</h2>
<p>한옥과 지형의 가시성, 일조량은 카메라와 배치가 유지되는 동안 구역별로 나누어 갱신합니다. 캐릭터와 배는 계속 움직이고, 풀과 원경의 개별 그림자는 껐습니다. 그림자 버퍼는 섬 소품의 그림자 패스에 실제로 바인딩된 서로 다른 배치 버퍼 수입니다. 한 버퍼에 여러 모델이 들어갈 수 있습니다.</p>
<p>해안과 선체 주변의 물빛, 젖은 모래와 거품을 같은 카메라로 다시 촬영했습니다. 파도와 바람, 캐릭터의 애니메이션 위상에 따라 개별 픽셀은 다를 수 있습니다. 반사와 굴절은 월드 계산 패스에서 처리합니다.</p>
</section>
${sustained}
${fences}
${evidence}
<section id="records"><h2>실행 환경과 원본 자료</h2><p>사진은 지정한 틱에서 멈춘 화면입니다. 성능 수치는 움직이는 장면에서 수집했습니다. 생성 시 각 PNG의 크기와 SHA-256, 프레임 시간으로 계산한 FPS를 원시 기록과 대조했습니다.</p><div class="refs">${references}</div></section>
</main><script>
const shots=${asJson};
const el=id=>document.getElementById(id);
const cut=el('cut');
function split(v){
  cut.value=v;
  el('photo').style.setProperty('--cut',v+'%');
  document.querySelector('.tag.a').hidden=v<22;
  document.querySelector('.tag.b').hidden=v>78;
  document.querySelector('.split').hidden=v==0||v==100;
  cut.setAttribute('aria-valuetext','최적화 전 '+v+'%, 최적화 후 '+(100-v)+'%');
}
function show(i){
  const s=shots[i];if(!s)return;
  el('left').src=s.before;el('left').alt='최적화 전 '+s.name;
  el('right').src=s.after;el('right').alt='최적화 후 '+s.name;
  el('panel').innerHTML=s.panel;
  document.querySelectorAll('[data-shot]').forEach(b=>b.setAttribute('aria-pressed',String(+b.dataset.shot===i)));
  location.hash===s.k||history.replaceState(null,'','#'+s.k);
}
document.querySelectorAll('[data-shot]').forEach(b=>b.onclick=()=>show(+b.dataset.shot));
document.querySelectorAll('[data-cut]').forEach(b=>b.onclick=()=>split(+b.dataset.cut));
cut.oninput=()=>split(+cut.value);
document.addEventListener('keydown',e=>{if(!e.ctrlKey&&!e.altKey&&!e.metaKey&&/^[1-4]$/.test(e.key))show(+e.key-1)});
split(50);const initial=shots.findIndex(s=>s.k===location.hash.slice(1));if(initial>=0)show(initial);
</script></body></html>`;
writeFileSync(join(root,'seam-performance.html'),html,'utf8');
console.log(JSON.stringify({file:join(root,'seam-performance.html'),folders,matched,validImages:data.reduce((n,x)=>n+Object.keys(x.entries).length,0),uncapped:extra?.uncapped??false}));
