# 입찰터미널 · 낙찰 데이터 포털

전북 건설폐기물 처리업체 **52곳 · 낙찰 437건**(2026-01-05 ~ 2026-08-14)을 폰·태블릿·PC 어디서든 열어 보고,
**관리자 계정으로 로그인했을 때만** 데이터를 직접 고치는 한 곳의 시스템입니다.

- **보는 것**: 공개 (`index.html`) — 로그인 없이 누구나
- **고치는 것**: 관리자만 (`admin.html`) — Firebase 구글 로그인 + 이메일 화이트리스트

지금은 **Firebase 설정만 비어 있는 상태**입니다. 그래서
공개 낙찰판은 `data/awards.json` 정적 폴백으로 정상 동작하고,
관리자 화면은 잠금 상태에서 “설정 필요” 안내만 보여 줍니다.

---

## 1. 폴더 구조

```
work-bidportal/
├── index.html            공개 낙찰판 (검색·기간 필터·업체 상세)
├── admin.html            관리자 편집 화면 (로그인 → 표 편집 → 저장)
├── css/
│   ├── style.css         공통 디자인 토큰 + 공개 화면
│   └── admin.css         관리자 화면 전용
├── js/
│   ├── firebase-config.js  ★ 여기만 고치면 됩니다 (config + ADMIN_EMAILS)
│   ├── data.js             Firestore ↔ 정적 폴백 로더
│   ├── app.js              공개 낙찰판 로직
│   └── admin.js            로그인·편집·저장 로직
├── data/
│   ├── awards.json       정적 폴백 (Firebase 없이 열 때 쓰는 파일)
│   └── seed.json         Firestore 업로드용 (업체 52 + 메타)
├── scripts/
│   └── build_seed.py     원본 awards_raw.json → 위 두 파일 생성
├── firestore.rules       보안 규칙 초안 (읽기 공개 / 쓰기 관리자)
├── firebase.json         Hosting·규칙 배포 설정
└── assets/brand.svg      파비콘
```

데이터 모델(Firestore)

| 컬렉션 | 문서 | 내용 |
|---|---|---|
| `companies` | 업체 1개 = 문서 1개 (id `c001`~`c052`) | name, ceo, y2024~y2027est, bids2026, avgRate, avgBidders, rank, **bids[]** |
| `meta` | `portal` 1개 | updatedAt, updatedBy, companyCount, bidCount, periodStart, periodEnd, source, recentSaves[] |

`bids[]` 한 건: `name`(공고명) · `org`(수요기관) · `region` · `date`(YYYY-MM-DD) · `amount`(낙찰금액) · `base`(기초금액) · `item`

---

## 2. 로컬에서 먼저 보기 (지금 바로)

```bash
cd work-bidportal
python3 -m http.server 8080
```

- 공개 낙찰판 → <http://localhost:8080/>
- 관리자 화면 → <http://localhost:8080/admin.html> (지금은 “설정 필요” 잠금 화면)

> `index.html`을 파일로 직접 두 번 눌러 열면 브라우저가 `data/awards.json` 읽기를 막습니다. 꼭 위 명령으로 띄우세요.

검수용 캡쳐 스크립트: `python3 scripts/shots.py` (서버를 먼저 띄운 상태에서 1440/768/390 폭을 캡쳐 → `/workspace/browser/bidportal/`)

---

## 3. Firebase 설정 (처음 한 번, 15~20분)

### ① 프로젝트 만들기
1. <https://console.firebase.google.com> 접속 (강영 님 구글 계정)
2. **프로젝트 추가** → 이름 예: `bid-terminal` → Google Analytics는 꺼도 됩니다 → 만들기
3. 요금제는 **Spark(무료)** 그대로 두면 됩니다.

### ② 웹앱 등록 → config 복사
1. 프로젝트 홈 → **앱 추가** → 웹 `</>`
2. 앱 닉네임 예: `bid-portal` → 등록
3. 나오는 `firebaseConfig = { apiKey: "...", authDomain: "...", projectId: "..." ... }` 를 복사
   (닫아 버렸다면: 프로젝트 설정 ⚙ → 일반 → 내 앱 → SDK 설정 및 구성)

### ③ 설정 파일에 붙이기
`js/firebase-config.js` 를 열어

```js
export const FIREBASE_CONFIG = {
  apiKey: "AIzaSy...",            // ← 복사한 값
  authDomain: "bid-terminal.firebaseapp.com",
  projectId: "bid-terminal",
  storageBucket: "bid-terminal.appspot.com",
  messagingSenderId: "1234567890",
  appId: "1:1234567890:web:abcdef",
};

export const ADMIN_EMAILS = [
  "leegangyeong16@gmail.com",     // ← 강영 님 구글 계정
];
```

> `ADMIN_EMAILS` 가 비어 있으면 **아무도** 관리자로 인정되지 않습니다(안전한 기본값).

### ④ 구글 로그인 켜기
1. 왼쪽 **빌드 → Authentication → 시작하기**
2. **Sign-in method** → **Google** → 사용 설정 → 프로젝트 지원 이메일 선택 → 저장

### ⑤ Firestore 만들기
1. **빌드 → Firestore Database → 데이터베이스 만들기**
2. 위치: `asia-northeast3`(서울) → **프로덕션 모드**로 시작 (규칙은 다음 단계에서 넣습니다)

### ⑥ 보안 규칙 넣기 (중요)
1. 이 폴더의 `firestore.rules` 를 엽니다.
2. `isAdmin()` 안의 목록에서 `"SET-ADMIN-EMAIL-HERE@example.invalid"` 를 **강영 님 이메일로 바꿉니다.**
   (`js/firebase-config.js` 의 `ADMIN_EMAILS` 와 **같은 이메일**이어야 합니다)
3. Firestore 콘솔 → **규칙** 탭 → 내용 전체를 지우고 붙여넣기 → **게시**

CLI를 쓸 수 있으면 같은 일을 `npx firebase-tools deploy --only firestore:rules` 로도 할 수 있습니다.

### ⑦ 주소(도메인) 승인
1. Authentication → **Settings → 승인된 도메인**
2. `localhost` 는 기본으로 들어 있습니다. 배포 주소(예: `bid-terminal.web.app`, GitHub Pages 주소)를 **도메인 추가**.

### ⑧ 데이터 올리기
1. `python3 -m http.server 8080` 로 띄운 뒤 <http://localhost:8080/admin.html>
2. **Google 계정으로 로그인** → 승인되면 편집 화면이 열립니다.
3. Firestore가 비어 있으면 **“초기 데이터가 아직 없습니다”** 패널이 뜹니다 → **`data/seed.json` 업로드** 클릭
   (업체 52곳 · 낙찰 437건이 한 번에 들어갑니다. `meta/portal` 도 함께 기록)
4. 공개 낙찰판을 새로 고치면 상단 배지가 `LIVE · FIRESTORE` 로 바뀝니다.

---

## 4. 배포하기

### 방법 A — Firebase Hosting (같은 프로젝트, 가장 간단)
```bash
npm i -g firebase-tools        # 한 번만
firebase login                 # 강영 님 구글 계정
cd work-bidportal
firebase use --add             # 3단계에서 만든 프로젝트 선택 (alias: default)
firebase deploy                # hosting + firestore:rules 함께 배포
```
→ `https://<프로젝트ID>.web.app` 주소가 나옵니다. (승인된 도메인에 자동 추가됨)

### 방법 B — GitHub Pages (이미 쓰고 있는 방식)
이 폴더를 저장소에 올리고 Pages를 켜면 됩니다. 이때 **그 주소를 Authentication → 승인된 도메인에 꼭 추가**하세요.
(예: `leelees83-boop.github.io`)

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

- 승인되지 않은 계정으로 로그인하면 **잠금 화면**만 보입니다(읽기만 가능, 저장 불가).
- 저장 전에 창을 닫으려 하면 경고가 뜹니다.

### 로그인 창이 안 뜰 때
- **`auth/unauthorized-domain`** → Authentication → Settings → 승인된 도메인에 지금 주소 추가
- **`auth/operation-not-allowed`** → Authentication → Google 사용 설정
- **저장이 거부됨(permission-denied)** → `firestore.rules` 의 이메일이 `ADMIN_EMAILS` 와 같은지, 규칙을 **게시**했는지 확인
- 휴대폰에서는 팝업 대신 **리디렉션 로그인**으로 자동 전환됩니다.

---

## 6. 데이터 다시 만들기 (원본이 갱신됐을 때)

```bash
python3 scripts/build_seed.py
# → data/awards.json (정적 폴백) + data/seed.json (업로드용) 동시 생성
```

- 원본: `/workspace/artifacts/waste-jeonbuk/awards_raw.json`
- 숫자는 원본에서만 가져옵니다. 원본에 없는 값(기초금액 8건, 투찰률 38개 업체)은 비워 두고 화면에서 `—` 로 표시합니다.
- **관리자 화면에서 고친 내용은 Firestore에만 저장됩니다.** 정적 폴백(`data/awards.json`)은 자동으로 바뀌지 않으니,
  Firebase를 끄고 파일만으로 열 계획이면 위 스크립트를 다시 돌려 맞춰 주세요.

---

## 7. 알아 둘 것

- **공개 데이터입니다.** Firestore 읽기는 누구나 가능하게 두었습니다(낙찰판이 로그인 없이 열려야 하므로).
  원본이 공개 입찰 정보라 문제는 없지만, **업체 담당자 연락처 같은 비공개 정보는 넣지 마세요.**
- **무료 한도**: Spark 요금제는 Firestore 읽기 5만 회/일, 쓰기 2만 회/일, 저장 1GiB. 이 데이터(약 140KB)와
  한 사람의 편집 사용에는 충분합니다. 카드를 등록하지 않았으므로 한도를 넘어도 과금되지 않고 당일만 막힙니다.
- **관리자 이메일은 두 곳**입니다: `js/firebase-config.js` 의 `ADMIN_EMAILS`(화면 잠금) + `firestore.rules`(실제 차단).
  한쪽만 바꾸면 “로그인은 되는데 저장이 거부”되거나 그 반대가 됩니다.
- 낙찰률은 **낙찰금액 ÷ 기초금액**으로 화면에서 계산합니다. 단가계약처럼 두 값의 비교가 맞지 않는 건(70% 미만·130% 초과)은
  평균에서 빼고, 상세 표에서 주황색으로 표시합니다. 원본이 제공한 `avgRate`(평균 투찰률)는 업체 상세에 따로 적습니다.
