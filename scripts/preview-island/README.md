# 모개숲 섬 로컬 프리뷰

`@ydh2244`의 공개 응답을 이 작업 폴더의 `.data/preview-api/snapshot`에 고정한다. 해당 폴더는 Git에서 무시한다. 증빙과 비교가 끝날 때까지 이 폴더에 저장한 사용자 자료를 외부로 내보내지 않는다.

| 로컬 주소 | 담당 |
|---|---|
| `127.0.0.1:18081` | Vite의 `/api`, `/models`용 읽기 전용 게이트웨이 |
| `127.0.0.1:18082` | 배포 소스와 같은 Rust 서버. 상태, 인증 확인 및 펫 품종 조회 |
| `127.0.0.1:55438` | 이 작업 폴더에 새로 만든 PostgreSQL 18 클러스터 |

섬과 장식, 마을, 반려동물, 식물, 트리, 전광판, 그림과 프로필은 게이트웨이가 저장해 둔 원본 바이트로 읽는다. 계정이나 섬을 새 데이터베이스에 다시 만들지 않는다. 방문 요청에는 보관한 집의 집계값만 반환한다. 그 외의 저장, 로그인과 실시간 방 접속은 프리뷰 범위에서 제외한다.

## 기동과 검증

이 작업 폴더의 최상위에서 실행한다. Rust 실행 파일과 공개 응답이 있으면 첫 세 줄은 생략한다. `--capture`만 운영 사이트의 공개 자료를 GET으로 읽고 이미 있는 파일은 유지한다. PostgreSQL 경로가 다르면 `PREVIEW_POSTGRES_BIN`에 로컬 도구 경로를 지정한다.

```powershell
$env:RUSTUP_TOOLCHAIN='1.95.0'
cargo build --manifest-path server/Cargo.toml --bin mogaesup-server --locked
python scripts/preview-island/snapshot.py --capture
python scripts/preview-island/backend.py
```

웹을 기동할 프로세스에 `$env:SERVER_URL='http://127.0.0.1:18081'`을 설정한다. 별도 터미널에서 `python scripts/preview-island/verify.py`로 상태와 공개 응답 14개의 해시를 검사한다. 마지막 인수에 Vite의 로컬 주소를 주면 프록시를 거쳐 검사한다.

터미널에서 기동한 게이트웨이는 Ctrl+C로 종료한다. Rust 서버와 PostgreSQL은 독립 프로세스다. Rust를 종료하려면 `.data/preview-api/rust.pid`의 프로세스가 이 프리뷰 경로의 `server/target/debug/mogaesup-server.exe`인지 먼저 확인한다. DB를 내릴 때는 설치한 PostgreSQL 18의 `pg_ctl.exe`에 `-D .data/preview-api/pgdata -m fast -w stop`을 전달한다. 재기동 시 기존 스냅샷과 로컬 DB가 유지된다.

## 최종 빌드

현재 저장된 스냅샷과 빌드를 다시 띄울 때는 저장소 최상위에서 아래 명령 하나를 실행한다. 서버와 게이트웨이, 웹이 이미 켜져 있으면 응답과 HTML 파일을 확인한다.

```powershell
powershell.exe -NoProfile -File scripts/preview-island/start.ps1
```

[로컬 섬 열기](http://127.0.0.1:19162/@ydh2244) · 빌드 경로 `frontend/dist` · 웹을 변경한 경우 `npm.cmd run build --workspace frontend`로 다시 빌드한다. 시작 스크립트는 프리뷰를 새로 기동할 때 웹과 게이트웨이의 PID를 각각 `.data/preview-api/web.pid`와 `gateway.pid`에 남긴다.

고정 스냅샷의 기준 커밋은 `5a638290d03a757963f78da61afc1885019711dc`이다. 사용한 `frontend/vendor/thousand-0.1.0.tgz`의 SHA-256은 `e73d1e09f8b211042e3387b93d4ace5d78fdc585cd9353158c30c1b452f5ce52`이다.

## 모델, 재질과 시간

웹 빌드 전에 정수 커널을 검사하고 원본을 GRN2로 변환한다. [포맷·용량·파싱·증명](FORMAT.md)과 [장면 검증](VALIDATION.md)에 수치와 측정 범위를 적었다. 빌드에는 WebGPU를 쓰는 브라우저가 필요하다. `frontend/public`의 GLB와 공급 패키지의 원본은 오프라인 변환과 테스트 입력이다. 섬은 정수 모델과 공유 사전을 읽는다. 사용자가 별도로 가져오는 독립 GLB 2.0은 지정된 원본 해시를 확인한 뒤 전용 워커가 GRN2로 바꾼다. 외부 참조와 Draco는 지원하지 않는다. 공개 섬의 지형은 원래 Thousand-Eye 장면을 유지한다. 한 장치와 한 캔버스에서 정수 모션, 깊이, 그림자, 선택 ID, 화면 합성을 처리한다.

- **시간 되감기 · 환경 효과**를 누르고 공, 연못, 건물, 장식 또는 캐릭터를 클릭한다. 청록색 외곽선으로 선택을 확인한다. 패널에서 충격·변형·파괴를 실행할 수 있다. 보호된 캐릭터에는 파괴 버튼이 없다.
- **전역**은 섬 전체, **개체별**은 클릭한 대상의 시간을 제어한다. 버튼으로 폭발과 돌풍을 일으키거나 눈을 켜고, 물과 모래에 시험용 공을 떨어뜨릴 수 있다. 원래 공을 굴리려면 개체별 모드에서 공을 클릭하고 충격을 누른다.
- 슬라이더를 누른 채 움직이거나 패널 위에서 휠로 6틱씩, Shift와 휠로 60틱씩 이동한다. 드래그를 놓거나 휠 입력이 끝나면 선택한 시점에서 다시 진행한다. 재생 버튼으로 보관된 경로를 앞으로 따라갈 수도 있다. Esc로 종료한다.
- **재질 조절**에서 재질과 값을 선택한다. 0–9번은 섬 재질, 10–15번은 발광체·아크·화염·불씨·연기·눈이다. 16–63번은 목재 값으로 시작하는 사용자 슬롯이다. 바꾸면 해당 재질 한 행만 다시 쓴다. 물 점성, 모래 응집력, 풀 굽힘 강성은 각 재질을 선택해 조절한다. 실제 저장된 섬이나 서버 설정에는 쓰지 않는다.

### 계산 범위

`frontend/scripts/kernel-gate.mjs`는 정수 에셋, 애니메이션, 재질과 되감기 소스 및 내장 WGSL을 검사한다. 새 커널은 이 디렉터리에 둔다. TypeScript 정수 나눗셈은 BigInt 또는 시프트를 사용한다. 커널의 출력은 정수이고 JS의 정수 표현 일부는 안전한 범위의 Number다. 브라우저 이벤트, SDK 좌표 입출력, 외부 카메라, 정점 보간, 텍스처·깊이 샘플링과 화면 표시에는 실수형이 남는다. 패키지 전체나 JS 엔진의 기계어에 대한 정수 전용 증명은 아니다.

- 강체는 Hand의 핸들과 틱을 공유한다. 위치와 속도는 Q16이고 회전은 낮은 비트까지 보존한다. 60Hz로 최근 600틱은 직접 조회하며, 최대 216,000틱까지 60틱마다 압축 키프레임과 24바이트 사건 기록을 보관한다. 오래된 시점은 가장 가까운 직전 키프레임에서 최대 59틱 진행한다. [기록 구조와 재현법](../../frontend/src/grain/rewind/README.md)에 세부 사항이 있다.
- 역행 중인 대상은 일반 적분에서 빼고, 이전 중심과 새 중심을 잇는 경로를 앞쪽 시간의 물체와 유체에 적용한다. 여러 틱을 건너뛰면 이전 중심과 새 중심을 잇는 구간으로 접촉을 검사한다. 해제하면 그 개체의 미래 기록만 버린다. 바다 전체와 구분되는 연못 클러스터에 독립적인 유체 기록이 있다.
- 128×128 격자의 네 층이 한 번의 계산 셰이더 호출로 갱신된다. 같은 2KB 상수 버퍼가 기계적 계수와 광학 계수를 준다. Hand의 강체 접촉, 개체 이력, 화면 출력은 각각 별도 단계다. 모래 이동은 양쪽 셀에서 같은 부호 반대의 유량으로 계산한다. 건조 경계는 `dy × 65535 > dx × friction_static`이다. `dx=4096`이면 정지할 수 있는 최대 높이차가 2375다. 물과 맞닿으면 3번 젖은 모래의 응집력 4200을 적용한다. 38000을 유지하면 수평면과의 각은 약 30.1°다. 34°를 강제로 맞추는 보정은 넣지 않았다.
- Q12의 입사면 반사율은 굴절률과 공기의 차를 합으로 나눈 값의 제곱이다. 반각 방향과 시선 방향의 내적을 사용해 각도 변화를 5차 곱으로 구한다. 흡수는 파장별 깊이와 계수의 곱을 이용한 유리식의 정수 몫으로 근사한다. 접촉 반경과 거리 제곱, 고정 폭 재질 조회와 한 광선의 국소 음영 계산은 각각 상수 시간이다. 형상 갱신은 정점과 면 수, 격자 적분은 셀과 입력 접촉 수, 전역 탐색은 개체 수와 복원 구간의 변화량에 비례한다.

## 재현

기준 GLB 개발판은 19160, 변환한 개발판은 19166에서 동일한 게이트웨이를 사용한다. 기준 캡처와 비교용 보존본이 이미 있으면 control 호출은 생략한다. 캡처 도구는 개발 서버 응답에만 관측 코드를 넣는다. dist는 빌드 JS를 바꾸지 않고 WebGPU 타임스탬프를 읽는다. 브라우저 측정은 한 번에 하나씩 실행한다.

```powershell
npm.cmd run build --workspace frontend
powershell.exe -NoProfile -ExecutionPolicy Bypass -File scripts/preview-island/start.ps1
npm.cmd run test --workspace frontend -- --maxWorkers=6 --testTimeout=45000 --hookTimeout=45000
node scripts/preview-island/material-check.mjs
# 별도 터미널에서 SERVER_URL을 로컬 게이트웨이로 설정하고 Vite를 19166에 기동
node scripts/preview-island/capture.mjs control http://127.0.0.1:19160 120
node scripts/preview-island/capture.mjs grn1 http://127.0.0.1:19166 300
node scripts/preview-island/capture.mjs final http://127.0.0.1:19166 300
python scripts/preview-island/grain-placements.py final
node scripts/preview-island/capture.mjs tune http://127.0.0.1:19166 30
node scripts/preview-island/capture.mjs rewindNext http://127.0.0.1:19166 300
node scripts/preview-island/capture.mjs dist http://127.0.0.1:19162 300
node scripts/preview-island/capture.mjs fxPerf http://127.0.0.1:19162 300
node scripts/preview-island/resource-check.mjs after resize 1
node scripts/preview-island/resource-check.mjs after resize 1.25
node scripts/preview-island/resource-check.mjs after effects 3
node --expose-gc frontend/scripts/rewind-hour.mjs
# before는 .data/resize-pre에 보존된 이전 GRN2 소스 및 빌드가 필요하다
foreach ($mode in 'bulk','live') {
  foreach ($run in 3,4,5) {
    foreach ($version in 'before','after') {
      node scripts/preview-island/resource-check.mjs $version $mode $run
    }
  }
}
python scripts/preview-island/grain-report.py
```

마지막 명령은 Python의 Pillow, NumPy, scikit-image 및 로컬 벤치마크 기록을 쓴다. `.data/checks/grain-report.html`은 캡처가 내장된 오프라인 비교 화면이다. `grain-summary.json`은 숫자만 모은 파일이다. 원래 그래프 비교는 `final-graph.json`, 초기 좌표와 배치 비교는 `final-placements.json`에 분리돼 있다. 자율 이동하는 펫은 최초 장착 시점의 위치·방향·스케일로 비교한다. 방문자 화면의 스냅샷이므로 로그인한 플레이어는 포함하지 않는다.
