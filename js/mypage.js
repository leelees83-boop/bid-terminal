/* ============================================================
   고객 페이지(my.html) — 로그인 · 가입 신청 · 승인 확인 · 내공고
   ------------------------------------------------------------
   · 로그인: Firebase 구글 로그인 하나만
   · 가입: 사업자등록번호 10자리만 — 상호·낙찰 이력은 data/company-index.json 으로 자동 대조
   · 회사당 1계정(사업자번호 색인 트랜잭션) + 관리자 승인
   · 내공고: 승인된 조건에 맞는 마감 전 공고(공고 API 스냅샷) + 최근 개찰 공고
   · 투찰하기: 나라장터 공고 상세로 새 창 (실제 투찰은 나라장터에서 본인 인증서로)
   · 투찰가: customers/{uid}/bids/{공고번호} — 본인+관리자만 읽고 씀
   · 화면 구분: '분석' 바로가기는 관리자(ADMIN_EMAILS)로 로그인했을 때만 보입니다.
   ※ demo 모드(?demo=)는 localhost 에서만 동작합니다 — 운영에는 영향 없음.
   ============================================================ */
import {
  isFirebaseConfigured, isAdminEmail, FIREBASE_CONFIG,
} from "./firebase-config.js";
import { getFirebase } from "./data.js";

/* 앱 안 브라우저(웹뷰·카카오톡·네이버 등) — 리다이렉트 로그인이 실패해 팝업을 먼저 씁니다 */
const isInAppBrowser = () => {
  const ua = navigator.userAgent || "";
  if (/; wv\)/i.test(ua)) return true;
  if (/(KAKAOTALK|NAVER|Instagram|FBAN|FBAV|Line\/|DaumApps|Pickle)/i.test(ua)) return true;
  if (/Android/i.test(ua) && !window.chrome) return true;
  return false;
};
const $ = (s, r = document) => r.querySelector(s);
const $$ = (s, r = document) => [...r.querySelectorAll(s)];
const esc = (s) => String(s ?? "").replace(/[&<>"']/g, (m) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[m]));
const digits = (v) => String(v ?? "").replace(/\D/g, "");
const comma = (v) => (v === "" || v == null ? "" : Number(v).toLocaleString("ko-KR"));
const nf = new Intl.NumberFormat("ko-KR");

/* ---------------- 조건 선택지 (낙찰판·분석판 필터와 같은 값) ---------------- */
const REGIONS = [
  ["전북", "전북"], ["전남", "전남·광주"], ["경기", "경기"], ["서울", "서울"],
  ["부산", "부산"], ["대구", "대구"], ["인천", "인천"], ["대전", "대전"],
  ["울산", "울산"], ["세종", "세종"], ["강원", "강원"], ["충북", "충북"],
  ["충남", "충남"], ["경북", "경북"], ["경남", "경남"], ["제주", "제주"],
  ["전국", "전국(중앙부처)"],
];

/* ---------------- 상태 ---------------- */
const state = {
  user: null,
  isAdmin: false,
  customer: null,
  notices: null,          // { open:[], closed:[] }
  sggMap: {},             // 시·도 → 시·군·구 목록
  prices: new Map(),      // 공고번호 → { price, note } 입찰터미널 제공가
  bids: new Map(),        // 공고번호 → { amount, savedAt, updatedAt, analysisDone, bid, stage ... }
  track: new Map(),       // 공고번호 → { stage: 0~6, stageAt } 관공서 서류 자동화 진행(옵션 2)
  rateDist: null,         // 과거 낙찰률 분포 (data/rate-dist.json)
  draft: null,
  store: null,
  demo: null,
  index: null,            // 사업자번호 색인
  busy: false,
  /* 내공고 3칸 */
  viewUid: null,          // 지금 보고 있는 고객(관리자는 다른 고객도)
  viewNo: "",             // 고객 번호(가입 순번)
  adminMode: false,
  asCustomer: false,      // 관리자가 '고객 화면'(?as=1)으로 볼 때 — 실제 고객이 보는 화면 그대로
  permits: null,          // data/permits.json
  awards: null,           // data/company-awards.json
  awardMap: new Map(),    // 내 업체 공고번호 → 개찰 결과
  awardRows: [],
  awardBy: null,
  shards: new Map(),      // 월별 개찰 상세 샤드
  companyBiz: null,       // companies.json 의 사업자번호 배열
  data: null,             // { col1, col2, col3, prof }
  tab: "list",
  show1: 20,
  show3: 12,
  pastOpen: false,        // 지난 공고 펼침 여부
};

/* 데모 — localhost 는 주소만 열어도, 실제 사이트에서는 ?demo=approved 로 연다(샘플 자료, localStorage 전용) */
const DEMO = new URLSearchParams(location.search).get("demo")
  || new URLSearchParams(String(location.hash).replace(/^#/, "")).get("demo")
  || null;

/* ---------------- 공통 UI ---------------- */
let toastTimer = null;
function toast(msg, isErr) {
  const el = $("#toast");
  if (!el) return;
  el.textContent = msg;
  el.classList.toggle("err", !!isErr);
  el.classList.add("on");
  clearTimeout(toastTimer);
  toastTimer = setTimeout(() => el.classList.remove("on"), isErr ? 4600 : 2600);
}
function show(view) {
  ["boot", "auth", "form", "pending", "rejected", "app"].forEach((k) => {
    const el = $("#view-" + k);
    if (el) el.hidden = k !== view;
  });
}
/* 관리자 '고객 화면' 미리보기 막대 — 고객이 보는 화면 그대로 위에 붙인다 */
function paintPreviewBar(c) {
  let bar = document.getElementById("adm-preview");
  if (!bar) {
    bar = document.createElement("div");
    bar.id = "adm-preview";
    bar.className = "adm-preview";
    const main = document.querySelector("main.cu-wrap") || document.body;
    main.parentNode.insertBefore(bar, main);
  }
  bar.innerHTML = `<span>관리자 미리보기 · <b>${esc(c.company || c.email || "")}</b> 고객이 보는 화면</span>
    <a href="admin.html#custview">고객 목록으로</a>`;
}

function paintAuth() {
  const who = $("#cu-who"), mail = $("#cu-mail"), out = $("#cu-logout"), login = $("#cu-login");
  if (!who) return;
  if (state.user) {
    who.hidden = false;
    mail.textContent = state.user.email || (state.isAdmin ? "관리자" : "로그인됨");
    out.hidden = false;
    if (login) login.hidden = true;
  } else {
    who.hidden = true;
    out.hidden = true;
    if (login) login.hidden = false;
  }
}

/* ---------------- 날짜·금액 ---------------- */
function parseDT(s) {
  if (!s) return null;
  const m = String(s).match(/(\d{4})-(\d{2})-(\d{2})(?:[ T](\d{2}):(\d{2}))?/);
  if (!m) return null;
  return new Date(+m[1], +m[2] - 1, +m[3], +(m[4] || 23), +(m[5] || 59));
}
const fmtDT = (d) => `${d.getMonth() + 1}.${String(d.getDate()).padStart(2, "0")} ${String(d.getHours()).padStart(2, "0")}:${String(d.getMinutes()).padStart(2, "0")}`;
function fmtWon(v) {
  if (v == null || v === "") return "—";
  const n = +v;
  if (n >= 1e8) {
    const eok = Math.floor(n / 1e8), man = Math.round((n % 1e8) / 1e4);
    return eok + "억" + (man ? " " + nf.format(man) + "만" : "") + "원";
  }
  return nf.format(Math.round(n / 1e4)) + "만원";
}
function ddayOf(n) {
  const close = parseDT(n.close);
  if (!close) return null;
  const ms = close - Date.now();
  if (ms <= 0) return { done: true, label: "마감" };
  const days = Math.floor(ms / 86400000);
  if (days === 0) return { done: false, urgent: true, label: "오늘 마감" };
  return { done: false, urgent: days <= 2, label: "D-" + days };
}

/* ---------------- 저장소 (Firebase) ---------------- */
function firebaseStore() {
  return {
    async getCustomer(uid) {
      const { db, F } = await getFirebase();
      const snap = await F.getDoc(F.doc(db, "customers", uid));
      return snap.exists() ? snap.data() : null;
    },
    async bizTaken(bizNo, uid) {
      const { db, F } = await getFirebase();
      try {
        const snap = await F.getDoc(F.doc(db, "bizNoIndex", bizNo));
        return snap.exists() && snap.data().uid !== uid;
      } catch (e) {
        return false;   // 규칙 게시 전이면 서버 트랜잭션이 최종 판단
      }
    },
    /* 회사당 1계정 — 사업자번호 색인과 고객 문서를 한 트랜잭션으로 */
    async createCustomer(uid, profile) {
      const { db, F } = await getFirebase();
      const custRef = F.doc(db, "customers", uid);
      const idxRef = F.doc(db, "bizNoIndex", profile.bizNo);
      await F.runTransaction(db, async (t) => {
        const idx = await t.get(idxRef);
        if (idx.exists() && idx.data().uid !== uid) {
          const err = new Error("biz_taken");
          err.code = "biz_taken";
          throw err;
        }
        const cur = await t.get(custRef);
        if (cur.exists() && cur.data().status !== "rejected") {
          const err = new Error("already_registered");
          err.code = "already_registered";
          throw err;
        }
        if (!idx.exists()) t.set(idxRef, { uid, createdAt: F.serverTimestamp() });
        const base = {
          ...profile,
          status: "pending",
          updatedAt: F.serverTimestamp(),
        };
        if (cur.exists()) {
          t.set(custRef, base, { merge: true });
        } else {
          t.set(custRef, { ...base, createdAt: F.serverTimestamp() });
        }
      });
    },
    async updateCustomer(uid, patch) {
      const { db, F } = await getFirebase();
      await F.setDoc(F.doc(db, "customers", uid), { ...patch, updatedAt: F.serverTimestamp() }, { merge: true });
    },
    async listBids(uid) {
      const { db, F } = await getFirebase();
      const snap = await F.getDocs(F.collection(db, "customers", uid, "bids"));
      return snap.docs.map((d) => ({ id: d.id, ...d.data() }));
    },
    /* 입찰터미널 제공가 — 관리자가 넣고, 이 고객과 관리자만 읽는다 */
    async listPrices(uid) {
      const { db, F } = await getFirebase();
      try {
        const snap = await F.getDocs(F.collection(db, "customers", uid, "prices"));
        return snap.docs.map((d) => ({ id: d.id, ...d.data() }));
      } catch (e) { return []; }   // 규칙 게시 전이면 조용히 빈 목록
    },
    async saveBid(uid, bid) {
      const { db, F } = await getFirebase();
      await F.setDoc(F.doc(db, "customers", uid, "bids", bid.noticeNo), {
        noticeNo: bid.noticeNo,
        noticeName: bid.noticeName,
        noticeOrg: bid.noticeOrg || "",
        noticeClose: bid.noticeClose || "",
        amount: bid.amount,
        savedAt: bid.savedAt || Date.now(),
        updatedAt: F.serverTimestamp(),
      }, { merge: true });
    },
    async deleteBid(uid, noticeNo) {
      const { db, F } = await getFirebase();
      await F.deleteDoc(F.doc(db, "customers", uid, "bids", noticeNo));
    },
    /* 상태 플래그·단계 저장 — 있는 필드는 그대로 두고 적은 값만 merge */
    async setBidFields(uid, noticeNo, base, patch) {
      const { db, F } = await getFirebase();
      const data = { ...base, ...patch, updatedAt: F.serverTimestamp() };
      if (!("amount" in data)) data.amount = 0;   // 규칙이 금액 필드를 요구(현재 규칙은 >0)
      await F.setDoc(F.doc(db, "customers", uid, "bids", noticeNo), data, { merge: true });
    },
    /* 관공서 서류 자동화 진행 — customers/{uid}/track/{공고번호} 한 문서 전체를 쓴다 */
    async listTrack(uid) {
      const { db, F } = await getFirebase();
      try {
        const snap = await F.getDocs(F.collection(db, "customers", uid, "track"));
        return snap.docs.map((d) => ({ id: d.id, ...d.data() }));
      } catch (e) { return []; }   // 규칙 게시 전이면 조용히 빈 목록
    },
    async setTrack(uid, noticeNo, data) {
      const { db, F } = await getFirebase();
      await F.setDoc(F.doc(db, "customers", uid, "track", noticeNo), {
        ...data, updatedAt: F.serverTimestamp(),
      });
    },
  };
}

/* 데모( localhost 전용) — 3칸·단계가 한눈에 보이는 예시 자료.
   관리 대상: 1억 이하 2건 + 금액 구간별 1건씩 낙찰 샘플(진행률 제각각).
   지난 공고(무덤): 최근 3개월 건설폐기물 공고 샘플. */
function demoBids() {
  const now = Date.now();
  const b = (no, name, org, close, amount, extra) => ({
    noticeNo: no, noticeName: name, noticeOrg: org, noticeClose: close,
    amount, savedAt: now - 86400000 * 3, updatedAt: now - 3600000, ...extra,
  });
  const won = (at) => ({ bid: true, analysisDone: true, stage: "won", stageAt: at, manualStage: true });
  const at = (d) => Date.parse(d + "T15:00:00");
  const st = (k, d, dates) => ({ bid: true, analysisDone: true, stage: k, stageAt: at(d), manualStage: true,
    stageDates: { [k]: at(d), ...(dates || {}) } });
  const lost = { analysisDone: true, stage: "lost", stageAt: now - 86400000 * 30, manualStage: true };
  return {
    "demo-uid": {
      /* ── 투찰 대상(마감 전) ── */
      R26BK01890079: b("R26BK01890079", "국도19호선 오미(상) 과적검문소 개선공사 건설폐기물처리용역(폐아스콘)",
        "익산지방국토관리청", "2026-12-24 10:00:00", 15500000, { bid: true, bidAt: now - 600000, analysisDone: true, analysisAt: now - 900000 }),
      R26BK01856706: b("R26BK01856706", "한국수산자원공단 서해본부 청사 증축공사 폐기물 처리 용역",
        "한국수산자원공단 서해본부", "2026-12-26 10:00:00", 0, {}),   /* 투찰가 없음 → 미분석 샘플 */

      /* ── 관리 대상: 적격 단계별 샘플(1순위 · 서류 대기 · 적격심사 중 · 차순위) ── */
      "SAMPLE-1ST": b("SAMPLE-1ST", "[샘플] 군산 산업단지 진입도로 정비공사 건설폐기물처리용역",
        "전북특별자치도 군산시", "2026-12-19 10:00:00", 54300000, st("first", "2026-12-19")),
      "SAMPLE-DOC": b("SAMPLE-DOC", "[샘플] 익산 하수관로 교체공사 폐기물처리용역",
        "전북특별자치도 익산시", "2026-12-17 10:00:00", 97800000,
        { ...st("docs", "2026-12-18"), nextAt: fmtYMD(now + 86400000), nextNote: "적격심사 서류 제출" }),   /* 내일 → 빨강 점 */
      "SAMPLE-REV": b("SAMPLE-REV", "[샘플] 전주 완산구 노후청사 리모델링 건설폐기물처리용역",
        "전북특별자치도 전주시", "2026-12-15 10:00:00", 213000000, st("review", "2026-12-19", { docs: at("2026-12-17") })),
      "SAMPLE-2ND": b("SAMPLE-2ND", "[샘플] 김제 지평선산단 배수로 정비공사 폐기물처리용역",
        "전북특별자치도 김제시", "2026-12-12 10:00:00", 41700000,
        { ...st("second", "2026-12-12"), nextAt: fmtYMD(now + 86400000 * 4), nextNote: "1순위 심사 결과 발표" }),   /* 4일 뒤 → 주황 점 */

      /* 낙찰 확정 · 계약만 함 → 진행 단계 '착수계' 샘플 */
      "SAMPLE-START": b("SAMPLE-START", "[샘플] 군산 새만금 수변도로 정비공사 건설폐기물처리용역",
        "전북특별자치도 군산시", "2026-12-08 10:00:00", 67200000,
        { ...won(at("2026-12-16")), stageDates: { docs: at("2026-12-09"), review: at("2026-12-11"), won: at("2026-12-16") },
          bond: { perf: now + 86400000 * 20 } }),   /* 계약보증 D-20 → 주황 */

      /* 지난 공고(완료) · 하자보증 D-5 → 빨강, 들어오면 맨 위 알림 */
      "SAMPLE-DONE": b("SAMPLE-DONE", "[샘플] 군산 은파호수공원 산책로 정비공사 폐기물처리용역",
        "전북특별자치도 군산시", "2025-03-10 10:00:00", 23600000,
        { ...won(at("2025-03-14")), stageDates: { won: at("2025-03-14") }, archived: true, archivedAt: at("2025-07-20"),
          pipeDone: true, doneAt: at("2025-07-20"), endReason: "done", bond: { defect: now + 86400000 * 5 } }),

      /* 낙찰 확정 · 계약 전 → 진행 단계 '낙찰' 샘플 */
      "SAMPLE-WON": b("SAMPLE-WON", "[샘플] 부안 변산 해안도로 정비공사 폐기물처리용역",
        "전북특별자치도 부안군", "2026-12-10 10:00:00", 38900000,
        { ...won(now - 7200000), stageDates: { docs: now - 86400000 * 8, review: now - 86400000 * 5, won: now - 7200000 } }),   /* 낙찰일 = 오늘(데모 깔 때 기준) → 축하가 뜸 */

      /* 다년차(장기계속) 샘플 — 1차년도 준공·청구 → 2차년도 착수 → 정지 → 재착수 */
      "SAMPLE-MULTI": b("SAMPLE-MULTI", "[샘플] 군산시 생활폐기물 처리시설 운영 장기계속 폐기물처리용역",
        "전북특별자치도 군산시", "2025-12-15 10:00:00", 412000000,
        { ...won(at("2025-12-29")), stageDates: { docs: at("2025-12-16"), review: at("2025-12-19"), won: at("2025-12-29") } }),

      /* ── 관리 대상: 낙찰 + 진행 기록(구간별·진행률 제각각) ── */
      /* 1억 이하 ①: 계약 → 착수 (막 시작) */
      R26BK01830436: b("R26BK01830436", "대야초등학교 주변 보도정비공사 폐기물처리용역",
        "전북특별자치도 군산시", "2026-10-15 10:00:00", 26045000, won(Date.parse("2026-10-20T10:00:00"))),
      /* 1억 이하 ②: 계약 → 착수 → 1차 준공 */
      R26BK01860521: b("R26BK01860521", "요죽공원 재조성공사 건설폐기물처리용역(2차)",
        "전북특별자치도 군산시", "2026-09-08 10:00:00", 88400000, won(Date.parse("2026-09-14T10:00:00"))),
      /* 1~3억: 계약 → 착수 → 중지 → 재착수 */
      R26BK01758803: b("R26BK01758803", "군산시 청소년문화의집 복합문화센터 기능보강공사 폐기물처리용역",
        "전북특별자치도 군산시", "2026-08-11 10:00:00", 158000000, won(Date.parse("2026-08-19T10:00:00"))),
      /* 3~5억: 계약 → 착수 → 1차 준공 → 재착수 */
      R26BK01711342: b("R26BK01711342", "익산 제2산업단지 진입도로 확장공사 건설폐기물처리용역",
        "전북특별자치도 익산시", "2026-07-02 10:00:00", 382000000,
        { ...won(Date.parse("2026-07-09T10:00:00")), joint: { on: true, lead: "한빛환경(샘플)", share: 40 } }),   /* 공동도급 40% */
      /* 5~10억: 계약 → 착수 → 1차 준공 → 준공 → 청구 */
      R26BK01632718: b("R26BK01632718", "전주 에코시티 하수종말처리장 증설공사 폐기물처리용역",
        "전북특별자치도 전주시", "2026-06-10 10:00:00", 640000000,
        { ...won(Date.parse("2026-06-18T10:00:00")), bond: { perf: now - 86400000 * 3 } }),   /* 계약보증 만료 3일 지남 → 빨강 */
      /* 10억 이상: 계약 → 착수 → 1차 준공 → 준공 → 청구 → 입금 */
      R26BK01526045: b("R26BK01526045", "새만금 남북2축도로 건설공사 3공구 건설폐기물처리용역",
        "새만금개발청", "2026-04-05 10:00:00", 1280000000, won(Date.parse("2026-04-14T10:00:00"))),

      /* ── 지난 공고(무덤): 최근 3개월 건설폐기물 ── */
      R26BK01860011: b("R26BK01860011", "김제시 농촌생활환경정비사업 폐기물처리용역",
        "전북특별자치도 김제시", "2026-09-24 10:00:00", 31200000, lost),
      R26BK01810022: b("R26BK01810022", "정읍시 상수도관로 정비공사 건설폐기물처리용역",
        "전북특별자치도 정읍시", "2026-10-02 10:00:00", 47600000, lost),
      R26BK01840033: b("R26BK01840033", "군산 내항 물양장 보수공사 폐기물처리용역",
        "전북특별자치도 군산시", "2026-10-21 10:00:00", 23800000, lost),
      R26BK01880044: b("R26BK01880044", "익산 왕궁지구 배수지 증설공사 건설폐기물처리용역",
        "전북특별자치도 익산시", "2026-11-06 10:00:00", 71500000, lost),
      R26BK01900055: b("R26BK01900055", "부안군 하천 재해예방정비사업 폐기물처리용역",
        "전북특별자치도 부안군", "2026-11-19 10:00:00", 28900000, lost),
      R26BK01920066: b("R26BK01920066", "전주시 노후교량 보수보강공사 건설폐기물처리용역",
        "전북특별자치도 전주시", "2026-12-01 10:00:00", 123500000, lost),
      R26BK01940077: b("R26BK01940077", "순창군 농공단지 인입도로 정비공사 폐기물처리용역",
        "전북특별자치도 순창군", "2026-12-10 10:00:00", 36500000, lost),
    },
  };
}

/* 데모 진행 기록 — 공고마다 이력 길이를 달리해 진행률이 제각각으로 보이게 */
function demoTracks() {
  const ev = (k, d) => ({ k, at: Date.parse(d + "T12:00:00") });
  const mk = (rows) => ({ events: rows });
  return {
    "demo-uid": {
      "SAMPLE-START": mk([ev("contract", "2026-12-18")]),
      "SAMPLE-MULTI": mk([ev("contract", "2026-01-05"), { ...ev("adv", "2026-01-15"), amt: 130000000 }, ev("start", "2026-01-12"), ev("junjong", "2026-06-30"), { ...ev("bill", "2026-07-03"), amt: 140000000 },
        ev("next", "2026-08-03"), { ...ev("chg", "2026-09-15"), amt: 438000000 }, ev("stop", "2026-10-02"), ev("restart", "2026-11-10"),
        { ...ev("ext", "2026-11-20"), from: Date.parse("2026-12-31T12:00:00"), to: Date.parse("2027-01-30T12:00:00"), days: 30 }]),
      R26BK01830436: mk([ev("contract", "2026-10-21"), ev("start", "2026-10-29")]),
      R26BK01860521: mk([ev("contract", "2026-09-15"), ev("start", "2026-09-22"), ev("partial", "2026-12-05"), { ...ev("prog", "2026-12-06"), amt: 26520000 }]),
      R26BK01758803: mk([ev("contract", "2026-08-21"), { ...ev("adv", "2026-08-30"), amt: 47400000 }, ev("start", "2026-08-28"), { ...ev("prog", "2026-10-10"), amt: 31600000 }, ev("stop", "2026-10-12"), ev("restart", "2026-11-03")]),
      R26BK01711342: mk([ev("contract", "2026-07-10"), ev("start", "2026-07-18"), ev("partial", "2026-09-30"), ev("restart", "2026-11-24")]),
      R26BK01632718: mk([ev("contract", "2026-06-19"), { ...ev("adv", "2026-06-25"), amt: 192000000 }, ev("start", "2026-06-27"), ev("partial", "2026-09-18"), { ...ev("prog", "2026-09-25"), amt: 256000000 }, ev("junjong", "2026-11-27"), ev("bill", "2026-11-28")]),
      R26BK01526045: mk([ev("contract", "2026-04-15"), ev("start", "2026-04-22"), ev("partial", "2026-08-22"), ev("junjong", "2026-11-10"), ev("bill", "2026-11-12"), ev("paid", "2026-12-05")]),
    },
  };
}

/* ---------------- 저장소 (demo — localhost 전용) ---------------- */
function demoStore() {
  const CK = "bt.demo.customer";
  const BK = "bt.demo.bids";
  const read = (k, d) => { try { return JSON.parse(localStorage.getItem(k)) ?? d; } catch (e) { return d; } };
  const write = (k, v) => { try { localStorage.setItem(k, JSON.stringify(v)); } catch (e) {} };
  const DV = "20261222-13";   /* 데모 자료를 새로 깔 버전 */
  const seeded = () => {
    if (read("bt.demo.v", "") !== DV) {
      write(BK, demoBids());
      write("bt.demo.track", demoTracks());
      write("bt.demo.v", DV);
    }
    return read(BK, {});
  };
  return {
    async getCustomer() {
      const c = read(CK, null);
      if (c && c.v === 2) return c;
      const seed = {
        v: 2,
        email: "demo@example.com", displayName: "김데모",
        customerNo: 409,
        bizNo: "4018130894", company: "(주)우주환경", phone: "063-000-0000",
        permitNo: "", permitOffice: "",
        fields: ["건설폐기물 수집·운반", "건설폐기물 처리(중간)"],
        mainRegions: ["전북"],
        conditions: { types: ["건설폐기물"], regions: ["전북"], sggs: [], priceMin: 0, priceMax: 0, permitEnd: "2027-04-16" },
        history: { bids: 94, name: "(주)우주환경", checkedAt: new Date().toISOString() },
        status: "approved", adminNote: "",
        adminChecks: { userRegAt: new Date().toISOString(), bizCertAt: new Date().toISOString(), by: "demo" },
        createdAt: { seconds: Math.floor(Date.now() / 1000) },
        updatedAt: { seconds: Math.floor(Date.now() / 1000) },
      };
      write(CK, seed);
      if (!read(BK, null)) write(BK, demoBids());
      return seed;
    },
    async bizTaken() { return false; },
    async createCustomer(uid, profile) {
      const c = read(CK, null);
      write(CK, { ...(c || {}), ...profile, status: "pending", createdAt: c?.createdAt || { seconds: Math.floor(Date.now() / 1000) } });
    },
    async updateCustomer(uid, patch) {
      const c = { ...(read(CK, {}) || {}), ...patch };
      write(CK, c);
    },
    async listPrices() { return []; },
    async listBids(uid) {
      const all = seeded();
      return Object.entries(all[uid] || {}).map(([id, v]) => ({ id, ...v }));
    },
    async saveBid(uid, bid) {
      const all = seeded();
      all[uid] = all[uid] || {};
      const prev = all[uid][bid.noticeNo] || {};
      all[uid][bid.noticeNo] = {
        ...prev, ...bid,
        savedAt: prev.savedAt || Date.now(),
        updatedAt: Date.now(),
      };
      write(BK, all);
    },
    async deleteBid(uid, noticeNo) {
      const all = seeded();
      if (all[uid]) delete all[uid][noticeNo];
      write(BK, all);
    },
    async setBidFields(uid, noticeNo, base, patch) {
      const all = seeded();
      all[uid] = all[uid] || {};
      const prev = all[uid][noticeNo] || {};
      all[uid][noticeNo] = { ...prev, ...base, ...patch, savedAt: prev.savedAt || Date.now(), updatedAt: Date.now() };
      write(BK, all);
    },
    async listTrack(uid) {
      const all = read("bt.demo.track", {});
      return Object.entries(all[uid] || {}).map(([id, v]) => ({ id, ...v }));
    },
    async setTrack(uid, noticeNo, data) {
      const all = read("bt.demo.track", {});
      all[uid] = all[uid] || {};
      all[uid][noticeNo] = { ...data, updatedAt: Date.now() };
      write("bt.demo.track", all);
    },
  };
}

/* ---------------- 공고 자료 ---------------- */
async function loadNotices() {
  if (state.notices) return state.notices;
  const res = await fetch("data/customer-notices.json", { cache: "no-store" });
  if (!res.ok) throw new Error("notices_load_failed");
  const d = await res.json();
  const sgg = {};
  for (const n of [...(d.open || []), ...(d.closed || [])]) {
    if (!n.reg || !n.sgg) continue;
    (sgg[n.reg] = sgg[n.reg] || new Set()).add(n.sgg);
  }
  state.sggMap = Object.fromEntries(Object.entries(sgg).map(([k, v]) => [k, [...v].sort()]));
  state.notices = { open: d.open || [], closed: d.closed || [], builtAt: d.builtAt, openMeta: d.openMeta };
  return state.notices;
}

/* ---------------- 과거 낙찰률 분포 ---------------- */
async function loadRateDist() {
  if (state.rateDist) return state.rateDist;
  try {
    const res = await fetch("data/rate-dist.json");
    state.rateDist = res.ok ? await res.json() : { keys: {}, basis: {} };
  } catch (e) {
    state.rateDist = { keys: {}, basis: {} };
  }
  return state.rateDist;
}
/* 기초금액 — 공고에 값이 있으면 그 값, 없으면 추정가격×1.1 (나라장터 용역 기준) */
function baseOf(n) {
  if (!n) return null;
  if (n.base) return n.base;
  if (n.est) return Math.round(n.est * 1.1);
  if (n.bdgt) return Math.round(n.bdgt * 1.1);
  return null;
}
function peerOf(n) {
  const k = state.rateDist?.keys || {};
  const cands = [
    [n.ind && n.reg ? `${n.ind}|${n.reg}` : "", "같은 업종·지역"],
    [n.ind || "", "같은 업종"],
  ];
  for (const [key, label] of cands) {
    if (key && k[key] && k[key].n >= 5) return { key, label, n: k[key].n, r: k[key].r };
  }
  if (k.all && k.all.n >= 5) return { key: "all", label: "전체 공고", n: k.all.n, r: k.all.r };
  return null;
}
const quantile = (arr, q) => arr[Math.min(arr.length - 1, Math.max(0, Math.round((arr.length - 1) * q)))];

/** 과거 낙찰률 배열(×10 정수) 위에 내 투찰률을 놓은 작은 그래프 + 백분위 */
function rateGraphHTML(n, amount) {
  const base = baseOf(n);
  if (!base || !amount) return "";
  const peer = peerOf(n);
  if (!peer) {
    return `<div class="nbg"><p class="nbg-src">비교할 과거 낙찰률 자료가 아직 없습니다.</p></div>`;
  }
  const myRate = (amount / base) * 100;
  const my = Math.round(myRate * 10);
  const r = peer.r;
  const below = r.filter((v) => v < my).length;
  const belowPct = Math.round((below / r.length) * 100);
  const rankLow = below + 1;                       /* 낮은 쪽에서 몇 번째 */
  const pos = Math.max(0, Math.min(100, belowPct)); /* 계기판 위치: 왼쪽=낮게 씀 */
  const tag = belowPct >= 60 ? "높은 편" : belowPct <= 40 ? "낮은 편" : "중간";
  const med = (quantile(r, 0.5) / 10).toFixed(1);

  /* 히스토그램: 5~95% 구간을 16칸으로 */
  const lo = quantile(r, 0.05), hi = quantile(r, 0.95);
  const span = Math.max(10, hi - lo);
  const B = 16;
  const bins = new Array(B).fill(0);
  for (const v of r) {
    const idx = Math.min(B - 1, Math.max(0, Math.floor(((v - lo) / span) * B)));
    bins[idx]++;
  }
  const maxB = Math.max(...bins) || 1;
  const x = Math.max(0, Math.min(1, (my - lo) / span)) * 316 + 2;
  const bars = bins.map((c, i) => {
    const w = 316 / B;
    const h = Math.max(1.5, (c / maxB) * 46);
    const mine = i === Math.min(B - 1, Math.max(0, Math.floor(((my - lo) / span) * B)));
    return `<rect x="${(2 + i * w).toFixed(1)}" y="${(54 - h).toFixed(1)}" width="${(w - 2).toFixed(1)}" height="${h.toFixed(1)}" rx="1.5" fill="${mine ? "var(--mint)" : "var(--line)"}"></rect>`;
  }).join("");

  const basis = state.rateDist?.basis || {};
  return `<div class="nbg">
    <div class="nbg-top"><b>과거 낙찰률 분포</b><span>${esc(peer.label)} ${nf.format(peer.n)}건 · 내 투찰률 ${myRate.toFixed(1)}%</span></div>
    <svg class="nbg-hist" viewBox="0 0 320 62" preserveAspectRatio="none" role="img"
      aria-label="과거 낙찰률 ${peer.n}건의 분포 위에 내 투찰률 ${myRate.toFixed(1)}%를 표시">
      ${bars}
      <line x1="${x.toFixed(1)}" y1="4" x2="${x.toFixed(1)}" y2="58" stroke="var(--mint-deep)" stroke-width="2" stroke-dasharray="3 2"></line>
      <circle cx="${x.toFixed(1)}" cy="4" r="3.2" fill="var(--mint-deep)"></circle>
    </svg>
    <div class="nbg-scale"><span>낮게 씀</span><span>낙찰 중앙 ${med}%</span><span>높게 씀</span></div>
    <div class="nbg-gauge" role="img" aria-label="과거 낙찰 ${peer.n}건 중 낮은 쪽에서 ${rankLow}번째"><i style="left:${pos}%"></i></div>
    <p class="nbg-line"><b>낮은 쪽에서 ${rankLow}번째</b> <span class="nbg-tag">${tag}</span><br>
      과거 낙찰 ${nf.format(peer.n)}건 가운데 나보다 <b>낮게</b> 쓴 곳은 <b>${belowPct}%</b>, 나보다 <b>높게</b> 쓴 곳은 <b>${100 - belowPct}%</b>입니다.</p>
    <p class="nbg-src">${esc(basis.from || "")}~${esc(basis.to || "")} 개찰 ${nf.format(basis.bids || 0)}건 기준 · 과거 낙찰 결과이며, 지금 다른 업체의 투찰가는 알 수 없습니다.</p>
  </div>`;
}

/* ---------------- 사업자번호 이력 대조 ---------------- */
async function loadIndex() {
  if (state.index) return state.index;
  try {
    const res = await fetch("data/company-index.json");
    if (!res.ok) throw new Error("index_failed");
    state.index = await res.json();
  } catch (e) {
    state.index = { map: {} };
  }
  return state.index;
}
async function historyOf(bizNo) {
  const idx = await loadIndex();
  const hit = idx.map?.[bizNo];
  return hit ? { name: hit[0] || "", bids: hit[1] || 0 } : null;
}

/* ---------------- 로그인 (구글 계정 하나) ---------------- */
function authError(e, target) {
  const code = (e && e.code) || "";
  const set = (msg) => { const el = target ? $(target) : null; if (el) el.textContent = msg; else toast(msg, true); };
  if (code === "auth/operation-not-allowed") set("구글 로그인이 아직 켜지지 않았습니다 — Firebase 콘솔 Authentication → Google 을 켜 주세요.");
  else if (code === "auth/unauthorized-domain") set("이 도메인은 로그인이 허용되지 않았습니다.");
  else if (code === "auth/popup-closed-by-user" || code === "auth/cancelled-popup-request") set("");
  else if (code === "auth/popup-blocked") set("로그인 창이 차단되었습니다 — 다시 눌러 주세요.");
  else if (code === "auth/too-many-requests") set("시도가 너무 많습니다. 잠시 뒤 다시 해 주세요.");
  else if (code === "auth/account-exists-with-different-credential") set("같은 이메일의 다른 계정이 있습니다. 구글 계정으로 로그인해 주세요.");
  else { console.error(e); set("로그인에 실패했습니다: " + ((e && e.message) || code || "알 수 없는 오류")); }
}
const isMobile = () => /Android|iPhone|iPad|iPod|Mobile/i.test(navigator.userAgent) ||
  (navigator.maxTouchPoints > 1 && innerWidth < 900);

async function doGoogle() {
  const msg = $("#google-msg");
  msg.className = "cu-msg";
  msg.textContent = "";
  try {
    const { auth, A } = await getFirebase();
    const provider = new A.GoogleAuthProvider();
    provider.setCustomParameters({ prompt: "select_account" });
    try {
      await A.signInWithPopup(auth, provider);
    } catch (e) {
      if (["auth/popup-blocked", "auth/operation-not-supported-in-this-environment"].includes(e.code)) {
        await A.signInWithRedirect(auth, provider);
        return;
      }
      throw e;
    }
  } catch (e) { authError(e, "#google-msg"); }
}
async function doSignOut() {
  try { const { auth, A } = await getFirebase(); await A.signOut(auth); } catch (e) { /* noop */ }
  state.user = null; state.customer = null; state.bids = new Map(); state.prices = new Map();
  state.viewUid = null; state.adminMode = false; state.viewNo = "";
  paintAuth(); show("auth");
  if (state.demo) location.replace("my.html?demo=auth");
}

/* ---------------- 라우팅 ---------------- */
async function route() {
  paintAuth();
  if (!state.user) { show("auth"); return; }
  state.isAdmin = isAdminEmail(state.user.email);
  if (state.isAdmin) try { localStorage.setItem('bt_noTrack', '1'); } catch (e) {} /* 관리자 브라우저는 방문 통계에서 뺌 */

  /* 관리자 로그인 시 자동으로 관리자 페이지(admin.html)로 이동 (단, ?uid= 로 다른 고객 공고 조회 중인 경우는 제외) */
  const q = new URLSearchParams(location.search);
  const qUid = q.get("uid");
  const asFlag = q.get("as") === "1";
  if (state.isAdmin && (!qUid || qUid === state.user.uid) && !asFlag) {
    location.replace("admin.html");
    return;
  }

  state.viewNo = q.get("no") || "";
  state.asCustomer = q.get("as") === "1";
  const other = state.isAdmin && qUid && qUid !== state.user.uid ? qUid : null;
  state.viewUid = other || state.user.uid;
  state.adminMode = !!other;

  try {
    state.customer = await state.store.getCustomer(state.viewUid);
  } catch (e) {
    console.error(e);
    toast("가입 정보를 불러오지 못했습니다 — 잠시 뒤 다시 열어 주세요.", true);
    state.customer = null;
  }
  if (!state.customer) {
    if (state.adminMode) {
      show("app");
      $("#view-app").innerHTML = `<div class="cu-card"><h2>고객을 찾지 못했습니다</h2>
        <p class="lead">이 계정의 고객 문서가 없거나 아직 신청 전입니다.</p>
        <p><a class="cu-btn" href="admin.html">고객 목록으로</a></p></div>`;
      return;
    }
    openForm("new"); return;
  }
  state.viewNo = state.viewNo || (state.customer.customerNo ? String(state.customer.customerNo) : "");
  if (state.adminMode && state.asCustomer) paintPreviewBar(state.customer);
  const st = state.customer.status;
  if (st === "approved" || (state.adminMode && !state.asCustomer)) { await openApp(); return; }
  if (st === "rejected") { renderRejected(); return; }
  renderPending();
}

/* ---------------- 가입 신청 — 사업자등록번호 한 칸 ---------------- */
const fmtBizNo = (v) => digits(v).replace(/^(\d{3})(\d{2})(\d{5})$/, "$1-$2-$3");
function fieldHTML(id, label, value, opts = {}) {
  return `<div class="cu-field">
    <label for="${id}">${esc(label)}${opts.req ? '<span class="req">필수</span>' : ""}</label>
    ${opts.hint ? `<p class="hint">${opts.hint}</p>` : ""}
    <input class="cu-in${opts.mono ? " mono" : ""}" id="${id}" value="${esc(value || "")}"
      type="${opts.type || "text"}" ${opts.mode ? `inputmode="${opts.mode}"` : ""}
      ${opts.readonly ? "readonly" : ""} placeholder="${esc(opts.ph || "")}" autocomplete="${opts.ac || "off"}">
  </div>`;
}

async function openForm(mode) {
  const c = state.customer || {};
  state.draft = {
    bizNo: c.bizNo || "",
    company: c.company || "",
    companyAuto: c.history?.name || "",
    history: c.history || null,
  };
  renderForm(mode);
}

function renderForm(mode) {
  const d = state.draft;
  const isEdit = mode === "edit";
  const email = state.user?.email || "";
  const locked = !!state.customer;   /* 번호는 가입 뒤에 바꿀 수 없다(회사당 1계정) */

  $("#view-form").innerHTML = `
    <div class="cu-steps" aria-label="가입 단계">
      <span class="done"><i aria-hidden="true">1</i>구글 로그인</span>
      <span class="on" aria-current="step"><i aria-hidden="true">2</i>사업자번호</span>
      <span><i aria-hidden="true">3</i>승인 후 내공고</span>
    </div>

    <div class="cu-card">
      <h1>${isEdit ? "신청 내용 고치기" : "사업자등록번호 넣고 시작하기"}</h1>
      <p class="lead"><b>사업자등록번호</b>만 넣으면 됩니다. 상호와 나라장터 낙찰 이력은 자동으로 맞춰 봅니다.</p>
      <p class="cu-note" style="margin:-4px 0 20px">로그인 계정 <b>${esc(email)}</b> · 회사당 1계정만 됩니다.</p>

      ${fieldHTML("f-biz", "사업자등록번호", d.bizNo ? fmtBizNo(d.bizNo) : "", {
        req: true, mono: true, mode: "numeric", ph: "123-45-67890", readonly: locked,
        hint: locked ? "가입 뒤에는 번호를 고칠 수 없습니다(회사당 1계정)." : "숫자 10자리.",
      })}
      <div id="hist-box"></div>
      <div id="company-field"></div>

      <button type="button" class="cu-btn primary big wide" id="btn-apply" disabled>${isEdit ? "저장" : "사업자등록번호 넣고 시작"}</button>
      <p class="cu-msg" id="apply-msg"></p>
      ${isEdit ? `<p style="text-align:center;margin:12px 0 0"><button type="button" class="cu-link" id="btn-cancel-edit">돌아가기</button></p>` : ""}
      <p class="cu-note" style="margin-top:20px">관리자가 <b>사업자등록증</b>과 <b>나라장터 이용자(입찰담당자) 등록 화면</b>을 확인하고 <b>계약을 체결</b>한 뒤 <b>내공고</b>가 열립니다. 사업자번호는 본인과 관리자만 봅니다.</p>
    </div>`;

  function validate() {
    const ok = digits(state.draft.bizNo).length === 10 && !!state.draft.company;
    const btn = $("#btn-apply");
    if (btn) btn.disabled = !ok;
    return ok;
  }

  /* 상호는 자동으로 채운 경우 그대로 보여 주고, 못 채운 경우에만 입력칸을 연다 */
  function renderCompanyField(autoName) {
    const box = $("#company-field");
    if (!box) return;
    if (autoName) {
      state.draft.company = autoName;
      state.draft.companyAuto = autoName;
      box.innerHTML = `<div class="cu-field" style="margin:-4px 0 18px">
        <label>상호</label>
        <p class="cu-static">${esc(autoName)}</p>
        <p class="cu-note">나라장터에 기록된 업체명입니다. 사업자등록증과 다르면 관리자가 확인합니다.</p>
      </div>`;
      validate();
      return;
    }
    state.draft.companyAuto = "";
    box.innerHTML = `<div class="cu-field" style="margin:-4px 0 18px">
      <label for="f-company">상호<span class="req">필수</span></label>
      <p class="hint">낙찰 이력에서 상호를 찾지 못했습니다. 사업자등록증에 적힌 상호를 넣어 주세요.</p>
      <input class="cu-in" id="f-company" value="${esc(state.draft.company || "")}" placeholder="예) 의림실업" autocomplete="off">
    </div>`;
    const inp = $("#f-company");
    if (inp) inp.addEventListener("input", () => { state.draft.company = inp.value.trim(); validate(); });
    validate();
  }

  let seq = 0;
  async function checkHistory() {
    const box = $("#hist-box"), cbox = $("#company-field");
    if (!box) return;
    const b = digits(state.draft.bizNo);
    if (b.length !== 10) {
      box.innerHTML = `<p class="cu-msg" style="margin:-6px 0 16px">번호 10자리를 끝까지 넣으면 상호와 낙찰 이력을 확인합니다.</p>`;
      if (cbox) cbox.innerHTML = "";
      state.draft.history = null;
      state.draft.companyAuto = "";
      validate();
      return;
    }
    const my = ++seq;
    box.innerHTML = `<p class="cu-msg" style="margin:-6px 0 16px">확인 중…</p>`;
    const hit = await historyOf(b);
    if (my !== seq || digits(state.draft.bizNo) !== b) return;
    const bids = hit?.bids || 0;
    state.draft.history = { name: hit?.name || "", bids, checkedAt: new Date().toISOString() };
    box.innerHTML = bids
      ? `<p class="cu-msg ok" style="margin:-6px 0 10px">나라장터 낙찰 이력 <b>${bids}건</b>${hit.name ? ` (${esc(hit.name)})` : ""}</p>`
      : `<p class="cu-msg warn" style="margin:-6px 0 10px">낙찰 이력 없음 — 관리자 확인이 필요합니다. 신청은 그대로 하실 수 있습니다.</p>`;
    renderCompanyField(bids ? (hit.name || "") : "");
  }

  function showStored() {
    const box = $("#hist-box");
    const hb = state.draft.history?.bids || 0;
    if (box) box.innerHTML = hb
      ? `<p class="cu-msg ok" style="margin:-6px 0 10px">나라장터 낙찰 이력 <b>${hb}건</b>${state.draft.history?.name ? ` (${esc(state.draft.history.name)})` : ""}</p>`
      : `<p class="cu-msg warn" style="margin:-6px 0 10px">낙찰 이력 없음 — 관리자 확인이 필요합니다.</p>`;
    renderCompanyField(state.draft.companyAuto || "");
  }

  const biz = $("#f-biz");
  if (biz && !locked) {
    biz.addEventListener("input", () => {
      const raw = digits(biz.value).slice(0, 10);
      biz.value = raw.length > 5 ? raw.replace(/^(\d{3})(\d{2})(\d+)$/, "$1-$2-$3")
        : raw.length > 3 ? raw.replace(/^(\d{3})(\d+)$/, "$1-$2") : raw;
      state.draft.bizNo = raw;
      if (state.draft.company === state.draft.companyAuto) state.draft.company = "";
      checkHistory();
    });
  }

  $("#btn-apply")?.addEventListener("click", () => submitForm(isEdit));
  $("#btn-cancel-edit")?.addEventListener("click", () => route());
  if (locked) showStored(); else checkHistory();
  show("form");
  window.scrollTo({ top: 0, behavior: "instant" });
}

async function submitForm(isEdit) {
  const d = state.draft;
  const msg = $("#apply-msg");
  const btn = $("#btn-apply");
  msg.className = "cu-msg";
  const setErr = (t) => { msg.textContent = t; msg.className = "cu-msg err"; };
  if (digits(d.bizNo).length !== 10) return setErr("사업자등록번호 10자리를 확인해 주세요.");
  if (!d.company) return setErr("상호를 확인해 주세요.");
  btn.disabled = true;
  btn.textContent = "저장 중…";
  const profile = {
    email: state.user.email || "",
    displayName: state.user.displayName || "",
    photoURL: state.user.photoURL || "",
    bizNo: digits(d.bizNo),
    company: d.company,
    history: d.history || null,
  };
  const st = state.customer?.status;
  try {
    if (st === "pending" || st === "approved") {
      /* 이미 신청한 계정 — 상태·조건은 그대로 두고 적은 값만 고친다 */
      await state.store.updateCustomer(state.user.uid, profile);
    } else {
      /* 처음 신청이거나 거절 뒤 다시 신청 — 사업자번호 색인을 다시 잡는 트랜잭션 */
      if (await state.store.bizTaken(profile.bizNo, state.user.uid)) throw Object.assign(new Error("biz_taken"), { code: "biz_taken" });
      await state.store.createCustomer(state.user.uid, profile);
    }
    state.customer = await state.store.getCustomer(state.user.uid);
    toast(st === "pending" || st === "approved" ? "저장했습니다." : "신청했습니다. 관리자 확인을 기다려 주세요.");
    route();
  } catch (e) {
    console.error(e);
    const code = e?.code || "";
    if (code === "biz_taken" || String(e.message).includes("biz_taken")) setErr("이미 가입된 회사입니다 — 같은 회사는 1계정만 됩니다. 관리자에게 문의해 주세요.");
    else if (code === "permission-denied") setErr("저장 권한이 없습니다 — 관리자가 보안 규칙을 게시해야 합니다.");
    else if (code === "already_registered") setErr("이미 신청된 계정입니다. 화면을 새로 열어 주세요.");
    else setErr("저장하지 못했습니다 — 다시 시도해 주세요.");
    btn.disabled = false;
    btn.textContent = isEdit ? "저장" : "사업자등록번호 넣고 시작";
  }
}

/* ---------------- 승인 대기 · 거절 ---------------- */
function summaryHTML(c) {
  const hb = c.history?.bids || 0;
  const hname = c.history?.name || "";
  return `<div class="cu-sum">
    <div><dt>상호</dt><dd>${esc(c.company || "—")}</dd></div>
    <div><dt>사업자등록번호</dt><dd class="mono">${esc(fmtBizNo(c.bizNo) || "—")}</dd></div>
    <div><dt>나라장터 낙찰 이력</dt><dd>${hb ? `${hb}건${hname ? ` (${esc(hname)})` : ""}` : "없음"}</dd></div>
    <div><dt>로그인 계정</dt><dd>${esc(c.email || "—")}</dd></div>
  </div>`;
}

function renderPending() {
  const c = state.customer;
  $("#view-pending").innerHTML = `
    <div class="cu-card cu-state wait">
      <div class="ico"><svg viewBox="0 0 24 24" aria-hidden="true"><circle cx="12" cy="12" r="8.5"/><path d="M12 7.5V12l3 1.8"/></svg></div>
      <h2>승인 대기 중</h2>
      <p>사업자등록번호가 접수되었습니다. <b>지금은 낙찰판까지 볼 수 있습니다.</b>
        관리자가 <b>계약을 체결</b>하고 <b>권한을 주면</b> 내공고 상황판이 열립니다. 보통 하루 안에 
        연락드립니다.</p>
      ${summaryHTML(c)}
      <div class="cu-acts">
        <a class="cu-btn primary big wide" href="board.html">낙찰판 보기 →</a>
        <button type="button" class="cu-btn wide" id="btn-edit">적은 내용 고치기</button>
      </div>
    </div>`;
  $("#btn-edit").addEventListener("click", () => openForm("edit"));
  show("pending");
}

function renderRejected() {
  const c = state.customer;
  $("#view-rejected").innerHTML = `
    <div class="cu-card cu-state bad">
      <div class="ico"><svg viewBox="0 0 24 24" aria-hidden="true"><path d="M12 8v5"/><circle cx="12" cy="16.5" r=".9" fill="currentColor" stroke="none"/><circle cx="12" cy="12" r="8.5"/></svg></div>
      <h2>승인이 열리지 않았습니다</h2>
      <p>${esc(c.adminNote || "관리자가 신청 내용을 확인하지 못했습니다. 내용을 고쳐 다시 신청하거나 관리자에게 문의해 주세요.")}</p>
      ${summaryHTML(c)}
      <div class="cu-acts">
        <button type="button" class="cu-btn primary big wide" id="btn-reedit">내용 고쳐 다시 신청</button>
        <a class="cu-btn wide" href="board.html">낙찰판 보기 →</a>
      </div>
    </div>`;
  $("#btn-reedit").addEventListener("click", () => openForm("edit"));
  show("rejected");
}

/* ============================================================
   내공고 — 세 칸 (1 투찰 대상 · 2 챙길 것 · 3 과거)
   ------------------------------------------------------------
   · 1번: 마감 전이고 개찰 결과가 아직 없는 공고 (프로필로 자동 채움, D-day 순)
   · 2번: 개찰 결과가 나왔고 희망이 남은 공고 — 1순위 · 서류/적격심사 · 차순위 · 낙찰
   · 3번: 미낙찰·부적격·유찰·다른 업체 낙찰 + 이미 지난 공고
   · 칸 이동은 '상태에서 파생'만 한다 (원본 기록은 지우지 않음)
   · 줄 오른쪽 끝: [미분석/분석 완료 — 투찰가가 있으면 자동으로 분석 완료, 안 눌림] [투찰하기→투찰 완료]
   · 2번 줄에는 그 위에 지금 단계 칩이 붙고, 누르면 단계를 바꾼다(수동 표시)
   ============================================================ */

/* 단계 정의 — 순서·이름을 바꾸려면 여기만 고치면 된다.
   col: 결과가 확정됐을 때 어느 칸에 남는지 (2 = 챙길 것, 3 = 과거) */
const STAGES = [
  { key: "first",  label: "1순위",                short: "1순위",    col: 2, tone: "ok"   },
  { key: "docs",   label: "적격심사 서류 제출",     short: "적격심사", col: 2, tone: "wait" },
  { key: "review", label: "적격심사 진행 중",       short: "심사 중",  col: 2, tone: "wait" },
  { key: "second", label: "차순위 대기",           short: "차순위",   col: 2, tone: "hold" },
  { key: "won",    label: "낙찰 확정",             short: "낙찰",     col: 2, tone: "win"  },
  { key: "lost",   label: "미낙찰·유찰",           short: "미낙찰",     col: 3, tone: "off"  },
];
const STAGE_BY = Object.fromEntries(STAGES.map((s) => [s.key, s]));
const stageIdx = (k) => STAGES.findIndex((s) => s.key === k);

/* 관공서 서류 자동화(옵션 2 · paidDoc) — 낙찰 뒤 진행은 고객이 누르는 '기록'이다.
   3년짜리 공사면 1차 준공 → 재착수 → 중지처럼 순서가 오갈 수 있어서
   단계 수 대신 누른 일을 시간순으로 events[]에 쌓는다. 순서·이름은 여기만 고치면 된다. */
const TRACK_EV = [
  { key: "contract", label: "계약 체결", short: "계약"    },
  { key: "start",    label: "착수",      short: "착수"    },
  { key: "stop",     label: "공사 중지", short: "중지"    },
  { key: "restart",  label: "재착수",    short: "재착수"  },
  { key: "partial",  label: "1차 준공",  short: "1차 준공" },
  { key: "junjong",  label: "준공",      short: "준공"    },
  { key: "bill",     label: "청구",      short: "청구"    },
  { key: "paid",     label: "입금",      short: "입금"    },
  { key: "adv",      label: "선금 청구", short: "선금"    },
  { key: "prog",     label: "기성 청구", short: "기성"    },
  { key: "next",     label: "다음 차수 착수", short: "다음 차수" },
  { key: "chg",      label: "설계변경",  short: "설계변경" },
  { key: "ext",      label: "공기연장",  short: "공기연장" },
  { key: "quit",     label: "중도 포기",  short: "포기"    },
  { key: "cancel",   label: "계약 해지",  short: "해지"    },
];
const TRACK_EV_BY = Object.fromEntries(TRACK_EV.map((e) => [e.key, e]));
const trackEvents = (tr) => (tr && Array.isArray(tr.events) ? tr.events : []);
const trackOf = (no) => state.track.get(String(no)) || null;

/* 관리 대상 진행 단계 줄 (2026-12-22) — 카드 제목 위 · 공고 팝업 맨 위에 같은 줄을 그린다.
   1순위 → 적격심사 → 심사 중 → (차순위) → 착수계 → 수행 중 → 준공·청구 → 완료
   · 재착수계는 단계가 아니라 착수계 안의 옵션, 준공·청구는 한 단계로 묶는다.
   · btn: 팝업에서 누르면 아래로 그 내용이 펼쳐지는 단계 */
const PIPE = [
  { key: "first",  label: "1순위",    todo: "적격심사 서류 준비" },
  { key: "jeok",   label: "적격심사", todo: "적격심사 서류 제출", btn: true },
  { key: "review", label: "심사 중",  todo: "심사 결과 기다리는 중" },
  { key: "second", label: "차순위",   todo: "승계 대기 · 1순위 심사 결과 기다리는 중", opt: true },
  { key: "won",    label: "낙찰",     todo: "계약 체결 · 착수계 준비" },
  { key: "start",  label: "착수계",   todo: "착수계 제출", btn: true },
  { key: "doing",  label: "수행 중",  todo: "공사 진행 · 준공 준비" },
  { key: "close",  label: "준공·청구", todo: "준공계·청구서 제출", btn: true },
  { key: "done",   label: "완료",     todo: "다 끝났으면 팝업에서 '완료'를 눌러 지난 공고로" },
];
const PIPE_BY = Object.fromEntries(PIPE.map((p) => [p.key, p]));
const evAt = (evs, keys, last) => {
  const hit = evs.filter((e) => keys.includes(e.k));
  return hit.length ? (last ? hit[hit.length - 1].at : hit[0].at) : null;
};
/** 지금 진행 단계 — 결과 단계(STAGES) + 낙찰 뒤 진행 기록(TRACK_EV)으로 정한다 */
function pipeOf(r) {
  const st = stageOf(r);
  if (st === "first") return "first";
  if (st === "docs") return "jeok";
  if (st === "review") return "review";
  if (st === "second") return "second";
  if (st === "won") {
    const { n, evs } = roundOf(r);
    const has = (k) => evs.some((e) => e.k === k);
    if (r.doc?.pipeDone || has("paid")) return "done";
    if (has("junjong") || has("bill")) return "close";
    if (has("start") || has("restart") || has("partial") || has("stop")) return "doing";
    if (n > 1 || has("contract")) return "start";
    return "won";
  }
  return null;
}
/** 다년차(장기계속) — '다음 차수 착수' 기록으로 차수를 나눈다. 지금 차수와 그 차수의 기록만 */
function roundOf(r) {
  const all = trackEvents(trackOf(r.no));
  let last = -1;
  all.forEach((e, i) => { if (e.k === "next") last = i; });
  const n = all.filter((e) => e.k === "next").length + 1;
  return { n, multi: n > 1, evs: all.slice(last + 1), nextAt: last >= 0 ? all[last].at : null, all };
}
/** 수행 중에 정지 상태인지(이번 차수 마지막 착수·정지·재착수 기록이 정지) */
function pausedOf(r) {
  const run = roundOf(r).evs.filter((e) => ["start", "stop", "restart"].includes(e.k));
  return run.length ? run[run.length - 1].k === "stop" : false;
}
/** 단계 색 — 진행 중 파랑, 낙찰·완료 초록, 정지 주황, 차순위 보라 (포기·해지 빨강은 지난 공고 뱃지) */
function pipeTone(r) {
  const cur = pipeOf(r);
  if (!cur) return "";
  if (cur === "won") return "t-gold" + (cheerOn(r) ? " shine" : "");   /* 반짝임은 낙찰 당일·다음 날만 */
  if (cur === "done") return "t-green";
  if (cur === "second") return "t-purple";
  if (cur === "doing" && pausedOf(r)) return "t-amber";
  if (cur === "doing") return "t-mint";   /* 수행 중은 눈에 안 띄게 — 사이트 기본 민트 */
  return "t-blue";
}
/** 카드·팝업에 쓰는 지금 단계 이름 — 다년차면 'N차년도', 정지면 '정지' */
function pipeLabelOf(r) {
  const cur = pipeOf(r);
  if (!cur) return "";
  const { n, multi } = roundOf(r);
  const base = cur === "doing" && pausedOf(r) ? "정지" : PIPE_BY[cur].label;
  return multi && ["start", "doing", "close"].includes(cur) ? `${n}차년도 ${base}` : base;
}
/** 줄에 보일 단계 — 차순위는 차순위였던 공고에만 */
function pipeSteps(r) {
  const cur = pipeOf(r);
  const wasSecond = cur === "second" || !!r.doc?.wasSecond || !!r.doc?.stageDates?.second || r.res?.rank === 2;
  return PIPE.filter((p) => !p.opt || wasSecond);
}
/** 단계마다 날짜(없으면 빈칸) */
function pipeDates(r) {
  const d = r.doc || {};
  const sd = d.stageDates || {};
  const st = stageOf(r);
  const { evs, nextAt } = roundOf(r);
  const opened = parseDT(String(r.res?.d || r.openg || r.close || "").slice(0, 19))?.getTime() || null;
  const stg = (k, sk) => sd[sk] || (st === sk ? d.stageAt : null) || null;
  return {
    first: sd.first || opened,
    jeok: stg("jeok", "docs"),
    review: stg("review", "review"),
    second: stg("second", "second"),
    won: sd.won || (st === "won" && !r.wonAuto ? d.stageAt : null) || r.wonAuto?.d || null,
    start: evAt(evs, ["start"]) || nextAt || null,
    doing: evAt(evs, ["restart", "partial", "stop"], true),
    close: evAt(evs, ["junjong", "bill"], true),
    done: evAt(evs, ["paid"], true) || d.doneAt || null,
  };
}
function pipeStripHTML(r, mode) {
  const cur = pipeOf(r);
  if (!cur) return "";
  const steps = pipeSteps(r);
  const ci = steps.findIndex((p) => p.key === cur);
  const dates = mode === "pop" ? pipeDates(r) : null;
  const one = (p, i) => {
    const cls = `ps${i < ci ? " done" : ""}${i === ci ? " on" : ""}${p.btn && mode === "pop" ? " btn" : ""}`;
    const lab = p.key === "doing" && i === ci && pausedOf(r) ? "정지" : p.label;
    const inner = `<b>${esc(lab)}</b>${dates ? `<i>${dates[p.key] ? esc(fmtMD(dates[p.key])) : "—"}</i>` : ""}`;
    if (p.key === "done" && mode === "pop") {
      return `<button type="button" class="${cls} fin" data-pop-done title="지난 공고로 보내기">${inner}</button>`;
    }
    return p.btn && mode === "pop"
      ? `<button type="button" class="${cls}" data-pop-sec="${p.key}" aria-expanded="false">${inner}</button>`
      : `<span class="${cls}">${inner}</span>`;
  };
  return `<div class="pipe ${mode === "pop" ? "pop" : "card"} ${pipeTone(r)}" aria-label="진행 단계 — 지금 ${esc(PIPE_BY[cur].label)}">${steps.map(one).join(`<span class="pa" aria-hidden="true"></span>`)}</div>`;
}
/* 고객 VIP 단계 — 관리자가 남의 내공고를 볼 때는 VIP 2 이상으로 본다 */
function vipLevel() {
  const c = state.customer || {};
  const lv = c.paidManage === true ? 3 : c.paidDoc === true ? 2 : 1;
  return state.adminMode && !state.asCustomer ? Math.max(lv, 2) : lv;
}

/* 관심 업종 — data/customer-notices.json 의 ind 값과 같은 이름 */
const INDS = ["건설폐기물", "생활폐기물", "지정폐기물", "음식물류", "의료폐기물",
  "가연성", "재활용", "사업장폐기물", "수집·운반", "기타(폐기물처리용역 등)"];

/* 보유 면허(업종) — 설정 화면에서 고르는 이름. 화면 표시용이고 자동 대조에는 쓰지 않는다. */
const FIELDS = ["건설폐기물 수집·운반", "건설폐기물 처리(중간)", "생활폐기물 수집·운반",
  "지정폐기물", "음식물류", "재활용·선별", "기타(폐기물처리용역 등)"];

const AWARD_WINDOW_DAYS = 21;   /* 내가 저장하지 않아도 1·2순위면 2번으로 자동 */
const AUTO_COL2_LIMIT = 12;
const PAST_LIMIT = 24;

const normName = (s) => String(s || "")
  .replace(/\(주\)|\(유\)|\(합\)|\(명\)|\(자\)|\(사\)|㈜|주식회사|유한회사|합자회사|합명회사|유한책임회사/g, "")
  .replace(/\s+/g, "");

/* ---------------- 자료 불러오기 ---------------- */
/* 나라장터 낙찰 현황(data/awards.json — 업체별 최종 낙찰 목록)에서 이 고객 회사의 낙찰 공고명을 모은다.
   공고번호가 없어서 회사명 + 공고명(띄어쓰기 무시)으로 맞춘다. 목록에 없는 회사면 빈 묶음. */
async function wonListOf(c) {
  const key = normName(c?.company || c?.history?.name || "");
  if (state.wonFor === key && state.wonList) return state.wonList;
  const out = new Map();
  try {
    if (!state.awardsBoard) {
      const res = await fetch("data/awards.json");
      state.awardsBoard = res.ok ? await res.json() : { companies: [] };
    }
    const co = (state.awardsBoard.companies || []).find((x) => key && normName(x.name) === key);
    for (const b of (co?.bids || [])) out.set(normName(b.name), { d: Date.parse(String(b.date) + "T12:00:00") || null, amt: b.amount || 0 });
  } catch (e) { console.warn("낙찰 현황을 못 읽음", e); }
  state.wonFor = key; state.wonList = out;
  return out;
}

async function loadPermits() {
  if (state.permits) return state.permits;
  try {
    const res = await fetch("data/permits.json");
    const d = res.ok ? await res.json() : null;
    state.permits = d?.p || {};
  } catch (e) {
    state.permits = {};
  }
  return state.permits;
}

async function loadAwards() {
  if (state.awards) return state.awards;
  try {
    const res = await fetch("data/company-awards.json");
    state.awards = res.ok ? await res.json() : { map: {} };
  } catch (e) {
    state.awards = { map: {} };
  }
  return state.awards;
}

/** 사업자번호 → Map(공고번호 → {rank, d, nm, rg, ind, amt}) */
async function awardsOf(bizNo) {
  const biz = digits(bizNo);
  if (state.awardBy === biz) return state.awardMap;
  const d = await loadAwards();
  const rows = (d.map && d.map[biz]) || [];
  state.awardMap = new Map(rows.map((r) => [r[0], { rank: r[2], d: r[1], nm: r[3], rg: r[4], ind: r[5], amt: r[6] }]));
  state.awardRows = rows;
  state.awardBy = biz;
  return state.awardMap;
}

/** 개찰 상세 샤드(월별) — 60일 색인에 없는 오래된 공고만 여기까지 온다 */
async function loadShard(key) {
  if (state.shards.has(key)) return state.shards.get(key);
  let out = null;
  try {
    const res = await fetch(`data/detail/${key}.json`);
    if (res.ok) out = await res.json();
  } catch (e) { /* 없으면 null */ }
  state.shards.set(key, out);
  return out;
}
async function loadCompanyIndex() {
  if (state.companyBiz) return state.companyBiz;
  try {
    const res = await fetch("data/companies.json");
    const arr = res.ok ? await res.json() : [];
    state.companyBiz = arr.map((x) => (Array.isArray(x) ? digits(x[1]) : ""));
  } catch (e) {
    state.companyBiz = [];
  }
  return state.companyBiz;
}
/** 상세 샤드에서 이 공고의 '내 순위' — 0 = 하한선 미달, -1 = 미참여 */
async function detailResult(no, closeStr) {
  const dt = parseDT(closeStr) || new Date();
  const key = `${dt.getFullYear()}-${String(dt.getMonth() + 1).padStart(2, "0")}`;
  const shard = await loadShard(key);
  if (!shard) return null;
  const rec = shard.find((x) => x.no === no);
  if (!rec) return null;
  const bizArr = await loadCompanyIndex();
  const biz = digits(state.customer?.bizNo);
  const i = (rec.ci || []).findIndex((ci) => bizArr[ci] === biz);
  const out = { d: rec.d, nm: rec.n, rg: rec.rg, ind: rec.i, amt: 0, rank: -1, src: "detail" };
  if (i >= 0 && rec.p?.[i]) {
    out.rank = rec.p[i][0] ?? 0;
    out.amt = rec.p[i][1] || 0;
  }
  return out;
}

/* ---------------- 프로필 · 자동 매칭 ---------------- */
async function profileOf(c) {
  const cond = c.conditions || {};
  let regions = (cond.regions && cond.regions.length) ? [...cond.regions] : [...(c.mainRegions || [])];
  let types = [...(cond.types || [])];
  let inferred = null;
  if (!regions.length && !types.length) {
    const inf = await inferProfile(c.bizNo);
    if (inf) { regions = inf.regions; types = inf.types; inferred = inf; }
  }
  return {
    regions, types,
    sggs: cond.sggs || [],
    priceMin: cond.priceMin || 0,
    priceMax: cond.priceMax || 0,
    inferred,
  };
}

/** 프로필이 비어 있을 때 — 최근 개찰 참여 기록으로 지역·업종을 추정한다(추측값임을 화면에 밝힘) */
async function inferProfile(bizNo) {
  await awardsOf(bizNo);
  const rows = state.awardRows || [];
  if (rows.length < 3) return null;
  const share = (getter, min, max) => {
    const cnt = new Map();
    for (const r of rows) {
      const v = getter(r);
      if (!v || v === "전국") continue;
      cnt.set(v, (cnt.get(v) || 0) + 1);
    }
    return [...cnt.entries()]
      .filter(([, n]) => n / rows.length >= min)
      .sort((a, b) => b[1] - a[1])
      .slice(0, max)
      .map(([v]) => v);
  };
  const regions = share((r) => r[4], 0.3, 2);
  const types = share((r) => r[5], 0.25, 3);
  if (!regions.length && !types.length) return null;
  return { regions, types, n: rows.length };
}

function matchNotice(n, prof) {
  if (prof.types.length && !prof.types.includes(n.ind)) return false;
  if (prof.regions.length && !(prof.regions.includes(n.reg) || n.reg === "전국")) return false;
  if (prof.sggs.length && n.sgg && !prof.sggs.includes(n.sgg)) return false;
  const p = n.est ?? n.bdgt ?? null;
  if (p != null) {
    if (prof.priceMin && p < prof.priceMin) return false;
    if (prof.priceMax && p > prof.priceMax) return false;
  }
  return true;
}

/** 조건을 그대로 걸면 0건일 때 — 가격 → 시·군·구 → 업종 순으로 하나씩 풀어 본다 */
function pickMatched(rows, prof, limit) {
  const steps = [
    { drop: [], note: "" },
    { drop: ["price"], note: "가격 조건을 빼고 보여 줍니다." },
    { drop: ["price", "sggs"], note: "가격·시·군·구 조건을 빼고 보여 줍니다." },
    { drop: ["price", "sggs", "types"], note: "업종 조건까지 빼고 지역만 맞춰 보여 줍니다." },
    { drop: ["price", "sggs", "types", "regions"], note: "맞는 공고가 없어 전국 전체를 보여 줍니다." },
  ];
  for (const st of steps) {
    const p = {
      ...prof,
      priceMin: st.drop.includes("price") ? 0 : prof.priceMin,
      priceMax: st.drop.includes("price") ? 0 : prof.priceMax,
      sggs: st.drop.includes("sggs") ? [] : prof.sggs,
      types: st.drop.includes("types") ? [] : prof.types,
      regions: st.drop.includes("regions") ? [] : prof.regions,
    };
    const hit = rows.filter((n) => matchNotice(n, p));
    if (hit.length) return { rows: limit ? hit.slice(0, limit) : hit, note: st.note, prof: p };
  }
  return { rows: [], note: "", prof };
}

/* ---------------- 결과 → 단계 ---------------- */
/** 자동 판정: 1순위 / 2순위(차순위) / 그 밖은 전부 미낙찰 */
function autoStageOf(res) {
  if (!res) return null;
  if (res.rank === 1) return "first";
  if (res.rank === 2) return "second";
  if (res.rank >= 3) return "lost";
  if (res.rank === 0) return "lost";    /* 하한선 미달 */
  if (res.rank === -1) return "lost";   /* 미참여 = 다른 업체 낙찰 */
  return null;
}
/** 지금 단계 — 손으로 바꾼 값(manualStage)이 자동 판정을 이긴다 */
function stageOf(row) {
  const d = row.doc || {};
  if (d.manualStage && d.stage && STAGE_BY[d.stage]) return d.stage;
  if (row.wonAuto) return "won";   /* 나라장터 낙찰 현황에 우리 회사 낙찰로 올라온 공고 */
  const auto = autoStageOf(row.res);
  if (auto) return auto;
  if (d.stage && STAGE_BY[d.stage]) return d.stage;
  return null;
}
/** 어느 칸인지 — 마감 전이면 1번, 결과 단계가 2·3을 가른다 */
function colOf(row, now) {
  const close = parseDT(row.close)?.getTime() || 0;
  if (close > now) return 1;
  if (row.doc?.archived) return 3;   /* 고객이 '지난 공고로 보내기'를 누른 공고 */
  const st = stageOf(row);
  if (st && STAGE_BY[st].col === 2) return 2;
  return 3;
}
/** 3번 줄의 한눈 라벨 */
function lostLabel(row) {
  if (row.src === "past") return "개찰 완료";
  if (row.doc?.archived) return ({ done: "완료", quit: "포기", cancel: "해지", secondEnd: "차순위 종료" })[row.doc.endReason] || (row.doc.pipeDone ? "완료" : "관리 끝");
  if (!row.res) return "결과 미확인";
  if (row.res.rank === 0) return "하한 미달";
  if (row.res.rank === -1) return "미참여";
  if (row.res.rank >= 3) return row.res.rank + "위";
  if (stageOf(row) === "lost") return "미낙찰";
  return STAGE_BY[stageOf(row)]?.short || "미낙찰";
}

/* ---------------- 세 칸 모으기 ---------------- */
async function assemble() {
  const c = state.customer;
  const now = Date.now();
  const nt = state.notices || { open: [], closed: [] };
  const prof = await profileOf(c);

  const openSrc = nt.open.filter((n) => (parseDT(n.close)?.getTime() || 0) > now);
  const m1 = pickMatched(openSrc, prof);
  const m3 = pickMatched(nt.closed, prof, PAST_LIMIT);

  const rows = [];
  const seen = new Set();
  const push = (r) => { if (r.no && !seen.has(r.no)) { seen.add(r.no); rows.push(r); } };

  /* ① 마감 전 · 조건에 맞는 공고 */
  for (const n of m1.rows) {
    push({ ...n, doc: state.bids.get(n.no) || null, res: null, src: "open" });
  }
  /* ② 내가 저장·투찰한 공고 가운데 마감 전인 것 (조건 밖이어도 내 것이면 보인다) */
  for (const b of state.bids.values()) {
    const close = parseDT(b.noticeClose)?.getTime() || 0;
    if (close > now) {
      push({ no: b.noticeNo || b.id, nm: b.noticeName || "", org: b.noticeOrg || "", close: b.noticeClose || "",
        amount: b.amount || 0, ind: b.ind || "", reg: b.reg || "", doc: b, res: null, src: "doc" });
    }
  }
  /* ③ 마감이 지난 내 공고 — 개찰 결과를 찾아 단계를 붙인다 */
  for (const b of state.bids.values()) {
    const close = parseDT(b.noticeClose)?.getTime() || 0;
    if (close > now) continue;
    const no = b.noticeNo || b.id;
    const res = await resultOf(no, b.noticeClose);
    push({ no, nm: b.noticeName || res?.nm || "", org: b.noticeOrg || "", close: b.noticeClose || "",
      amount: b.amount || 0, ind: res?.ind || "", reg: res?.rg || "", doc: b, res, src: "doc" });
  }
  /* ④ 내 업체가 1·2순위인 최근 개찰 (내가 저장하지 않았어도 챙길 것) */
  const am = await awardsOf(c.bizNo);
  const since = Date.now() - AWARD_WINDOW_DAYS * 86400000;
  const autoRows = [...am.entries()]
    .filter(([no, r]) => !seen.has(no) && (r.rank === 1 || r.rank === 2) && (parseDT(r.d)?.getTime() || 0) >= since)
    .sort((a, b) => String(b[1].d).localeCompare(String(a[1].d)))
    .slice(0, AUTO_COL2_LIMIT);
  for (const [no, r] of autoRows) {
    push({ no, nm: r.nm, org: "", close: r.d, res: r, ind: r.ind, reg: r.rg, amount: r.amt,
      doc: state.bids.get(no) || null, src: "auto" });
  }
  /* ⑤ 지난 참고 공고 (내 것이 아닌 것) */
  for (const n of m3.rows) {
    push({ ...n, openg: n.openg || "", doc: state.bids.get(n.no) || null, res: null, src: "past" });
  }

  /* 마감 지난 내 공고·자동 수집 공고 가운데 나라장터 낙찰 현황에 올라온 것 → 낙찰 */
  const wonList = await wonListOf(c);
  if (wonList.size) {
    for (const r of rows) {
      if (r.src === "doc" || r.src === "auto") {
        const hit = wonList.get(normName(r.nm));
        if (hit) r.wonAuto = hit;
      }
    }
  }

  const col1 = [], col2 = [], col3 = [];
  for (const r of rows) {
    const col = colOf(r, now);
    (col === 1 ? col1 : col === 2 ? col2 : col3).push(r);
  }
  col1.sort((a, b) => (parseDT(a.close)?.getTime() || 0) - (parseDT(b.close)?.getTime() || 0));
  const dkey = (r) => String(r.res?.d || r.openg || r.close || "").slice(0, 10);
  col2.sort((a, b) => {
    const d = stageIdx(stageOf(a)) - stageIdx(stageOf(b));
    const m = (a.src === "doc" ? 0 : 1) - (b.src === "doc" ? 0 : 1);
    return d || m || dkey(b).localeCompare(dkey(a));
  });
  col3.sort((a, b) => {
    const m = (a.src === "doc" ? 0 : 1) - (b.src === "doc" ? 0 : 1);
    return m || dkey(b).localeCompare(dkey(a));
  });

  return { col1, col2, col3, prof, note1: m1.note, note3: m3.note };
}

async function resultOf(no, closeStr) {
  const am = await awardsOf(state.customer?.bizNo);
  if (am.has(no)) return am.get(no);
  return await detailResult(no, closeStr);
}

/* ---------------- 그리기 : 머리(면허·번호·세 칸 요약) ---------------- */
/* 면허 정보 — 관리자가 넣은 c.license 가 먼저, 없으면 예전에 고객이 적은 값 (2026-12-22: 관리자만 고침) */
function licOf(c) {
  const l = c.license || {};
  return { no: l.no ?? c.permitNo ?? "", office: l.office ?? c.permitOffice ?? "",
    codes: Array.isArray(l.codes) ? l.codes : [], end: l.end ?? c.conditions?.permitEnd ?? "" };
}
function permitBlock(c) {
  const hit = state.permits?.[normName(c.company || "")];
  const kinds = hit ? String(hit[0] || "").split("|").filter(Boolean) : [];
  const own = [];
  const L = licOf(c);
  if (L.no) own.push("허가 " + esc(L.no));
  if (L.office) own.push(esc(L.office));
  if (L.codes.length) own.push("업종코드 " + esc(L.codes.join("·")));
  if (L.end) own.push("유효 " + esc(String(L.end).replace(/-/g, ".")));

  if (!kinds.length && !own.length) {
    return `<div class="mlic">
      <span class="mlk">보유 면허</span><span class="lchip none">미등록</span>
      <span class="mln">면허 자료에서 상호를 찾지 못했습니다.
        <button type="button" class="mlink" data-tab="set">설정에서 넣기</button></span>
    </div>`;
  }
  const meta = hit
    ? [hit[1], hit[2] ? "허가 " + String(hit[2]).replace(/-/g, ".") : "", hit[3] ? String(hit[3]).split("|")[0] : ""]
      .filter(Boolean).join(" · ")
    : "";
  return `<div class="mlic">
    <span class="mlk">보유 면허</span>
    ${kinds.map((k) => `<span class="lchip">${esc(k)}</span>`).join("")}
    ${own.map((k) => `<span class="lchip own">${k}</span>`).join("")}
    <button type="button" class="mlink" data-tab="set">고치기</button>
    ${meta ? `<span class="mln">${esc(meta)}</span>` : ""}
  </div>`;
}

function headHTML(c, data, adminMode) {
  const no = c.customerNo || state.viewNo || "";
  const prof = data.prof;
  const condLine = [];
  if (prof.regions.length) condLine.push("지역 " + prof.regions.join("·"));
  if (prof.types.length) condLine.push("업종 " + prof.types.join("·"));
  if (prof.priceMin || prof.priceMax) {
    condLine.push("가격 " + (prof.priceMin ? fmtWon(prof.priceMin) : "0") + "~" + (prof.priceMax ? fmtWon(prof.priceMax) : "∞"));
  }
  const infNote = prof.inferred
    ? `<p class="mnote">프로필이 비어 있어 최근 개찰 참여 ${nf.format(prof.inferred.n)}건으로 지역·업종을 추정했습니다 — 설정에서 고칠 수 있습니다.</p>`
    : "";
  const urgent = data.col1.filter((r) => {
    const t = parseDT(r.close)?.getTime() || 0;
    return t - Date.now() < 3 * 86400000;
  }).length;

  return `<div class="mtop">
    ${adminMode ? `<div class="madm">관리자 보기 · <b>${esc(c.company || c.email || "")}</b> 고객의 내공고입니다.
      <a href="my.html">내 내공고로</a> · <a href="admin.html">고객 목록</a></div>` : ""}
    ${permitBlock(c)}
    <div class="mtitle">
      <div>
        <h2>내공고 ${no ? `<span class="mno">${esc(no)}번</span>`
          : (c.createdAt ? `<span class="mno join">가입 ${esc(fmtDT(new Date((c.createdAt.seconds || 0) * 1000 || c.createdAt)))}</span>` : "")}</h2>
      </div>
      <div class="mtabs" role="tablist">
        <button type="button" role="tab" aria-selected="${state.tab === "list" || !state.tab ? "true" : "false"}" data-tab="list">내공고</button>
        ${(c.paidManage === true || c.paidDoc === true || adminMode || isBossView()) ? `<button type="button" role="tab" aria-selected="${state.tab === "jeok" ? "true" : "false"}" data-tab="jeok">적격심사 관리</button>` : ""}
        <button type="button" role="tab" aria-selected="${state.tab === "set" ? "true" : "false"}" data-tab="set">설정</button>
      </div>
    </div>
    ${infNote}
    <div class="msum">
      <a href="#c1"><i>1</i><b>투찰 대상</b><em>${data.col1.length}</em><small>마감 전 · 마감 3일 안 ${urgent}</small></a>
      <a href="#c2"><i>2</i><b>관리 대상</b><em>${data.col2.length}</em>${totGaugeHTML(data, "sum")}</a>
      <button type="button" class="msum-btn mpast-box${state.pastOpen ? " on" : ""}" data-past="toggle" aria-expanded="${state.pastOpen ? "true" : "false"}">
        <i>3</i><b>지난 공고</b><em>${data.col3.length}</em><small>${state.pastOpen ? "접기" : "눌러서 펼치기"}</small>
      </button>
    </div>
  </div>`;
}

/* 대표만 보는 조작(분석 완료 표시·투찰하기·분석 하기) — 고객 화면에는 안 보인다 */
const isBossView = () => ((state.adminMode && !state.asCustomer) || (state.isAdmin && !!state.demo && !state.asCustomer));

/* ---------------- 그리기 : 줄 ---------------- */
/* 관리 대상(2번 칸) 카드 — 맨 위 진행 단계 줄, 그 아래 상태 버튼, 제목. 누르면 공고 팝업 */
function manageRowHTML(r) {
  const doc = r.doc || {};
  const st = stageOf(r);
  const S = st ? STAGE_BY[st] : null;
  const stale = !!(S && S.tone !== "off" && autoStageOf(r.res) === "lost");
  const win = st === "won";   /* '낙찰' 뱃지는 낙찰 확정 공고에만(1순위는 아직 낙찰 아님) */
  const cur = pipeOf(r);
  const price = r.est ?? r.bdgt ?? null;
  const region = r.reg ? ((REGIONS.find((x) => x[0] === r.reg) || [r.reg, r.reg])[1]) : "";
  const loc = [region, r.sgg].filter(Boolean).join(" ");
  const dstr = r.res?.d || r.openg || r.close || "";
  const myAmt = r.amount || r.doc?.amount || r.res?.amt || 0;
  const bt = state.prices.get(String(r.no)) || null;
  const btAmt = bt && Number(bt.price) > 0 ? Number(bt.price) : 0;
  const stLabel = cur ? pipeLabelOf(r) : (S ? S.short : "");
  const tone = cur && ["start", "doing", "close"].includes(cur) ? "win" : cur === "done" ? "off" : (S ? S.tone : "");

  return `<article class="mr mr2${stale ? " off" : ""}${win ? " win" : ""}" data-no="${esc(r.no)}" data-col="2">
    ${attDotHTML(r)}
    <div class="mr-main">
      ${pipeStripHTML(r, "card")}
      <div class="mr-b">
        ${S ? `<button type="button" class="mst ${tone} ${pipeTone(r)}" data-act="stage" aria-expanded="false" title="${esc(S.label)} · 눌러서 단계 바꾸기">${esc(stLabel)}</button>` : ""}
        ${cur ? `<span class="mr-next"><span>다음 할 일</span>${esc(PIPE_BY[cur].todo)}</span>` : ""}
        ${r.ind ? `<span class="bd ind">${esc(r.ind)}</span>` : ""}
        ${loc ? `<span class="bd">${esc(loc)}</span>` : ""}
        ${r.src === "auto" ? `<span class="bd">자동 수집</span>` : ""}
        ${stale ? `<span class="bd lab bad">낙찰 무산</span>` : ""}
        ${cur === "first" && doc.succeededAt ? `<span class="bd lab succ">승계</span>` : ""}
        ${jointTagHTML(r)}
        ${bondBadgeHTML(r)}
      </div>
      <h4><button type="button" class="mr-open" data-act="pop">${esc(r.nm || r.no)}</button></h4>
      <p class="mr-m">${[esc(r.org || (r.src === "auto" ? "내 업체 1·2순위" : "")),
        price != null ? (r.win ? "추정 " : "") + "<b>" + fmtWon(price) + "</b>" : "",
        r.win ? "낙찰 <b>" + fmtWon(r.win) + "</b>" : "",
        dstr ? `개찰 <b>${esc(String(dstr).slice(0, 10).replace(/-/g, "."))}</b>` : "",
        myAmt ? "내 투찰 <b class=\"amt\">" + nf.format(myAmt) + "원</b>" : ""].filter(Boolean).join(" · ")}</p>
      ${btAmt ? `<p class="mr-bt"><span class="k">입찰터미널 제공가</span><b>${nf.format(btAmt)}원</b>${bt.note ? `<span class="n">${esc(bt.note)}</span>` : ""}</p>` : ""}
    </div>
    ${S ? `<div class="mstp" hidden>
      ${STAGES.map((s) => `<button type="button" class="mss ${s.tone}${s.key === st ? " on" : ""}" data-set="${s.key}">${esc(s.short)}</button>`).join("")}
      <button type="button" class="mss auto" data-set="auto">자동</button>
      <span class="mss-n">${doc.manualStage ? "손으로 정함" : "자동 판정"}</span>
    </div>` : ""}
  </article>`;
}

function rowHTML(r, col) {
  if (col === 2) return manageRowHTML(r);
  const doc = r.doc || {};
  const st = stageOf(r);
  const S = st ? STAGE_BY[st] : null;
  const stale = !!(S && S.tone !== "off" && autoStageOf(r.res) === "lost");
  const off = col === 3 || (S && S.tone === "off") || stale;
  const win = st === "won" || (S && S.tone === "ok");
  const dday = col === 1 ? ddayOf({ close: r.close }) : null;
  const price = r.est ?? r.bdgt ?? null;
  const SHORT_REG = { "전국": "전국" };
  const region = r.reg ? (SHORT_REG[r.reg] || ((REGIONS.find((x) => x[0] === r.reg) || [r.reg, r.reg])[1])) : "";
  const loc = [region, r.sgg].filter(Boolean).join(" ");
  const dstr = r.res?.d || r.openg || r.close || "";
  const when = col === 1
    ? `마감 <b>${esc(r.close ? fmtDT(parseDT(r.close) || new Date()) : "—")}</b>`
    : (dstr ? `개찰 <b>${esc(String(dstr).slice(0, 10).replace(/-/g, "."))}</b>` : "");
  const myAmt = r.amount || r.doc?.amount || r.res?.amt || 0;
  const anaDone = Number(doc.amount) > 0;   /* 투찰가가 들어 있으면 분석 완료 */
  const label = col === 3 ? lostLabel(r) : "";
  const bt = state.prices.get(String(r.no)) || null;
  const btAmt = bt && Number(bt.price) > 0 ? Number(bt.price) : 0;
  const titleLink = r.url
    ? `<a href="${esc(r.url)}" target="_blank" rel="noopener">${esc(r.nm)}</a>`
    : esc(r.nm);

  return `<article class="mr${off ? " off" : ""}${win ? " win" : ""}" data-no="${esc(r.no)}" data-col="${col}">
    ${col === 3 ? attDotHTML(r) : ""}
    <div class="mr-main">
      <div class="mr-b">
        ${dday && !dday.done ? `<span class="bd ${dday.urgent ? "dday" : "soon"}">${esc(dday.label)}</span>` : ""}
        ${label ? `<span class="bd lab${["미낙찰", "하한 미달", "포기", "해지"].includes(label) ? " bad" : label === "완료" ? " ok" : label === "차순위 종료" ? " gray" : ""}">${esc(label)}</span>` : ""}
        ${col === 3 ? bondBadgeHTML(r, true) : ""}
        ${r.ind ? `<span class="bd ind">${esc(r.ind)}</span>` : ""}
        ${loc ? `<span class="bd">${esc(loc)}</span>` : ""}
        ${r.src === "auto" ? `<span class="bd">자동 수집</span>` : ""}
        ${stale ? `<span class="bd lab bad">낙찰 무산</span>` : ""}
      </div>
      <h4>${titleLink}</h4>
      <p class="mr-m">${[esc(r.org || (r.src === "auto" ? "내 업체 1·2순위" : "")),
        price != null ? (r.win ? "추정 " : "") + "<b class=\"amt-p\">" + fmtWon(price) + "</b>" : "",
        r.win ? "낙찰 <b>" + fmtWon(r.win) + "</b>" : "", when,
        myAmt ? "내 투찰 <b class=\"amt\">" + nf.format(myAmt) + "원</b>" : ""].filter(Boolean).join(" · ")}</p>
      ${btAmt ? `<p class="mr-bt"><span class="k">입찰터미널 제공가</span><b>${nf.format(btAmt)}원</b>${bt.note ? `<span class="n">${esc(bt.note)}</span>` : ""}</p>` : ""}
      ${trackSummary(r, col)}
      ${col !== 1 && myAmt ? `<div class="mr-g"><button type="button" class="mlink" data-act="graph">낙찰률 위치</button><div data-graph hidden></div></div>` : ""}
      ${col === 3 && doc.archived ? `<p class="mr-a"><button type="button" class="mlink" data-act="unarchive">관리 대상으로 되돌리기</button></p>` : ""}
    </div>
    <div class="mr-act">
      ${S ? `<button type="button" class="mst ${S.tone}" data-act="stage" aria-expanded="false" title="${esc(S.label)}">${esc(S.short)}</button>` : ""}
      ${isBossView() ? `<span class="mb st${anaDone ? " on" : ""}" title="${anaDone ? "투찰가가 들어 있어 분석 완료" : "투찰가를 넣으면 분석 완료"}">${anaDone ? "분석 완료" : "미분석"}</span>
      ${(anaDone || doc.bid) ? `<button type="button" class="mb${doc.bid ? " on bid" : ""}" data-act="bid">${doc.bid ? "투찰 완료" : "투찰하기"}</button>` : ""}
      ${col === 1 ? `<button type="button" class="mb mb-ana" data-act="price">분석 하기</button>` : ""}` : ""}
    </div>
    ${S ? `<div class="mstp" hidden>
      ${STAGES.map((s) => `<button type="button" class="mss ${s.tone}${s.key === st ? " on" : ""}" data-set="${s.key}">${esc(s.short)}</button>`).join("")}
      <button type="button" class="mss auto" data-set="auto">자동</button>
      <span class="mss-n">${doc.manualStage ? "손으로 정함" : "자동 판정"}</span>
    </div>` : ""}
  </article>`;
}

/* 관공서 서류 자동화(옵션 2) — 관리 대상 공고의 진행 요약 + 한 팝업 관리 */
const canDocFeature = () => !!state.adminMode || !!(state.customer && (state.customer.paidDoc === true || state.customer.paidManage === true));
const fmtMD = (at) => { const d = new Date(Number(at) || 0); return Number.isNaN(d.getTime()) ? "" : `${String(d.getMonth() + 1).padStart(2, "0")}.${String(d.getDate()).padStart(2, "0")}`; };
const fmtYMD = (at) => { const d = new Date(Number(at) || 0); return Number.isNaN(d.getTime()) ? "" : `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}-${String(d.getDate()).padStart(2, "0")}`; };
const histChips = (evs) => `<div class="mtr-hist">${evs.map((e) => `<span class="ev${e.k === "stop" ? " stop" : ""}"><b>${esc(TRACK_EV_BY[e.k]?.short || e.k)}</b><i>${esc(fmtMD(e.at))}</i></span>`).join("")}</div>`;

function trackSummary(r, col) {
  if (col !== 2 || !canDocFeature()) return "";
  const evs = trackEvents(trackOf(r.no));
  const last = evs.length ? evs[evs.length - 1] : null;
  const txt = last ? (TRACK_EV_BY[last.k]?.label || last.k) + " · " + fmtMD(last.at) : "기록 없음";
  return `<div class="mtr">
    <div class="mtr-top">
      <span class="mtr-l">진행 <b>${esc(txt)}</b>${evs.length ? ` <i class="mtr-cnt">${evs.length}건</i>` : ""}</span>
      <button type="button" class="mlink mtr-btn" data-act="manage">관리</button>
    </div>
    ${evs.length ? histChips(evs) : ""}
  </div>`;
}

const mng = { no: null, edit: false };

function docQueryOf(r) {
  return new URLSearchParams({
    no: r.no || "", nm: r.nm || "", org: r.org || "",
    price: r.est ?? r.bdgt ?? "", win: r.win ?? "", wn: r.res?.winName || "",
    open: String(r.res?.d || r.openg || "").slice(0, 16),
  });
}

function openManageSheet(r) {
  let sh = $("#mng-sheet");
  if (!sh) {
    sh = document.createElement("div");
    sh.id = "mng-sheet"; sh.className = "docsheet mngsheet";
    document.body.appendChild(sh);
    sh.addEventListener("click", onMngEvent);
    sh.addEventListener("change", onMngEvent);
  }
  mng.no = String(r.no);
  sh.innerHTML = `<div class="docsheet-h"><b>${esc(r.nm || r.no)}</b><button type="button" class="docsheet-x" data-mng-close>닫기</button></div>
    <div class="mng-top" data-mng-top></div>
    <iframe class="docsheet-f" src="doc.html?${docQueryOf(r).toString()}" title="준공계·청구서"></iframe>`;
  paintMng();
  sh.hidden = false;
  document.body.style.overflow = "hidden";
}

function closeManageSheet() {
  const sh = $("#mng-sheet");
  if (!sh) return;
  sh.hidden = true; sh.innerHTML = ""; mng.no = null;
  document.body.style.overflow = "";
}

function paintMng() {
  const sh = $("#mng-sheet"), box = sh && sh.querySelector("[data-mng-top]");
  if (!box || !mng.no) return;
  const r = rowOf(mng.no);
  if (!r) return;
  const evs = trackEvents(trackOf(r.no));
  const last = evs.length ? evs[evs.length - 1] : null;
  const ymd = fmtYMD(Date.now());
  const meta = [r.no, r.org, (r.est ?? r.bdgt) != null ? "추정 " + fmtWon(r.est ?? r.bdgt) : "", r.win ? "낙찰 " + fmtWon(r.win) : "", String(r.res?.d || r.openg || "").slice(0, 10)].filter(Boolean).join(" · ");
  box.innerHTML = `
    <p class="mng-meta">${esc(meta)}</p>
    <div class="mng-sum"><span>지금</span><b>${esc(last ? (TRACK_EV_BY[last.k]?.label || last.k) + " · " + fmtYMD(last.at) : "기록 없음")}</b></div>
    ${evs.length ? histChips(evs) : `<p class="mng-empty">아직 기록이 없어요. 아래에서 날짜를 고르고 일어난 일을 누르면 돼요.</p>`}
    <div class="mng-ed">
      <label class="mtr-date"><span>날짜</span><input type="date" data-mng-date value="${ymd}"></label>
      <div class="mng-chips">${TRACK_EV.map((e) => `<button type="button" class="mss" data-mng-add="${e.key}">${esc(e.label)}</button>`).join("")}</div>
      ${evs.length ? `<div class="mtr-edits">${evs.map((e, i) => `<label class="mtr-er"><b>${esc(TRACK_EV_BY[e.k]?.short || e.k)}</b><input type="date" data-mng-edit-date="${i}" value="${fmtYMD(e.at)}" aria-label="${esc(e.k)} 날짜"></label>`).join("")}
        <button type="button" class="mss auto" data-mng-undo>마지막 기록 취소</button></div>` : ""}
    </div>`;
}

async function mngSave(evs, msg) {
  const r = rowOf(mng.no);
  if (!r) return;
  try {
    await saveTrack(r, evs);
    toast(msg);
  } catch (err) {
    console.error(err);
    toast("저장하지 못했습니다 — Firebase 콘솔에 firestore.rules(track 규칙)를 게시해야 합니다.", true);
  }
  paintMng();
  await renderApp({ keepScroll: true });
}

async function onMngEvent(e) {
  const evs = mng.no ? trackEvents(trackOf(mng.no)) : [];
  if (e.target.closest("[data-mng-close]")) { closeManageSheet(); return; }
  const add = e.target.closest("[data-mng-add]");
  if (add) {
    const di = $("#mng-sheet [data-mng-date]");
    const at = di && di.value ? new Date(di.value + "T12:00:00").getTime() : Date.now();
    await mngSave(evs.concat([{ k: add.dataset.mngAdd, at: Number.isFinite(at) ? at : Date.now() }]),
      "기록했습니다 — " + TRACK_EV_BY[add.dataset.mngAdd].label);
    return;
  }
  if (e.target.closest("[data-mng-undo]")) {
    if (!evs.length) return;
    await mngSave(evs.slice(0, -1), "마지막 기록을 지웠습니다.");
    return;
  }
  const ed = e.target.closest("[data-mng-edit-date]");
  if (ed && e.type === "change" && ed.value) {
    const i = Number(ed.dataset.mngEditDate);
    if (!evs[i]) return;
    const next = evs.slice();
    next[i] = { ...next[i], at: new Date(ed.value + "T12:00:00").getTime() };
    await mngSave(next, "날짜를 고쳤습니다 — " + (TRACK_EV_BY[next[i].k]?.label || next[i].k));
  }
}

/* ============================================================
   관리 대상 공고 팝업 (2026-12-22) — 공고 하나를 이 팝업 한 화면에서 관리
   맨 위 진행 단계 줄(단계 밑 날짜) → 제목 → 요약 → [적격심사·착수계·준공·청구 펼침]
   → 공고 정보 → 일정·메모·진행 기록 → 지난 공고로 보내기
   착수계·준공계·청구서 자동 작성은 다음 단계 — 지금은 '준비 중' 자리만 둔다.
   ============================================================ */
const bpop = { no: null, sec: null, ctNew: false };

/* 낙찰 뒤 단계 넘기기 — 한 번 누르면 진행 기록에 오늘 날짜로 한 줄 쌓인다(날짜는 진행 기록에서 고칠 수 있음).
   다년차: 수행 중에 정지·재착수는 몇 번이고, 준공·청구 뒤 '다음 차수 착수'로 착수계로 돌아간다.
   되돌리기 = 마지막 기록 한 줄을 지우고 바로 전 단계로. 삭제 버튼은 두지 않는다. */
/** 설계변경(계약금액)·공기연장(준공일) 기록 모으기 */
function changesOf(r) {
  const all = trackEvents(trackOf(r.no));
  const list = all.filter((e) => e.k === "chg" || e.k === "ext");
  const base = r.amount || r.doc?.amount || r.res?.amt || 0;
  const lastChg = [...list].reverse().find((e) => e.k === "chg");
  const exts = list.filter((e) => e.k === "ext");
  const endOrig = (exts[0]?.from) || r.doc?.endDate || null;
  const endNow = exts.length ? exts[exts.length - 1].to : endOrig;
  const days = endOrig && endNow ? Math.round((endNow - endOrig) / 86400000) : 0;
  return { list, base, amtNow: lastChg ? lastChg.amt : base, endOrig, endNow, days };
}
function changeSumHTML(r) {
  const c = changesOf(r);
  if (!c.list.length) return "";
  const won = (v) => (v ? nf.format(v) + "원" : "—");
  const rows = c.list.map((e) => e.k === "chg"
    ? `<li><b>설계변경</b><span>${esc(fmtYMD(e.at))}</span><em>계약금액 ${esc(won(e.amt))}</em></li>`
    : `<li><b>공기연장</b><span>${esc(fmtYMD(e.at))}</span><em>준공일 ${esc(fmtYMD(e.from))} → ${esc(fmtYMD(e.to))} (+${Math.round((e.to - e.from) / 86400000)}일)</em></li>`).join("");
  return `<div class="bp-chg">
    ${c.amtNow !== c.base ? `<div><span>계약금액</span><p><s>${esc(won(c.base))}</s> <b>${esc(won(c.amtNow))}</b></p></div>` : ""}
    ${c.endNow ? `<div><span>준공일</span><p>${c.days ? `<s>${esc(fmtYMD(c.endOrig))}</s> ` : ""}<b>${esc(fmtYMD(c.endNow))}</b>${c.days ? ` <i>+${c.days}일</i>` : ""}</p></div>` : ""}
    <details class="bp-chg-l"><summary>변경 ${c.list.length}회</summary><ul>${rows}</ul></details>
  </div>`;
}

/* ── 진행률 게이지 — 받은 금액(선금·기성·준공 청구) ÷ 지금 계약금액(설계변경 반영). 입금 완료면 100% ── */
/** 공동도급 — 내 지분율(없으면 1). 게이지·받을 금액·연도별 합계는 내 몫 기준 */
function shareOf(r) {
  const j = r.doc?.joint;
  const s = j && j.on ? Number(j.share) : 0;
  return s > 0 && s <= 100 ? s / 100 : 1;
}
function moneyOf(r) {
  const all = trackEvents(trackOf(r.no));
  const base = Math.round((changesOf(r).amtNow || 0) * shareOf(r));
  const got = all.filter((e) => ["adv", "prog", "bill"].includes(e.k) && Number(e.amt) > 0).reduce((a, e) => a + Number(e.amt), 0);
  const paid = all.some((e) => e.k === "paid");
  const pct = paid ? 100 : base ? Math.min(100, Math.round((got / base) * 100)) : 0;
  return { base, got: paid ? Math.max(got, base) : got, pct, n: all.filter((e) => ["adv", "prog", "bill"].includes(e.k)).length };
}
const wonShort = (v) => {
  v = Math.round(Number(v) || 0);
  if (v >= 100000000) { const e = Math.floor(v / 100000000), m = Math.round((v % 100000000) / 10000); return `${e}억${m ? " " + nf.format(m) + "만" : ""}`; }
  if (v >= 10000) return nf.format(Math.round(v / 10000)) + "만";
  return nf.format(v);
};
/** 관리 대상 전체 — 낙찰 뒤 공고들의 받은 금액 / 받을 금액 */
function totalMoney(data) {
  let base = 0, got = 0;
  for (const r of data.col2 || []) {
    if (stageOf(r) !== "won") continue;
    const m = moneyOf(r);
    base += m.base; got += Math.min(m.got, m.base || m.got);
  }
  return { base, got, left: Math.max(0, base - got), pct: base ? Math.round((got / base) * 100) : 0 };
}
function totGaugeHTML(data, mode) {
  const t = totalMoney(data);
  if (!t.base) return mode === "sum" ? `<small>낙찰 뒤 공고가 생기면 받을 금액이 보여요</small>` : "";
  return `<div class="tg tg-${mode}" data-money style="--p:${t.pct}%" role="button" tabindex="0" title="눌러서 연도별 수금 보기 · "받은 금액 ${nf.format(t.got)}원 · 받을 금액 ${nf.format(t.left)}원 · ${t.pct}%">
    <span class="tg-l">받은 <b>${esc(wonShort(t.got))}</b></span><span class="tg-r">받을 금액 <b>${esc(wonShort(t.left))}</b></span></div>`;
}
/* ── 연도별 수금 — 받은 날짜 기준으로 해(1~12월)마다 나눈다. 열 때 계산 ── */
function paysOf(r) {
  const all = trackEvents(trackOf(r.no));
  const base = Math.round((changesOf(r).amtNow || 0) * shareOf(r));
  const out = all.filter((e) => ["adv", "prog", "bill"].includes(e.k) && Number(e.amt) > 0).map((e) => ({ at: e.at, amt: Number(e.amt) }));
  const paid = all.find((e) => e.k === "paid");
  const sum = out.reduce((a, x) => a + x.amt, 0);
  if (paid && base > sum) out.push({ at: paid.at, amt: base - sum });   /* 입금 완료 = 남은 금액을 그날 받음 */
  return { base, pays: out.sort((a, b) => a.at - b.at) };
}
const yearOf = (ts) => new Date(Number(ts) + 9 * 3600000).getUTCFullYear();
function moneyYearData(year) {
  const data = state.data || { col2: [], col3: [] };
  const thisYear = yearOf(Date.now());
  const rows = [];
  const years = new Set([thisYear]);
  for (const r of [...(data.col2 || []), ...(data.col3 || [])]) {
    if (stageOf(r) !== "won") continue;
    const { base, pays } = paysOf(r);
    if (!base) continue;
    pays.forEach((x) => years.add(yearOf(x.at)));
    const inYear = pays.filter((x) => yearOf(x.at) === year).reduce((a, x) => a + x.amt, 0);
    const upto = pays.filter((x) => yearOf(x.at) <= year).reduce((a, x) => a + x.amt, 0);
    const left = Math.max(0, base - upto);
    const active = !r.doc?.archived && year === thisYear && left > 0;   /* 올해는 아직 못 받은 진행 중 공고도 */
    if (!inYear && !active) continue;
    rows.push({ r, base, got: inYear, left, pct: Math.min(100, Math.round((upto / base) * 100)) });
  }
  rows.sort((a, b) => b.got - a.got || b.left - a.left);
  const tot = rows.reduce((a, x) => ({ base: a.base + x.base, got: a.got + x.got, left: a.left + x.left }), { base: 0, got: 0, left: 0 });
  return { rows, tot, years: [...years].sort((a, b) => b - a) };
}
function moneyPopHTML(year) {
  const d = moneyYearData(year);
  const won = (v) => nf.format(Math.round(v)) + "원";
  return `<div class="bp-b mp" role="document">
    <header class="bp-h"><div class="bp-hl"><h2 id="mp-t">연도별 수금</h2>
      <p class="mp-sub">받은 날짜 기준 · 1월~12월</p></div>
      <button type="button" class="bp-x" data-mp-close aria-label="닫기">×</button></header>
    <div class="mp-years">${d.years.map((y) => `<button type="button" class="${y === year ? "on" : ""}" data-mp-year="${y}">${y}년</button>`).join("")}</div>
    ${d.rows.length ? `<ul class="mp-list">${d.rows.map((x) => `<li>
      <button type="button" data-mp-open="${esc(x.r.no)}"><b class="mp-nm">${esc(x.r.nm || x.r.no)}</b>
      <span class="mp-g mr-gauge${x.pct >= 100 ? " full" : ""}" style="--p:${x.pct}%"><span class="tg-l">받은 <b>${esc(wonShort(x.got))}</b></span><span class="tg-r">${x.left ? `받을 금액 <b>${esc(wonShort(x.left))}</b>` : "다 받음 ✓"}</span></span>
      <span class="mp-k">계약금액 ${esc(wonShort(x.base))}${x.r.doc?.archived ? " · 지난 공고" : ""}</span></button></li>`).join("")}</ul>`
      : `<p class="mng-empty">${year}년에 받은 금액이 없습니다.</p>`}
    <dl class="mp-tot">
      <div><dt>계약금액</dt><dd>${won(d.tot.base)}</dd></div>
      <div><dt>${year}년 받은 금액</dt><dd class="g">${won(d.tot.got)}</dd></div>
      <div><dt>받을 금액</dt><dd>${won(d.tot.left)}</dd></div>
    </dl>
  </div>`;
}
function openMoneyPop(year) {
  let el = $("#money-pop");
  if (!el) {
    el = document.createElement("div");
    el.id = "money-pop"; el.className = "cu-modal bpop";
    el.setAttribute("role", "dialog"); el.setAttribute("aria-modal", "true"); el.setAttribute("aria-labelledby", "mp-t");
    document.body.appendChild(el);
    el.addEventListener("click", (e) => {
      if (e.target === el || e.target.closest("[data-mp-close]")) { el.hidden = true; el.innerHTML = ""; document.body.style.overflow = ""; return; }
      const y = e.target.closest("[data-mp-year]");
      if (y) { el.innerHTML = moneyPopHTML(Number(y.dataset.mpYear)); return; }
      const o = e.target.closest("[data-mp-open]");
      if (o) {
        const r = rowOf(o.dataset.mpOpen);
        el.hidden = true; el.innerHTML = "";
        if (r) openBidPop(r);
      }
    });
    document.addEventListener("keydown", (e) => { if (e.key === "Escape" && !el.hidden) { el.hidden = true; el.innerHTML = ""; document.body.style.overflow = ""; } });
  }
  el.innerHTML = moneyPopHTML(year || yearOf(Date.now()));
  el.hidden = false;
  el.scrollTop = 0;
  document.body.style.overflow = "hidden";
}
function gaugeHTML(r, mode) {
  const m = moneyOf(r);
  if (!m.base) return "";
  const chg = changesOf(r).amtNow !== (r.amount || r.doc?.amount || r.res?.amt || 0);
  if (mode === "card") {
    return `<p class="mr-gauge${m.pct >= 100 ? " full" : ""}" style="--p:${m.pct}%" title="${m.pct}%"><span class="tg-l">받은 <b>${esc(wonShort(m.got))}</b></span><span class="tg-r">${m.pct >= 100 ? "다 받음 ✓" : `받을 금액 <b>${esc(wonShort(Math.max(0, m.base - m.got)))}</b>`}</span></p>`;
  }
  return `<div class="bp-gauge${m.pct >= 100 ? " full" : ""}" style="--p:${m.pct}%">
    <span>${shareOf(r) < 1 ? `내 몫 계약금액 (공동도급 ${Math.round(shareOf(r) * 100)}%)` : chg ? "계약금액(설계변경 반영)" : "계약금액 · 내 투찰가"}</span>
    <b>${nf.format(m.base)}원</b>
    <p>받은 금액 <b>${nf.format(m.got)}원</b> · 받을 금액 <b>${nf.format(Math.max(0, m.base - m.got))}원</b> · <em>${m.pct}%</em>${m.n ? ` <i>청구 ${m.n}회</i>` : ""}</p>
  </div>`;
}

/* ── 보증서 기한 — 계약보증(보통 준공까지) · 하자보수보증(준공 뒤 하자 책임 기간) ── */
const BOND = [{ k: "perf", label: "계약보증" }, { k: "defect", label: "하자보증" }];
/** 끝나는 날까지 남은 날(한국 시간 날짜 기준). 0 = 오늘 끝남, 음수 = 지남 */
const bondLeft = (ts) => kstDay(Number(ts)) - kstDay(Date.now());
/* 체크 알림 규칙 — 한 곳에서 바꾼다. 남은 날 기준(0=오늘, 음수=지남) */
const ATT = {
  red: 1,          /* 오늘·내일·지남 → 빨강(빠르게 깜빡) */
  amber: 7,        /* 7일 안 → 주황 */
  yellow: 30,      /* 30일 안 → 노랑(천천히) */
  stopYellow: 30,  /* 정지가 30일 넘게 이어지면 노랑 */
  stopAmber: 60,   /* 60일 넘으면 주황 */
  startAmber: 7,   /* 낙찰 뒤 7일 지나도 착수 안 했으면 주황 */
  startRed: 14,    /* 14일 지나면 빨강 */
  bannerPast: 30,  /* 지난 지 30일 넘은 보증서는 맨 위 알림에서 뺌 */
};
/** 중요도 세 단계 — 오늘·내일·지남 빨강 / 7일 안 주황 / 30일 안 노랑 */
const bondTone = (left) => (left <= ATT.red ? "red" : left <= ATT.amber ? "amber" : left <= ATT.yellow ? "yellow" : "");
const TONE_RANK = { red: 0, amber: 1, yellow: 2 };
const bondTxt = (left) => (left < 0 ? "만료" : left === 0 ? "D-day" : "D-" + left);
/** 이 공고에서 알릴 보증서 — 지난 공고(완료 등)는 하자보증만 */
function bondsOf(r) {
  const b = r.doc?.bond || {};
  const past = !!r.doc?.archived;
  return BOND.filter((x) => b[x.k] && (!past || x.k === "defect"))
    .map((x) => ({ ...x, end: Number(b[x.k]), left: bondLeft(b[x.k]) }));
}
/** 카드 뱃지 — 가장 급한 보증서 하나 (지난 공고는 만료된 건 안 띄움) */
function bondBadgeHTML(r, pastOnly) {
  const list = bondsOf(r).filter((x) => bondTone(x.left) && (!pastOnly || x.left >= 0)).sort((a, b) => a.left - b.left);
  if (!list.length) return "";
  const x = list[0];
  return `<span class="bd bond ${bondTone(x.left)}" title="${esc(x.label)} ${esc(fmtYMD(x.end))} 끝남">${esc(x.label)} ${esc(bondTxt(x.left))}</span>`;
}
const attHideKey = () => "bt.attHide." + (state.viewUid || "");
/** 들어왔을 때 맨 위 알림 — 빨강·주황인 '체크할 것'을 모두 */
function attBannerHTML(data) {
  const list = [];
  for (const r of [...(data.col2 || []), ...(data.col3 || [])]) {
    for (const a of attList(r)) if (a.tone === "red" || a.tone === "amber") list.push({ r, ...a });
  }
  if (!list.length) return "";
  try { if (localStorage.getItem(attHideKey()) === String(kstDay(Date.now()))) return ""; } catch (e) { /* 저장소 없음 */ }
  list.sort((a, b) => TONE_RANK[a.tone] - TONE_RANK[b.tone] || a.left - b.left);
  return `<section class="att-ban ${list[0].tone}" role="alert">
    <div class="att-ban-h"><b>지금 챙길 것 ${list.length}건</b>
      <button type="button" class="att-hide" data-att-hide>오늘 그만 보기</button></div>
    <ul>${list.map((x) => `<li><button type="button" data-att-go="${esc(x.r.no)}" data-att-sec="${esc(x.sec || "")}">
      <span class="att a-${x.tone}"></span><b>${esc(x.txt)}</b><em>${esc(x.r.nm || x.r.no)}</em></button></li>`).join("")}</ul>
  </section>`;
}
const jointTagHTML = (r) => (shareOf(r) < 1 ? `<span class="bd joint" title="공동도급 · 대표사 ${esc(r.doc?.joint?.lead || "")}">공동 ${Math.round(shareOf(r) * 100)}%</span>` : "");
function jointSecHTML(r) {
  const j = r.doc?.joint || {};
  return `<details class="bp-sec bp-jt"${j.on ? " open" : ""}><summary>공동도급${j.on && shareOf(r) < 1 ? ` <small>내 지분 ${Math.round(shareOf(r) * 100)}%</small>` : ""}</summary>
    <label class="bp-jt-on"><input type="checkbox" data-jt-on ${j.on ? "checked" : ""}> <b>공동도급</b> <small>체크하면 받을 금액·게이지가 내 지분만큼 계산됩니다</small></label>
    <div class="bp-jt-f" ${j.on ? "" : "hidden"}>
      <div class="bp-plan">
        <label class="grow"><span>대표사</span><input type="text" class="cu-in" data-jt-lead maxlength="40" placeholder="예: ○○환경" value="${esc(j.lead || "")}"></label>
        <label><span>내 지분율(%)</span><input type="number" class="cu-in" data-jt-share min="1" max="100" inputmode="numeric" placeholder="예: 40" value="${j.share ? esc(String(j.share)) : ""}"></label>
      </div>
    </div>
    <button type="button" class="cu-btn sm" data-jt-save>공동도급 저장</button>
  </details>`;
}
function bondSecHTML(r) {
  const b = r.doc?.bond || {};
  return `<section class="bp-sec bp-bond s-red" id="bp-bond">
    <h3>보증서 <small>끝나는 날이 다가오면 색으로 알려 줍니다 (30일 안 노랑 · 7일 안 주황 · 내일·지남 빨강)</small></h3>
    <div class="bp-plan">${BOND.map((x) => {
      const left = b[x.k] ? bondLeft(b[x.k]) : null;
      return `<label><span>${x.label} 끝나는 날${left != null && bondTone(left) ? ` <em class="bd bond ${bondTone(left)}">${esc(bondTxt(left))}</em>` : ""}</span>
        <input type="date" data-bond="${x.k}" value="${b[x.k] ? esc(fmtYMD(b[x.k])) : ""}"></label>`;
    }).join("")}</div>
    <button type="button" class="cu-btn sm" data-bond-save>보증서 날짜 저장</button>
  </section>`;
}

/* ── 체크할 게 있는 공고 — 카드 모서리 점이 깜빡인다(중요도 빨강·주황·노랑). 그날 한 번 열어 보면 깜빡임만 멈춤 ── */
/** 이 공고에서 챙길 것 전부 — {tone, left, txt, sec}. 지난 공고는 하자보증만 */
function attList(r) {
  const out = [];
  const add = (tone, left, txt, sec) => { if (tone) out.push({ tone, left, txt, sec: sec || "" }); };
  const today = kstDay(Date.now());
  /* 보증서 */
  for (const x of bondsOf(r)) {
    if (r.doc?.archived && x.left < -ATT.bannerPast) continue;
    add(bondTone(x.left), x.left, `${x.label} ${bondTxt(x.left)}`, "bond");
  }
  const d = r.doc || {};
  if (d.archived) return out;
  const cur = pipeOf(r);
  /* 다음 일정(적격심사 서류 기한 · 승계 대기 1순위 결과일 · 그 밖의 일정) */
  if (d.nextAt) {
    const t = Date.parse(d.nextAt + "T12:00:00");
    if (t) {
      const left = kstDay(t) - today;
      const when = left < 0 ? `${-left}일 지남` : left === 0 ? "오늘" : left === 1 ? "내일" : "D-" + left;
      const what = d.nextNote || (cur === "second" ? "1순위 심사 결과" : cur === "jeok" || cur === "first" ? "적격심사 서류" : "다음 일정");
      add(bondTone(left), left, `${what} ${when}`, "plan");
    }
  }
  /* 착수 안 함 — 낙찰(또는 계약) 뒤 며칠 지났는데 착수 기록 없음 */
  if (cur === "won" || cur === "start") {
    const { n, nextAt } = roundOf(r);
    const from = n > 1 ? nextAt : pipeDates(r).won;
    if (from) {
      const ago = today - kstDay(from);
      const tone = ago >= ATT.startRed ? "red" : ago >= ATT.startAmber ? "amber" : "";
      add(tone, -ago, `착수계 아직 · ${n > 1 ? n + "차년도 " : "낙찰 뒤 "}${ago}일째`, "");
    }
  }
  /* 정지가 오래 감 */
  if (cur === "doing" && pausedOf(r)) {
    const st = roundOf(r).evs.filter((e) => e.k === "stop").pop();
    if (st) {
      const ago = today - kstDay(st.at);
      const tone = ago >= ATT.stopAmber ? "amber" : ago >= ATT.stopYellow ? "yellow" : "";
      add(tone, -ago, `정지 ${ago}일째 · 재착수 아직`, "");
    }
  }
  /* 준공일(공기연장 포함)이 다가옴 */
  if (cur === "start" || cur === "doing") {
    const c = changesOf(r);
    if (c.endNow) {
      const left = kstDay(c.endNow) - today;
      add(bondTone(left), left, `준공일${c.days ? "(공기연장)" : ""} ${bondTxt(left)}`, "");
    }
  }
  return out.sort((a, b) => TONE_RANK[a.tone] - TONE_RANK[b.tone] || a.left - b.left);
}
const attOf = (r) => attList(r)[0] || null;
const seenKey = (no) => "bt.seen." + (state.viewUid || "") + "." + no;
function seenToday(no) { try { return localStorage.getItem(seenKey(no)) === String(kstDay(Date.now())); } catch (e) { return false; } }
function markSeen(no) {
  try { localStorage.setItem(seenKey(no), String(kstDay(Date.now()))); } catch (e) { /* 저장소 없음 */ }
  document.querySelectorAll(`.mr[data-no="${CSS.escape(String(no))}"] .att`).forEach((x) => x.classList.remove("blink"));
}
function attDotHTML(r) {
  const a = attOf(r);
  if (!a) return "";
  return `<span class="att a-${a.tone}${seenToday(r.no) ? "" : " blink"}" title="${esc(a.txt)}" aria-label="체크할 것: ${esc(a.txt)}"></span>`;
}

/* ── 차순위 승계 — 1순위 업체 심사 결과가 나올 때까지 '승계 대기' ── */
function succBoxHTML(r) {
  const cur = pipeOf(r);
  const d = r.doc || {};
  if (cur === "second") {
    const since = d.stageDates?.second || d.stageAt;
    return `<div class="bp-steps bp-succ">
      <p class="bp-succ-t"><b>승계 대기</b> 1순위 업체 심사 결과 기다리는 중${since ? ` <i>차순위 ${esc(fmtYMD(since))}</i>` : ""}</p>
      <button type="button" class="bp-step main" data-succ="up"><span>1순위 탈락·포기</span><b>승계 → 1순위</b><i>오늘 날짜 · 다음은 적격심사</i></button>
      <button type="button" class="bp-step" data-succ="pass"><b>1순위 통과</b><i>차순위 종료 · 지난 공고로</i></button>
    </div>`;
  }
  if (cur === "first" && d.succeededAt) {
    return `<div class="bp-steps bp-succ">
      <span class="bp-round">차순위 승계 ${esc(fmtYMD(d.succeededAt))}</span>
      <button type="button" class="bp-undo" data-succ="undo" title="승계를 취소하고 차순위로">되돌리기 <i>승계 취소 · 차순위로</i></button>
    </div>`;
  }
  return "";
}

function stepBoxHTML(r) {
  const cur = pipeOf(r);
  if (!["won", "start", "doing", "close"].includes(cur)) return "";
  const { n, evs, all } = roundOf(r);
  const btn = (ev, label, note, main) => `<button type="button" class="bp-step${main ? " main" : ""}" data-pop-step="${ev}">
    ${main ? "<span>다음 단계로</span>" : ""}<b>${esc(label)}</b>${note ? `<i>${esc(note)}</i>` : ""}</button>`;
  let body = "";
  if (cur === "won") body = btn("contract", "착수계 →", "계약 체결 · 오늘 날짜", true);
  else if (cur === "start") body = btn("start", "수행 중 →", (n > 1 ? n + "차년도 " : "") + "착수 · 오늘 날짜", true)
    + `<button type="button" class="bp-step claim" data-pop-claim="adv"><b>선금 청구</b></button>`;
  let more = "";
  if (cur === "doing") {
    body = pausedOf(r)
      ? btn("restart", "재착수 →", "정지 풀기 · 오늘 날짜", true)
      : btn("junjong", "준공·청구 →", "준공 · 오늘 날짜", true) + btn("stop", "정지", "", false)
        + `<button type="button" class="bp-step claim" data-pop-claim="adv"><b>선금 청구</b></button><button type="button" class="bp-step claim" data-pop-claim="prog"><b>기성 청구</b></button>`;
    more = `<button type="button" class="bp-step chg" data-pop-chg><b>설계변경</b></button><button type="button" class="bp-step chg" data-pop-ext><b>공기연장</b></button>`;
  }
  else if (cur === "close") body = btn("next", `${n + 1}차년도 착수계 →`, "다음 차수 착수 · 오늘 날짜", true)
    + `<button type="button" class="bp-step claim" data-pop-claim="bill"><b>준공 청구</b></button><button type="button" class="bp-step claim" data-pop-claim="prog"><b>기성 청구</b></button>`
    + `<button type="button" class="bp-step fin" data-pop-done><b>완료</b><i>마지막 차수 · 지난 공고로</i></button>`;
  const last = all.length ? all[all.length - 1] : null;
  return `<div class="bp-steps">${body}
    ${n > 1 || evs.length !== all.length ? `<span class="bp-round">${n}차년도 진행 중</span>` : ""}
    <details class="bp-more"><summary>더보기</summary><div class="bp-more-b">${more}
      ${last ? `<button type="button" class="bp-undo" data-pop-undo title="마지막 기록을 지우고 전 단계로">되돌리기 <i>${esc(TRACK_EV_BY[last.k]?.short || last.k)} ${esc(fmtMD(last.at))} 지움</i></button>` : ""}
      <button type="button" class="bp-undo bp-end" data-pop-end title="중도 포기·계약 해지로 지난 공고에 보내기">중도 종료</button>
    </div></details></div>`;
}

/* 공고 담당자 — 지금 담당자 1명 + 바뀐 이력(이전 담당자) */
function contactHTML(d) {
  const ct = d.contact && (d.contact.name || d.contact.phone || d.contact.title) ? d.contact : null;
  const hist = Array.isArray(d.contactHist) ? d.contactHist.slice().reverse() : [];
  const tel = (v) => digits(v) ? `<a href="tel:${esc(digits(v))}">${esc(v)}</a>` : esc(v || "");
  const fresh = bpop.ctNew && ct;
  const val = (k) => (fresh ? "" : esc(ct?.[k] || ""));
  return `<section class="bp-sec bp-ct s-purple">
    <h3>담당자 <small>발주처 공고 담당자</small></h3>
    ${ct && !fresh ? `<div class="bp-ct-now"><b>${esc(ct.name || "이름 없음")}</b>${ct.title ? `<span>${esc(ct.title)}</span>` : ""}
      ${ct.phone ? `<span class="tel">${tel(ct.phone)}</span>` : ""}${ct.since ? `<i>${esc(fmtYMD(ct.since))}부터</i>` : ""}</div>` : ""}
    ${fresh ? `<p class="bp-ct-note">새 담당자를 적고 저장하면 <b>${esc(ct.name || "지금 담당자")}</b>은(는) 이전 담당자로 내려갑니다.</p>` : ""}
    <div class="bp-plan">
      <label><span>이름</span><input type="text" class="cu-in" data-ct-name maxlength="30" placeholder="예: 홍길동" value="${val("name")}"></label>
      <label><span>직책</span><input type="text" class="cu-in" data-ct-title maxlength="30" placeholder="예: 주무관" value="${val("title")}"></label>
      <label class="grow"><span>전화번호</span><input type="tel" class="cu-in" data-ct-phone maxlength="20" inputmode="tel" placeholder="예: 063-000-0000" value="${val("phone")}"></label>
    </div>
    <div class="bp-ct-a">
      <button type="button" class="cu-btn sm" data-ct-save>${fresh ? "새 담당자로 저장" : "담당자 저장"}</button>
      ${ct && !fresh ? `<button type="button" class="cu-btn sm ghost" data-ct-new>담당자 바뀜</button>` : ""}
      ${fresh ? `<button type="button" class="cu-btn sm ghost" data-ct-cancel>취소</button>` : ""}
    </div>
    ${hist.length ? `<div class="bp-ct-hist"><h4>이전 담당자</h4><ul>${hist.map((h) => `<li><b>${esc(h.name || "이름 없음")}</b>${h.title ? `<span>${esc(h.title)}</span>` : ""}${h.phone ? `<span class="tel">${tel(h.phone)}</span>` : ""}
      <i>${esc([h.since ? fmtYMD(h.since) : "", h.until ? fmtYMD(h.until) : ""].filter(Boolean).join(" ~ "))}${h.until ? " 바뀜" : ""}</i></li>`).join("")}</ul></div>` : ""}
  </section>`;
}

function vip2PitchHTML(what) {
  const v2 = SV_CARDS.find((c) => c.k === "v2");
  const r = rowOf(bpop.no) || {};
  return `<div class="bp-vip">
    <p class="bp-vip-k"><span class="vip v2">VIP 2</span>${esc(what)}는 VIP 2부터 열립니다</p>
    <ul class="bp-vip-l">${v2.items.map((it) => `<li><b>${esc(it.t)}</b><span>${esc(it.d)}</span></li>`).join("")}
      <li><b>착수계·재착수계</b><span>낙찰 뒤 착수계를 자동으로 작성합니다(재착수계 포함).</span></li></ul>
    <div class="bp-vip-p"><span>월 이용료</span><b>가격 안내 준비 중</b></div>
    <a class="bp-cta" href="sms:010-9947-0078?body=${encodeURIComponent("[VIP 2 문의] " + (r.no || "") + " " + (r.nm || ""))}">VIP 2 문의하기</a>
  </div>`;
}

function popSecHTML(r, sec) {
  if (!sec) return "";
  const lv = vipLevel();
  const name = { jeok: "적격심사", start: "착수계", close: "준공·청구" }[sec];
  if (lv < 2) return `<section class="bp-sec open" data-sec="${sec}"><h3>${esc(name)}</h3>${vip2PitchHTML(name)}</section>`;
  if (sec === "jeok") {
    const src = jeokSrc(r);
    return `<section class="bp-sec open" data-sec="jeok"><h3>적격심사 <small>점수 계산 · 과거 이력 · 서류 출력 · 기준표</small></h3>
      <iframe id="jeok-pop-fr" class="jeok-fr bp-fr" src="${esc(src)}" title="적격심사 관리"></iframe></section>`;
  }
  return `<section class="bp-sec open" data-sec="${sec}"><h3>${esc(name)} <small>서류 자동 작성 · 마우스로 고르면 끝</small></h3>${docGenHTML(r, sec)}</section>`;
}

/* ══════════════ 자동 서류 작성(시안, 2026-12-22) — 착수·재착수·준공·청구, 마우스만으로 ══════════════
   발주처 8종별 수신처·용어·제출 경로·첨부 목록은 님이 넘겨준 조사(1팀장 정리) 기준.
   chk: 조사에서 '확인 필요'였거나 공식 원문이 아닌 출처(블로그 등)에서 온 내용 → 화면에 '확인 필요' 표시 */
const DG_ORGS = [
  { k: "pps", label: "조달청(나라장터)", re: /조달청|개발청|지방청|국토관리청/, term: "완료", recv: (o) => `${o} 귀하`,
    jun: "나라장터 완수확인요청서 (감독관 사전 검토 후 송신)", bill: "나라장터 받은문서함 → 완수확인서에서 완수금청구서 작성", chk: true,
    att: ["청구서(공문)", "계좌정보", "4대 사회보험 완납증명서", "국세·지방세 완납증명서", "하자보증서/각서(해당 시)", "전자세금계산서"],
    notes: ["수요기관에 따라 완수확인요청서 단계에서 완납증명서를 미리 요구하기도 함"] },
  { k: "krc", label: "한국농어촌공사", re: /농어촌공사/, term: "준공", recv: (o) => `${o} 귀하`,
    jun: "누구나(NUGUNA)시스템 (불가 시 이메일)", bill: "누구나시스템 · 상생결제시스템 지급 가능",
    att: ["용역 준공계·준공검사원", "청구서", "전자세금계산서", "국세·지방세·4대보험 완납증명서"], attChk: "누구나시스템 세부 첨부 목록",
    notes: ["착수계는 계약일부터 7~10일 안에", "2024.1.29 이후 계약은 확정채권만 채권양도 승인"] },
  { k: "lh", label: "LH(토지주택공사)", re: /토지주택|LH/, term: "준공", recv: (o) => `${o} 귀하`,
    jun: "PMIS [준공-준공검사원-준공검사원 제출] (XML 전자문서, 첨부 50MB)", bill: "LH e-Bid › My Bid › 대금지급 (기성금·준공금 신청서)", chk: true,
    att: ["공사일지", "건설폐기물 관리대장(별지 제22호)", "2차 선별 사진", "올바로 등재용 처리현황내역", "행정정보공유 열람동의(완납증명서 자동 조회)"],
    notes: ["COTIS·계량전산화 적용 지구는 계량시스템 출력물만 인정, 웹카메라 사진으로 현장사진 대체"] },
  { k: "kw", label: "한국수자원공사", re: /수자원공사|K-?water/i, term: "준공", recv: (o) => `${o} 귀하`,
    jun: "CTS 건설사업관리시스템 (감독관에게 계정 먼저 발급 요청)", bill: "K-water 전자조달(ebid.kwater.or.kr) 전자청구", chk: true,
    att: ["준공신고서(준공사진첩)", "공사감독자 감독조서(별지 제10호)", "준공검사 내역서(별지 제19호)", "자재·장비대금·노임 체불현황(별지 제18호)"],
    notes: ["상생결제·하도급지킴이 연동 — 노무비·자재비 지급 증빙 요구 가능", "용역에서 공사성 서류 생략 범위는 과업지시서 확인"] },
  { k: "ex", label: "한국도로공사", re: /도로공사/, term: "준공", recv: (o) => `${o} 귀하`,
    jun: "도로공사 전자조달 (일부 본부는 문서24)", bill: "① 사업부서에 검사원 송신 → ② 계약부서에 청구서 송신·전자서명 (2단계)", chk: true,
    att: ["하도급지킴이 지급계획 입력(해당 시)"], attChk: "용역 준공계·청구서 세부 필드",
    notes: ["등기우편 청구는 우편 도달일부터 지급기한 계산"] },
  { k: "kr", label: "국가철도공단", re: /국가철도/, term: "준공", recv: (o) => `${o} 귀하`,
    jun: "CPMS 정형문서 기안 → 발송대기함에서 발신", bill: "KR전자조달(ebid.kr.or.kr) 기성·준공청구서 + 전자서명",
    att: ["기성·준공내역서", "전자세금계산서", "국세·지방세 완납증명서"],
    notes: ["4대보험 완납증명서는 행정정보공동이용으로 자동 첨부(2025.4~)", "체불e제로 전자대금지급"] },
  { k: "korail", label: "한국철도공사(코레일)", re: /철도공사|코레일/, term: "준공", recv: (o) => `${o} 귀하`,
    jun: "사업부서에 준공검사원 제출 → 검사 후 계약부서에 준공통지", bill: "사업부서 경유 → 계약부서 지급 (09. 대금청구서 양식)",
    att: ["전자세금계산서", "통장 사본", "국세·지방세 납세증명서", "건강·연금 보험료 완납증명서", "하자보증증권(해당 시)"], attChk: "폐기물처리용역 전용 추가 서식",
    notes: [] },
  { k: "local", label: "지자체", re: /시$|군$|구$|도$|특별자치|시청|군청|구청|도청|광역시|교육청/, term: "준공", recv: (o) => `${o} (분임)재무관 귀하`,
    jun: "나라장터 완수확인요청서 + 문서24 (수신처 부서명까지 지정, 예: 군산시 회계과)", bill: "나라장터 / e호조+빌 (2027.1.1부터 의무)",
    att: ["공문", "사진대지(전·중·후)", "준공내역서(정산내역서)", "전자세금계산서", "통장사본", "국세·지방세·건강·연금 완납증명서(공동이용 동의 시 생략)", "하자보증서/각서(해당 시)"],
    notes: ["전북 지역개발공채 매입 — 군산시 공고 기준 계약금액의 2.5%", "군산시: 추정가격 3천만원 초과 용역은 체불방지 조례 적용", "e호조+빌 2027.1.1 의무 — 첨부 PDF 파일당 10MB 이하, 공동인증서 계좌 검증"],
    chkNotes: [2] },
];
const DG_ORG_BY = Object.fromEntries(DG_ORGS.map((o) => [o.k, o]));
const DG_DOCS = {
  start: [["start", "착수계"], ["sched", "착수 일정표"]],
  restart: [["restart", "재착수계"], ["sched2", "변경 일정표"]],
  jun: [["jun", "준공계"], ["insp", "준공검사원"], ["detail", "준공내역서"]],
  bill: [["bill", "대금청구서"]],
};
const dg = { no: null, mode: null, org: null, term: null, kind: "fin", rate: 30, tons: 0, endDays: 0, picks: null, prev: true, from: "" };
function dgReset(r, sec) {
  if (dg.no !== String(r.no) || !dg.mode || (sec === "start") !== ["start", "restart"].includes(dg.mode)) {
    dg.no = String(r.no);
    dg.mode = sec === "start" ? (pausedOf(r) || roundOf(r).evs.some((e) => e.k === "stop") ? "restart" : "start") : (pipeOf(r) === "close" ? "bill" : "jun");
    dg.org = null; dg.term = null; dg.picks = null; dg.endDays = 0;
    dgPrefApply(r);
  }
  if (!dg.picks) dg.picks = new Set(DG_DOCS[dg.mode].map((d) => d[0]));
}
const dgOrgOf = (r) => DG_ORG_BY[dg.org] || DG_ORGS.find((o) => o.re.test(String(r.org || "").trim())) || DG_ORG_BY.pps;
const dgCoKey = () => "bt.co." + (state.viewUid || "");
/* 2026-12-23: 공고 기록 — 화면 행·내 공고 문서·공고 목록·개찰 결과에서 얻을 수 있는 값을 한 곳에 모은다.
   데이터에 없는 값은 빈칸으로 둔다(지어내지 않는다). 나라장터 계약정보(계약일·계약기간)는 아직 수집하지 않는다. */
function noticeRec(r) {
  const d = r.doc || {}, res = r.res || {}, nt = state.notices || {};
  const n = [...(nt.open || []), ...(nt.closed || [])].find((x) => x.no === r.no) || {};
  const pick = (...v) => { const x = v.find((y) => y != null && y !== ""); return x == null ? "" : x; };
  return {
    no: r.no, ord: pick(r.ord, n.ord), nm: pick(r.nm, d.noticeName, n.nm, res.nm), org: pick(r.org, d.noticeOrg, n.org),
    ind: pick(r.ind, n.ind, res.ind), reg: pick(r.reg, n.reg, res.rg), sgg: pick(r.sgg, n.sgg),
    est: Number(pick(r.est, n.est, r.bdgt)) || 0, method: pick(r.method, n.method),
    close: pick(r.close, d.noticeClose, n.close), openg: pick(r.openg, n.openg, res.d), url: pick(r.url, n.url),
    myAmt: Number(pick(r.amount, d.amount, res.amt)) || 0, win: Number(r.win) || 0,
  };
}
/** 회사 기본값 — 고객 정보·면허(관리자 입력)·전국 폐기물처리업소 자료에서 가져온다. 고객이 고친 값이 늘 먼저 */
function dgCoAuto() {
  const cu = state.customer || {};
  const hit = state.permits?.[normName(cu.company || "")] || null;
  const L = licOf(cu);
  return {
    name: cu.company || cu.history?.name || "", bizno: cu.bizNo ? fmtBizNo(cu.bizNo) : "",
    ceo: cu.ceo || cu.ceoName || "", addr: cu.addr || cu.address || (hit && hit[5]) || "",
    tel: cu.phone || (hit && hit[4]) || "", lic: L.no || "", licOffice: L.office || (hit && String(hit[3] || "").split("|")[0]) || "",
  };
}
function dgCo() {
  let c = {};
  try { c = JSON.parse(localStorage.getItem(dgCoKey()) || "{}") || {}; } catch (e) { c = {}; }
  const a = dgCoAuto();
  for (const k of Object.keys(a)) if (!c[k] && a[k]) c[k] = a[k];
  return c;
}
/* 고른 값 다시 쓰기 — 같은 공고(차수) → 같은 발주처 → 최근 순. 준공기한은 같은 공고에서만 다시 쓴다 */
const dgPrefKey = () => "bt.dgpref." + (state.viewUid || "");
function dgPrefRead() { try { return JSON.parse(localStorage.getItem(dgPrefKey()) || "{}") || {}; } catch (e) { return {}; } }
function dgPrefSave(r) {
  const p = dgPrefRead(), v = { org: dg.org, term: dg.term, endDays: dg.endDays, kind: dg.kind, rate: dg.rate, at: Date.now() };
  p.byNo = p.byNo || {}; p.byOrg = p.byOrg || {};
  p.byNo[String(r.no)] = v; if (r.org) p.byOrg[String(r.org)] = v; p.last = v;
  try { localStorage.setItem(dgPrefKey(), JSON.stringify(p)); } catch (e) { /* 저장 공간 없음 — 무시 */ }
}
function dgPrefApply(r) {
  const p = dgPrefRead(), byNo = p.byNo?.[String(r.no)], byOrg = r.org ? p.byOrg?.[String(r.org)] : null, v = byNo || byOrg || p.last;
  dg.from = byNo ? "이 공고" : byOrg ? "같은 발주처" : p.last ? "최근" : "";
  if (!v) return;
  if (byNo || byOrg) { dg.org = v.org || null; dg.term = v.term || null; }
  if (byNo) dg.endDays = Number(v.endDays) || 0;
  if (v.kind) { dg.kind = v.kind; dg.rate = Number(v.rate) || dg.rate; }
}
function hangulWon(n) {
  n = Math.round(Number(n) || 0);
  if (n <= 0) return "영";
  const d = ["", "일", "이", "삼", "사", "오", "육", "칠", "팔", "구"], u = ["", "십", "백", "천"], big = ["", "만", "억", "조"];
  let s = "", i = 0;
  while (n > 0) {
    const ch = n % 10000;
    if (ch) { let c = ""; for (let j = 0; j < 4; j++) { const x = Math.floor(ch / 10 ** j) % 10; if (x) c = d[x] + u[j] + c; } s = c + big[i] + s; }
    n = Math.floor(n / 10000); i++;
  }
  return s;
}
const wonKo = (n) => `금 ${hangulWon(n)}원정 (₩${nf.format(Math.round(n || 0))})`;
const ymdKo = (ts) => { if (!ts) return "____년 __월 __일"; const d = new Date(Number(ts)); return `${d.getFullYear()}년 ${d.getMonth() + 1}월 ${d.getDate()}일`; };
/** 문서에 들어갈 값 모으기 — 공고·진행 기록·공동도급 */
function dgCtx(r) {
  const all = trackEvents(trackOf(r.no));
  const { evs } = roundOf(r);
  const c = changesOf(r);
  const m = moneyOf(r);
  const org = dgOrgOf(r);
  const term = dg.term || org.term;
  const sum = (k) => all.filter((e) => e.k === k && Number(e.amt) > 0).reduce((a, e) => a + Number(e.amt), 0);
  const startAt = evAt(evs, ["start"]) || roundOf(r).nextAt || null;
  const endAt = c.endNow || (startAt && dg.endDays ? startAt + dg.endDays * 86400000 : null);
  const adv = sum("adv"), prog = sum("prog");
  const base = m.base;
  let claim = 0, advSettle = 0, progAmt = 0;
  if (dg.kind === "adv") claim = Math.round(base * dg.rate / 100);
  else if (dg.kind === "prog") { progAmt = Math.round(base * dg.rate / 100); advSettle = Math.round(adv * dg.rate / 100); claim = Math.max(0, progAmt - prog - advSettle); }
  else { advSettle = adv; claim = Math.max(0, base - prog - adv); }
  return {
    r, nr: noticeRec(r), org, term, co: dgCo(), recv: org.recv(r.org || "발주처"), share: shareOf(r), lead: r.doc?.joint?.lead || "",
    amtAll: c.amtNow || 0, base, supply: Math.round(base / 1.1), vat: base - Math.round(base / 1.1),
    contractAt: evAt(all, ["contract"]) || pipeDates(r).won, startAt, endAt, endOrig: c.endOrig, extDays: c.days,
    stopAt: evAt(evs, ["stop"], true), restartAt: evAt(evs, ["restart"], true) || Date.now(),
    junAt: evAt(evs, ["junjong"], true) || Date.now(), today: Date.now(), tons: dg.tons, adv, prog, advSettle, progAmt, claim,
    kindLabel: { adv: "선금", prog: "기성금", fin: "준공금" }[dg.kind],
  };
}
/* ── A4 한 장 ── */
function dgSign(x, label) {
  const co = x.co;
  return `<div class="dp-sign"><p class="dp-date">${ymdKo(x.today)}</p>
    <table class="dp-co"><tr><th>상 호</th><td>${esc(co.name || "")}</td></tr><tr><th>사업자번호</th><td>${esc(co.bizno || "")}</td></tr>
    <tr><th>주 소</th><td>${esc(co.addr || "")}</td></tr>${co.tel ? `<tr><th>전 화</th><td>${esc(co.tel)}</td></tr>` : ""}${co.lic ? `<tr><th>허가번호</th><td>${esc(co.lic)}${co.licOffice ? ` (${esc(co.licOffice)})` : ""}</td></tr>` : ""}<tr><th>대 표 자</th><td>${esc(co.ceo || "")} <span class="dp-seal">${co.seal ? `<img src="${esc(co.seal)}" alt="인감">` : "(인)"}</span></td></tr></table>
    ${label ? `<p class="dp-to">${esc(label)}</p>` : ""}</div>`;
}
function dgRows(rows) { return `<table class="dp-t">${rows.filter(Boolean).map(([k, v]) => `<tr><th>${k}</th><td>${v}</td></tr>`).join("")}</table>`; }
function dgPage(title, body) { return `<section class="dp"><h1>${title}</h1>${body}</section>`; }
function dgBaseRows(x) {
  return [
    ["용 역 명", esc(x.nr.nm || "")], ["공고번호", esc(x.nr.no || "") + (x.nr.ord ? `-${esc(x.nr.ord)}` : "")],
    x.nr.org ? ["발주기관", esc(x.nr.org)] : null, x.nr.method ? ["계약방법", esc(x.nr.method)] : null,
    ["계약금액", `${wonKo(x.base)}<br><small>공급가액 ${nf.format(x.supply)}원 · 부가세 ${nf.format(x.vat)}원${x.share < 1 ? ` · 공동도급 내 지분 ${Math.round(x.share * 100)}% (대표사 ${esc(x.lead)})` : ""}</small>`],
    ["계약일자", ymdKo(x.contractAt)],
  ];
}
function dgSchedule(x, from, to, title) {
  const steps = ["착수 · 현장 확인", "폐기물 수집 · 운반", "중간처리 · 재활용", `${x.term} 정리 · 검사`];
  const span = from && to && to > from ? (to - from) / steps.length : 0;
  return dgPage(title, `${dgRows([["용 역 명", esc(x.r.nm || "")], ["기 간", `${ymdKo(from)} ~ ${to ? ymdKo(to) : "(준공기한 고르기)"}`]])}
    <table class="dp-t dp-sc"><tr><th>순서</th><th>내용</th><th>기간(예정)</th></tr>
    ${steps.map((s, i) => `<tr><td>${i + 1}</td><td>${s}</td><td>${span ? `${fmtYMD(from + span * i)} ~ ${fmtYMD(from + span * (i + 1))}` : "—"}</td></tr>`).join("")}</table>
    <p class="dp-n">※ 기간은 계약기간을 고르게 나눈 예정치입니다. 실제 일정에 맞게 고쳐 제출하세요.</p>`);
}
function dgDoc(k, x) {
  const T = x.term;
  if (k === "start") return dgPage("착 수 계", dgRows([...dgBaseRows(x), ["착수일자", ymdKo(x.startAt || x.today)], ["준공기한", x.endAt ? ymdKo(x.endAt) : "—"]])
    + `<p class="dp-p">위 용역을 계약 내용에 따라 착수하였기에 착수계를 제출합니다.</p>${dgSign(x, x.recv)}`);
  if (k === "sched") return dgSchedule(x, x.startAt || x.today, x.endAt, "착 수 일 정 표");
  if (k === "restart") {
    const days = x.stopAt ? Math.max(0, Math.round((x.restartAt - x.stopAt) / 86400000)) : 0;
    return dgPage("재 착 수 계", dgRows([...dgBaseRows(x), ["정지일자", ymdKo(x.stopAt)], ["재착수일자", ymdKo(x.restartAt)], ["정지기간", days ? days + "일" : "—"],
      ["준공기한", x.endAt ? ymdKo(x.endAt) + (x.extDays ? ` (공기연장 +${x.extDays}일)` : "") : "—"]])
      + `<p class="dp-p">위 용역의 정지 사유가 해소되어 재착수하였기에 재착수계를 제출합니다.</p>${dgSign(x, x.recv)}`);
  }
  if (k === "sched2") return dgSchedule(x, x.restartAt, x.endAt, "변 경 일 정 표");
  if (k === "jun") return dgPage(`${T.split("").join(" ")} 계`, dgRows([...dgBaseRows(x), ["착수일자", ymdKo(x.startAt)], [`${T}일자`, ymdKo(x.junAt)], ["폐기물 처리량", x.tons ? `${x.tons}톤` : "—"]])
    + `<p class="dp-p">위 용역을 ${T}하였기에 ${T}계를 제출합니다.</p>${dgSign(x, x.recv)}`);
  if (k === "insp") return dgPage(`${T} 검 사 원`, dgRows([...dgBaseRows(x), [`${T}일자`, ymdKo(x.junAt)], ["처리량", x.tons ? `${x.tons}톤` : "—"]])
    + `<p class="dp-p">위 용역을 ${T}하였으므로 ${T}검사를 받고자 검사원을 제출합니다.</p>${dgSign(x, x.recv)}`);
  if (k === "detail") return dgPage(`${T} 내 역 서`, `<table class="dp-t dp-sc"><tr><th>구분</th><th>금액(원)</th><th>비고</th></tr>
    <tr><td>최초 계약금액</td><td>${nf.format(Math.round(x.amtAll * x.share))}</td><td>${x.share < 1 ? `내 지분 ${Math.round(x.share * 100)}%` : ""}</td></tr>
    <tr><td>${T}(정산)금액</td><td>${nf.format(x.base)}</td><td>${x.base !== Math.round(x.amtAll * x.share) ? "설계변경 반영" : ""}</td></tr>
    <tr><td>선금 수령액</td><td>${nf.format(x.adv)}</td><td></td></tr><tr><td>기성 수령액</td><td>${nf.format(x.prog)}</td><td></td></tr>
    <tr><td>잔여 청구 예정액</td><td>${nf.format(Math.max(0, x.base - x.adv - x.prog))}</td><td></td></tr></table>
    ${dgRows([["폐기물 총 반출량", x.tons ? `${x.tons}톤 (${x.tons >= 5 ? "5톤 이상" : "5톤 미만"})` : "—"]])}${dgSign(x, "")}`);
  if (k === "bill") {
    const co = x.co;
    return dgPage(`대 금 청 구 서 <small>(${x.kindLabel})</small>`, dgRows([
      ["계 약 명", esc(x.r.nm || "")], ["계약금액", `${nf.format(x.base)}원`], ["준공금액", x.kindLabel === "준공금" ? `${nf.format(x.base)}원` : "—"],
      ["선금지급금액", `${nf.format(x.adv)}원`], ["선금정산금액", `${nf.format(x.advSettle)}원`], ["기성 수령액", `${nf.format(x.prog)}원`],
      x.kindLabel === "기성금" ? ["기성금액(누계)", `${nf.format(x.progAmt)}원 (${dg.rate}%)`] : null,
      ["청구금액", `<b>${wonKo(x.claim)}</b><br><small>공급가액 ${nf.format(Math.round(x.claim / 1.1))}원 · 부가세 ${nf.format(x.claim - Math.round(x.claim / 1.1))}원</small>`],
      ["검 사 일", x.kindLabel === "선금" ? "—" : ymdKo(x.junAt)], ["은 행 명", esc(co.bank || "")], ["계좌번호", esc(co.acct || "")], ["예 금 주", esc(co.holder || "")],
    ]) + `<p class="dp-p">위 금액을 청구하오니 지급하여 주시기 바랍니다.</p>${dgSign(x, x.recv)}`);
  }
  return "";
}
/* ── 팝업 안 작성 화면 ── */
function docGenHTML(r, sec) {
  dgReset(r, sec);
  const x = dgCtx(r);
  const org = x.org;
  const autoOrg = DG_ORGS.find((o) => o.re.test(String(r.org || "").trim()));
  const modes = sec === "start" ? [["start", "착수"], ["restart", "재착수"]] : [["jun", "준공"], ["bill", "청구"]];
  const chip = (attr, v, on, label) => `<button type="button" class="dg-c${on ? " on" : ""}" ${attr}="${v}">${label}</button>`;
  const big = x.tons >= 5;
  const waste = big ? ["올바로 인계서", "처리실적보고서(신고 완료 확인)", "계량증명서", "건설폐기물 처리확인서"] : ["계량증명서", "수집운반 처리확인서"];
  const co = x.co;
  const coIn = (k, label, ph) => `<label><span>${label}</span><input type="text" class="cu-in" data-dg-co="${k}" value="${esc(co[k] || "")}" placeholder="${ph}"></label>`;
  /* 자동으로 채운 값 · 직접 넣을 값 */
  const autoK = [["용역명", x.nr.nm], ["공고번호", x.nr.no], ["발주기관", x.nr.org], ["계약방법", x.nr.method], ["계약금액", x.base],
    ["상호", co.name], ["사업자번호", co.bizno], ["허가번호", co.lic], ["주소", co.addr], ["전화", co.tel], ["작성일", "오늘"]].filter(([, v]) => v).map(([k]) => k);
  const need = [];
  if (!x.contractAt) need.push("계약일 (단계창에서 '착수계 →'를 누른 날로 들어감)");
  if (["start", "restart"].includes(dg.mode) && !x.endAt) need.push("준공기한 (아래에서 착수 +일수 고르기)");
  if (!x.base) need.push("계약금액 (내 투찰가가 없음)");
  if (!co.ceo) need.push("대표자"); if (!co.addr) need.push("주소");
  if (dg.mode === "bill" && !(co.bank && co.acct)) need.push("은행·계좌");
  if (["jun", "bill"].includes(dg.mode) && !x.tons) need.push("폐기물 반출량");
  const prefNote = dg.from ? `<small class="dg-from">고른 값은 ${esc(dg.from)} 서류에서 가져옴</small>` : "";
  return `<div class="dg">
    <div class="dg-fill"><p><b>자동으로 채움</b> ${esc(autoK.join(" · "))}</p>
      ${need.length ? `<p class="dg-need"><b>직접 넣을 것</b> ${esc(need.join(" · "))}</p>` : `<p class="dg-need ok"><b>직접 넣을 것</b> 없음 — 날짜만 확인하세요</p>`}${prefNote}</div>
    <div class="dg-row"><span class="dg-k">업무</span>${modes.map(([v, l]) => chip("data-dg-mode", v, dg.mode === v, l)).join("")}</div>
    ${dg.mode === "bill" ? `<div class="dg-row"><span class="dg-k">청구</span>${[["adv", "선금"], ["prog", "기성금"], ["fin", "준공금"]].map(([v, l]) => chip("data-dg-kind", v, dg.kind === v, l)).join("")}</div>
      ${dg.kind !== "fin" ? `<div class="dg-row"><span class="dg-k">${dg.kind === "adv" ? "선금률" : "기성률"}</span>${(dg.kind === "adv" ? [10, 20, 30, 50, 70] : [20, 40, 50, 60, 80]).map((p) => chip("data-dg-rate", p, dg.rate === p, p + "%")).join("")}</div>` : ""}
      <p class="dg-sum">금회 청구 <b>${nf.format(x.claim)}원</b> <small>${dg.kind === "fin" ? `= 준공금액 ${nf.format(x.base)} − 기성 수령 ${nf.format(x.prog)} − 선금 정산 ${nf.format(x.advSettle)}` : dg.kind === "prog" ? `= 기성금액 ${nf.format(x.progAmt)} − 기성 수령 ${nf.format(x.prog)} − 선금 정산 ${nf.format(x.advSettle)}` : `= 계약금액 × ${dg.rate}%`}</small><br><span>${esc(wonKo(x.claim))}</span></p>` : ""}
    <div class="dg-row wrap"><span class="dg-k">발주처</span><select class="cu-in dg-sel" data-dg-org>${DG_ORGS.map((o) => `<option value="${o.k}"${o.k === org.k ? " selected" : ""}>${esc(o.label)}${autoOrg && autoOrg.k === o.k ? " (자동)" : ""}</option>`).join("")}</select>
      ${["jun", "bill"].includes(dg.mode) ? ["준공", "완료"].map((t) => chip("data-dg-term", t, x.term === t, t)).join("") : ""}</div>
    ${["start", "restart"].includes(dg.mode) && !changesOf(r).endNow ? `<div class="dg-row"><span class="dg-k">준공기한</span>${[30, 60, 90, 180].map((d) => chip("data-dg-end", d, dg.endDays === d, `착수 +${d}일`)).join("")}</div>` : ""}
    ${["jun", "bill"].includes(dg.mode) ? `<div class="dg-row"><span class="dg-k">반출량</span><button type="button" class="dg-c" data-dg-tons="-1">−</button><b class="dg-tons">${x.tons}톤</b><button type="button" class="dg-c" data-dg-tons="1">＋</button>${[1, 5, 10, 30, 100].map((t) => chip("data-dg-tset", t, x.tons === t, t + "톤")).join("")}</div>` : ""}
    <div class="dg-row wrap"><span class="dg-k">서류</span>${DG_DOCS[dg.mode].map(([k, l]) => `<label class="dg-ck"><input type="checkbox" data-dg-pick="${k}"${dg.picks.has(k) ? " checked" : ""}> ${esc(l.replace("준공", x.term))}</label>`).join("")}</div>
    <div class="dg-act"><button type="button" class="cu-btn primary" data-dg-print>인쇄 · PDF 저장</button><button type="button" class="cu-btn ghost sm" data-dg-prev>${dg.prev ? "미리보기 접기" : "미리보기"}</button></div>
    <div class="dg-info">
      <p><b>제출 경로</b> ${esc(dg.mode === "bill" ? org.bill : org.jun)}${org.chk ? ` <em class="dg-chk">확인 필요</em>` : ""}</p>
      <p><b>수신</b> ${esc(x.recv)}${org.k !== "local" ? ` <em class="dg-chk">확인 필요</em>` : ""}</p>
      ${["jun", "bill"].includes(dg.mode) ? `<div class="dg-list"><b>첨부 체크</b>
        ${[...org.att, ...waste].map((a) => `<label class="dg-ck"><input type="checkbox"> ${esc(a)}</label>`).join("")}
        ${org.attChk ? `<span class="dg-ck">${esc(org.attChk)} <em class="dg-chk">확인 필요</em></span>` : ""}
        <small>폐기물 ${big ? "5톤 이상 — 올바로 인계서·실적보고서 필수" : "5톤 미만 — 계량증명서·처리확인서"}</small></div>` : ""}
      ${org.notes.map((n, i) => `<p class="dg-note">※ ${esc(n)}${(org.chkNotes || []).includes(i) || org.chk ? ` <em class="dg-chk">확인 필요</em>` : ""}</p>`).join("")}
      <p class="dg-note">※ 시안입니다. 기관 공식 서식과 공고·과업지시서로 제출 전에 확인하세요.</p>
    </div>
    <details class="dg-co"${co.name && co.ceo ? "" : " open"}><summary>회사·계좌 정보 <small>고객 정보·면허에서 자동으로 채움 · 고치면 모든 서류에 들어갑니다</small></summary>
      <div class="bp-plan">${coIn("name", "상호", "")}${coIn("bizno", "사업자번호", "000-00-00000")}${coIn("ceo", "대표자", "")}${coIn("addr", "주소", "")}${coIn("tel", "전화", "")}${coIn("lic", "허가번호", "")}
        ${coIn("bank", "은행", "")}${coIn("acct", "계좌번호", "")}${coIn("holder", "예금주", "")}
        <label><span>인감 이미지</span><input type="file" accept="image/*" data-dg-seal></label></div>
      ${co.seal ? `<p class="dg-note">인감 저장됨 <button type="button" class="mlink" data-dg-seal-del>지우기</button></p>` : ""}
    </details>
    ${dg.prev ? `<div class="dg-prev">${[...dg.picks].map((k) => dgDoc(k, x)).join("")}</div>` : ""}
  </div>`;
}
function dgRepaint(r) {
  const box = $("#bid-pop [data-pop-sec-box]");
  if (box) box.innerHTML = popSecHTML(r, bpop.sec);
}
function dgPrint(r) {
  const x = dgCtx(r);
  const pages = [...dg.picks].map((k) => dgDoc(k, x)).join("");
  if (!pages) { toast("출력할 서류를 골라 주세요.", true); return; }
  let p = $("#dg-print");
  if (!p) { p = document.createElement("div"); p.id = "dg-print"; document.body.appendChild(p); }
  p.innerHTML = pages;
  document.body.classList.add("dg-printing");
  const done = () => { document.body.classList.remove("dg-printing"); p.innerHTML = ""; window.removeEventListener("afterprint", done); };
  window.addEventListener("afterprint", done);
  setTimeout(() => window.print(), 50);
}
/** 팝업 클릭 — 처리했으면 true */
function dgClick(e, r) {
  const t = e.target;
  const set = (fn) => { fn(); dgPrefSave(r); dgRepaint(r); return true; };
  const m = t.closest("[data-dg-mode]");
  if (m) return set(() => { dg.mode = m.dataset.dgMode; dg.picks = new Set(DG_DOCS[dg.mode].map((d) => d[0])); });
  const kd = t.closest("[data-dg-kind]");
  if (kd) return set(() => { dg.kind = kd.dataset.dgKind; dg.rate = dg.kind === "adv" ? 30 : 50; });
  const rt = t.closest("[data-dg-rate]");
  if (rt) return set(() => { dg.rate = Number(rt.dataset.dgRate); });
  const tm = t.closest("[data-dg-term]");
  if (tm) return set(() => { dg.term = tm.dataset.dgTerm; });
  const en = t.closest("[data-dg-end]");
  if (en) return set(() => { dg.endDays = Number(en.dataset.dgEnd); });
  const tn = t.closest("[data-dg-tons]");
  if (tn) return set(() => { dg.tons = Math.max(0, dg.tons + Number(tn.dataset.dgTons)); });
  const ts = t.closest("[data-dg-tset]");
  if (ts) return set(() => { dg.tons = Number(ts.dataset.dgTset); });
  if (t.closest("[data-dg-prev]")) return set(() => { dg.prev = !dg.prev; });
  if (t.closest("[data-dg-print]")) { dgPrint(r); return true; }
  if (t.closest("[data-dg-seal-del]")) return set(() => { const c = dgCo(); delete c.seal; localStorage.setItem(dgCoKey(), JSON.stringify(c)); });
  return false;
}
/** 팝업 값 바꿈(고르기·체크·회사 정보) — 처리했으면 true */
function dgChange(e, r) {
  const t = e.target;
  if (t.matches("[data-dg-org]")) { dg.org = t.value; dg.term = null; dgPrefSave(r); dgRepaint(r); return true; }
  if (t.matches("[data-dg-pick]")) { const k = t.dataset.dgPick; if (t.checked) dg.picks.add(k); else dg.picks.delete(k); dgRepaint(r); return true; }
  if (t.matches("[data-dg-co]")) {
    const c = dgCo(); c[t.dataset.dgCo] = t.value.trim().slice(0, 80);
    try { localStorage.setItem(dgCoKey(), JSON.stringify(c)); } catch (er) { toast("저장하지 못했습니다.", true); }
    dgRepaint(r); return true;
  }
  if (t.matches("[data-dg-seal]") && t.files && t.files[0]) {
    const f = t.files[0];
    if (f.size > 400000) { toast("인감 이미지는 400KB 이하로 올려 주세요.", true); return true; }
    const rd = new FileReader();
    rd.onload = () => { const c = dgCo(); c.seal = String(rd.result); try { localStorage.setItem(dgCoKey(), JSON.stringify(c)); } catch (er) { toast("저장하지 못했습니다.", true); } dgRepaint(r); };
    rd.readAsDataURL(f);
    return true;
  }
  return false;
}

function bidPopHTML(r) {
  const d = r.doc || {};
  const cur = pipeOf(r);
  const st = stageOf(r);
  const S = st ? STAGE_BY[st] : null;
  const myAmt = r.amount || d.amount || r.res?.amt || 0;
  const base = r.est ?? r.bdgt ?? null;
  const opened = String(r.res?.d || r.openg || r.close || "").slice(0, 16).replace(/-/g, ".");
  const evs = trackEvents(trackOf(r.no));
  const ymd = fmtYMD(Date.now());
  const lv = vipLevel();
  const nrec = noticeRec(r);
  const info = [
    ["공고번호", esc(r.no) + (nrec.ord ? `-${esc(nrec.ord)}` : "")],
    ["개찰일", esc(opened || "—")],
    ["추정가격", nrec.est ? esc(fmtWon(nrec.est)) : base != null ? esc(fmtWon(base)) : "—"],
    ["내 투찰가", myAmt ? `<b>${nf.format(myAmt)}원</b>` : "—"],
    ["발주처", esc(nrec.org || "—"), "wide"],
    r.win ? ["낙찰가", esc(fmtWon(r.win))] : null,
    nrec.ind ? ["업종", esc(nrec.ind)] : null,
    nrec.method ? ["계약방법", esc(nrec.method)] : null,
    nrec.reg ? ["지역", esc(nrec.reg + (nrec.sgg ? " " + nrec.sgg : ""))] : null,
    nrec.close ? ["입찰 마감", esc(String(nrec.close).slice(0, 16).replace(/-/g, "."))] : null,
  ].filter(Boolean);
  const demoSw = state.demo ? `<div class="bp-demo"><span>데모 보기</span>
      <button type="button" class="${lv < 2 ? "on" : ""}" data-pop-vip="1">VIP 1</button>
      <button type="button" class="${lv >= 2 ? "on" : ""}" data-pop-vip="2">VIP 2</button></div>` : "";
  return `<div class="bp-b" role="document">
    <div class="bp-pipe">${pipeStripHTML(r, "pop")}</div>
    <header class="bp-h">
      <div class="bp-hl">
        <div class="bp-chips">${cur ? `<span class="mst ${pipeTone(r)}">${esc(cur === "second" ? "차순위 · 승계 대기" : pipeLabelOf(r))}</span>` : ""}${jointTagHTML(r)}${bondBadgeHTML(r)}
          <span class="vip v${lv}">VIP ${lv}</span>${demoSw}</div>
        <h2 id="bp-t">${esc(r.nm || r.no)}</h2>
        ${(() => { const a = attOf(r); return a ? `<p class="bp-att a-${a.tone}"><span class="att a-${a.tone}"></span>${esc(a.txt)}</p>` : ""; })()}
      </div>
      <button type="button" class="bp-x" data-pop-close aria-label="닫기">×</button>
    </header>
    <div class="bp-sum">
      ${st === "won" && gaugeHTML(r, "pop") ? gaugeHTML(r, "pop") : `<div><span>내 투찰가</span><b>${myAmt ? nf.format(myAmt) + "원" : "—"}</b></div>`}
      <div><span>다음 할 일</span><b>${cur ? esc(cur === "doing" && pausedOf(r) ? "정지 중 · 재착수 기다리는 중" : PIPE_BY[cur].todo) : "—"}</b></div>
    </div>
    ${changeSumHTML(r)}
    ${succBoxHTML(r)}
    ${stepBoxHTML(r)}
    <p class="bp-hint">위 단계에서 <b>적격심사 · 착수계 · 준공·청구</b>를 누르면 여기 아래로 펼쳐집니다.</p>
    <div data-pop-sec-box>${popSecHTML(r, bpop.sec)}</div>
    ${st === "won" ? bondSecHTML(r) + jointSecHTML(r) : ""}
    <details class="bp-more">
      <summary>공고 자세히 보기</summary>
      <dl class="bp-info">${info.map(([k, v, w]) => `<div${w ? ` class="${w}"` : ""}><dt>${k}</dt><dd>${v}</dd></div>`).join("")}</dl>
      ${nrec.url ? `<a class="mlink" href="${esc(nrec.url)}" target="_blank" rel="noopener">나라장터에서 공고 보기</a>` : ""}
    </details>
    ${contactHTML(d)}
    <section class="bp-sec s-amber" id="bp-plan">
      <h3>일정 · 메모</h3>
      <div class="bp-plan">
        <label><span>다음 일정</span><input type="date" data-pop-next-at value="${esc(d.nextAt || "")}"></label>
        <label class="grow"><span>무슨 일</span><input type="text" class="cu-in" data-pop-next-note maxlength="60" placeholder="예: 적격심사 서류 제출" value="${esc(d.nextNote || "")}"></label>
      </div>
      <label class="bp-memo"><span>메모</span><textarea data-pop-memo maxlength="1000" rows="3" placeholder="이 공고에 남길 메모">${esc(d.memo || "")}</textarea></label>
      <button type="button" class="cu-btn sm" data-pop-save>일정·메모 저장</button>
      ${st === "won" ? `<div class="bp-track">
        <h4>진행 기록 <small>낙찰 뒤 일어난 일을 날짜와 함께 누르면 위 단계 줄이 따라 움직입니다</small></h4>
        ${evs.length ? "" : `<p class="mng-empty">아직 기록이 없습니다.</p>`}
        <label class="mtr-date"><span>날짜</span><input type="date" data-pop-date value="${ymd}"></label>
        <div class="mng-chips">${TRACK_EV.filter((e) => !["quit", "cancel", "chg", "ext", "adv", "prog"].includes(e.key)).map((e) => `<button type="button" class="mss" data-pop-add="${e.key}">${esc(e.label)}</button>`).join("")}</div>
        ${evs.length ? `<div class="mtr-edits">${evs.map((e, i) => `<label class="mtr-er"><b>${esc(TRACK_EV_BY[e.k]?.short || e.k)}</b><input type="date" data-pop-edit-date="${i}" value="${fmtYMD(e.at)}" aria-label="${esc(TRACK_EV_BY[e.k]?.label || e.k)} 날짜"></label>`).join("")}</div>` : ""}
      </div>` : ""}
    </section>
    <footer class="bp-f">
      <span class="bp-f-n">다 끝난 공고는 위 단계 줄의 <b>완료</b>를 누르면 지난 공고로 보낼 수 있습니다.</span>
      <button type="button" class="cu-btn ghost" data-pop-close>닫기</button>
    </footer>
  </div>`;
}

function openBidPop(r) {
  let el = $("#bid-pop");
  if (!el) {
    el = document.createElement("div");
    el.id = "bid-pop"; el.className = "cu-modal bpop";
    el.setAttribute("role", "dialog"); el.setAttribute("aria-modal", "true"); el.setAttribute("aria-labelledby", "bp-t");
    document.body.appendChild(el);
    el.addEventListener("click", onPopEvent);
    el.addEventListener("change", onPopChange);
    document.addEventListener("keydown", (e) => {
      if (e.key !== "Escape" || !bpop.no) return;
      const cf = $("#bid-pop .bp-confirm");
      if (cf) cf.remove(); else closeBidPop();
    });
  }
  if (bpop.no !== String(r.no)) { bpop.sec = null; bpop.ctNew = false; }
  bpop.no = String(r.no);
  paintBidPop();
  el.hidden = false;
  el.scrollTop = 0;
  document.body.style.overflow = "hidden";
  markSeen(r.no);
  maybeCelebrate(r);
}

/* 낙찰 축하 — 낙찰일(한국 시간) 당일과 다음 날에는 공고를 열 때마다 금색 가루가 터진다.
   밤늦게 낙찰된 건도 다음 날 아침에 볼 수 있게 이틀. 그 뒤로는 안 뜬다. */
const kstDay = (ts) => Math.floor((ts + 9 * 3600000) / 86400000);
function cheerOn(r) {
  if (r.doc?.archived || pipeOf(r) === "done") return false;
  const w = pipeDates(r).won;
  if (!w) return false;
  const gap = kstDay(Date.now()) - kstDay(w);
  return gap === 0 || gap === 1;
}
function maybeCelebrate(r) {
  if (!cheerOn(r)) return;
  const el = $("#bid-pop");
  const msg = document.createElement("div");
  msg.className = "bp-cheer";
  msg.innerHTML = `<b>낙찰 축하해요!</b><span>${esc(r.nm || "")}</span>`;
  el.appendChild(msg);
  setTimeout(() => msg.classList.add("out"), 2600);
  setTimeout(() => msg.remove(), 3300);
  if (window.matchMedia && matchMedia("(prefers-reduced-motion: reduce)").matches) return;
  const cv = document.createElement("canvas");
  cv.className = "bp-confetti";
  document.body.appendChild(cv);
  const dpr = Math.min(2, window.devicePixelRatio || 1);
  const W = innerWidth, H = innerHeight;
  cv.width = W * dpr; cv.height = H * dpr;
  const ctx = cv.getContext("2d");
  ctx.scale(dpr, dpr);
  const golds = ["#ffd54a", "#ffcf33", "#f5b800", "#fff1a8", "#e6a400", "#ffe27a"];
  const ps = [];
  const burst = (x, y, n) => {
    for (let i = 0; i < n; i++) {
      const a = Math.random() * Math.PI * 2, v = 4 + Math.random() * 8;
      ps.push({ x, y, vx: Math.cos(a) * v, vy: Math.sin(a) * v - 4, s: 3 + Math.random() * 5, r: Math.random() * 6,
        vr: (Math.random() - .5) * .4, c: golds[(Math.random() * golds.length) | 0], life: 0, max: 90 + Math.random() * 50, star: Math.random() < .3 });
    }
  };
  burst(W * 0.3, H * 0.35, 70); burst(W * 0.7, H * 0.3, 70);
  setTimeout(() => burst(W * 0.5, H * 0.25, 90), 250);
  let t0 = null;
  const tick = (t) => {
    if (!t0) t0 = t;
    ctx.clearRect(0, 0, W, H);
    for (const p of ps) {
      p.life++; p.vy += 0.18; p.vx *= 0.985; p.x += p.vx; p.y += p.vy; p.r += p.vr;
      const al = Math.max(0, 1 - p.life / p.max);
      if (!al) continue;
      ctx.save(); ctx.globalAlpha = al; ctx.translate(p.x, p.y); ctx.rotate(p.r); ctx.fillStyle = p.c;
      if (p.star) { ctx.beginPath(); for (let k = 0; k < 4; k++) { ctx.rotate(Math.PI / 2); ctx.lineTo(0, p.s * 1.4); ctx.lineTo(p.s * .35, p.s * .35); } ctx.fill(); }
      else ctx.fillRect(-p.s / 2, -p.s / 4, p.s, p.s / 2);
      ctx.restore();
    }
    if (t - t0 < 3200) requestAnimationFrame(tick); else cv.remove();
  };
  requestAnimationFrame(tick);
}

function paintBidPop() {
  const el = $("#bid-pop");
  const r = bpop.no && rowOf(bpop.no);
  if (!el || !r) return;
  const keep = el.scrollTop;
  el.innerHTML = bidPopHTML(r);
  el.scrollTop = keep;
  markPopSec();
  scrollPipes(el);
}

function markPopSec() {
  $$("#bid-pop [data-pop-sec]").forEach((b) => {
    const on = b.dataset.popSec === bpop.sec;
    b.classList.toggle("sel", on);
    b.setAttribute("aria-expanded", String(on));
  });
}

function closeBidPop() {
  const el = $("#bid-pop");
  if (!el) return;
  el.hidden = true; el.innerHTML = "";
  bpop.no = null; bpop.sec = null; bpop.ctNew = false;
  document.body.style.overflow = "";
}

/* 진행 단계 줄이 길면 지금 단계가 가운데 오게 */
function scrollPipes(root) {
  $$(".pipe", root || document).forEach((p) => {
    const on = p.querySelector(".ps.on");
    if (!on || p.scrollWidth <= p.clientWidth) return;
    const left = on.getBoundingClientRect().left - p.getBoundingClientRect().left + p.scrollLeft;
    p.scrollLeft = Math.max(0, left - (p.clientWidth - on.offsetWidth) / 2);
  });
}

async function popSave(patch, msg) {
  const r = rowOf(bpop.no);
  if (!r) return false;
  try {
    await patchBid(r, patch);
    if (msg) toast(msg);
    return true;
  } catch (err) {
    console.error(err);
    toast(RULE_HINT, true);
    return false;
  }
}

async function popTrack(evs, msg) {
  const r = rowOf(bpop.no);
  if (!r) return;
  try { await saveTrack(r, evs); toast(msg); }
  catch (err) { console.error(err); toast("저장하지 못했습니다 — Firebase 콘솔에 firestore.rules(track 규칙)를 게시해야 합니다.", true); }
  await renderApp({ keepScroll: true });
  paintBidPop();
}

async function onPopChange(e) {
  if (e.target.closest("[data-dg-org], [data-dg-pick], [data-dg-co], [data-dg-seal]")) { const r0 = bpop.no && rowOf(bpop.no); if (r0) dgChange(e, r0); return; }
  const jt = e.target.closest("[data-jt-on]");
  if (jt) { const f = $("#bid-pop .bp-jt-f"); if (f) f.hidden = !jt.checked; return; }
  const ed = e.target.closest("[data-pop-edit-date]");
  if (!ed || !ed.value || !bpop.no) return;
  const r = rowOf(bpop.no);
  if (!r) return;
  const evs = trackEvents(trackOf(r.no)).slice();
  const i = Number(ed.dataset.popEditDate);
  if (!evs[i]) return;
  evs[i] = { ...evs[i], at: new Date(ed.value + "T12:00:00").getTime() };
  await popTrack(evs, "날짜를 고쳤습니다 — " + (TRACK_EV_BY[evs[i].k]?.label || evs[i].k));
}

async function onPopEvent(e) {
  const el = $("#bid-pop");
  if (e.target === el || e.target.closest("[data-pop-close]")) { closeBidPop(); return; }
  const r = bpop.no && rowOf(bpop.no);
  if (!r) return;

  if (e.target.closest(".dg") && dgClick(e, r)) return;
  const sec = e.target.closest("[data-pop-sec]");
  if (sec) {
    bpop.sec = bpop.sec === sec.dataset.popSec ? null : sec.dataset.popSec;
    const box = el.querySelector("[data-pop-sec-box]");
    if (box) box.innerHTML = popSecHTML(r, bpop.sec);
    markPopSec();
    if (bpop.sec) box?.firstElementChild?.scrollIntoView({ block: "start", behavior: "smooth" });
    return;
  }

  /* 데모 전용 — VIP 1/2 화면 바꿔 보기 (브라우저 저장소의 샘플 고객만 바뀜) */
  const vip = e.target.closest("[data-pop-vip]");
  if (vip && state.demo) {
    const on = vip.dataset.popVip === "2";
    state.customer = { ...state.customer, paidDoc: on, paidManage: on ? state.customer.paidManage : false };
    try { await state.store.updateCustomer(state.viewUid, { paidDoc: on, paidManage: state.customer.paidManage }); } catch (er) { /* 데모 */ }
    await renderApp({ keepScroll: true });
    paintBidPop();
    toast(on ? "데모를 VIP 2 화면으로 바꿨습니다." : "데모를 VIP 1 화면으로 바꿨습니다.");
    return;
  }

  if (e.target.closest("[data-pop-save]")) {
    const nextAt = el.querySelector("[data-pop-next-at]")?.value || "";
    const nextNote = (el.querySelector("[data-pop-next-note]")?.value || "").trim().slice(0, 60);
    const memo = (el.querySelector("[data-pop-memo]")?.value || "").slice(0, 1000);
    await popSave({ nextAt, nextNote, memo }, "일정·메모를 저장했습니다.");
    return;
  }

  /* 담당자 */
  if (e.target.closest("[data-ct-new]")) { bpop.ctNew = true; paintBidPop(); el.querySelector("[data-ct-name]")?.focus(); return; }
  if (e.target.closest("[data-ct-cancel]")) { bpop.ctNew = false; paintBidPop(); return; }
  if (e.target.closest("[data-ct-save]")) {
    const v = (sel, n) => (el.querySelector(sel)?.value || "").trim().slice(0, n);
    const next = { name: v("[data-ct-name]", 30), title: v("[data-ct-title]", 30), phone: v("[data-ct-phone]", 20).replace(/[^\d\-+() ]/g, "") };
    if (!next.name && !next.phone) { toast("이름이나 전화번호를 적어 주세요.", true); return; }
    const d0 = r.doc || {};
    const cur = d0.contact && (d0.contact.name || d0.contact.phone) ? d0.contact : null;
    const now = Date.now();
    const patch = {};
    if (bpop.ctNew && cur) {
      patch.contactHist = [...(Array.isArray(d0.contactHist) ? d0.contactHist : []), { ...cur, until: now }].slice(-20);
      patch.contact = { ...next, since: now };
    } else {
      patch.contact = { ...next, since: cur?.since || now };
    }
    const ok = await popSave(patch, bpop.ctNew && cur ? "담당자를 바꿨습니다 — 전 담당자는 이전 담당자에 남습니다." : "담당자를 저장했습니다.");
    if (ok) { bpop.ctNew = false; paintBidPop(); }
    return;
  }

  const add = e.target.closest("[data-pop-add]");
  if (add) {
    const di = el.querySelector("[data-pop-date]");
    const at = di && di.value ? new Date(di.value + "T12:00:00").getTime() : Date.now();
    const evs = trackEvents(trackOf(r.no));
    await popTrack(evs.concat([{ k: add.dataset.popAdd, at: Number.isFinite(at) ? at : Date.now() }]),
      "기록했습니다 — " + TRACK_EV_BY[add.dataset.popAdd].label);
    return;
  }
  if (e.target.closest("[data-pop-undo]")) {
    const evs = trackEvents(trackOf(r.no));
    if (!evs.length) return;
    const last = evs[evs.length - 1];
    await popTrack(evs.slice(0, -1), `되돌렸습니다 — ${TRACK_EV_BY[last.k]?.label || last.k}(${fmtMD(last.at)}) 기록을 지웠습니다.`);
    return;
  }

  /* 완료 단계 · '지난 공고로 보내기' → 화면 안 확인 창 → 예면 지난 공고로 */
  const stp = e.target.closest("[data-pop-step]");
  if (stp && TRACK_EV_BY[stp.dataset.popStep]) {
    const evs = trackEvents(trackOf(r.no));
    await popTrack(evs.concat([{ k: stp.dataset.popStep, at: Date.now() }]), "기록했습니다 — " + TRACK_EV_BY[stp.dataset.popStep].label + " · 오늘");
    return;
  }
  /* 선금·기성·준공 청구 — 금액과 날짜를 진행 기록에, 위 게이지가 그만큼 찬다 */
  const clBtn = e.target.closest("[data-pop-claim]");
  if (clBtn) {
    const k = clBtn.dataset.popClaim;
    const nm = { adv: "선금 청구", prog: "기성 청구", bill: "준공 청구" }[k];
    const m = moneyOf(r);
    el.querySelector(".bp-confirm")?.remove();
    const box = document.createElement("div");
    box.className = "bp-confirm";
    box.setAttribute("role", "dialog");
    box.setAttribute("aria-label", nm);
    box.innerHTML = `<div class="bp-confirm-b bp-chg-f">
      <p><b>${nm}</b><span>받은(청구한) 금액을 적으면 계약금액 대비 진행률이 채워집니다. 지금 ${m.pct}% · 남은 금액 ${nf.format(Math.max(0, m.base - m.got))}원</span></p>
      <label><span>날짜</span><input type="date" data-cl-at value="${fmtYMD(Date.now())}"></label>
      <label><span>금액(원)</span><input type="text" inputmode="numeric" data-cl-amt placeholder="예: 50,000,000" value="${k === "bill" && m.base > m.got ? nf.format(m.base - m.got) : ""}"></label>
      <div class="bp-confirm-a"><button type="button" class="cu-btn ghost" data-pop-no>취소</button>
        <button type="button" class="cu-btn primary" data-cl-save="${k}">기록</button></div></div>`;
    el.appendChild(box);
    box.querySelector("[data-cl-amt]")?.focus();
    return;
  }
  const clSave = e.target.closest("[data-cl-save]");
  if (clSave) {
    const box = el.querySelector(".bp-confirm");
    const k = clSave.dataset.clSave;
    const atV = box?.querySelector("[data-cl-at]")?.value;
    const at = atV ? new Date(atV + "T12:00:00").getTime() : Date.now();
    const amt = Number(digits(box?.querySelector("[data-cl-amt]")?.value || ""));
    if (!(amt > 0)) { toast("금액을 숫자로 적어 주세요.", true); return; }
    box.remove();
    await popTrack(trackEvents(trackOf(r.no)).concat([{ k, at, amt }]), `${TRACK_EV_BY[k].label}을 기록했습니다 — ${nf.format(amt)}원`);
    return;
  }

  /* 설계변경(새 계약금액) · 공기연장(늘린 날수) — 날짜와 함께 진행 기록에 */
  const chgBtn = e.target.closest("[data-pop-chg], [data-pop-ext]");
  if (chgBtn) {
    const isExt = chgBtn.hasAttribute("data-pop-ext");
    const c = changesOf(r);
    el.querySelector(".bp-confirm")?.remove();
    const box = document.createElement("div");
    box.className = "bp-confirm";
    box.setAttribute("role", "dialog");
    box.setAttribute("aria-label", isExt ? "공기연장" : "설계변경");
    box.innerHTML = `<div class="bp-confirm-b bp-chg-f">
      <p><b>${isExt ? "공기연장" : "설계변경"}</b><span>${isExt ? "늘어난 날수를 적으면 준공일이 그만큼 뒤로 갑니다." : "바뀐 계약금액을 적으면 위에 옛 금액과 같이 보입니다."}</span></p>
      <label><span>날짜</span><input type="date" data-cf-at value="${fmtYMD(Date.now())}"></label>
      ${isExt
        ? `${c.endNow ? `<p class="bp-chg-now">지금 준공일 <b>${esc(fmtYMD(c.endNow))}</b></p>` : `<label><span>원래 준공일</span><input type="date" data-cf-orig></label>`}
           <label><span>늘린 날수(일)</span><input type="number" inputmode="numeric" min="1" max="3650" data-cf-days placeholder="예: 30"></label>`
        : `<label><span>변경 후 계약금액(원)</span><input type="text" inputmode="numeric" data-cf-amt placeholder="예: 438,000,000" value="${c.amtNow ? nf.format(c.amtNow) : ""}"></label>`}
      <div class="bp-confirm-a"><button type="button" class="cu-btn ghost" data-pop-no>취소</button>
        <button type="button" class="cu-btn primary" data-cf-save="${isExt ? "ext" : "chg"}">기록</button></div></div>`;
    el.appendChild(box);
    box.querySelector(isExt ? "[data-cf-days], [data-cf-orig]" : "[data-cf-amt]")?.focus();
    return;
  }
  const cfSave = e.target.closest("[data-cf-save]");
  if (cfSave) {
    const box = el.querySelector(".bp-confirm");
    const atV = box?.querySelector("[data-cf-at]")?.value;
    const at = atV ? new Date(atV + "T12:00:00").getTime() : Date.now();
    const evs = trackEvents(trackOf(r.no));
    if (cfSave.dataset.cfSave === "chg") {
      const amt = Number(digits(box?.querySelector("[data-cf-amt]")?.value || ""));
      if (!(amt > 0)) { toast("변경 후 계약금액을 숫자로 적어 주세요.", true); return; }
      box.remove();
      await popTrack(evs.concat([{ k: "chg", at, amt }]), "설계변경을 기록했습니다 — " + nf.format(amt) + "원");
    } else {
      const c = changesOf(r);
      const days = Number(box?.querySelector("[data-cf-days]")?.value || 0);
      const origV = box?.querySelector("[data-cf-orig]")?.value;
      const from = c.endNow || (origV ? new Date(origV + "T12:00:00").getTime() : null);
      if (!from) { toast("원래 준공일을 골라 주세요.", true); return; }
      if (!(days > 0)) { toast("늘린 날수를 적어 주세요.", true); return; }
      box.remove();
      await popTrack(evs.concat([{ k: "ext", at, from, to: from + days * 86400000, days }]), `공기연장을 기록했습니다 — +${days}일`);
    }
    return;
  }

  /* 공동도급 저장 */
  if (e.target.closest("[data-jt-save]")) {
    const on = !!el.querySelector("[data-jt-on]")?.checked;
    const lead = (el.querySelector("[data-jt-lead]")?.value || "").trim().slice(0, 40);
    const share = Number(el.querySelector("[data-jt-share]")?.value || 0);
    if (on && !(share > 0 && share <= 100)) { toast("내 지분율을 1~100 사이 숫자로 적어 주세요.", true); return; }
    if (await popSave({ joint: { on, lead, share: on ? share : (r.doc?.joint?.share || 0) } }, on ? `공동도급으로 저장했습니다 — 내 지분 ${share}%` : "공동도급을 껐습니다.")) {
      await renderApp({ keepScroll: true }); paintBidPop();
    }
    return;
  }

  /* 보증서 날짜 저장 */
  if (e.target.closest("[data-bond-save]")) {
    const bond = { ...(r.doc?.bond || {}) };
    el.querySelectorAll("[data-bond]").forEach((inp) => {
      bond[inp.dataset.bond] = inp.value ? new Date(inp.value + "T12:00:00").getTime() : null;
    });
    if (await popSave({ bond }, "보증서 날짜를 저장했습니다.")) { await renderApp({ keepScroll: true }); paintBidPop(); }
    return;
  }

  /* 차순위 승계 */
  const succ = e.target.closest("[data-succ]");
  if (succ) {
    const now = Date.now();
    const sd = { ...(r.doc?.stageDates || {}) };
    if (succ.dataset.succ === "up") {
      if (await popSave({ stage: "first", stageAt: now, manualStage: true, wasSecond: true, succeededAt: now,
        stageDates: { ...sd, first: now } }, "승계했습니다 — 1순위로 올렸습니다. 다음은 적격심사입니다.")) {
        await renderApp({ keepScroll: true }); paintBidPop();
      }
    } else if (succ.dataset.succ === "undo") {
      delete sd.first;
      if (await popSave({ stage: "second", stageAt: sd.second || now, manualStage: true, succeededAt: null, stageDates: sd },
        "승계를 취소했습니다 — 다시 차순위(승계 대기)입니다.")) {
        await renderApp({ keepScroll: true }); paintBidPop();
      }
    } else if (succ.dataset.succ === "pass") {
      el.querySelector(".bp-confirm")?.remove();
      const box = document.createElement("div");
      box.className = "bp-confirm";
      box.setAttribute("role", "alertdialog");
      box.setAttribute("aria-label", "지난 공고로 보낼까요?");
      box.innerHTML = `<div class="bp-confirm-b">
        <p><b>지난 공고로 보낼까요?</b><span>1순위 업체가 심사를 통과해 차순위가 끝났습니다. 지난 공고에 '차순위 종료'로 표시되고, 지난 공고에서 되돌릴 수 있습니다.</span></p>
        <div class="bp-confirm-a"><button type="button" class="cu-btn ghost" data-pop-no>아니요</button>
          <button type="button" class="cu-btn primary" data-succ-yes>예</button></div></div>`;
      el.appendChild(box);
      box.querySelector("[data-succ-yes]")?.focus();
    }
    return;
  }
  if (e.target.closest("[data-succ-yes]")) {
    const ok = await popSave({ archived: true, archivedAt: Date.now(), endReason: "secondEnd" },
      "지난 공고로 보냈습니다 — 차순위 종료. 지난 공고에서 되돌릴 수 있습니다.");
    el.querySelector(".bp-confirm")?.remove();
    if (!ok) return;
    closeBidPop();
    await renderApp({ keepScroll: true });
    return;
  }

  /* 중도 종료 — 포기·해지 중 고르고 '지난 공고로 보낼까요?' 예 → 진행 기록에 이유·날짜, 지난 공고로 */
  if (e.target.closest("[data-pop-end]")) {
    el.querySelector(".bp-confirm")?.remove();
    const box = document.createElement("div");
    box.className = "bp-confirm";
    box.setAttribute("role", "alertdialog");
    box.setAttribute("aria-label", "중도 종료");
    box.innerHTML = `<div class="bp-confirm-b">
      <p><b>중도 종료 — 지난 공고로 보낼까요?</b><span>이유를 고르면 오늘 날짜로 진행 기록에 남고, 지난 공고에 표시됩니다.</span></p>
      <div class="bp-end-pick"><button type="button" data-end-pick="quit">중도 포기</button><button type="button" data-end-pick="cancel">계약 해지</button></div>
      <div class="bp-confirm-a"><button type="button" class="cu-btn ghost" data-pop-no>아니요</button>
        <button type="button" class="cu-btn primary" data-end-yes disabled>예</button></div></div>`;
    el.appendChild(box);
    return;
  }
  const pick = e.target.closest("[data-end-pick]");
  if (pick) {
    const box = el.querySelector(".bp-confirm");
    box?.querySelectorAll("[data-end-pick]").forEach((b) => b.classList.toggle("on", b === pick));
    const yes = box?.querySelector("[data-end-yes]");
    if (yes) { yes.disabled = false; yes.dataset.reason = pick.dataset.endPick; yes.textContent = "예 · " + TRACK_EV_BY[pick.dataset.endPick].short + "로 보내기"; }
    return;
  }
  const endYes = e.target.closest("[data-end-yes]");
  if (endYes && endYes.dataset.reason) {
    const reason = endYes.dataset.reason;
    const now = Date.now();
    try {
      await saveTrack(r, trackEvents(trackOf(r.no)).concat([{ k: reason, at: now }]));
    } catch (err) { console.error(err); toast("진행 기록을 저장하지 못했습니다.", true); return; }
    const ok = await popSave({ archived: true, archivedAt: now, endReason: reason },
      `지난 공고로 보냈습니다 — ${TRACK_EV_BY[reason].label}. 지난 공고에서 되돌릴 수 있습니다.`);
    el.querySelector(".bp-confirm")?.remove();
    if (!ok) return;
    closeBidPop();
    await renderApp({ keepScroll: true });
    return;
  }
  if (e.target.closest("[data-pop-done]")) {
    el.querySelector(".bp-confirm")?.remove();
    const box = document.createElement("div");
    box.className = "bp-confirm";
    box.setAttribute("role", "alertdialog");
    box.setAttribute("aria-label", "지난 공고로 보낼까요?");
    box.innerHTML = `<div class="bp-confirm-b">
      <p><b>지난 공고로 보낼까요?</b><span>관리 대상에서 빠지고 지난 공고로 옮겨집니다. 지난 공고에서 되돌릴 수 있습니다.</span></p>
      <div class="bp-confirm-a"><button type="button" class="cu-btn ghost" data-pop-no>아니요</button>
        <button type="button" class="cu-btn primary" data-pop-yes>예</button></div></div>`;
    el.appendChild(box);
    box.querySelector("[data-pop-yes]")?.focus();
    return;
  }
  if (e.target.closest("[data-pop-no]")) { el.querySelector(".bp-confirm")?.remove(); return; }
  if (e.target.closest("[data-pop-yes]")) {
    const now = Date.now();
    const ok = await popSave({ archived: true, archivedAt: now, pipeDone: true, doneAt: r.doc?.doneAt || now, endReason: "done" },
      "지난 공고로 보냈습니다 — 지난 공고에서 되돌릴 수 있습니다.");
    el.querySelector(".bp-confirm")?.remove();
    if (!ok) return;
    closeBidPop();
    await renderApp({ keepScroll: true });
  }
}

function colHTML(num, title, sub, rows, note, shown) {
  const cap = Math.min(rows.length, shown);
  const body = rows.slice(0, cap).map((r) => rowHTML(r, num)).join("");
  return `<section class="mcol c${num}" id="c${num}">
    <header class="mcol-h">
      <span class="mcol-n">${num}</span>
      ${num === 2
        ? `<div class="mcol-t2"><h3>${title} <small>${rows.length}건</small></h3>${totGaugeHTML(state.data || { col2: rows }, "col")}</div>`
        : `<div><h3>${title}</h3><p>${sub}</p></div>
      <span class="mcol-c">${rows.length}건</span>`}
    </header>
    ${note ? `<p class="mnote amber">${esc(note)}</p>` : ""}
    ${rows.length ? `<div class="mlist">${body}</div>` : `<p class="mempty">${emptyText(num)}</p>`}
    ${rows.length > cap ? `<button type="button" class="mmore" data-more="${num}">${rows.length - cap}건 더 보기</button>` : ""}
  </section>`;
}

function emptyText(n) {
  if (n === 1) return "지금 마감 전인 투찰 대상 공고가 없습니다. 설정에서 지역·업종을 넓히면 더 채워집니다.";
  if (n === 2) return "개찰 결과로 챙길 공고가 아직 없습니다. 투찰한 공고의 개찰 결과가 나오면 여기로 올라옵니다.";
  return "지난 공고가 없습니다.";
}

/* ---------------- 그리기 : 설정 ---------------- */
function settingsHTML(c) {
  const cond = c.conditions || {};
  const regions = (cond.regions && cond.regions.length) ? cond.regions : (c.mainRegions || []);
  const types = cond.types || [];
  const fields = c.fields || [];
  const chip = (list, sel) => `<div class="cu-chips">` + list.map((v) =>
    `<button type="button" class="cu-chip sm" data-cval="${esc(v)}" aria-pressed="${sel.includes(v)}">${esc(v)}</button>`).join("") + `</div>`;
  return `<div class="cu-card mset">
    <h2>설정</h2>
    <p class="lead">여기 적은 <b>주력지역·업종</b>이 1번 칸 투찰 대상 공고를 자동으로 채우는 기준이 됩니다.</p>

    <h4>회사</h4>
    <div class="cu-row">
      <div class="cu-field"><label for="s-company">상호</label>
        <input class="cu-in" id="s-company" value="${esc(c.company || "")}" placeholder="예) (주)우주환경"></div>
      <div class="cu-field"><label for="s-phone">연락처</label>
        <input class="cu-in mono" id="s-phone" value="${esc(c.phone || "")}" inputmode="tel" placeholder="010-0000-0000"></div>
    </div>

    <h4>보유 면허</h4>
    <div class="cu-field"><label>업종</label>${chip(FIELDS, fields)}</div>
    ${(() => { const L = licOf(c); const v = (x) => x ? esc(x) : "—"; return `<div class="cu-row">
      <div class="cu-field"><label>허가번호</label><div class="cu-in mono" style="display:flex;align-items:center;background:#f5f7f9">${v(L.no)}</div></div>
      <div class="cu-field"><label>허가관청</label><div class="cu-in" style="display:flex;align-items:center;background:#f5f7f9">${v(L.office)}</div></div>
    </div>
    <div class="cu-row">
      <div class="cu-field"><label>업종 코드</label><div class="cu-in mono" style="display:flex;align-items:center;background:#f5f7f9">${v(L.codes.join(", "))}</div></div>
      <div class="cu-field"><label>유효기간</label><div class="cu-in mono" style="display:flex;align-items:center;background:#f5f7f9">${v(String(L.end || "").replace(/-/g, "."))}</div></div>
    </div>
    <p class="cu-note" style="margin-top:-4px">허가번호·허가관청·업종 코드·유효기간은 입찰터미널이 서류를 확인해 넣습니다. 바뀐 게 있으면 담당자에게 알려 주세요.</p>`; })()}

    <h4>주력지역</h4>
    <div class="cu-field"><label>시·도</label>${chip(REGIONS.map((r) => r[0]), regions)}</div>

    <h4>관심 업종</h4>
    <div class="cu-field"><label>공고 업종</label>${chip(INDS, types)}</div>

    <h4>가격 범위 <span class="opt">비우면 전체</span></h4>
    <div class="cu-row">
      <div class="cu-field"><label for="s-min">최소 (만원)</label>
        <input class="cu-in mono" id="s-min" data-price value="${cond.priceMin ? comma(cond.priceMin / 10000) : ""}" inputmode="numeric"></div>
      <div class="cu-field"><label for="s-max">최대 (만원)</label>
        <input class="cu-in mono" id="s-max" data-price value="${cond.priceMax ? comma(cond.priceMax / 10000) : ""}" inputmode="numeric"></div>
    </div>

    <button type="button" class="cu-btn primary wide" id="s-save">저장</button>
    <p class="cu-msg" id="s-msg"></p>
    <p class="cu-note">저장하면 다음에 이 화면을 열 때부터 새 기준으로 공고가 채워집니다.
      나라장터에 등록된 면허는 위쪽 '보유 면허'에 자동으로 나오고, 여기 적은 값은 그 옆에 함께 보입니다.</p>
  </div>`;
}

async function saveSettings() {
  const root = $("#view-app");
  const msg = $("#s-msg");
  const btn = $("#s-save");
  const c = state.customer;
  const cond = c.conditions || {};
  const get = (sel) => root.querySelector(sel);
  const chosen = (key) => $$(`[data-cval][aria-pressed="true"]`, get(".mset"))
    .map((b) => b.dataset.cval);
  const types = chosen("types").filter((v) => INDS.includes(v));
  const regions = chosen("regions").filter((v) => REGIONS.some((r) => r[0] === v));
  const fields = chosen("fields").filter((v) => FIELDS.includes(v));
  const patch = {
    company: get("#s-company")?.value.trim() || c.company || "",
    phone: get("#s-phone")?.value.trim() || "",
    permitNo: c.permitNo || "",          // 면허 칸은 관리자만 고친다 — 예전 값 그대로 둔다
    permitOffice: c.permitOffice || "",
    fields,
    mainRegions: regions,
    conditions: {
      ...cond,
      types,
      regions,
      sggs: cond.sggs || [],
      priceMin: digits(get("#s-min")?.value) * 10000 || 0,
      priceMax: digits(get("#s-max")?.value) * 10000 || 0,
      permitEnd: cond.permitEnd || "",
    },
  };
  btn.disabled = true;
  if (msg) { msg.className = "cu-msg"; msg.textContent = "저장 중…"; }
  try {
    await state.store.updateCustomer(state.viewUid, patch);
    state.customer = { ...c, ...patch };
    if (msg) { msg.className = "cu-msg ok"; msg.textContent = "저장했습니다."; }
    toast("설정을 저장했습니다.");
    await renderApp({ tab: "set" });
    const m = $("#s-msg");
    if (m) { m.className = "cu-msg ok"; m.textContent = "저장했습니다."; }
  } catch (e) {
    console.error(e);
    const code = e?.code || "";
    const text = code === "permission-denied"
      ? "저장 권한이 없습니다 — 관리자에게 문의해 주세요."
      : "저장하지 못했습니다 — 잠시 뒤 다시 시도해 주세요.";
    if (msg) { msg.className = "cu-msg err"; msg.textContent = text; }
    toast(text, true);
  } finally {
    if (btn) btn.disabled = false;
  }
}

/* ---------------- 그리기 : 전체 ---------------- */
async function renderApp(opts = {}) {
  const y = window.scrollY;
  const data = await assemble();
  state.data = data;
  state.tab = opts.tab || state.tab || "list";
  const c = state.customer;
  const adminMode = state.adminMode;

  const pastHTML = state.pastOpen
    ? `${colHTML(3, "지난 공고", "미낙찰 · 미참여 · 지난 공고", data.col3, data.note3, data.col3.length)}
       <button type="button" class="mpast close" data-past="toggle">지난 공고 접기</button>`
    : "";

  /* 적격심사 관리 — 월 정액 관리비를 맡긴 고객에게만 탭이 열린다(관리자 보기에서는 항상). 관리자만 켤 수 있다 */
  const canJeok = c.paidManage === true || c.paidDoc === true || adminMode || isBossView();
  if (state.tab === "jeok" && !canJeok) state.tab = "list";
  const listHTML = `<div id="m-list" ${state.tab === "set" || state.tab === "jeok" ? "hidden" : ""}>
    ${colHTML(1, "투찰 대상", "마감 전 · 개찰 전", data.col1, data.note1, state.show1 || 20)}
    ${colHTML(2, "관리 대상", "", data.col2, "", 99)}
    <div id="c3-wrap">${pastHTML}</div>
  </div>
  <div id="m-set" ${state.tab === "set" ? "" : "hidden"}>${state.tab === "set" ? settingsHTML(c) : ""}</div>
  ${canJeok ? `<div id="m-jeok" ${state.tab === "jeok" ? "" : "hidden"}>${state.tab === "jeok" ? jeokIframeHTML(state.jeokQ) : ""}</div>` : ""}`;

  $("#view-app").innerHTML = headHTML(c, data, adminMode) + attBannerHTML(data) + listHTML;
  bindApp();
  paintGraphs();
  scrollPipes($("#view-app"));
  if (opts.keepScroll !== false) window.scrollTo(0, y);
  else window.scrollTo(0, 0);
}


/* ---------------- 줄 동작 ---------------- */
function rowOf(no) {
  if (!state.data) return null;
  if (!state.data.byNo) {
    state.data.byNo = new Map();
    for (const r of [...state.data.col1, ...state.data.col2, ...state.data.col3]) state.data.byNo.set(r.no, r);
  }
  return state.data.byNo.get(no) || null;
}

async function saveTrack(r, events) {
  const uid = state.viewUid;
  const prev = trackOf(r.no) || {};
  const base = { noticeNo: r.no, noticeName: r.nm || "", noticeOrg: r.org || "", events };
  await state.store.setTrack(uid, r.no, base);
  state.track.set(String(r.no), { ...prev, ...base, updatedAt: Date.now() });
}

async function patchBid(r, patch) {
  const uid = state.viewUid;
  const base = {
    noticeNo: r.no,
    noticeName: r.nm || "",
    noticeOrg: r.org || "",
    noticeClose: r.close || "",
    savedAt: r.doc?.savedAt || Date.now(),
  };
  if (r.amount) base.amount = r.amount;
  await state.store.setBidFields(uid, r.no, base, patch);
  const prev = state.bids.get(r.no) || {};
  const next = { ...prev, ...base, ...patch, updatedAt: Date.now() };
  state.bids.set(r.no, next);
  r.doc = next;
}

const RULE_HINT = "저장하지 못했습니다 — 보안 규칙에 새 필드가 필요합니다(관리자 확인).";

/* 적격심사 iframe 주소 — 공고·고객 정보를 #n= 에 실어 보내 자기평가 칸을 자동으로 채운다 (2026-12-23)
   있는 값만 보낸다. 고객이 직접 넣는 건 통보 접수일 정도만 남긴다. */
function jeokSrc(r) {
  const no = r?.no || "";
  let src = "jeokgyeok.html?embed=1" + (no ? "&q=" + encodeURIComponent(no) : "");
  const c = state.customer || {};
  let co = {};
  try { co = dgCo(); } catch (e) { co = {}; }
  const n = {
    no, nm: r?.nm || "", org: r?.org || "",
    price: r ? (r.est ?? r.bdgt ?? null) : null, base: r?.base || null,
    reg: r?.reg ? ((REGIONS.find((x) => x[0] === r.reg) || [r.reg, r.reg])[1]) : "",
    ind: r?.ind || "", close: r?.close || "", open: String(r?.res?.d || r?.openg || ""),
    amt: r ? (r.amount || r.doc?.amount || r.res?.amt || null) : null,
    rank: r?.res?.rank || null, win: r?.win || null,
    co: co.name || c.company || c.history?.name || "", biz: co.bizno || c.bizNo || "",
    tel: co.tel || c.phone || "", ceo: co.ceo || "", addr: co.addr || "",
    u: state.viewUid || "",
    perf: (c.jyPerf && typeof c.jyPerf === "object") ? c.jyPerf : null,
  };
  for (const k of Object.keys(n)) if (n[k] === null || n[k] === "" || n[k] === undefined) delete n[k];
  if (Object.keys(n).length) src += "#n=" + encodeURIComponent(JSON.stringify(n));
  return src;
}

function jeokIframeHTML(q) {
  const src = q ? jeokSrc(rowOf(q) || { no: q }) : jeokSrc(null);
  return `<iframe id="jeok-fr" class="jeok-fr" src="${src}" title="적격심사 관리" loading="lazy"></iframe>`;
}


/* VIP 서비스 카드 2장 — 적격 심사 버튼을 누르면 뜨는 상품 안내 */
const SV_CARDS = [
  { k: "v2", level: "VIP 2", name: "자동화 프로그램", price: "월 49만 원",
    sub: "대표 손 안 가게, 프로그램만 그대로 드리는 상품",
    items: [
      { c: "p", t: "적격 심사", d: "낙찰 전 투찰가가 하한·예가를 통과하는지 미리 대조합니다.",
        sub: ["발주처·공고별 적격심사 기준 자동 판정",
              "투찰률별 통과·탈락 여부 한눈에 확인",
              "하한 미달·과다 배제 사유 조기 경고",
              "과거 낙찰률 위치 그래프로 근거 제시"] },
      { c: "d", t: "관공서 서류 자동화", d: "낙찰 뒤 준공·대금청구 서류를 발주처 기준으로 뽑아 드립니다.",
        sub: ["낙찰 공고마다 진행률·단계 자동 관리",
              "발주처 8곳별 준공·청구 절차·서류 체크리스트",
              "준공계·청구서·기성 신청서 자동 작성",
              "계약 체결 → 착공 → 준공 → 대금 입금까지 추적"] },
    ],
    cta: "VIP 2 신청하기" },
  { k: "v3", level: "VIP 3", name: "적격심사 진단·컨설팅", price: "월 199만 원",
    sub: "대표가 직접 다루는 상품 · VIP 2의 자동화 프로그램 모두 포함",
    items: [
      { c: "c", t: "적격심사 진단·컨설팅", d: "대표가 직접 기업 점수와 투찰가를 진단하고 잡아 드립니다.",
        sub: ["신용·경영상태·기술능력 점수 항목별 진단",
              "부족한 점수 보완·가점 확보 방안 제시",
              "공고별 최적 투찰률 설계와 경쟁사 예측",
              "개찰 전 모의 적격심사, 서류 오류 사전 점검",
              "예상과 어긋났을 때 대응까지 상담"] },
      { c: "p", t: "적격 심사", d: "VIP 2의 적격심사 계산기를 그대로 씁니다.", sub: [] },
      { c: "d", t: "관공서 서류 자동화", d: "VIP 2의 준공·청구 서류 자동화를 그대로 씁니다.", sub: [] },
    ],
    cta: "VIP 3 신청하기" },
];
function vip2ModalHTML(r) {
  const card = (c) => `<section class="sv-card sv-${c.k}">
    <header class="sv-head">
      <span class="vip ${c.k}">${c.level}</span>
      <h3>${esc(c.name)}</h3>
      <p class="sv-lead">${esc(c.sub)}</p>
    </header>
    <ul class="sv-list">
      ${c.items.map((it, i) => `<li class="sv-item">
        <span class="sv-num k-${it.c}">${i + 1}</span>
        <div><b>${esc(it.t)}</b><p>${esc(it.d)}</p>
          ${it.sub && it.sub.length ? `<ul class="sv-sub">${it.sub.map((x) => `<li>${esc(x)}</li>`).join("")}</ul>` : ""}
        </div>
      </li>`).join("")}
    </ul>
    <div class="sv-foot">
      <span class="sv-price-l">월 정액</span>
      <b>${esc(c.price)}</b>
      <span class="sv-vat">부가세 별도 · 약정 없이 매월</span>
      <a class="cu-modal-cta" href="sms:010-9947-0078?body=${encodeURIComponent("[" + c.level + " 신청] " + (r.no || "") + " " + (r.nm || ""))}">${esc(c.cta)}</a>
    </div>
  </section>`;
  return `<div class="cu-modal" id="vip2-modal" role="dialog" aria-modal="true" aria-labelledby="vip2-t">
    <div class="cu-modal-b sv-two">
      <button type="button" class="cu-modal-x" data-act="vip2-close" aria-label="닫기">×</button>
      <div class="sv-top">
        <p class="sv-k">입찰터미널 유료 서비스</p>
        <h2 id="vip2-t">어디까지 맡기시겠어요?</h2>
        <p class="sv-now"><span>이 공고</span>${esc(r.nm || "")}</p>
      </div>
      <div class="sv-grid">${SV_CARDS.map(card).join("")}</div>
    </div>
  </div>`;
}

/* 적격심사 관리 iframe 이 알려 주는 내용 높이에 맞춰 칸 높이를 맞춘다 */
window.addEventListener("message", (e) => {
  const d = e.data;
  if (!d || !d.type || d.type.indexOf("jy-") !== 0) return;
  const fr = ["jeok-fr", "jeok-pop-fr"].map((id) => document.getElementById(id))
    .find((f) => f && e.source === f.contentWindow);
  if (!fr) return;
  if (d.type === "jy-height") {
    const h = Number(d.h) || 0;
    if (h > 200) fr.style.height = Math.min(h, 30000) + "px";
  }
  if (d.type === "jy-result") handleJeokResult(d);
  if (d.type === "jy-perf") saveJeokPerf(d.perf);
});

/* 적격심사 수행능력 — 처음 한 번 고르면 고객 계정(customers/{uid}.jyPerf, 본인·관리자만)에 저장 (2026-12-23) */
const JY_PERF_KEYS = ["f-perf-col", "f-perf-proc", "f-cap-col", "f-cap-proc", "f-dist", "f-tech", "f-rec", "f-eval",
  "f-credit", "f-jv", "f-jv-share", "f-credit2", "f-dist2", "p-perf", "p-credit", "p-staff", "p-net"];
let jyPerfTimer = null;
function saveJeokPerf(p) {
  if (!p || typeof p !== "object" || !state.viewUid || !state.customer) return;
  const clean = {};
  for (const k of JY_PERF_KEYS) {
    const v = p[k];
    if (typeof v === "boolean") clean[k] = v;
    else if (typeof v === "string" && v.length <= 12) clean[k] = v;
  }
  clearTimeout(jyPerfTimer);
  jyPerfTimer = setTimeout(async () => {
    try {
      await state.store.updateCustomer(state.viewUid, { jyPerf: clean });
      state.customer.jyPerf = clean;
    } catch (e) { /* 보안 규칙 게시 전이면 브라우저 저장만 남는다 */ }
  }, 800);
}

/* 적격심사 이력 저장 결과 — 탈락 예상이면 그 공고를 자동으로 지난 공고로 옮긴다(lost·수동) */
async function handleJeokResult(d) {
  if (!d || d.pass !== false) return;
  const no = String(d.no || "").trim();
  if (!no) return;
  const r = rowOf(no);
  if (!r) return;
  if (stageOf(r) === "lost") return;
  try {
    await patchBid(r, { stage: "lost", stageAt: Date.now(), manualStage: true });
    state.pastOpen = true;
    state.jeokChanged = true;
    toast(`적격심사 탈락 예상 — ${no} 공고를 지난 공고로 옮겼습니다.`);
    if (state.tab !== "jeok") await renderApp({ keepScroll: true });
  } catch (err) {
    console.error(err);
    toast(RULE_HINT, true);
  }
}

function bindApp() {
  const root = $("#view-app");
  if (root.dataset.bound) return;
  root.dataset.bound = "1";
  root.addEventListener("click", onAppClick);
  root.addEventListener("input", onAppInput);
}


function onAppInput(e) {
  const el = e.target.closest("[data-amount], [data-price]");
  if (!el) return;
  const pos = el.value.length - el.selectionStart;
  const raw = digits(el.value).slice(0, 13);
  el.value = comma(raw);
  try { el.setSelectionRange(el.value.length - pos, el.value.length - pos); } catch (er) { /* noop */ }
}

async function onAppClick(e) {
  /* 관리 대상 전체 게이지 → 연도별 수금 */
  if (e.target.closest("[data-money]")) { e.preventDefault(); openMoneyPop(); return; }
  /* 맨 위 '지금 챙길 것' — 누르면 그 공고 팝업의 해당 칸으로, '오늘 그만 보기'는 오늘만 숨김 */
  const ago = e.target.closest("[data-att-go]");
  if (ago) {
    const r = rowOf(ago.dataset.attGo);
    const id = { bond: "#bp-bond", plan: "#bp-plan" }[ago.dataset.attSec];
    if (r) { openBidPop(r); if (id) setTimeout(() => $(id)?.scrollIntoView({ block: "start", behavior: "smooth" }), 60); }
    return;
  }
  if (e.target.closest("[data-att-hide]")) {
    try { localStorage.setItem(attHideKey(), String(kstDay(Date.now()))); } catch (er) { /* 저장소 없음 */ }
    e.target.closest(".att-ban")?.remove();
    return;
  }
  /* 탭 전환 (내공고 ↔ 설정) */
  const tabBtn = e.target.closest("[data-tab]");
  if (tabBtn) {
    const tab = tabBtn.dataset.tab;
    if (tab === "jeok" && !((state.customer && (state.customer.paidManage === true || state.customer.paidDoc === true)) || state.adminMode || isBossView())) return;
    state.tab = tab;
    const listBox = $("#m-list"), setBox = $("#m-set"), jeokBox = $("#m-jeok");
    if (tab === "set") {
      setBox.innerHTML = settingsHTML(state.customer);
      setBox.hidden = false;
      listBox.hidden = true;
      if (jeokBox) jeokBox.hidden = true;
      window.scrollTo(0, 0);
    } else if (tab === "jeok") {
      if (!jeokBox) return;
      if (!jeokBox.querySelector("iframe")) jeokBox.innerHTML = jeokIframeHTML();
      jeokBox.hidden = false;
      listBox.hidden = true;
      setBox.hidden = true;
      setBox.innerHTML = "";
      window.scrollTo(0, 0);
    } else {
      listBox.hidden = false;
      setBox.hidden = true;
      setBox.innerHTML = "";
      if (jeokBox) jeokBox.hidden = true;
      if (state.jeokChanged) { state.jeokChanged = false; await renderApp({ keepScroll: true }); }
      else paintGraphs();
    }
    $$("#view-app .mtabs [data-tab]").forEach((b) =>
      b.setAttribute("aria-selected", String(b.dataset.tab === tab)));
    return;
  }

  /* 지난 공고 펼치기/접기 */
  const past = e.target.closest("[data-past]");
  if (past) {
    e.preventDefault();
    state.pastOpen = (past.dataset.past === "toggle") ? !state.pastOpen : past.dataset.past === "open";
    await renderApp({ keepScroll: true });
    if (state.pastOpen) $("#c3")?.scrollIntoView({ block: "start", behavior: "smooth" });
    return;
  }

  /* 더 보기 */
  const more = e.target.closest("[data-more]");
  if (more) {
    const col = more.dataset.more;
    if (col === "1") state.show1 = (state.show1 || 20) + 20;
    else state.show3 = (state.show3 || 12) + 12;
    await renderApp({ keepScroll: true });
    return;
  }

  /* 저장(설정) */
  if (e.target.closest("#s-save")) { await saveSettings(); return; }

  /* 단계 고르기 */
  const setBtn = e.target.closest("[data-set]");
  if (setBtn) {
    const art = setBtn.closest(".mr");
    const r = art && rowOf(art.dataset.no);
    if (!r) return;
    const key = setBtn.dataset.set;
    const patch = key === "auto"
      ? { stage: "", stageAt: Date.now(), manualStage: false }
      : { stage: key, stageAt: Date.now(), manualStage: true,
          stageDates: { ...(r.doc?.stageDates || {}), [key]: Date.now() } };
    if (stageOf(r) === "second" && key !== "second") patch.wasSecond = true;
    try {
      await patchBid(r, patch);
      toast(key === "auto" ? "자동 판정으로 되돌렸습니다." : "단계를 바꿨습니다 — " + STAGE_BY[key].label);
      await renderApp({ keepScroll: true });
    } catch (err) {
      console.error(err);
      toast(RULE_HINT, true);
    }
    return;
  }

  /* 관리 대상 카드 — 버튼·링크가 아닌 곳을 눌러도 공고 팝업이 열린다 */
  const card2 = e.target.closest('.mr[data-col="2"]');
  if (card2 && !e.target.closest('a, input, textarea, .mstp, [data-act]:not([data-act="pop"])')) {
    const r2 = rowOf(card2.dataset.no);
    if (r2) openBidPop(r2);
    return;
  }

  /* 줄 안의 버튼 */
  const btn = e.target.closest("[data-act]");
  if (!btn) return;
  const art = btn.closest(".mr");
  if (!art) return;
  const r = rowOf(art.dataset.no);
  if (!r) return;
  const act = btn.dataset.act;

  if (act === "manage") { openManageSheet(r); return; }
  if (act === "unarchive") {
    try {
      await patchBid(r, { archived: false, archivedAt: Date.now(), endReason: "" });
      toast("관리 대상으로 되돌렸습니다.");
      await renderApp({ keepScroll: true });
    } catch (err) { console.error(err); toast(RULE_HINT, true); }
    return;
  }
  if (act === "stage") {
    const panel = art.querySelector(".mstp");
    if (panel) {
      panel.hidden = !panel.hidden;
      btn.setAttribute("aria-expanded", String(!panel.hidden));
    }
    return;
  }
  if (act === "use-bt") {
    const bt = state.prices.get(String(r.no));
    const box = art.querySelector(".mamt");
    const input = art.querySelector("[data-amount]");
    if (bt && box && input) { box.hidden = false; input.value = nf.format(Number(bt.price) || 0); input.focus(); }
    return;
  }
  if (act === "amt" || act === "amt-cancel") {
    const box = art.querySelector(".mamt");
    if (box) box.hidden = true;
    if (act === "amt-cancel") return;
    if (box) { box.hidden = false; art.querySelector("[data-amount]")?.focus(); }
    return;
  }
  if (act === "amt-save") {
    const input = art.querySelector("[data-amount]");
    const msg = art.querySelector("[data-msg]");
    const amt = digits(input?.value || "");
    if (!amt || +amt <= 0) {
      if (msg) { msg.className = "mamt-msg err"; msg.textContent = "금액을 숫자로 적어 주세요."; }
      return;
    }
    btn.disabled = true;
    try {
      await patchBid(r, { amount: +amt, analysisDone: true, analysisAt: Date.now() });
      toast("투찰가를 저장했습니다. 분석 완료.");
      await renderApp({ keepScroll: true });
    } catch (err) {
      console.error(err);
      if (msg) { msg.className = "mamt-msg err"; msg.textContent = "저장하지 못했습니다 — 보안 규칙을 확인해 주세요."; }
      btn.disabled = false;
    }
    return;
  }
  if (act === "price") {
    if (!isBossView()) return;
    state.jeokQ = r.no || "";
    state.tab = "jeok";
    await renderApp({ keepScroll: true });
    window.scrollTo(0, 0);
    return;
  }
  if (act === "graph") {
    const box = art.querySelector("[data-graph]");
    if (box) {
      box.hidden = !box.hidden;
      if (!box.hidden) paintGraphs();
    }
    return;
  }
  if (act === "analysis") return;   /* 상태 표시일 뿐 — 눌러도 아무 반응 없음 */
  if (act === "bid") {
    if (!(Number(r.doc?.amount) > 0) && !r.doc?.bid) return;   /* 미분석이면 아무 반응 없음 */
    const on = !r.doc?.bid;
    btn.disabled = true;
    try {
      await patchBid(r, { bid: on, bidAt: Date.now() });
      btn.classList.toggle("on", on);
      btn.classList.toggle("bid", on);
      btn.textContent = on ? "투찰 완료" : "투찰하기";
      toast(on ? "투찰 완료로 표시했습니다." : "투찰하기로 되돌렸습니다.");
    } catch (err) {
      console.error(err);
      toast(RULE_HINT, true);
    } finally { btn.disabled = false; }
  }
}

/* 넣어 둔 투찰가의 과거 낙찰률 위치 그래프 */
function paintGraphs() {
  $$("#view-app .mr").forEach((art) => {
    const box = art.querySelector("[data-graph]");
    if (!box) return;
    const r = rowOf(art.dataset.no);
    if (!r) return;
    const amt = r.amount || r.res?.amt;
    if (!amt) { box.innerHTML = ""; return; }
    box.innerHTML = rateGraphHTML({ ind: r.ind, reg: r.reg, est: r.est, bdgt: r.bdgt }, amt);
  });
}

/* ---------------- 내공고 열기 ---------------- */
/* 테스트 고객(테스트 환경)에만 — 관리자가 ?seed=sample 로 열면 데모의 관리 대상 샘플을 그대로 넣는다.
   나중에 지우기 쉽게 이름 앞에 [샘플]을 붙인다. 실제 고객에게는 동작하지 않는다. */
const SEED_UID = "test-customer-0001";
async function seedSamples() {
  if (state.demo || !state.adminMode || state.viewUid !== SEED_UID) return false;
  if (new URLSearchParams(location.search).get("seed") !== "sample") return false;
  const { db, F } = await getFirebase();
  const bids = demoBids()["demo-uid"], tracks = demoTracks()["demo-uid"];
  let n = 0;
  for (const [no, d] of Object.entries(bids)) {
    if (!d.stage || d.stage === "lost") continue;
    const nm = /^\[샘플\]/.test(d.noticeName) ? d.noticeName : "[샘플] " + d.noticeName;
    await F.setDoc(F.doc(db, "customers", SEED_UID, "bids", no), { ...d, noticeName: nm, updatedAt: F.serverTimestamp() });
    if (tracks[no]) {
      await F.setDoc(F.doc(db, "customers", SEED_UID, "track", no), {
        noticeNo: no, noticeName: nm, noticeOrg: d.noticeOrg || "", events: tracks[no].events, updatedAt: F.serverTimestamp(),
      });
    }
    n++;
  }
  toast(`샘플 ${n}건을 넣었습니다.`);
  history.replaceState(null, "", location.pathname + "?uid=" + SEED_UID + "&no=" + (state.viewNo || "1"));
  return true;
}

async function openApp() {
  show("app");
  try { await seedSamples(); } catch (e) { console.error(e); toast("샘플 넣기 실패 — " + (e.code || e.message), true); }
  $("#view-app").innerHTML = `<div class="cu-card">
    <div class="cu-skel" style="width:38%;height:24px"></div>
    <div class="cu-skel"></div><div class="cu-skel" style="width:70%"></div></div>`;
  try {
    await loadNotices();
    await loadRateDist();
    await loadPermits();
    const bids = await state.store.listBids(state.viewUid);
    state.bids = new Map(bids.map((b) => [b.id || b.noticeNo, b]));
    const prices = state.store.listPrices ? await state.store.listPrices(state.viewUid) : [];
    state.prices = new Map(prices.map((p) => [p.id || p.noticeNo, p]));
    const tracks = state.store.listTrack ? await state.store.listTrack(state.viewUid) : [];
    state.track = new Map(tracks.map((t) => [String(t.id || t.noticeNo), t]));
  } catch (e) {
    console.error(e);
  }
  await renderApp({ keepScroll: false });
}

/* ---------------- 시작 ---------------- */
function bindAuthUI() {
  $("#btn-google")?.addEventListener("click", doGoogle);
  $("#cu-login")?.addEventListener("click", async () => {
    const msg = $("#google-msg");
    if (msg && !msg.offsetParent) show("auth");
    await doGoogle();
  });
  $("#cu-logout")?.addEventListener("click", doSignOut);
}

async function bootDemo(demo) {
  state.demo = demo;
  /* ?reset=1 — 샘플 자료를 처음 상태로 다시 깐다 */
  if (new URLSearchParams(location.search).get("reset") === "1") {
    try {
      ["bt.demo.customer", "bt.demo.bids", "bt.demo.track", "bt.demo.v"].forEach((k) => localStorage.removeItem(k));
      Object.keys(localStorage).filter((k) => k.startsWith("bt.cheer.demo-uid.")).forEach((k) => localStorage.removeItem(k));
    } catch (e) {}
  }
  state.store = demoStore();
  const cust = await state.store.getCustomer("demo-uid");
  state.user = { uid: "demo-uid", email: "demo@example.com", displayName: "김데모" };
  state.viewUid = "demo-uid";
  if (demo === "admin") {
    state.user.email = "leelees83@naver.com"; state.user.displayName = "관리자"; state.isAdmin = true;
    const q = new URLSearchParams(location.search);
    if (q.get("uid") && q.get("uid") !== "demo-uid") { state.adminMode = true; state.viewNo = q.get("no") || "409"; }
    if (q.get("as") === "1") state.asCustomer = true;
  }
  if (demo === "auth") {
    state.user = null;
    paintAuth(); show("auth"); return;
  }
  if (demo === "form") {
    state.customer = null;
    paintAuth(); openForm("new"); return;
  }
  if (demo === "pending") cust.status = "pending";
  if (demo === "rejected") { cust.status = "rejected"; cust.adminNote = "사업자등록증 상호와 나라장터 업체명이 달라 확인이 필요합니다."; }
  if (demo === "approved" || demo === "admin") cust.status = "approved";
  state.customer = cust;
  paintAuth();
  if (cust.status === "pending") { renderPending(); return; }
  if (cust.status === "rejected") { renderRejected(); return; }
  await openApp();
}

async function boot() {
  bindAuthUI();
  if (DEMO) { await bootDemo(DEMO); return; }
  paintAuth();
  if (!isFirebaseConfigured()) {
    show("auth");
    const m = $("#google-msg");
    if (m) { m.textContent = "로그인 설정이 아직 연결되지 않았습니다."; m.className = "cu-msg err"; }
    return;
  }
  state.store = firebaseStore();
  try {
    const { auth, A } = await getFirebase();
    A.onAuthStateChanged(auth, async (u) => {
      state.user = u;
      paintAuth();
      if (!u) { state.customer = null; show("auth"); return; }
      await route();
    });
    try {
      const res = await A.getRedirectResult(auth);
      if (res && res.user) { state.user = res.user; }
    } catch (e) { /* 무시 */ }
  } catch (e) {
    console.error(e);
    show("auth");
    toast("로그인 모듈을 불러오지 못했습니다 — 잠시 뒤 다시 열어 주세요.", true);
  }
}

boot();
