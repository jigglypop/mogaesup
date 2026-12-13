"""Generate the local, offline GRN2 evidence page from real browser captures."""
from pathlib import Path
from base64 import b64encode
from html import escape
import gzip
from resource_report import measurements, present
import json
import re
import numpy as np
from PIL import Image
from skimage.metrics import structural_similarity

root = Path(__file__).resolve().parents[2]
out = root / '.data/checks'
old = root / '.data/before-grain/checks'
prefix = 'rewindNext-'

def load(name, folder=out):
    return json.loads((folder / (name + '.json')).read_text(encoding='utf8'))

def js(folder):
    files = list(folder.glob('*.js'))
    sources = [s for m in folder.glob('*.js.map') for s in json.loads(m.read_bytes())['sources']]
    return dict(files=len(files), raw=sum(p.stat().st_size for p in files),
                gzip=sum(len(gzip.compress(p.read_bytes(),6,mtime=0)) for p in files),
                threeSources=sum('/node_modules/three/' in s for s in sources))

def similarity(name):
    images = [np.asarray(Image.open(path / name).convert('RGB')) for path in [old,out]]
    return dict(ssim=round(structural_similarity(*images, channel_axis=2, data_range=255),6),
                mae=round(float(np.mean(np.abs(images[0].astype(np.int16)-images[1]))),5))

def table(headers,rows):
    def row(cells,tag):
        return '<tr>'+''.join(f'<{tag}>{escape(str(v))}</{tag}>' for v in cells)+'</tr>'
    return '<div class="scroll"><table>'+row(headers,'th')+''.join(row(r,'td') for r in rows)+'</table></div>'

def png(name, folder=out):
    return 'data:image/png;base64,'+b64encode((folder / (name+'.png')).read_bytes()).decode('ascii')

def compare(title,left,right,labels,base=out):
    return f'''<details><summary>{title}</summary><p>{labels}</p>
    <div class="compare"><img alt="비교 기준" src="{png(left,base)}">
    <img alt="비교 대상" src="{png(right)}"></div>
    <input type="range" aria-label="{title} 화면 비교" value="50"
      oninput="this.previousElementSibling.style.setProperty('--p',this.value+'%')"></details>'''

placement = load('final-placements')
assert placement['passed'] and not placement['failures']
summary = dict(placement=placement, bundles=[js(old.parent/'dist/assets'),js(root/'frontend/dist/assets')])
assert summary['bundles'][1]['threeSources']==0
assert not list((root/'frontend/dist').rglob('*.glb'))
assert not list((root/'frontend/dist').rglob('*.gltf'))
assert not any(re.search(r'node_modules/(?:@types/)?three$',k) for k in json.loads((root/'package-lock.json').read_bytes())['packages'])
groups = load('grn2-material-bench')['groups']
rows = []
summary['gpu'] = {}
for label,key,tag,base in [('GLB','glb','dist',old),('GRN1','grn1','grn1',out),
                            ('GRN2','grain','dist',out),('GRN2 개발판','grain','final',out),
                            ('GRN2 역행','grain','rewindNext',out),('눈 + 폭발 × 5','grain','fxPerf',out)]:
    c = load(tag+'-gpu',base)
    assert len(c['records'])==300 and c['dimensions']==[1360,820] and not load(tag+'-trace',base)['errors']
    summary['gpu'][label]={k:c[k] for k in ('total','actors','world','span','browser','gpu')}
    g = groups['public'][key]
    rows.append([label, f"{g['bytes']:,}", *(f'{g[k]:,.2f}' for k in ('fetchMs','decodeMs','totalMs')),
                 *(f'{x:.3f}' for x in c['total'])])
def tests(tag):
    data=(out/(tag+'.log')).read_bytes()
    log=data.decode('utf16' if data[:2]==b'\xff\xfe' else 'utf8')
    return int(re.search(r'Tests\s+(\d+) passed',log)[1])
summary['tests']=[tests('final616'),tests('finalgrain3')]
assert summary['tests'][0]==616
summary['totalTests']=tests('complete4')
assert summary['totalTests']>=1916
assert summary['totalTests'] >= sum(summary['tests'])
assert any(r>.7 and g<.06 and b<.06 for r,g,b in load(prefix+'charm-colors'))
assert any(r>.8 and g>.5 and b<.12 for r,g,b in load(prefix+'charm-colors'))
rewinds=[]
memory=[]
for key,title in [('ball','공 이동·파괴'),('water','연못 파동'),('decor','장식 변형'),('home','건물 변형')]:
    data=load(prefix+key)
    before,after,rest,held=[data[n] for n in ['before','after','restored','held']]
    assert before['state']!=after['state'] and before['state']==rest['state']==held['state']
    assert held['clocks']!=rest['clocks'] and held['tick']>rest['tick']
    rewinds.append([title,rest['age'],len(rest['state']),0,held['tick']-rest['tick']])
    memory.extend((title+' · '+k,v['memory']) for k,v in data.items())
scrub=load(prefix+'scrub')
assert len(scrub['ages'])==300 and len(set(scrub['ages']))>=20
settle=load(prefix+'settle')
start,rest,end=[settle[k]['state'] for k in ['initial','rest','later']]
assert rest[:6]==end[:6] and rest[3:6]==[0]*3 and start[:3]!=end[:3]
distance=sum(((start[i]-end[i])/65536)**2 for i in (0,2))**.5
dog=load(prefix+'guardian')
assert all(not e['damage'] and not (e['flags']&1) for e in dog['samples'])
assert any(e['deform'] for e in dog['samples']) and not dog['relaxed']['dog']['state'][15]
assert all(c['detached'] and not c['destroyed'] for c in dog['impact']['charms'])
mat=load('material-check')
assert not mat['errors'] and all(s['mismatches']==0 and s['mass']==mat['initialMass'] for s in mat['samples'])
tune=load('tune-live')
assert all(x['after']['sameWorld'] and x['after']['writes'][-1][1:]==[x['id']*32,32] for x in tune['rows'])
memory += [('단발 충격',settle['later']['memory']),('탐색',scrub['memory'])]
summary.update(rewind=rewinds, recording=max(memory,key=lambda r:r[1]['allocatedBytes']),
               displacement=round(distance,5), scrubbing=[min(scrub['ages']),max(scrub['ages'])],
               visuals={k:similarity(k) for k in ['dist.png','dist-zoom.png']})
assert all(not v['mismatches'] and not v['windMismatches'] and not v['priorMismatches'] for v in mat['seeks'])
summary.update(measurements(out))
summary['materialSeek']=dict(lanes=sum(v['lanes'] for v in mat['seeks']),revisited=sum(v['lanes'] for v in mat['seeks'] if v['revisited']))
(out/'grain-summary.json').write_text(json.dumps(summary,indent=2,ensure_ascii=False),encoding='utf8')
page = '''<!doctype html><html lang="ko"><meta charset="UTF-8"><meta name="viewport" content="width=device-width,initial-scale=1">
<title>모개숲 · GRN2 검증 기록</title><style>
*{box-sizing:border-box}body{margin:0;background:#f3f6fa;color:#132738;font:16px/1.65 "Malgun Gothic",sans-serif;word-break:keep-all}
main{max-width:1100px;margin:auto;padding:28px 4%}h1{font-size:clamp(26px,4vw,42px);letter-spacing:-.06em;margin:0}
h2{margin:38px 0 8px;letter-spacing:-.05em}small{color:#006d6b;font-weight:bold}
details,.scroll{border-radius:14px;margin:10px 0;background:white;padding:12px;overflow:auto}summary{cursor:pointer;padding:4px 6px;font-weight:bold}
img,input{display:block;width:100%}input{accent-color:#097a77;cursor:ew-resize;margin:18px 0}table{width:100%;border-collapse:collapse;white-space:nowrap;font-variant-numeric:tabular-nums}
td,th{padding:8px 10px;text-align:right;border-bottom:1px solid #ecf0f5}td:first-child,th:first-child{text-align:left}th{color:#006d6b}
.compare{position:relative;--p:50%}.compare img+img{position:absolute;inset:0;clip-path:inset(0 0 0 var(--p))}
.compare:after{content:"";position:absolute;top:0;bottom:0;left:var(--p);border-left:2px solid white}
</style><main><small>THOUSAND · 로컬 WebGPU 검증</small><h1>모개숲 섬의 정수 재질과 시간 되감기</h1>'''
page+=f'''<p>지형·구조물 5,406개, 장식 16개, 수호견 9마리와 펫 1마리의 초기 배치 차이 0건. 전체 프런트엔드 테스트 {summary['totalTests']:,}건 통과. 기존 1,916건과 추가 회귀 검사를 포함한다.</p>
<h2>공개 모델 140종과 섬 전체 프레임</h2>'''
page+=table(['형식','바이트','수신 ms','파싱 ms','로드 ms','GPU 중앙','P95','최대'],rows)
page+='''<p>로드 열은 로컬 요청 3회 독립 중앙값이다. GPU 열은 1360 × 820, NVIDIA Blackwell에서 지형과 후속 명령 실행 시간의 합을 300프레임 측정한 값이다. 단위는 ms다. GLB와 GRN2는 웹 빌드, GRN1은 보관한 변환 파일과 구 리더를 현재 개발판에 연결했다. 역행 비용은 개발판끼리 비교한다. 앱 전체의 표시 간격과 다르다.</p>'''
page+=f"""<p>수정 전 GRN2 중앙값 9.253ms, P95 9.663ms에 대한 차이는 {summary['gpu']['GRN2']['total'][0]-9.253408:+.3f}ms와 {summary['gpu']['GRN2']['total'][1]-9.663008:+.3f}ms다. 눈과 폭발 시험에서는 눈을 켜고 60프레임 간격으로 폭발을 5회 실행했다. 모델 로딩 열은 메모리 변경 이전의 독립 벤치마크다.</p>"""
page+=table(['웹 번들','JS 파일','원본 바이트','gzip 바이트','Three.js 소스'],[[n,*v.values()] for n,v in zip(['이전','현재'],summary['bundles'])])
page+='<h2>이번 GRN2 수정 전후</h2>'
for key,label in [('dist','기본 배율'),('dist-zoom','확대')]:
    page+=compare(label+' · 초기 GRN2와 현재 웹 빌드',key,key,'왼쪽이 리사이즈와 메모리 수정 전, 오른쪽이 수정 후다.',root/'.data/resize-pre/checks')
page+=present(summary,table,lambda text:f'<h2>{text}</h2>').replace('\n\n','<br>')
for path,name in [('effects-3-blast','폭발과 플라즈마'),('effects-3-global','같은 효과의 전역 시간 복원'),('effects-3-gust','나뭇잎과 풀잎'),('effects-3-snow','눈 날림'),('effects-3-splash','연못 투하'),('effects-3-grains','모래 투하'),('resize-1-410','세로 화면'),('resize-1-1600','가로 화면')]:
    page+=f'<details><summary>{name}</summary><img loading="lazy" style="max-height:78vh;object-fit:contain" alt="{name}" src="{png("resources/after-"+path)}"></details>'
page+='<h2>원본과 변환 후 화면</h2><p>사진을 열고 슬라이더를 움직이면 같은 위치에서 전후를 비교할 수 있다. UI, 펫 이동, 바람과 파도 위상까지 포함한 전체 화면을 보정 없이 비교했다. 내부 그래프는 717개에서 748개 노드로 바뀌었다.</p>'
for key,label in [('dist','기본 배율'),('dist-zoom','확대')]:
    v=summary['visuals'][key+'.png']
    page+=compare(f"{label} · SSIM {v['ssim']:.4f} · 평균 절대차 {v['mae']:.2f} / 255",key,key,'왼쪽은 기존 GLB, 오른쪽은 GRN2다.',old)
page+='<h2>대상별 복원</h2>'+table(['대상','되감은 틱','정수 값 수','불일치','주변 진행 틱'],rewinds)
peak=summary['recording'][1]
page+=f'''<p>공을 한 번 친 후 수평 변위는 {distance:.3f}m였다. 240틱과 이후 96틱의 위치가 같고 세 축 속도가 모두 0이었다. 수호견은 충격 후 압축이 풀렸고 깃발만 분리됐다.</p>
<p>최대 1시간 설정으로 브라우저 실험 중 관측한 가장 큰 기록 할당은 {peak['allocatedBytes']:,}바이트였다. 이때 유효 기록 {peak['usedBytes']:,}바이트, 예약 저장소 {peak['storageBytes']:,}바이트, 인덱스 {peak['indexBytes']:,}바이트, 작업 공간 {peak['stagingBytes']:,}바이트다. 현재 상태와 JS 객체는 제외했다.</p>'''
for key,title in [('ball','공'),('water','연못'),('decor','장식'),('home','건물')]:
    page+=compare(title,prefix+key+'-changed',prefix+key+'-reversed','왼쪽은 변화 직후, 오른쪽은 선택 대상만 되감은 화면이다.')
page+=f'<details><summary>수호견과 깃발의 원색</summary><img src="{png("pigment")}" alt="수호견과 빨간 깃발"></details>'
page+=compare('깃발 분리와 재결합',prefix+'charm-detached',prefix+'charm-reversed','왼쪽은 충격 후, 오른쪽은 깃발을 되감은 시점이다.')
page+=compare('수호견 탄성 복원',prefix+'guardian-impact',prefix+'guardian-recovered','왼쪽은 충격 후, 오른쪽은 복원 후다.')
page+='<h2>실시간 재질 제어</h2><p>2,048바이트 버퍼에서 편집한 재질의 32바이트만 갱신했다. 독립 GPU 판독 8회, 정수 값 2,097,152개에서 CPU 기준과 차이가 없었다.</p>'
for x in tune['rows']:
    page+=f'''<details><summary>{x['key']} · {x['value']:,}</summary><img alt="재질 조절" src="{png('tune-'+x['key'])}"></details>'''
page+='</main></html>'
(out/'grain-report.html').write_text(page,encoding='utf8')
def mdtable(headers, rows):
    def line(x): return '| ' + ' | '.join(map(str,x)) + ' |'
    return '\n'.join([line(headers),line(['---']+['---:']*(len(headers)-1))]+[line(row) for row in rows])
a,b=summary['bundles']
base,zoom=summary['visuals'].values()
report=f"""# GRN2 웹 검증

[오프라인 화면 대조](../../.data/checks/grain-report.html) · [집계 JSON](../../.data/checks/grain-summary.json) · [모델 포맷 및 LeanZero](FORMAT.md) · [기동과 재현](README.md)

## 배치와 화면

- 공개 섬 `@ydh2244`의 로컬 스냅샷 14건과 웹 빌드의 HTML을 대조했다. 배치 해시 `{placement['referenceSHA256']}`가 첫 화면과 대기 후 모두 일치했다.
- 지형·구조물 5,406개, 장식 16개, 수호견 9마리, 펫 1마리의 초기 좌표, 방향, 스케일 변경은 0건이다. 원래 노드 717개는 독립 소품과 스킨 그룹을 만들면서 748개가 됐다. 내부 노드 그래프는 다르다.
- 원본 대비 일반 화면 SSIM {base['ssim']:.4f}, 확대 화면 {zoom['ssim']:.4f}다. RGB 채널당 평균 절대차는 각각 {base['mae']:.2f}/255, {zoom['mae']:.2f}/255다. 애니메이션, UI, 색 양자화와 광학 변화가 포함된다. 깃발의 빨강과 금색 정점도 확인했다. 픽셀 단위 일치는 아니다.
- 전체 프런트엔드 테스트 {summary['totalTests']:,}건 통과. 기존 1,916건과 추가 회귀 검사를 포함한다. jsdom의 캔버스 경고와 큰 번들 청크 경고가 있다. 실제 WebGPU는 Chrome에서 별도로 확인했다.
- 빌드 JS 전체는 {a['raw']:,} → {b['raw']:,}바이트로 {(1-b['raw']/a['raw'])*100:.2f}% 감소했다. 파일별 gzip 합은 {a['gzip']:,} → {b['gzip']:,}바이트다. 잠금 파일과 빌드 소스맵의 Three.js 패키지 참조는 0개다. 배포 폴더의 GLB와 glTF는 0개다.

## 시간과 메모리

{mdtable(['모델','바이트','수신 ms','파싱 ms','로드 ms','GPU 중앙 ms','P95 ms','최대 ms'],rows)}

로드 시간은 공개 140종을 로컬로 순차 수신한 세 차례의 독립 중앙값이다. GPU는 1360×820, Chrome {summary['gpu']['GRN2']['browser']}, NVIDIA Blackwell, 각 300프레임이다. 지형과 후속 명령의 타임스탬프 합계이며 CPU 작업과 제출 간격은 제외했다. GLB와 GRN2는 웹 빌드다. GRN1은 개발판에 기존 형식의 파일과 리더를 연결했다. 역행은 같은 개발판에서 공의 기록을 {min(scrub['ages'])}–{max(scrub['ages'])}틱 사이로 움직였다. 프레임 시간을 비교할 때 배경 GPU 부하와 장면 상태의 차이가 있다. 8ms 이내를 보장하지 않는다.

{mdtable(['대상','역행 틱','상태 정수 수','불일치','주변 월드 진행 틱'],rewinds)}

- 공을 한 번 친 후 수평 변위는 {distance:.3f}m다. 240틱 경과 후 96틱을 추가 관찰해 위치 유지와 세 축 속도 0을 확인했다.
- 보호된 수호견의 압축과 반동은 소멸했고 영구 손상은 없었다. 소품은 충격 시 분리됐으며 소품만 역행해 재결합했다.
- 1시간 설정, {peak['entities']}개 대상에서 관측한 가장 큰 링 할당량은 {peak['allocatedBytes']:,}바이트다. 활성 링 {peak['rings']}개, 유효 기록 {peak['usedBytes']:,}바이트, 예약 저장소 {peak['storageBytes']:,}바이트, 인덱스 {peak['indexBytes']:,}바이트, 작업 공간 {peak['stagingBytes']:,}바이트다. 유효 기록은 예약 공간에 포함된다. 상태 배열 {peak['stateBytes']:,}바이트와 스크래치 {peak['scratchBytes']:,}바이트, JS 객체와 GPU 필드는 제외했다.
- 38틱 동안 독립적으로 판독한 정수 {sum(s['lanes'] for s in mat['samples']):,}개가 CPU 기준과 일치했다. 모래 총량 {mat['initialMass']:,} 유지. 점성 15,000, 응집력 5,000, 굽힘 강성 1,800으로 각각 바꿀 때 같은 2KB 버퍼의 32바이트만 썼다. 셰이더 재컴파일과 월드 재기동은 없었다. 하드웨어 L1 상주 여부는 WebGPU에서 직접 관찰하지 못한다.
"""
report+='\n이전 GRN2 중앙값은 9.253ms, P95는 9.663ms다. 로딩 시간 열은 메모리 변경 이전에 수행한 독립 벤치마크다.\n'
report+='\n'+present(summary,mdtable,lambda text:'## '+text)+'\n'
(out/'VALIDATION.md').write_text(report,encoding='utf8')
print('Wrote grain-report.html, grain-summary.json and VALIDATION.md')
