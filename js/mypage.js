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
  bids: new Map(),        // 공고번호 → { amount, savedAt, updatedAt }
  byNo: new Map(),        // 공고번호 → 공고 자료
  rateDist: null,         // 과거 낙찰률 분포 (data/rate-dist.json)
  draft: null,
  store: null,
  demo: null,
  index: null,            // 사업자번호 색인
  busy: false,
};

const DEMO = ["localhost", "127.0.0.1"].includes(location.hostname)
  ? new URLSearchParams(location.search).get("demo") : null;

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
function paintAuth() {
  const who = $("#cu-who"), mail = $("#cu-mail"), out = $("#cu-logout");
  if (!who) return;
  if (state.user) {
    who.hidden = false;
    mail.textContent = state.user.email || (state.isAdmin ? "관리자" : "로그인됨");
    out.hidden = false;
  } else {
    who.hidden = true;
    out.hidden = true;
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
  };
}

/* ---------------- 저장소 (demo — localhost 전용) ---------------- */
function demoStore() {
  const CK = "bt.demo.customer";
  const BK = "bt.demo.bids";
  const read = (k, d) => { try { return JSON.parse(localStorage.getItem(k)) ?? d; } catch (e) { return d; } };
  const write = (k, v) => { try { localStorage.setItem(k, JSON.stringify(v)); } catch (e) {} };
  const seeded = () => {
    if (!read(BK, null)) write(BK, { "demo-uid": {}, "demo-uid-2": {} });
    return read(BK, {});
  };
  return {
    async getCustomer() {
      const c = read(CK, null);
      if (c) return c;
      const seed = {
        email: "demo@example.com", displayName: "김데모",
        bizNo: "2228102233", company: "(명)의림실업",
        conditions: { types: [], regions: ["전북"], sggs: [], priceMin: 0, priceMax: 0 },
        history: { bids: 1, name: "(명)의림실업", checkedAt: new Date().toISOString() },
        status: "approved", adminNote: "",
        adminChecks: { userRegAt: new Date().toISOString(), bizCertAt: new Date().toISOString(), by: "demo" },
        createdAt: { seconds: Math.floor(Date.now() / 1000) },
        updatedAt: { seconds: Math.floor(Date.now() / 1000) },
      };
      write(CK, seed);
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
    if (isMobile()) { await A.signInWithRedirect(auth, provider); return; }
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
  state.user = null; state.customer = null; state.bids = new Map();
  paintAuth(); show("auth");
  if (state.demo) location.replace("my.html?demo=auth");
}

/* ---------------- 라우팅 ---------------- */
async function route() {
  paintAuth();
  if (!state.user) { show("auth"); return; }
  state.isAdmin = isAdminEmail(state.user.email);
  try {
    state.customer = await state.store.getCustomer(state.user.uid);
  } catch (e) {
    console.error(e);
    toast("가입 정보를 불러오지 못했습니다 — 잠시 뒤 다시 열어 주세요.", true);
    state.customer = null;
  }
  if (!state.customer) { openForm("new"); return; }
  const st = state.customer.status;
  if (st === "approved") { await openApp(); return; }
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
      <span><i aria-hidden="true">3</i>신청 완료</span>
    </div>

    <div class="cu-card">
      <h1>${isEdit ? "신청 내용 고치기" : "가입 신청"}</h1>
      <p class="lead"><b>사업자등록번호</b>만 넣으면 됩니다. 상호와 나라장터 낙찰 이력은 자동으로 맞춰 봅니다.</p>
      <p class="cu-note" style="margin:-4px 0 20px">로그인 계정 <b>${esc(email)}</b> · 회사당 1계정만 됩니다.</p>

      ${fieldHTML("f-biz", "사업자등록번호", d.bizNo ? fmtBizNo(d.bizNo) : "", {
        req: true, mono: true, mode: "numeric", ph: "123-45-67890", readonly: locked,
        hint: locked ? "가입 뒤에는 번호를 고칠 수 없습니다(회사당 1계정)." : "숫자 10자리.",
      })}
      <div id="hist-box"></div>
      <div id="company-field"></div>

      <button type="button" class="cu-btn primary big wide" id="btn-apply" disabled>${isEdit ? "저장" : "가입 신청"}</button>
      <p class="cu-msg" id="apply-msg"></p>
      ${isEdit ? `<p style="text-align:center;margin:12px 0 0"><button type="button" class="cu-link" id="btn-cancel-edit">돌아가기</button></p>` : ""}
      <p class="cu-note" style="margin-top:20px">관리자가 <b>사업자등록증</b>과 <b>나라장터 이용자(입찰담당자) 등록 화면</b>을 확인한 뒤 <b>내공고</b>가 열립니다. 사업자번호는 본인과 관리자만 봅니다.</p>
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
    btn.textContent = isEdit ? "저장" : "가입 신청";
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
      <h2>관리자 승인 대기 중</h2>
      <p>신청이 접수되었습니다. 관리자가 <b>사업자등록증</b>과 <b>나라장터 이용자(입찰담당자) 등록 화면</b>을 확인한 뒤
        <b>내공고</b>가 열립니다. 보통 하루 안에 확인합니다.</p>
      ${summaryHTML(c)}
      <p style="margin-top:20px"><button type="button" class="cu-btn wide" id="btn-edit">적은 내용 고치기</button></p>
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
      <p style="margin-top:20px"><button type="button" class="cu-btn primary wide" id="btn-reedit">내용 고쳐 다시 신청</button></p>
    </div>`;
  $("#btn-reedit").addEventListener("click", () => openForm("edit"));
  show("rejected");
}

/* ---------------- 내공고 ---------------- */
function matchNotice(n, c) {
  const cond = c.conditions || {};
  const types = cond.types || [];
  const regs = (cond.regions && cond.regions.length) ? cond.regions : (c.mainRegions || []);
  const sggs = cond.sggs || [];
  if (types.length && !types.includes(n.ind)) return false;
  if (regs.length && !regs.includes(n.reg)) return false;
  if (sggs.length && n.sgg && !sggs.includes(n.sgg)) return false;
  const p = n.est ?? n.bdgt ?? null;
  if (p != null) {
    if (cond.priceMin && p < cond.priceMin) return false;
    if (cond.priceMax && p > cond.priceMax) return false;
  }
  return true;
}
/** 투찰 분야는 공고 자료에 정확히 대응하는 값이 '수집·운반' 하나뿐이라
 *  그것만 조건에 쓰고, 0건이 되면 빼고 보여 준다. */
function fieldFilter(rows, c) {
  const f = c.fields || [];
  if (!f.includes("수집·운반")) return { rows, note: "" };
  const hit = rows.filter((n) => n.ind === "수집·운반");
  if (!hit.length) return { rows, note: "투찰 분야(수집·운반)에 맞는 공고가 없어 이 조건은 빼고 보여 줍니다." };
  return { rows: hit, note: "" };
}

function bidCell(n, kind) {
  const dday = kind === "open" ? ddayOf(n) : { done: true };
  const locked = !!dday.done;
  const b = state.bids.get(n.no);
  const savedTxt = b ? `저장 ${fmtDT(new Date(b.updatedAt?.toDate ? b.updatedAt.toDate() : (b.updatedAt || b.savedAt)))}` : "아직 안 넣었습니다";
  const val = b ? comma(b.amount) : "";
  return `<div class="nb" data-no="${esc(n.no)}" data-locked="${locked ? 1 : 0}">
    <div class="nb-head"><b>투찰가 입력</b><span class="saved" data-saved>${esc(savedTxt)}</span></div>
    <div class="nb-row">
      <input class="cu-in mono" data-amount inputmode="numeric" value="${esc(val)}"
        placeholder="${locked ? "—" : "예: 1,100,000"}" ${locked ? "readonly" : ""} aria-label="투찰가(원)">
      <span class="unit">원</span>
      ${locked ? "" : `<button type="button" class="cu-btn sm primary" data-act="save">저장</button>
      <button type="button" class="cu-btn sm" data-act="cancel">취소</button>`}
    </div>
    <div class="nb-confirm" data-confirm hidden>
      <p data-confirm-text></p>
      <div class="row"><button type="button" class="cu-btn sm primary" data-act="confirm">저장</button>
      <button type="button" class="cu-btn sm" data-act="abort">취소</button></div>
    </div>
    ${b ? `<div data-graph></div>` : `<div data-graph hidden></div>`}
    <p class="nb-msg${locked ? " lock" : ""}" data-msg>${locked ? "마감된 공고입니다 — 입력 잠금 (넣어 둔 금액은 그대로 남습니다)" : ""}</p>
  </div>`;
}

function cardHTML(n, kind) {
  const dday = kind === "open" ? ddayOf(n) : null;
  const price = n.est ?? n.bdgt ?? null;
  const region = (REGIONS.find((x) => x[0] === n.reg) || [n.reg, n.reg])[1];
  const when = kind === "open"
    ? `마감 <b>${esc(n.close ? fmtDT(parseDT(n.close) || new Date()) : "—")}</b>`
    : `개찰 <b>${esc((n.openg || "").replace(/-/g, "."))}</b>`;
  const adminLink = state.isAdmin && n.no
    ? `<a class="cu-btn sm" href="analysis.html?no=${encodeURIComponent(n.no)}" target="_blank" rel="noopener">분석</a>` : "";
  const action = kind === "open" && n.url
    ? `<a class="cu-btn primary" href="${esc(n.url)}" target="_blank" rel="noopener">투찰하기</a>`
    : `<span class="cu-badge nc-badge done">마감</span>`;
  return `<article class="nc">
    <div class="nc-top">
      ${dday && !dday.done ? `<span class="nc-badge ${dday.urgent ? "dday" : "soon"}">${esc(dday.label)}</span>` : ""}
      <span class="nc-badge ind">${esc(n.ind || "업종 미상")}</span>
      <span class="nc-badge">${esc(region)}${n.sgg ? " · " + esc(n.sgg) : ""}</span>
      ${kind === "closed" ? `<span class="nc-badge done">개찰 완료</span>` : ""}
    </div>
    <h4>${esc(n.nm)}</h4>
    <p class="nc-meta">${esc(n.org || "발주기관 미상")}<br>
      추정가격 <b>${fmtWon(price)}</b> · ${when}${n.cnt ? ` · 참여 ${n.cnt}곳` : ""}</p>
    <div class="nc-actions">${action}${adminLink}</div>
    ${bidCell(n, kind)}
  </article>`;
}

async function openApp() {
  const c = state.customer;
  show("app");
  $("#view-app").innerHTML = `<div class="cu-card"><div class="cu-skel" style="width:38%;height:24px"></div><div class="cu-skel"></div><div class="cu-skel" style="width:70%"></div></div>`;
  try {
    await loadNotices();
    await loadRateDist();
    const bids = await state.store.listBids(state.user.uid);
    state.bids = new Map(bids.map((b) => [b.id, b]));
  } catch (e) {
    console.error(e);
  }
  await renderApp();
}

function kpiHTML(openRows, urgent, bCnt, lastInfo) {
  const pctOf = (a, b) => (b ? Math.max(2, Math.min(100, Math.round((a / b) * 100))) : 0);
  const last = lastInfo
    ? `<div class="kpi wide">
         <div class="k">최근 입력 공고의 위치</div>
         <div class="v">낮은 쪽 ${lastInfo.rank}번째</div>
         <div class="gauge" role="img" aria-label="과거 낙찰 ${lastInfo.n}건 중 낮은 쪽에서 ${lastInfo.rank}번째"><i style="left:${lastInfo.pos}%"></i></div>
         <div class="d">${esc(lastInfo.name)} · 과거 낙찰 ${nf.format(lastInfo.n)}건 중 낮은 순서</div>
       </div>`
    : `<div class="kpi wide">
         <div class="k">최근 입력 공고의 위치</div>
         <div class="v" style="color:var(--muted)">아직 없음</div>
         <div class="gauge is-empty"><i></i></div>
         <div class="d">투찰가를 저장하면 과거 낙찰률 위의 위치로 보여 줍니다.</div>
       </div>`;
  return `<div class="kpis" id="kpis">
    <div class="kpi">
      <div class="k">마감 3일 안</div><div class="v">${urgent}건</div>
      <div class="kbar"><i style="width:${pctOf(urgent, openRows.length)}%"></i></div>
      <div class="d">마감 전 공고 ${openRows.length}건 중</div>
    </div>
    <div class="kpi">
      <div class="k">투찰가 넣은 공고</div><div class="v">${bCnt}건</div>
      <div class="kbar"><i style="width:${pctOf(bCnt, openRows.length || bCnt)}%"></i></div>
      <div class="d">마감 전 공고 ${openRows.length}건 중</div>
    </div>
    ${last}
  </div>`;
}

function currentRows() {
  const c = state.customer;
  const now = Date.now();
  let rows = (state.notices?.open || []).filter((n) => matchNotice(n, c) && (parseDT(n.close)?.getTime() || 0) > now);
  const ff = fieldFilter(rows, c);
  return { rows: ff.rows.sort((a, b) => (parseDT(a.close)?.getTime() || 0) - (parseDT(b.close)?.getTime() || 0)), note: ff.note };
}

function latestBidInfo(rows) {
  if (!state.bids.size) return null;
  const arr = [...state.bids.values()].map((b) => ({
    b, t: (b.updatedAt?.toDate ? b.updatedAt.toDate().getTime() : (b.updatedAt || b.savedAt || 0)),
  })).sort((x, y) => y.t - x.t);
  const latest = arr[0]?.b;
  const n = latest && (state.byNo.get(latest.noticeNo) || rows.find((x) => x.no === latest.noticeNo));
  const peer = n && peerOf(n);
  const base = n && baseOf(n);
  if (!n || !peer || !base) return null;
  const my = Math.round((latest.amount / base) * 1000);
  const below = peer.r.filter((v) => v < my).length;
  return { rank: below + 1, pos: Math.round((below / peer.r.length) * 100), n: peer.n, name: n.nm };
}

function refreshKpi() {
  const box = $("#kpis");
  if (!box) return;
  const { rows } = currentRows();
  const now = Date.now();
  const urgent = rows.filter((n) => { const t = parseDT(n.close)?.getTime() || 0; return t > now && t - now < 3 * 86400000; }).length;
  box.outerHTML = kpiHTML(rows, urgent, state.bids.size, latestBidInfo(rows));
}

function renderApp() {
  const c = state.customer;
  const cond = c.conditions || {};
  const nt = state.notices || { open: [], closed: [] };
  const now = Date.now();
  let openRows = nt.open.filter((n) => matchNotice(n, c) && (parseDT(n.close)?.getTime() || 0) > now);
  const ff = fieldFilter(openRows, c);
  openRows = ff.rows.sort((a, b) => (parseDT(a.close)?.getTime() || 0) - (parseDT(b.close)?.getTime() || 0));
  const closedRows = nt.closed.filter((n) => matchNotice(n, c)).slice(0, 10);
  state.byNo = new Map([...openRows, ...closedRows].map((n) => [n.no, n]));
  const regs = (cond.regions || []).map((r) => (REGIONS.find((x) => x[0] === r) || [r, r])[1]);
  const hasCond = !!(cond.types?.length || cond.regions?.length || cond.priceMin || cond.priceMax || c.fields?.length);
  const bCnt = state.bids.size;
  const urgent = openRows.filter((n) => {
    const t = parseDT(n.close)?.getTime() || 0;
    return t > now && t - now < 3 * 86400000;
  }).length;

  /* 가장 최근에 저장한 투찰가의 백분위 */
  let lastInfo = null;
  if (bCnt) {
    const arr = [...state.bids.values()].map((b) => ({
      b, t: (b.updatedAt?.toDate ? b.updatedAt.toDate().getTime() : (b.updatedAt || b.savedAt || 0)),
    })).sort((x, y) => y.t - x.t);
    const latest = arr[0]?.b;
    const n = latest && state.byNo.get(latest.noticeNo);
    const peer = n && peerOf(n);
    const base = n && baseOf(n);
    if (n && peer && base) {
      const my = Math.round((latest.amount / base) * 1000);
      const below = peer.r.filter((v) => v < my).length;
      lastInfo = { rank: below + 1, pos: Math.round((below / peer.r.length) * 100), n: peer.n, name: n.nm };
    }
  }

  $("#view-app").innerHTML = `
    <div class="cu-rule">
      <i aria-hidden="true">✓</i>
      <p><b>${esc(c.company || "")}</b> — 관리자 승인 완료.
        <small>${c.adminChecks?.userRegAt ? "나라장터 이용자 등록·사업자등록증 확인됨." : "조건에 맞는 공고가 계속 모입니다."}</small></p>
    </div>

    <div class="cu-card" style="padding-bottom:20px">
      <div class="cu-head">
        <h2>내공고</h2>
      </div>
      ${kpiHTML(openRows, urgent, bCnt, lastInfo)}
      <p class="cu-count" style="margin-top:16px">조건에 맞는 마감 전 공고 <b>${openRows.length}건</b> · 최근 개찰 공고 ${closedRows.length}건 · 넣어 둔 투찰가 ${bCnt}건</p>
      ${hasCond ? `<div class="cu-condline">
        <span>업종 ${cond.types?.length ? esc(cond.types.join(" · ")) : "전체"}</span>
        <span>지역 ${regs.length ? esc(regs.join(" · ")) : "전체"}</span>
        <span>추정가격 ${cond.priceMin || cond.priceMax ? fmtWon(cond.priceMin) + " ~ " + fmtWon(cond.priceMax) : "전체"}</span>
        ${c.fields?.length ? `<span>투찰 분야 ${esc(c.fields.join(" · "))}</span>` : ""}
      </div>` : `<p class="cu-note">희망 조건이 아직 없어 <b>전국 전체 공고</b>를 보여 드립니다. 조건은 관리자가 승인할 때 맞춰 드립니다.</p>`}
      ${ff.note ? `<p class="cu-note" style="color:var(--amber);font-weight:700">${esc(ff.note)}</p>` : ""}
    </div>

    <div class="cu-sec"><h3>마감 전 공고</h3><span>마감 임박순 · 자료 ${esc((nt.builtAt || "").slice(0, 16).replace("T", " "))} 기준</span></div>
    ${openRows.length ? openRows.map((n) => cardHTML(n, "open")).join("")
      : `<div class="cu-card"><p class="lead" style="margin:0">지금 조건에 맞는 <b>마감 전 공고가 없습니다.</b>
         새 공고는 하루 한 번 새로 받아 옵니다. 조건을 넓히면 더 많이 보입니다.</p></div>`}

    <div class="cu-sec"><h3>최근 개찰 공고</h3><span>참고용 · 이미 마감된 공고</span></div>
    ${closedRows.length ? closedRows.map((n) => cardHTML(n, "closed")).join("")
      : `<div class="cu-card"><p class="lead" style="margin:0">조건에 맞는 최근 개찰 공고가 없습니다.</p></div>`}

    <p class="cu-note" style="margin:26px 0 0;text-align:center">
      실제 투찰은 <b>나라장터</b>에서 본인 인증서로 합니다. 여기 적은 투찰가는 본인 기록용으로만 저장됩니다.
    </p>`;

  bindBidUI();
  paintAllGraphs();
}

/* 이미 넣어 둔 투찰가의 위치 그래프를 그려 둔다 */
function paintAllGraphs() {
  $$("#view-app .nb").forEach((cell) => {
    const n = state.byNo.get(cell.dataset.no);
    const b = state.bids.get(cell.dataset.no);
    const box = cell.querySelector("[data-graph]");
    if (!box) return;
    if (n && b) { box.innerHTML = rateGraphHTML(n, b.amount); box.hidden = false; }
    else { box.innerHTML = ""; box.hidden = true; }
  });
}

/* ---------------- 투찰가 입력 ---------------- */
function bindBidUI() {
  const root = $("#view-app");
  if (!root) return;
  root.addEventListener("click", async (e) => {
    const btn = e.target.closest("[data-act]");
    if (!btn) return;
    const cell = btn.closest(".nb");
    if (!cell) return;
    const noticeNo = cell.dataset.no;
    const kind = btn.dataset.act;
    const input = cell.querySelector("[data-amount]");
    const msg = cell.querySelector("[data-msg]");
    const confirm = cell.querySelector("[data-confirm]");

    if (kind === "save") {
      const amt = digits(input.value);
      msg.className = "nb-msg";
      if (!amt || +amt <= 0) { msg.textContent = "금액을 숫자로 적어 주세요."; msg.classList.add("err"); return; }
      cell.querySelector("[data-confirm-text]").textContent = `${nf.format(+amt)}원으로 저장할까요?`;
      confirm.hidden = false;
      return;
    }
    if (kind === "abort") { confirm.hidden = true; return; }
    if (kind === "cancel") {
      const b = state.bids.get(noticeNo);
      input.value = b ? comma(b.amount) : "";
      msg.className = "nb-msg"; msg.textContent = "";
      confirm.hidden = true;
      return;
    }
    if (kind === "confirm") {
      const amt = digits(input.value);
      const card = cell.closest(".nc");
      const n = card?.querySelector("h4")?.textContent || "";
      const meta = card?.querySelector(".nc-meta")?.textContent || "";
      btn.disabled = true;
      try {
        await state.store.saveBid(state.user.uid, {
          noticeNo, noticeName: n,
          noticeOrg: meta.split("\n")[0] || "",
          amount: +amt,
          savedAt: state.bids.get(noticeNo)?.savedAt || Date.now(),
        });
        const rows = await state.store.listBids(state.user.uid);
        state.bids = new Map(rows.map((b) => [b.id, b]));
        const b = state.bids.get(noticeNo);
        cell.querySelector("[data-saved]").textContent = "저장 " + fmtDT(new Date(b.updatedAt?.toDate ? b.updatedAt.toDate() : Date.now()));
        input.value = comma(b.amount);
        confirm.hidden = true;
        msg.className = "nb-msg ok";
        msg.textContent = "저장했습니다.";
        toast("투찰가를 저장했습니다.");
        const notice = state.byNo.get(noticeNo);
        const box = cell.querySelector("[data-graph]");
        if (box && notice) { box.innerHTML = rateGraphHTML(notice, b.amount); box.hidden = false; }
        refreshKpi();
      } catch (err) {
        console.error(err);
        msg.className = "nb-msg err";
        msg.textContent = "저장 안 됐습니다 — 다시 시도해 주세요.";
      } finally {
        btn.disabled = false;
      }
    }
  });
  root.addEventListener("input", (e) => {
    const input = e.target.closest("[data-amount]");
    if (!input) return;
    const pos = input.value.length - input.selectionStart;
    const raw = digits(input.value).slice(0, 12);
    input.value = comma(raw);
    try { input.setSelectionRange(input.value.length - pos, input.value.length - pos); } catch (er) {}
  });
}

/* ---------------- 시작 ---------------- */
function bindAuthUI() {
  $("#btn-google")?.addEventListener("click", doGoogle);
  $("#cu-logout")?.addEventListener("click", doSignOut);
}

async function bootDemo(demo) {
  state.demo = demo;
  state.store = demoStore();
  const cust = await state.store.getCustomer("demo-uid");
  state.user = { uid: "demo-uid", email: "demo@example.com", displayName: "김데모" };
  if (demo === "admin") { state.user.email = "leelees83@naver.com"; state.user.displayName = "관리자"; state.isAdmin = true; }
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
