# 입찰터미널 · 낙찰 데이터 포털

## 전국 확장 (2026-12-11)

공개 낙찰판(`index.html`)은 이제 **2026년 전국 폐기물 용역 낙찰 11,437건 · 업체 1,918곳 · 1조 6,911억 원**
(나라장터 오픈API, 2026-01-01~12-10 낙찰결과 등록분)을 보여줍니다.

- **폐기물 유형 탭**(지역 탭 위): 전체 + 10개 유형(건설폐기물·생활폐기물·지정폐기물·음식물류·의료폐기물·가연성·재활용·사업장폐기물·수집·운반·기타).
  지역 탭과 **함께** 걸립니다(지역 + 유형). 유형은 **나라장터 업종·면허 코드가 아니라 공고명 글자로 나눈 추정값**이고,
  규칙은 `scripts/build_country_data.py`의 `waste_type()`에 있습니다. 화면에도 “공고명 기준 추정 분류”라고 적어 두었습니다.
- **업체 분석**: 낙찰판 행의 `분석`(모바일은 업체 상세 안의 `이 업체 전국 분석`)을 누르면
  `scope.html?nat=<사업자번호>`로 열려 그 업체의 전국 낙찰을 그래프로 봅니다.
  **전국 분석(`?nat=` / `?src=nat`)은 로그인 없이 누구나** 봅니다(2026-12-11 공개).
  전북 52곳(기존) 자료는 계속 **관리자 로그인 전용**이며, 관리자로 들어오면 상단 `전국 · 2026 / 전북 52곳 (기존)` 버튼으로 자료를 바꿉니다.
  공개 화면에서는 그 버튼이 숨겨지고 `← 낙찰판`으로 돌아갑니다.
- **폐기물 허가 배지**: 낙찰 업체명 옆의 배지(`허가` / `허가·타지역` / `영업중지`)를 누르거나 마우스를 올리면
  업종·영업상태·허가일·관리기관·전화·허가시설 주소가 열립니다. 상단 `허가업체만` 필터는 지역·유형·기간 필터와 함께 걸립니다.
  자료는 `data/permits.json`(약 300KB, 지연 로드)이고, 이 파일을 못 불러와도 낙찰판은 그대로 뜨고 배지만 비어 있습니다.
  매칭은 **업체명 정규화 일치**(주식회사·(주)·㈜·유한회사 등 제거)이며 **사업자번호 대조는 하지 않습니다.**
  배지 상태: `허가`=영업/정상 + 허가시설이 낙찰 소재지와 같은 시·도 · `허가·타지역`=영업 정상이나 시설이 다른 시·도 ·
  `영업중지`=폐업·휴업 등. 원본은 전국폐기물처리업소 표준데이터(공공데이터포털 15114147)와 건설폐기물처리업 인허가 자료입니다.
- **입찰 범위 탭**(가장 위, 2026-12-11 추가): 전체 / **전국** / **도·광역** / **시·군·구** / 분류 불명.
  “그 공고에 어디 업체까지 참가할 수 있었는지”를 나눈 것입니다. `도·광역`을 고르면 아래에 **시·도별(16개) 집계 줄**이 열려
  전북·전남광주·경남 … 건수와 금액을 바로 봅니다. **시·군·구는 집계에 넣지 않고 참고로만** 둡니다(사용자 지시).
  나라장터 용역 공고 API에는 **지역제한 지역명 필드가 없어서** 두 신호로 추정합니다:
  ① `cmmnSpldmdCorpRgnLmtYn`(공동수급지역제한)=Y → 참가가능지역이 시·도(광역) 단위,
  ② `rgnLmtBidLocplcJdgmBssNm`(지역제한 판단기준) 있음 → 발주기관과 같은 급(도·광역 발주→도, 시·군·구 발주→시·군·구),
  ③ 둘 다 없음 → 지역제한 표시 없음 → 전국.
  나라장터 공고 상세의 `참가가능지역` 문구를 **표본 10건** 열어 대조해 **9건 일치**, 1건은 “지역제한: 공고서참조”라 알 수 없었습니다.
  분류표는 `scripts/classify_scope.py`가 만들고(`scope_rows.csv`), 화면에는 **추정 분류·분류 불명 건수**를 그대로 적어 둡니다.
  결과: 전국 3,793건(33.2%) 1조 2,543억 · 도·광역 4,599건(40.2%) 3,036억 · 시·군·구 2,915건(25.5%, 참고) · 분류 불명 130건.
- **지역 탭**: 전국 + 16개 시·도(경기·전북·서울·전남광주·경남·충남·경북·충북·강원·대전·인천·울산·부산·세종·제주·대구).
  기본은 **낙찰업체 소재지** 기준이고, 버튼으로 **수요기관(발주지)** 기준으로 바꿀 수 있습니다. 두 기준은 다릅니다.
  나라장터 용역 낙찰 API에는 지역제한 지역명 필드가 없어, 지역은 낙찰업체 주소(`bidwinnrAdrs`)에서 뽑은 시·도를 씁니다.
- **단가계약 559건**은 낙찰금액 자리에 단가가 들어 있어 금액 합계·평균·순위에서 빼고 건수에만 넣습니다.
- **데이터**: `data/national/bids.json` 하나(1.9MB, gzip 전송 시 약 0.6MB). 회사·기관·유형을 사전으로 빼고 낙찰을 배열로 압축했습니다.
  `typeStats`(유형별 건수·금액)가 함께 들어 있어 유형 탭은 이 값을 그대로 씁니다.
- **갱신**: 범위 분류표 → 낙찰판 자료 순서로 두 번 돕니다.
  ```
  python3 scripts/classify_scope.py --csv <낙찰 CSV> --csv-out scope_rows.csv
  python3 scripts/build_country_data.py --csv <낙찰 CSV> --scope-csv scope_rows.csv --out data/national/bids.json
  ```
  (`--scope-csv`를 빼면 모든 건이 `분류 불명`으로 들어갑니다.)
  (원본 스크립트는 워크스페이스 `artifacts/bid-api/build_portal_data.py`, 사본이 `scripts/`에 있습니다.)
  CSS·JS를 고치면 `index.html`의 `?v=...` 값을 올려 캐시(10분)를 피하세요. 데이터 JSON만 바뀌면 그대로 둬도 됩니다.
- 공개 낙찰판은 **Firestore를 읽지 않습니다**. 아래 관리자 화면(`admin.html`)의 52개 업체 편집은 이제 낙찰판에 반영되지 않고,
  전북 52개 업체 분석은 `scope.html`에 그대로 남아 있습니다.

---

전북 건설폐기물 처리업체 **52곳 · 낙찰 638건**(2026-01-05 ~ 2026-12-09)을 폰·태블릿·PC 어디서든 열어 보고,
**관리자 계정으로 로그인했을 때만** 데이터를 직접 고치는 한 곳의 시스템입니다.

- **보는 것**: 공개 (`index.html`) — 로그인 없이 누구나
- **고치는 것**: 관리자만 (`admin.html`) — Firebase 구글 로그인 + 이메일 화이트리스트

## 0. 지금 상태 (2026-12-10 연결 완료)

| 항목 | 실제 값 |
|---|---|
| 라이브 주소(첫 화면 = 전국 낙찰판) | <https://leelees83-boop.github.io/bid-terminal/> |
| 관리자 화면 | <https://leelees83-boop.github.io/bid-terminal/admin.html?edit=1> |
| 회사 소개(예전 홈) | <https://leelees83-boop.github.io/bid-terminal/about.html> |
| Firebase 프로젝트 | `bid-terminal-portal` (Spark 무료, 애널리틱스 없음) |
| Auth | Google 로그인 **사용 설정됨**, 승인 도메인에 `leelees83-boop.github.io` 포함 |
| Firestore | `asia-northeast3`(서울), 프로덕션 모드, `firestore.rules` 게시됨 |
| 데이터 | Firestore에 업체 52 · 낙찰 638건 적재(`meta/portal`: 2026-01-05 ~ 2026-12-09) |
| 관리자 이메일 | `leelees83@naver.com` — `js/firebase-config.js`의 `ADMIN_EMAILS` + `firestore.rules`의 `isAdmin()` 두 곳 |
| 정적 폴백 | `data/awards.json` 그대로 유지 (Firestore가 비거나 막힐 때 자동 사용) |

> 2026-12-11 통합: 낙찰판이 저장소 루트로 올라와 **첫 화면**이 됐습니다(명함에 인쇄된 주소가 루트).
> 예전 주소 `/bidportal/`(`…/index.html`, `/admin.html`, `/scope.html`)는 새 경로로 넘겨 주는 안내 페이지만 남아 있습니다.
> 예전 회사 소개 홈은 `about.html`로 옮겼고, 낙찰판 상단 `소개` 메뉴로 들어갑니다.

---

## 1. 폴더 구조

```
(저장소 루트)
├── index.html            첫 화면 = 전국 낙찰판 (검색·기간·지역/유형 탭·업체 상세)
├── about.html            회사 소개 (예전 홈 — 낙찰판 상단 '소개')
├── waste.html            폐기물 입찰 안내
├── admin.html            관리자 편집 화면 (로그인 → 표 편집 → 저장)
├── scope.html            업체 낙찰 분석 (전국은 ?nat=사업자번호로 공개, 전북 52곳은 관리자 전용)
├── css/
│   ├── style.css         공통 디자인 토큰 + 공개 화면
│   └── admin.css         관리자 화면 전용
├── js/
│   ├── firebase-config.js  ★ 설정 + ADMIN_EMAILS
│   ├── data.js             Firestore ↔ 정적 폴백 로더 · 전국 JSON 로더
│   ├── app.js              낙찰판 로직
│   ├── auth.js             첫 화면 상단 로그인 상태(로그인/로그아웃/관리자 메뉴)
│   └── admin.js            로그인·편집·저장 로직
├── data/
│   ├── awards.json       정적 폴백 (Firebase 없이 열 때 쓰는 파일)
│   ├── seed.json         Firestore 업로드용 (업체 52 + 메타)
│   ├── permits.json      폐기물 처리업 허가 (업체명 정규화 키 → 업종·상태·허가일·기관·전화·주소, 약 300KB)
│   └── national/bids.json 전국 폐기물 낙찰 11,437건 (낙찰판이 읽는 파일)
├── scripts/
│   ├── build_seed.py     원본 awards_raw.json → 위 두 파일 생성
│   ├── build_permits.py  허가 룩업 + bids.json → data/permits.json (낙찰에 나오는 업체 키만 남김)
│   └── build_country_data.py  나라장터 낙찰 CSV → data/national/bids.json
├── firestore.rules       보안 규칙 (읽기 공개 / 쓰기 관리자) — 콘솔에 게시된 내용과 동일
├── firebase.json         Hosting·규칙 배포 설정(Firebase CLI를 쓸 경우)
└── assets/brand.svg      파비콘
```

데이터 모델(Firestore)

| 컬렉션 | 문서 | 내용 |
|---|---|---|
| `companies` | 업체 1개 = 문서 1개 (id `c001`~`c052`) | name, ceo, y2024~y2027est, bids2026, avgRate, avgBidders, rank, **bids[]** |
| `meta` | `portal` 1개 | updatedAt, updatedBy, companyCount, bidCount, periodStart, periodEnd, source, recentSaves[] |

`bids[]` 한 건: `name`(공고명) · `org`(수요기관) · `region` · `date`(YYYY-MM-DD) · `amount`(낙찰금액) · `base`(기초금액) · `item`

---

## 2. 로컬에서 먼저 보기

```bash
cd <저장소 루트>
python3 -m http.server 8080
```

- 공개 낙찰판 → <http://localhost:8080/>
- 관리자 화면 → <http://localhost:8080/admin.html> (로그인 필요)

> `index.html`을 파일로 직접 두 번 눌러 열면 브라우저가 `data/awards.json` 읽기를 막습니다. 꼭 위 명령으로 띄우세요.
> `localhost` 는 기본 승인 도메인이라 로컬에서도 구글 로그인이 됩니다.

검수용 캡쳐 스크립트: `python3 scripts/shots.py` (서버를 먼저 띄운 상태에서 1440/768/390 폭을 캡쳐 → `/workspace/browser/bidportal/`)

---

## 3. Firebase 구성 (이미 되어 있음 — 다시 만들 때 참고)

이미 연결돼 있으니 평소에는 손댈 필요가 없습니다. 다른 프로젝트로 옮기거나 처음부터 다시 만들 때만 아래를 따라 하세요.

### ① 프로젝트
- 프로젝트 ID `bid-terminal-portal`, 요금제 **Spark(무료)**. Analytics·Gemini·개발자 프로그램은 껐습니다.
- 웹 앱 닉네임 `bid-portal`.

### ② 설정값 위치
`js/firebase-config.js` 의 `FIREBASE_CONFIG` (apiKey·authDomain·projectId·storageBucket·messagingSenderId·appId)
와 `ADMIN_EMAILS`. 콘솔에서는 프로젝트 설정 ⚙ → 일반 → 내 앱 → SDK 설정 및 구성에서 다시 볼 수 있습니다.

### ③ Google 로그인
Authentication → Sign-in method → Google 사용 설정. (프로젝트 지원 이메일은 Firebase 소유자 계정 주소 그대로 두면 됩니다 — 관리자 화이트리스트와는 별개입니다.)

### ④ 승인된 도메인
Authentication → Settings → 승인된 도메인:
`localhost` · `bid-terminal-portal.firebaseapp.com` · `bid-terminal-portal.web.app` · **`leelees83-boop.github.io`**

### ⑤ Firestore
데이터베이스 만들기 → Standard → 위치 `asia-northeast3`(서울) → 프로덕션 모드 → 백업 끔(Spark).
**위치는 나중에 바꿀 수 없습니다.**

### ⑥ 보안 규칙 (가장 중요)
Firestore → 규칙 탭에 `firestore.rules` 내용을 붙여넣고 **게시**. 규칙의 핵심:

- `companies`, `meta` — **읽기: 누구나**(`if true`) / **쓰기·삭제: `isAdmin()`**
- `isAdmin()` = 로그인됨 + `email_verified == true` + 이메일이 `["leelees83@naver.com"]` 안에 있음
- 그 밖의 경로는 전부 `if false`

관리자 이메일은 **두 곳**이 같아야 합니다: `js/firebase-config.js`의 `ADMIN_EMAILS`(화면 잠금) + `firestore.rules`(실제 차단).
Firestore는 allow 규칙이 하나라도 참이면 허용하므로, 아래쪽 `match /{document=**} { allow read, write: if false; }` 는
위에서 허용한 경로를 막지 않습니다(나머지 경로를 닫는 역할).

### ⑦ 데이터 올리기
관리자로 로그인 → Firestore가 비어 있으면 **"초기 데이터가 아직 없습니다"** 패널에서
**`data/seed.json` 업로드** → 업체 52곳 · 낙찰 638건이 120건씩 나눠 들어가고 `meta/portal` 도 함께 기록됩니다.

---

## 4. 배포

지금은 **GitHub Pages**로 서빙합니다. `bid-terminal` 저장소의 `main` 루트가 그대로 공개됩니다.

```bash
git add -A && git commit -m "낙찰판 수정" && git push origin main
```

- 반영까지 1분 안팎 걸립니다. 주소는 `https://leelees83-boop.github.io/bid-terminal/` (첫 화면 = 전국 낙찰판).
- 새 주소(다른 저장소·도메인)로 옮기면 **Authentication → 승인된 도메인에 그 호스트를 추가**해야 로그인이 됩니다.
  (`auth/unauthorized-domain` 오류가 나면 이것.)
- Firebase Hosting을 쓰려면 `firebase deploy`(Hosting + firestore:rules). 다만 `firebase login`은 강영 님 구글 계정으로 한 번 필요합니다.

---

## 5. 관리자 화면 사용법

| 하고 싶은 것 | 방법 |
|---|---|
| 업체 정보 고치기 | 표에서 업체 줄 **✎** → 이름·대표·매출(천원)·투찰률 수정 |
| 낙찰 건 고치기 | 같은 편집 화면 아래 **낙찰 내역** 표에서 칸을 직접 수정 |
| 낙찰 추가 | **+ 낙찰 추가** (오늘 날짜로 한 줄 생김) |
| 낙찰 삭제 | 그 줄 오른쪽 **×** |
| 업체 추가 | 목록 위 **+ 업체 추가** |
| 업체 삭제 | 줄 오른쪽 **휴지통** → 저장 시 Firestore에서도 삭제 |
| 저장 | 위쪽 **저장 (n)** 또는 편집 화면 오른쪽 아래 **저장** — 바뀐 업체 문서만 쓰고 `meta/portal` 에 갱신 시점·사용자·건수를 남깁니다 |
| 되돌리기 | **되돌리기** — 마지막 저장 상태로 다시 읽습니다 |
| 다른 기기에서 이어서 | 같은 계정으로 로그인하면 항상 Firestore 최신값 |

- 승인되지 않은 계정으로 로그인하면 **잠금 화면**만 보입니다(편집 불가). 저장도 규칙이 서버에서 거부합니다.
- 저장 전에 창을 닫으려 하면 경고가 뜹니다.

### 로그인 창이 안 뜰 때
- **`auth/unauthorized-domain`** → Authentication → Settings → 승인된 도메인에 지금 주소 추가
- **`auth/operation-not-allowed`** → Authentication → Google 사용 설정
- **저장이 거부됨(permission-denied)** → `firestore.rules` 의 이메일이 `ADMIN_EMAILS` 와 같은지, 규칙을 **게시**했는지 확인
- 처음 로그인할 때 구글 **2단계 확인**(폰 알림 → 숫자 선택)이 뜰 수 있습니다. 본인 폰에서 승인하면 됩니다.
- 휴대폰에서는 팝업 대신 **리디렉션 로그인**으로 자동 전환됩니다.

---

## 6. 데이터 다시 만들기 (원본이 갱신됐을 때)

```bash
python3 scripts/build_seed.py
# → data/awards.json (정적 폴백) + data/seed.json (업로드용) 동시 생성
```

허가 배지 자료도 낙찰 데이터를 새로 받았을 때 함께 다시 만듭니다(새 업체가 늘면 그 업체 키가 빠져 배지가 안 붙습니다).

```bash
python3 scripts/build_permits.py
# 허가 룩업(/workspace/artifacts/허가매칭/허가-룩업.json) + data/national/bids.json
# → data/permits.json (낙찰에 나오는 업체명 키만, 약 300KB). --all 을 주면 9,120키 전부(1.6MB)
```

- 원본: `/workspace/artifacts/waste-jeonbuk/awards_raw.json`
- 숫자는 원본에서만 가져옵니다. 원본에 없는 값(기초금액 8건, 투찰률 38개 업체)은 비워 두고 화면에서 `—` 로 표시합니다.
- **관리자 화면에서 고친 내용은 Firestore에만 저장됩니다.** 정적 폴백(`data/awards.json`)은 자동으로 바뀌지 않으니,
  Firebase를 끄고 파일만으로 열 계획이면 위 스크립트를 다시 돌려 맞춰 주세요. 지금은 Firestore가 우선이라 평소엔 필요 없습니다.

---

## 7. 알아 둘 것

- **공개 데이터입니다.** Firestore 읽기는 누구나 가능하게 두었습니다(낙찰판이 로그인 없이 열려야 하므로).
  원본이 공개 입찰 정보라 문제는 없지만, **업체 담당자 연락처 같은 비공개 정보는 넣지 마세요.**
- **관리자 이메일은 공개 파일에 있습니다**(`js/firebase-config.js`의 `ADMIN_EMAILS`). 화면 잠금용 표시일 뿐이고
  실제 차단은 서버 규칙이 하므로, 주소를 숨기는 것이 목적이면 나중에 화면 잠금을 `로그인 여부`만 보게 바꿔도 됩니다.
- **무료 한도**: Spark 요금제는 Firestore 읽기 5만 회/일, 쓰기 2만 회/일, 저장 1GiB. 이 데이터(약 140KB)와
  한 사람의 편집 사용에는 충분합니다. 카드를 등록하지 않았으므로 한도를 넘어도 과금되지 않고 당일만 막힙니다.
- 낙찰률은 **낙찰금액 ÷ 기초금액**으로 화면에서 계산합니다. 단가계약처럼 두 값의 비교가 맞지 않는 건(70% 미만·130% 초과)은
  평균에서 빼고, 상세 표에서 주황색으로 표시합니다. 원본이 제공한 `avgRate`(평균 투찰률)는 업체 상세에 따로 적습니다.

---

## 8. 고객 로그인 · 승인 · 내공고 (2026-12-12)

| 화면 | 주소 | 누가 |
|---|---|---|
| 고객 페이지(가입·내공고) | `/my.html` | 나라장터에서 직접 투찰하는 사업자 (관리자 승인 후) |
| 관리자 – 고객 승인 | `/admin.html` → 탭 **고객 승인** | 관리자(`ADMIN_EMAILS`) |

### 흐름
1. 고객이 **구글 계정**으로만 로그인합니다(이메일/비밀번호 로그인 없음) → 가입 화면이 바로 열립니다.
2. 가입서는 **사업자등록번호 10자리 한 칸**입니다. 넣으면 `data/company-index.json`(2,289곳)으로 **상호를 자동으로 채우고 `나라장터 낙찰 이력 N건`** 을 보여 줍니다.
   이력이 없으면 상호 입력칸 하나만 열리고 **신청은 그대로** 됩니다(관리자 확인 필요 표시).
3. **회사당 1계정**: 사업자등록번호 10자리를 `bizNoIndex/{번호}` 문서로 선점합니다(트랜잭션). 이미 있으면 가입이 막힙니다.
4. 관리자가 **나라장터 이용자(입찰담당자) 등록 화면**과 **사업자등록증**을 확인하고 체크한 뒤 승인 → 고객 화면에 `내공고`가 열립니다.
   희망 조건(업종·지역·추정가격)은 가입서에서 받지 않고 **관리자 화면에서 승인할 때** 정합니다.
5. `내공고` = 승인된 조건(업종·지역·추정가격)에 맞는 **마감 전 공고**(마감 임박순) + **최근 개찰 공고**(참고). 조건이 비어 있으면 전국 전체를 보여 줍니다.
6. 카드의 `투찰하기` → 나라장터 공고 상세(새 창). 실제 투찰은 나라장터에서 본인 인증서로 합니다.
7. `투찰가 입력` → `customers/{uid}/bids/{공고번호}` 에 저장. **본인과 관리자만** 읽고 씁니다. 저장하면 과거 낙찰률 분포 위의 위치(백분위)를 그림으로 보여 줍니다.

### Firestore 구조
| 경로 | 내용 |
|---|---|
| `customers/{uid}` | email, displayName, photoURL, bizNo(10자리), company, history{bids,name,checkedAt}, status(pending/approved/rejected), adminNote, adminChecks{userRegAt,bizCertAt,by}, createdAt, updatedAt, approvedAt, conditions{types,regions,sggs,priceMin,priceMax}(관리자가 승인할 때 채움) |
| `customers/{uid}/bids/{공고번호}` | noticeNo, noticeName, noticeOrg, noticeClose, amount, savedAt, updatedAt |
| `bizNoIndex/{사업자번호10자리}` | uid, createdAt — 회사당 1계정 잠금 |

- 2026-12-12 가입서 단순화로 허가번호·허가관청·연락처·나라장터 업체명·담당자·투찰분야·주력지역을 받지 않습니다. 예전 신청 문서에는 그 값이 남아 있을 수 있고, 관리자 화면은 없으면 `—` 로 보여 줍니다.
- `firestore.rules`는 이번에 **고치지 않았습니다**. 새 가입서가 보내는 필드는 모두 기존 `customerFields()` 안에 있습니다.

### 콘솔에서 해야 할 일 (한 번)
1. **보안 규칙 게시**: Firestore → 규칙 → 저장소의 `firestore.rules` 전문을 붙여넣고 **게시**
   (`customers`·`customers/{uid}/bids`·`bizNoIndex` 규칙이 들어 있습니다. 게시 전에는 가입·투찰가 저장이 `permission-denied`로 막힙니다.)
2. **구글 로그인 켜짐 확인**: Authentication → Sign-in method → **Google** 사용 설정 + 승인된 도메인에 `leelees83-boop.github.io`
   (이메일/비밀번호 로그인은 이제 쓰지 않습니다. 남아 있어도 해롭지 않지만 꺼도 됩니다.)

### 자료 다시 만들기
```bash
# 마감 전 공고(공고 API) + 최근 개찰 공고 → data/customer-notices.json
DATA_GO_KR_KEY=... python3 scripts/build_customer_notices.py --days 14
# 사업자번호 → 낙찰 이력 색인 → data/company-index.json
python3 scripts/build_company_index.py
# 과거 낙찰률 분포 → data/rate-dist.json
python3 scripts/build_rate_dist.py
```
- `customer-notices.json`의 `open`(마감 전)은 **하루 한 번 새로 받아야** 최신입니다. 화면은 마감 시각이 지난 공고를 자동으로 빼고 보여 줍니다.
- 공고 API는 `getBidPblancListInfoServcPPSSrch`(공고명 검색), 한 번에 7일을 넘는 구간은 거부합니다(오류 07).
- 인증키는 환경변수로만 쓰고 저장소에 넣지 않습니다.

### 시험용 화면 (localhost 전용)
`http://localhost:8080/my.html?demo=auth|pending|approved|admin`, `http://localhost:8080/admin.html?demo=customers`
→ `localhost`/`127.0.0.1` 에서만 동작하고, 운영 주소에서는 무시됩니다. demo 값은 가짜 사업자번호입니다(가입서가 사업자번호 한 칸이라 허가번호는 없습니다).

### 업체 '낙찰 이력' 버튼
낙찰판에서 업체 옆 버튼(`scope.html` 전국 분석)은 **`낙찰 이력`** 으로 이름을 바꿨습니다.
공고 옆 `분석`(`analysis.html` 사정률 분석)은 이름 그대로이고, **고객 화면에서는 관리자에게만** 보입니다.
