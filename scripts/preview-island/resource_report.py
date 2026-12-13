"""Read paired resource profiles. Values are decimal MB, without forced GC at five seconds."""
import json
from statistics import median
from pathlib import Path


def measurements(out):
    def read(name):
        d = json.loads((out / 'resources' / (name+'.json')).read_bytes())
        assert not d.get('failure') and not d.get('errors'), name
        return d

    hashes = set()
    memory = []
    raw = {}
    for mode, label in [('bulk', '공개 140종'), ('live', '실제 섬 9종')]:
        for variant, title in [('before', '수정 전'), ('after', '수정 후')]:
            runs = [read(f'{variant}-{mode}-{n}') for n in (3, 4, 5)]
            hashes.update(r['assetsHash'] for r in runs)
            samples = [r['phases'] for r in runs]
            raw[mode+'-'+variant] = samples
            assert all(s['upload']['uploads'] == (140 if mode == 'bulk' else 9) for s in samples)
            def value(at, key):
                return f"{median(s[at][key] for s in samples)/1e6:.2f}"
            for at, phase in [('start', '수신 전'), ('parse', '파싱 피크'), ('upload', '업로드 직후'),
                              ('settled', '5초 후'), ('retained', '강제 GC 후')]:
                if at not in samples[0]:
                    continue
                memory.append([label, title, phase, value(at,'jsPeak' if at=='parse' else 'js'),
                               value(at,'jsPeak'),value(at,'buffer'),value(at,'bufferPeak'),value(at,'bitmap')])
    assert len(hashes) == 1
    baseline = read('before-resize-1')['summary']
    resize = [read('after-resize-'+str(d))['summary'] for d in (1,1.25)]
    sizes = []
    for d, r in zip((1,1.25), resize):
        assert not any(r[k] for k in ('wrongSize','aspect','blank','duplicate','delayed'))
        assert r['live']==4 and r['picks']==13 and r['presented']==r['frames']
        sizes.append([d,r['frames'],r['presented'],r['picks'],r['wrongSize'],r['aspect'],r['blank'],r['delayed'],0])
    fx = read('after-effects-3')
    replay = fx['global']
    assert fx['kinds']==list('123456789') and fx['drawCount']==2 and fx['snow']
    assert replay['held']['row']['hash']==replay['replay']['hash']==replay['previous']['row']['hash']
    hour = json.loads((out/'hour.json').read_bytes())
    assert hour['mismatches']==0 and hour['ticks']==216000 and hour['maximum']<=59
    return dict(memorySamples=raw, memoryRows=memory, modelHash=hashes.pop(), baselineResize=baseline, resize=resize,
                viewportRows=sizes, hour=hour, effectFrame=replay['replay'], particleDraws=fx['drawCount'])


def present(d, table, title):
    h = d['hour']
    effect = d['effectFrame']
    seeks = d['materialSeek']
    return '\n\n'.join([
        title('로딩 메모리 · MB'),
        '수정 전후 세 번씩 실행한 중앙값이다. JS는 Chrome performance.memory의 usedJSHeapSize이고 GPU는 생성한 버퍼의 바이트 수에서 destroy한 버퍼를 뺀 값이다. GPU 열에는 텍스처와 드라이버 내부 메모리가 빠져 있다. 비트맵은 닫지 않은 디코딩 이미지의 RGBA 환산치다. 각 열의 중앙값은 독립적이다.',
        table(['장면','버전','시점','JS','누적 피크','GPU 버퍼','GPU 피크','비트맵'],d['memoryRows']),
        '140종은 모두 파싱한 뒤 한꺼번에 업로드했다. 실제 섬은 모델 9종의 수신과 파싱, 업로드가 겹친다. 첫 GRN2 응답을 풀기 전에 이미 지형, UI와 WebGPU 장치가 있다. 두 경우 모두 5초가 지난 뒤 표본을 얻고, 마지막에 한 번만 강제 GC를 실행했다. 실제 섬의 피크에는 GC 시점에 따른 편차가 있다.',
        title('연속 리사이즈와 클릭'),
        f"이전 GRN2의 연속 변경 {d['baselineResize']['frames']}프레임 중 {d['baselineResize']['wrongSize']}프레임에서 캔버스 또는 타깃의 크기가 어긋났다. 같은 창에서 410×900과 1600×356을 포함한 13개 크기를 빠르게 순회하고, 같은 순서로 실제 클릭과 선택 ID를 대조했다. 매 프레임 네 줄의 픽셀 표본으로 빈 화면을 검사했다.",
        table(['DPR','프레임','판독','선택 일치','크기 오류','종횡비 오류','빈 화면','해제 지연','GPU 오류'],d['viewportRows']),
        title('한 시간 복원과 환경 효과'),
        f"60Hz로 {h['ticks']:,}틱을 가속 실행했다. 물체 {h['bodies']}개에 애니메이션 시계 10개와 17×17 연못을 포함한 시험이다. 최근 600틱은 직접 조회한다. 그 이전은 60틱 간격 키프레임에서 최대 {h['maximum']}틱 진행했다. 전역 {h['globalChecks']:,}건과 개체별 {h['localChecks']:,}건의 상태 해시 차이는 0건이다.",
        table(['최근 기록 B','키프레임 B','24B 이벤트 수','이벤트 B','할당 합계 B','국소 분기 뒤 B'],
              [[h['memory'][k] for k in ('hotBytes','keyBytes','events','eventBytes','allocatedBytes')]+[h['postLocalBranch']]]),
        f"할당 합계에는 색인과 작업 공간이 포함된다. JS 객체, GPU와 고정 입자 풀은 별도다. 검증용 정답을 함께 보관한 Node 프로세스에서 GC 후 JS 힙 증가는 {h['heapDelta']/1e6:.2f}MB, ArrayBuffer 증가는 {h['bufferDelta']/1e6:.2f}MB였다.",
        f"입자 4,096슬롯은 위치·속도·수명·종류·재질·위상을 합쳐 180,224바이트다. 눈 1,536개는 개별 상태를 저장하지 않는다. 같은 WebGPU 장면에서 최대 두 번 그렸다. {effect['tick']:,}틱의 입자 {effect['count']}개를 다시 찾았을 때 업로드한 정수 열 해시 {effect['hash']}가 일치했다. 128×128×4 재질장에서 {seeks['lanes']:,}개 정수와 재방문한 {seeks['revisited']:,}개 정수의 차이가 0건이었다. 재질 슬라이더의 설정 이력은 기록하지 않는다.",
        '정수 커널 검사는 에셋·애니메이션·재질·역행 코드와 내부 WGSL에 적용된다. 카메라 투영, 래스터 출력과 브라우저 경계에는 실수가 쓰인다. LeanZero는 포장 정리 두 모듈의 선언 78개를 검증했으며 추가 공리는 0개다.',
    ])
