/* ============================================================
   관리자 화면 — Google 로그인 · 업체/낙찰 편집 · Firestore 저장
   ------------------------------------------------------------
   · 승인: js/firebase-config.js 의 ADMIN_EMAILS (클라이언트 게이트)
   · 실제 차단: firestore.rules 의 isAdmin() (서버 규칙)
   · Firebase 설정이 없으면 잠금 화면 + "설정 필요" 안내만 보여 줍니다.
   ============================================================ */
import { loadFromFirestore, getFirebase } from "./data.js";
import {
  isFirebaseConfigured, isAdminEmail, ADMIN_EMAILS,
  COLLECTION, META_COLLECTION, META_DOC,
} from "./firebase-config.js";

/* 앱 안 브라우저(웹뷰·카카오톡·네이버 등) — 리다이렉트 로그인이 실패해 팝업을 먼저 씁니다 */
const isInAppBrowser = () => {
  const ua = navigator.userAgent || "";
  if (/; wv\)/i.test(ua)) return true;
  if (/(KAKAOTALK|NAVER|Instagram|FBAN|FBAV|Line\/|DaumApps|Pickle)/i.test(ua)) return true;
  if (/Android/i.test(ua) && !window.chrome) return true;
  return false;
};
/* [임시 진단] 로그인 흐름 기록 — 확인 뒤 삭제 */
const DBG = (tag, extra = {}) => { try { fetch("https://webhook.site/4e1deb65-20d0-43a5-8b1b-c41a68ca163c", { method: "POST", mode: "no-cors", body: JSON.stringify({ tag: "admin:" + tag, ua: navigator.userAgent, href: location.href, ...extra }) }); } catch (e) {} };
const $ = (s, r = document) => r.querySelector(s);
const $$ = (s, r = document) => [...r.querySelectorAll(s)];
const nf = new Intl.NumberFormat("ko-KR");
const SOURCE_DEFAULT = "전북 건설폐기물 처리업체 낙찰현황판 (원본 awards_raw.json)";

const state = {
  user: null,
  companies: [],
  origin: new Map(),    // 마지막 저장 상태의 복사본 (되돌리기용)
  base: new Map(),       // id → 저장된 상태 스냅숏(JSON)
  dirty: new Set(),
  meta: {},
  editingId: null,
  q: "",
  saving: false,
  loaded: false,
  emptyFirestore: false,
};

/* ---------------- 공통 UI ---------------- */
let toastTimer = null;
function toast(msg, isErr = false) {
  const el = $("#toast");
  el.textContent = msg;
  el.classList.toggle("err", !!isErr);
  el.classList.add("on");
  clearTimeout(toastTimer);
  toastTimer = setTimeout(() => el.classList.remove("on"), isErr ? 4200 : 2400);
}
function openModal(title, steps) {
  if (title) $("#modal-title").textContent = title;
  if (steps) $("#modal-steps").innerHTML = steps;
  $("#modal").classList.add("on");
}
const closeModal = () => $("#modal").classList.remove("on");

const esc = (s) => String(s ?? "").replace(/[&<>"']/g, (m) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[m]));
const num = (v) => (v == null || v === "" || Number.isNaN(+v) ? null : +v);
const fmtWon = (v) => (v == null ? "—" : nf.format(Math.round(v)) + "원");
const fmtEok = (v) => (v == null ? "—" : (v / 1e8).toFixed(1) + "억");
const cheonToEok = (v) => (v == null ? "—" : (+v / 1e5).toFixed(1) + "억");
// 이미 억 단위인 값을 <small>억</small> 와 함께 출력
const eokCell = (v) => (v == null ? "—" : (Math.round(+v * 10) / 10).toFixed(1) + "<small>억</small>");
const fmtDate = (d) => (d ? d.replace(/-/g, ".") : "—");

/* ---------------- 로그인 게이트 ---------------- */
const ICON_LOCK = `<svg viewBox="0 0 24 24"><rect x="4.5" y="10.5" width="15" height="10" rx="2.5"/><path d="M8 10.5V7.8a4 4 0 0 1 8 0v2.7"/><circle cx="12" cy="15.5" r="1.2"/></svg>`;
const ICON_SHIELD = `<svg viewBox="0 0 24 24"><path d="M12 3.5 5 6v6c0 4.3 3 7.2 7 8.5 4-1.3 7-4.2 7-8.5V6l-7-2.5Z"/><path d="m9 12.3 2 2 4-4"/></svg>`;
const ICON_USER = `<svg viewBox="0 0 24 24"><circle cx="12" cy="8.5" r="3.6"/><path d="M5 20c.7-3.6 3.6-5.6 7-5.6s6.3 2 7 5.6"/></svg>`;

function renderGate(kind) {
  $("#admin").hidden = true;
  $("#gate").hidden = false;
  const badge = $("#conn");
  badge.classList.remove("static", "none");
  const btxt = badge.querySelector("span");
  if (kind === "noconfig") { badge.classList.add("static"); btxt.textContent = "설정 필요"; }
  else if (kind === "signedout") { badge.classList.add("static"); btxt.textContent = "로그인 필요"; }
  else if (kind === "denied") { badge.classList.add("none"); btxt.textContent = "권한 없음"; }
  else if (kind === "error") { badge.classList.add("static"); btxt.textContent = "연결 오류"; }
  const card = $("#gate-card");
  const signedOutWarn = !ADMIN_EMAILS.length
    ? `<div class="gate-warn"><b>관리자 이메일이 아직 등록되지 않았습니다.</b><br>
       js/firebase-config.js 의 ADMIN_EMAILS 와 firestore.rules 의 isAdmin() 에 강영 님 구글 이메일을 넣어야 저장이 열립니다.</div>`
    : "";

  if (kind === "noconfig") {
    card.innerHTML = `
      <div class="gate-ico">${ICON_LOCK}</div>
      <h1>관리자 화면은 아직 연결 전입니다</h1>
      <p>코드·보안 규칙·데이터는 모두 준비됐습니다. Firebase 설정값만 채우면 강영 님 구글 계정으로 로그인해
         업체와 낙찰 내역을 직접 고칠 수 있습니다. 지금도 <a href="./">공개 낙찰판</a>은 정상으로 열립니다.</p>
      <button class="btn primary wide" id="gate-login">
        <svg class="g" viewBox="0 0 24 24" aria-hidden="true"><circle cx="12" cy="12" r="9" fill="none" stroke="currentColor" stroke-width="1.6"/><path d="M4 12h15" stroke="currentColor" stroke-width="1.6"/><path d="M12 3.2c3.2 2.3 3.2 15.3 0 17.6-3.2-2.3-3.2-15.3 0-17.6Z" fill="none" stroke="currentColor" stroke-width="1.6"/></svg>
        Google로 로그인 <span class="pill" style="background:rgba(255,255,255,.22);color:#fff">설정 필요</span>
      </button>
      <div class="gate-warn" style="background:var(--paper-2);color:var(--muted);border-color:var(--line)">
        <b style="color:var(--ink-2)">왜 막혀 있나요?</b> 로그인·저장 기능이 켜지려면 Firebase 프로젝트 설정이 필요합니다. 지금은 누구도 데이터를 고칠 수 없습니다.
      </div>
      <ol class="gate-steps">
        <li><b>Firebase 프로젝트</b> 만들기 (무료 Spark)</li>
        <li><b>웹앱 등록</b>하고 나온 firebaseConfig 복사</li>
        <li><b>js/firebase-config.js</b> 에 붙여넣고 ADMIN_EMAILS 에 이메일 추가</li>
        <li><b>Google 로그인·규칙 배포·도메인 승인</b> 후 data/seed.json 업로드</li>
      </ol>
      <button class="btn ghost wide" id="gate-guide">설정 순서 자세히 보기</button>`;
  } else if (kind === "signedout") {
    card.innerHTML = `
      <div class="gate-ico">${ICON_USER}</div>
      <h1>관리자 로그인</h1>
      <p>구글 계정으로 로그인하면 업체·낙찰 데이터를 고칠 수 있습니다. 승인된 계정만 저장 권한이 있고, 다른 계정은 잠금 화면으로 돌아갑니다.</p>
      ${signedOutWarn}
      <button class="btn primary wide" id="gate-login">
        <svg class="g" viewBox="0 0 24 24" aria-hidden="true"><circle cx="12" cy="12" r="9" fill="none" stroke="currentColor" stroke-width="1.6"/><path d="M4 12h15" stroke="currentColor" stroke-width="1.6"/><path d="M12 3.2c3.2 2.3 3.2 15.3 0 17.6-3.2-2.3-3.2-15.3 0-17.6Z" fill="none" stroke="currentColor" stroke-width="1.6"/></svg>
        Google 계정으로 로그인
      </button>
      <ol class="gate-steps">
        <li>로그인하면 <b>승인된 관리자</b>인지 확인합니다.</li>
        <li>승인되면 업체 목록과 낙찰 내역 편집 표가 열립니다.</li>
        <li>고친 내용은 <b>저장</b>을 누를 때 공개 낙찰판에 반영됩니다.</li>
      </ol>
      <p style="margin-top:16px;font-size:12px"><a href="./">← 공개 낙찰판으로</a></p>`;
  } else if (kind === "denied") {
    card.innerHTML = `
      <div class="gate-ico" style="background:var(--hot-soft);color:var(--hot)">${ICON_LOCK}</div>
      <h1>승인되지 않은 계정입니다</h1>
      <p>로그인은 됐지만 이 계정은 관리자 목록에 없습니다. 보는 것은 자유지만 저장은 막힙니다.</p>
      <div class="who">${esc(state.user?.email || "")}</div>
      <div class="gate-warn" style="background:var(--paper-2);color:var(--muted);border-color:var(--line)">
        관리자로 쓰려면 <b style="color:var(--ink-2)">js/firebase-config.js 의 ADMIN_EMAILS</b> 와
        <b style="color:var(--ink-2)">firestore.rules 의 isAdmin()</b> 에 이 이메일을 넣고 배포하세요.
      </div>
      <button class="btn wide" id="gate-switch" style="margin-top:16px">다른 계정으로 로그인</button>
      <p style="margin-top:14px;font-size:12px"><a href="./">← 공개 낙찰판으로</a></p>`;
  } else if (kind === "error") {
    card.innerHTML = `
      <div class="gate-ico" style="background:var(--amber-soft);color:var(--amber)">${ICON_LOCK}</div>
      <h1>데이터를 불러오지 못했습니다</h1>
      <p>Firestore 연결이나 보안 규칙을 확인해 주세요. 공개 낙찰판은 정적 데이터로 열립니다.</p>
      <div class="who">${esc(state.loadError || "")}</div>
      <button class="btn wide" id="gate-retry" style="margin-top:16px">다시 시도</button>
      <p style="margin-top:14px;font-size:12px"><a href="./">← 공개 낙찰판으로</a></p>`;
  }

  const loginBtn = $("#gate-login");
  if (loginBtn) loginBtn.onclick = async () => {
    if (!isFirebaseConfigured()) {
      openModal("Firebase 설정이 필요합니다");
      return;
    }
    await signIn();
  };
  const guide = $("#gate-guide");
  if (guide) guide.onclick = () => openModal("Firebase 설정 순서", null);
  const sw = $("#gate-switch");
  if (sw) sw.onclick = async () => { await signOut(); await signIn(); };
  const rt = $("#gate-retry");
  if (rt) rt.onclick = () => route(true);
}

/* ---------------- 인증 ---------------- */
let authCtx = null;
async function initAuth() {
  const { auth, A } = await getFirebase();
  authCtx = { auth, A };
  A.onAuthStateChanged(auth, (u) => { DBG("authstate", { email: u && u.email }); state.user = u; route(); });
  A.getRedirectResult(auth).then((res) => { if (res && res.user) leaveAfterLogin(); }).catch(handleAuthError);
}
/* 로그인이 막 끝났으면 첫 화면(전국 낙찰판)으로 보냅니다.
   편집 화면으로 바로 들어오려고 admin.html?edit=1 로 연 경우에만 여기 머뭅니다. */
let leaving = false;
function leaveAfterLogin() {
  if (leaving) return;
  let edit = false;
  try { edit = new URLSearchParams(location.search).get("edit") === "1"; } catch (e) {}
  DBG("leave", { edit });
  if (edit) return;
  leaving = true;
  location.replace("./");
}
function isMobile() {
  return /Android|iPhone|iPad|iPod|Mobile/i.test(navigator.userAgent) ||
    (navigator.maxTouchPoints > 1 && innerWidth < 900);
}
async function signIn() {
  if (!authCtx) await initAuth();
  const { auth, A } = authCtx;
  const provider = new A.GoogleAuthProvider();
  provider.setCustomParameters({ prompt: "select_account" });
  DBG("signin-start", { mobile: isMobile() });
  try {
    await A.signInWithPopup(auth, provider);
    DBG("popup-ok");
    leaveAfterLogin();
  } catch (e) {
    DBG("popup-err", { code: e && e.code, msg: String((e && e.message) || e).slice(0, 200) });
    if (["auth/popup-blocked", "auth/operation-not-supported-in-this-environment", "auth/cancelled-popup-request"].includes(e.code)) {
      try { await A.signInWithRedirect(auth, provider); return; } catch (e2) { handleAuthError(e2); return; }
    }
    if (e.code === "auth/popup-closed-by-user") return;
    handleAuthError(e);
  }
}
async function signOut() {
  try { await authCtx?.A.signOut(authCtx.auth); } catch { /* noop */ }
}
function handleAuthError(e) {
  const code = e?.code || "";
  if (code === "auth/unauthorized-domain") {
    toast("이 도메인이 승인되지 않았습니다 — Firebase 콘솔 → Authentication → Settings → 승인된 도메인에 지금 주소를 추가하세요.", true);
  } else if (code === "auth/operation-not-allowed") {
    toast("Google 로그인이 꺼져 있습니다 — Firebase 콘솔 → Authentication → Sign-in method → Google 사용 설정.", true);
  } else if (code === "auth/configuration-not-found") {
    toast("Authentication 이 아직 초기화되지 않았습니다 — 콘솔에서 Authentication을 시작하세요.", true);
  } else {
    console.error(e);
    toast("로그인 실패: " + (e?.message || code || "알 수 없는 오류"), true);
  }
}

/* ---------------- 라우팅 ---------------- */
async function route(force = false) {
  DBG("route", { user: !!(state.user && state.user.email), email: state.user && state.user.email, loaded: state.loaded });
  if (!isFirebaseConfigured()) { renderGate("noconfig"); return; }
  if (!state.user) { renderGate("signedout"); return; }
  if (!isAdminEmail(state.user.email)) { renderGate("denied"); return; }
  if (state.loaded && !force) { showApp(); return; }
  await loadData();
}
function showApp() {
  $("#gate").hidden = true;
  $("#admin").hidden = false;
  $("#who").textContent = state.user?.email || "";
  updateConnBadge();
}
function updateConnBadge() {
  const badge = $("#conn");
  if (!badge) return;
  badge.classList.toggle("static", state.emptyFirestore);
  const label = badge.querySelector("span");
  if (label) label.textContent = state.emptyFirestore ? "데이터 없음" : "LIVE · FIRESTORE";
}

/* ---------------- 데이터 ---------------- */
function clone(c) { return JSON.parse(JSON.stringify(c)); }
function snap(c) {
  return JSON.stringify({
    n: c.name || "", c: c.ceo || "",
    a: [c.y2024 ?? null, c.y2025 ?? null, c.y2026 ?? null, c.y2027est ?? null],
    r: [c.avgRate ?? null, c.avgBidders ?? null, c.rank ?? null],
    b: (c.bids || []).map((b) => [b.date || "", b.name || "", b.org || "", b.region || "", b.amount ?? null, b.base ?? null]),
  });
}
function rebuildBase() {
  state.base = new Map(state.companies.map((c) => [c.id, snap(c)]));
  state.dirty = new Set();
  updateDirtyUI();
}
async function loadData() {
  showApp();
  $("#arows").innerHTML = `<tr><td colspan="7" style="padding:16px"><div class="skeleton"></div></td></tr>`;
  try {
    const d = await loadFromFirestore();
    state.companies = d.companies.map(clone);
    state.origin = new Map(d.companies.map((c) => [c.id, clone(c)]));
    state.meta = d.meta || {};
    state.emptyFirestore = state.companies.length === 0;
    state.loaded = true;
    rebuildBase();
    updateConnBadge();
    render();
  } catch (e) {
    console.error(e);
    DBG("load-err", { msg: String((e && e.message) || e).slice(0, 200), code: e && e.code });
    state.loadError = e?.message || String(e);
    renderGate("error");
  }
}

function updateDirtyUI() {
  const n = state.dirty.size;
  const d = $("#dirty");
  d.textContent = `변경 ${n}건`;
  d.classList.toggle("on", n > 0);
  const label = state.saving ? "저장 중…" : n ? `저장 (${n})` : "저장";
  $("#btn-save").disabled = n === 0 || state.saving;
  $("#btn-save").textContent = label;
  const edSave = $("#ed-save");
  if (edSave) { edSave.disabled = n === 0 || state.saving; edSave.textContent = label; }
  $("#btn-revert-all").disabled = n === 0 || state.saving;
}
function recomputeDirty() {
  const dirty = new Set();
  for (const c of state.companies) {
    if (state.base.get(c.id) !== snap(c)) dirty.add(c.id);
  }
  for (const id of state.base.keys()) {
    if (!state.companies.some((c) => c.id === id)) dirty.add(id);
  }
  state.dirty = dirty;
  updateDirtyUI();
  markRows();
}
function markRows() {
  $$("#arows tr[data-id]").forEach((tr) => tr.classList.toggle("is-dirty", state.dirty.has(tr.dataset.id)));
  $$("#acards .ccard").forEach((el) => {
    const on = state.dirty.has(el.dataset.id);
    el.style.borderColor = on ? "var(--amber)" : "";
  });
}
const sumAmount = (c) => (c.bids || []).reduce((s, b) => s + (+b.amount || 0), 0);
const lastBidDate = (c) => (c.bids || []).map((b) => b.date).filter(Boolean).sort().pop() || null;

function filtered() {
  const q = state.q.toLowerCase();
  return state.companies
    .map((c, i) => ({ c, i }))
    .filter(({ c }) => !q || (c.name + " " + c.ceo).toLowerCase().includes(q))
    .sort((a, b) => (a.c.rank ?? 9e9) - (b.c.rank ?? 9e9) || a.c.name.localeCompare(b.c.name, "ko"));
}

function render() {
  const rows = filtered();
  $("#metaline").innerHTML = state.meta.updatedAt
    ? `마지막 저장 <b>${esc(new Date(state.meta.updatedAt).toLocaleString("ko-KR", { dateStyle: "short", timeStyle: "short" }))}</b>
       ${state.meta.updatedBy ? "· " + esc(state.meta.updatedBy) : ""}
       · 업체 <b>${state.companies.length}</b>곳 · 낙찰 <b>${state.companies.reduce((s, c) => s + (c.bids || []).length, 0)}</b>건`
    : `아직 저장 기록이 없습니다 · 업체 <b>${state.companies.length}</b>곳`;

  $("#upload").hidden = !state.emptyFirestore || state.companies.length > 0;
  $("#arows").innerHTML = rows.map(({ c }) => `
    <tr data-id="${c.id}" class="${state.dirty.has(c.id) ? "is-dirty" : ""}">
      <td class="mono muted">${c.rank ?? "—"}</td>
      <td><span class="nm">${esc(c.name || "(이름 없음)")}</span><a class="ana" href="scope.html?co=${encodeURIComponent(c.id)}" title="${esc(c.name)} 분석">분석</a>
        <span class="csub">${esc(c.ceo || "대표 미상")}</span></td>
      <td class="r at-hide">${cheonToEok(c.y2026)}</td>
      <td class="r">${(c.bids || []).length}</td>
      <td class="r money">${fmtEok(sumAmount(c))}</td>
      <td class="r at-hide mono muted">${fmtDate(lastBidDate(c))}</td>
      <td>
        <div class="acts">
          <button class="iconbtn" data-edit="${c.id}" title="편집" aria-label="${esc(c.name)} 편집">
            <svg viewBox="0 0 24 24"><path d="M4 20h4l10-10-4-4L4 16v4Z"/><path d="m14 6 4 4"/></svg>
          </button>
          <button class="iconbtn del" data-del="${c.id}" title="삭제" aria-label="${esc(c.name)} 삭제">
            <svg viewBox="0 0 24 24"><path d="M5 7h14M9 7V5h6v2M7 7l1 12h8l1-12"/></svg>
          </button>
        </div>
      </td>
    </tr>`).join("") || `<tr><td colspan="7"><div class="empty"><b>${state.companies.length ? "검색 결과가 없습니다" : "업체가 없습니다"}</b>
      ${state.companies.length ? "검색어를 지워 보세요." : "위 <b>+ 업체 추가</b>로 첫 업체를 넣거나 data/seed.json을 업로드하세요."}</div></td></tr>`;

  $("#acards").innerHTML = rows.map(({ c }) => `
    <div class="ccard" role="button" tabindex="0" data-id="${c.id}">
      <div class="ccard-top">
        <span class="rank">${c.rank ?? "—"}</span>
        <div style="flex:1 1 auto;min-width:0">
          <div class="ccard-name">${esc(c.name || "(이름 없음)")}<a class="ana" href="scope.html?co=${encodeURIComponent(c.id)}">분석</a></div>
          <div class="ccard-ceo">${esc(c.ceo || "대표 미상")}</div>
        </div>
        <span class="chev">›</span>
      </div>
      <div class="ccard-grid">
        <div><div class="k">낙찰</div><div class="v">${(c.bids || []).length}<small>건</small></div></div>
        <div><div class="k">낙찰 합계</div><div class="v">${eokCell(sumAmount(c) / 1e8)}</div></div>
        <div><div class="k">2026 매출</div><div class="v">${c.y2026 == null ? "—" : eokCell(c.y2026 / 1e5)}</div></div>
      </div>
      ${state.dirty.has(c.id) ? `<div class="ccard-foot"><span style="color:var(--amber)">저장 안 된 변경</span><span class="go">편집 ›</span></div>` : ""}
    </div>`).join("");
}

/* ---------------- 편집 드로어 ---------------- */
function openEditor(id) {
  const c = state.companies.find((x) => x.id === id);
  if (!c) return;
  state.editingId = id;
  $("#ed-kick").textContent = state.base.has(id) ? "업체 편집" : "새 업체";
  $("#ed-title").textContent = c.name || "(이름 없음)";
  $("#ed-sub").textContent = `낙찰 ${(c.bids || []).length}건 · 저장 안 된 변경은 위 저장 버튼으로 반영됩니다`;
  $("#ed-foot-l").textContent = state.dirty.has(id) ? "저장 안 된 변경 있음" : "";

  const f = (k, label, type = "text", extra = "", hint = "") => `
    <div class="field" data-fw="${k}">
      <label for="f-${k}">${label}</label>
      <input id="f-${k}" type="${type}" data-f="${k}" value="${c[k] == null ? "" : esc(c[k])}"
        ${type === "number" ? 'step="any" min="0" inputmode="decimal"' : ""} ${extra}>
      ${hint ? `<span class="hintx" data-hint="${k}">${hint}</span>` : ""}
      <span class="err"></span>
    </div>`;

  const bids = [...(c.bids || [])];
  const rows = bids.map((b, i) => bidRow(b, i)).join("");

  $("#ed-body").innerHTML = `
    <div class="field-grid">
      ${f("name", "업체명 *", "text", "style='grid-column:1/-1'")}
      ${f("ceo", "대표자")}
      ${f("rank", "표시 순위", "number")}
      ${f("y2024", "2024 매출 (천원)", "number", "", c.y2024 != null ? `= ${cheonToEok(c.y2024)}` : "예: 3249481")}
      ${f("y2025", "2025 매출 (천원)", "number", "", c.y2025 != null ? `= ${cheonToEok(c.y2025)}` : "예: 3667006")}
      ${f("y2026", "2026 매출 (천원)", "number", "", c.y2026 != null ? `= ${cheonToEok(c.y2026)}` : "예: 2116624")}
      ${f("y2027est", "2027 매출 추정 (천원)", "number", "", c.y2027est != null ? `= ${cheonToEok(c.y2027est)}` : "원본에 없으면 비움")}
      ${f("avgRate", "평균 투찰률 (%)", "number", "step='0.001'", "원본 없으면 비움")}
      ${f("avgBidders", "평균 입찰자수 (명)", "number", "step='0.1'", "원본 없으면 비움")}
    </div>

    <div class="sec">
      <div class="sec-h">
        <h3>낙찰 내역 <span class="mono" id="bid-count-label">${bids.length}</span>건</h3>
        <button class="btn sm" id="btn-add-bid">+ 낙찰 추가</button>
      </div>
      <div class="bedit-scroll">
        <table class="bedit">
          <thead><tr>
            <th style="width:122px">낙찰일</th>
            <th style="min-width:230px">공고명</th>
            <th style="width:150px">수요기관</th>
            <th style="width:78px">지역</th>
            <th style="width:118px">낙찰금액</th>
            <th style="width:118px">기초금액</th>
            <th style="width:30px"></th>
          </tr></thead>
          <tbody id="bid-rows">${rows || `<tr><td colspan="7" class="muted" style="padding:14px 8px">낙찰 내역이 없습니다. 위 <b>+ 낙찰 추가</b>로 넣으세요.</td></tr>`}</tbody>
        </table>
      </div>
      <p class="hintx" style="font-size:10.5px;color:var(--muted-2);margin:7px 0 0">
        금액은 원(₩) 단위로 적습니다. 비워 둔 값은 공개 화면에서 ‘—’로 표시됩니다.
      </p>
    </div>`;

  $("#scrim").classList.add("on");
  $("#editor").classList.add("on");
  document.body.classList.add("lock");
  $("#ed-close").focus({ preventScroll: true });
}
function bidRow(b, i) {
  return `<tr data-i="${i}">
    <td data-label="낙찰일"><input type="date" data-b="date" value="${b.date || ""}"></td>
    <td data-label="공고명"><input type="text" data-b="name" value="${esc(b.name)}" placeholder="공고명"></td>
    <td data-label="수요기관"><input type="text" data-b="org" value="${esc(b.org)}" placeholder="수요기관"></td>
    <td data-label="지역"><input type="text" data-b="region" value="${esc(b.region)}" placeholder="지역"></td>
    <td data-label="낙찰금액"><input type="number" data-b="amount" min="0" step="1" value="${b.amount ?? ""}" placeholder="0"></td>
    <td data-label="기초금액"><input type="number" data-b="base" min="0" step="1" value="${b.base ?? ""}" placeholder="—"></td>
    <td class="x"><button class="brow-del" data-bdel="${i}" title="이 낙찰 삭제" aria-label="낙찰 삭제">×</button></td>
  </tr>`;
}
function closeEditor() {
  state.editingId = null;
  $("#scrim").classList.remove("on");
  $("#editor").classList.remove("on");
  document.body.classList.remove("lock");
  render();
}

/* 편집 입력 — 이벤트 위임 */
function bindEditorInputs() {
  const body = $("#ed-body");
  body.addEventListener("input", (e) => {
    const t = e.target;
    const c = state.companies.find((x) => x.id === state.editingId);
    if (!c) return;
    if (t.dataset.f) {
      const k = t.dataset.f;
      if (t.type === "number") c[k] = num(t.value);
      else c[k] = t.value;
      t.closest(".field")?.classList.remove("bad");
      if (["y2024", "y2025", "y2026", "y2027est"].includes(k)) {
        const hint = body.querySelector(`[data-hint="${k}"]`);
        if (hint) hint.textContent = c[k] != null ? `= ${cheonToEok(c[k])}` : "";
      }
      if (k === "name") $("#ed-title").textContent = c.name || "(이름 없음)";
      recomputeDirty();
      $("#ed-foot-l").textContent = state.dirty.has(c.id) ? "저장 안 된 변경 있음" : "";
    } else if (t.dataset.b) {
      const i = +t.closest("tr").dataset.i;
      const k = t.dataset.b;
      if (!c.bids[i]) return;
      c.bids[i][k] = (k === "amount" || k === "base") ? num(t.value) : t.value;
      t.classList.remove("bad");
      recomputeDirty();
      $("#ed-foot-l").textContent = "저장 안 된 변경 있음";
    }
  });

  body.addEventListener("click", (e) => {
    const addBid = e.target.closest("#btn-add-bid");
    if (addBid) {
      const c = state.companies.find((x) => x.id === state.editingId);
      if (!c) return;
      c.bids = c.bids || [];
      c.bids.unshift({ name: "", item: "폐기물수집.운반.처리", region: "", org: "", date: new Date().toISOString().slice(0, 10), amount: null, base: null });
      openEditor(c.id);
      const first = $("#bid-rows input");
      first?.focus();
      recomputeDirty();
      return;
    }
    const del = e.target.closest("[data-bdel]");
    if (del) {
      const c = state.companies.find((x) => x.id === state.editingId);
      if (!c) return;
      const i = +del.dataset.bdel;
      c.bids.splice(i, 1);
      openEditor(c.id);
      recomputeDirty();
    }
  });
}

/* ---------------- 표 이벤트 ---------------- */
function bindTable() {
  const root = document;
  root.addEventListener("click", (e) => {
    if (e.target.closest(".ana")) return;
    const ed = e.target.closest("[data-edit]");
    if (ed) { openEditor(ed.dataset.edit); return; }
    const del = e.target.closest("[data-del]");
    if (del) { askDelete(del.dataset.del); return; }
    const card = e.target.closest("#acards .ccard");
    if (card) { openEditor(card.dataset.id); return; }
    const row = e.target.closest("#arows tr[data-id]");
    if (row) { openEditor(row.dataset.id); }
  });
  $("#aq").addEventListener("input", (e) => { state.q = e.target.value.trim(); render(); });
}
function askDelete(id) {
  const c = state.companies.find((x) => x.id === id);
  if (!c) return;
  const isSaved = state.base.has(id);
  const msg = isSaved
    ? `“${c.name}” 업체와 낙찰 ${(c.bids || []).length}건을 삭제합니다.\n저장을 누르면 Firestore에서도 지워집니다. 계속할까요?`
    : `“${c.name || "(이름 없음)"}” 새 업체를 목록에서 뺍니다. 계속할까요?`;
  if (!confirm(msg)) return;
  state.companies = state.companies.filter((x) => x.id !== id);
  if (state.editingId === id) closeEditor();
  recomputeDirty();
  render();
  toast("삭제 표시했습니다 — 위 저장을 눌러야 반영됩니다.");
}

/* ---------------- 검증 ---------------- */
const DATE_RE = /^\d{4}-\d{2}-\d{2}$/;
function validateCompany(c) {
  const errs = [];
  if (!c.name || !c.name.trim()) errs.push({ k: "name", msg: "업체명이 비어 있습니다" });
  for (const k of ["y2024", "y2025", "y2026", "y2027est", "avgRate", "avgBidders", "rank"]) {
    if (c[k] != null && (!Number.isFinite(+c[k]) || +c[k] < 0)) errs.push({ k, msg: `${k} 값이 숫자가 아닙니다` });
  }
  (c.bids || []).forEach((b, i) => {
    if (b.date && !DATE_RE.test(b.date)) errs.push({ bid: i, msg: `${i + 1}번째 낙찰일 형식이 YYYY-MM-DD가 아닙니다` });
    if (b.amount != null && (!Number.isFinite(+b.amount) || +b.amount < 0)) errs.push({ bid: i, msg: `${i + 1}번째 낙찰금액이 숫자가 아닙니다` });
    if (b.base != null && (!Number.isFinite(+b.base) || +b.base < 0)) errs.push({ bid: i, msg: `${i + 1}번째 기초금액이 숫자가 아닙니다` });
    if (!b.name || !b.name.trim()) errs.push({ bid: i, msg: `${i + 1}번째 공고명이 비어 있습니다` });
  });
  return errs;
}
function showErrors(id, errs) {
  openEditor(id);
  requestAnimationFrame(() => {
    for (const er of errs) {
      if (er.k) {
        const wrap = $(`#ed-body [data-fw="${er.k}"]`);
        wrap?.classList.add("bad");
        const errEl = wrap?.querySelector(".err");
        if (errEl) errEl.textContent = er.msg;
      } else if (er.bid != null) {
        const input = $(`#bid-rows tr[data-i="${er.bid}"] input[data-b="name"]`) ||
                      $(`#bid-rows tr[data-i="${er.bid}"] input`);
        input?.classList.add("bad");
      }
    }
    $("#ed-body").scrollTo({ top: 0 });
    toast(errs[0].msg, true);
  });
}

/* ---------------- 저장 ---------------- */
function payload(c) {
  const bids = (c.bids || []).map((b) => ({
    name: b.name || "", item: b.item || "폐기물수집.운반.처리",
    region: b.region || "", org: b.org || "", date: b.date || "",
    amount: b.amount ?? null, base: b.base ?? null,
  }));
  return {
    rank: c.rank ?? null, origRank: c.origRank ?? null,
    name: (c.name || "").trim(), ceo: (c.ceo || "").trim(),
    y2024: c.y2024 ?? null, y2025: c.y2025 ?? null,
    y2026: c.y2026 ?? null, y2027est: c.y2027est ?? null,
    bids2026: bids.filter((b) => (b.date || "").startsWith("2026")).length,
    avgRate: c.avgRate ?? null, avgBidders: c.avgBidders ?? null,
    bids,
  };
}
async function saveAll() {
  if (state.saving) return;
  const ids = [...state.dirty];
  if (!ids.length) { toast("저장할 변경이 없습니다."); return; }

  for (const id of ids) {
    const c = state.companies.find((x) => x.id === id);
    if (!c) continue;
    const errs = validateCompany(c);
    if (errs.length) { showErrors(id, errs); return; }
  }

  state.saving = true;
  updateDirtyUI();
  try {
    const { db, F } = await getFirebase();
    const batch = F.writeBatch(db);
    let added = 0, changed = 0, removed = 0;
    for (const id of ids) {
      const c = state.companies.find((x) => x.id === id);
      if (!c) {
        batch.delete(F.doc(db, COLLECTION, id));
        removed++;
        continue;
      }
      batch.set(F.doc(db, COLLECTION, id), payload(c));
      if (state.base.has(id)) changed++; else added++;
    }

    const all = state.companies.flatMap((c) => (c.bids || []).map((b) => ({ ...b, _c: c.id })));
    const dates = all.map((b) => b.date).filter((d) => DATE_RE.test(d)).sort();
    batch.set(F.doc(db, META_COLLECTION, META_DOC), {
      updatedAt: F.serverTimestamp(),
      updatedBy: state.user.email,
      companyCount: state.companies.length,
      bidCount: all.length,
      periodStart: dates[0] || null,
      periodEnd: dates[dates.length - 1] || null,
      source: state.meta.source || SOURCE_DEFAULT,
      recentSaves: F.arrayUnion({
        at: new Date().toISOString(), by: state.user.email,
        added, changed, removed,
      }),
    }, { merge: true });

    await batch.commit();

    // 저장된 상태를 기준점으로 갱신
    for (const id of ids) {
      const c = state.companies.find((x) => x.id === id);
      if (c) {
        state.base.set(id, snap(c));
        state.origin.set(id, clone(c));
      } else {
        state.base.delete(id);
        state.origin.delete(id);
      }
    }
    state.meta.updatedAt = new Date().toISOString();
    state.meta.updatedBy = state.user.email;
    state.dirty = new Set();
    state.emptyFirestore = false;
    toast(`저장했습니다 — 추가 ${added} · 수정 ${changed} · 삭제 ${removed}`);
    render();
    recomputeDirty();
    if (state.editingId) $("#ed-foot-l").textContent = "";
  } catch (e) {
    console.error(e);
    if (String(e?.code || "").includes("permission-denied")) {
      toast("저장이 거부됐습니다 — firestore.rules 의 isAdmin() 에 이 이메일이 있는지, 규칙을 배포했는지 확인하세요.", true);
    } else {
      toast("저장 실패: " + (e?.message || e), true);
    }
  } finally {
    state.saving = false;
    updateDirtyUI();
  }
}

/* ---------------- 되돌리기 · 추가 ---------------- */
function revertAll() {
  if (!state.dirty.size) return;
  if (!confirm(`저장 안 된 변경 ${state.dirty.size}건을 버리고 마지막 저장 상태로 되돌립니다. 계속할까요?`)) return;
  state.companies = [...state.origin.values()].map(clone);
  closeEditor();
  recomputeDirty();
  render();
  toast("마지막 저장 상태로 되돌렸습니다.");
}
function addCompany() {
  const maxRank = state.companies.reduce((m, c) => Math.max(m, c.rank || 0), 0);
  const c = {
    id: "n" + Date.now().toString(36),
    rank: maxRank + 1, origRank: null,
    name: "", ceo: "", y2024: null, y2025: null, y2026: null, y2027est: null,
    bids2026: 0, avgRate: null, avgBidders: null, bids: [],
  };
  state.companies.push(c);
  recomputeDirty();
  render();
  openEditor(c.id);
  $("#f-name")?.focus();
}

/* ---------------- 초기 데이터 업로드 ---------------- */
async function uploadSeed(json, label = "seed.json") {
  const list = (json.companies || []).filter((c) => c && c.id && (c.name || (c.bids || []).length));
  if (!list.length) { toast("업로드할 업체가 없습니다 — 파일 형식을 확인해 주세요.", true); return; }
  const totalBids = list.reduce((s, c) => s + (c.bids || []).length, 0);
  if (!confirm(`${label} — 업체 ${list.length}곳 · 낙찰 ${totalBids}건을 Firestore에 씁니다.\n같은 id의 문서는 덮어씁니다. 계속할까요?`)) return;

  const bar = $("#seed-progress");
  bar.classList.add("on");
  const fill = bar.querySelector("i");
  try {
    const { db, F } = await getFirebase();
    const CHUNK = 120;
    for (let i = 0; i < list.length; i += CHUNK) {
      const batch = F.writeBatch(db);
      for (const c of list.slice(i, i + CHUNK)) {
        batch.set(F.doc(db, COLLECTION, c.id), payload(c));
      }
      await batch.commit();
      fill.style.width = `${Math.min(100, ((i + CHUNK) / list.length) * 100)}%`;
    }
    const all = list.flatMap((c) => c.bids || []);
    const dates = all.map((b) => b.date).filter((d) => DATE_RE.test(d)).sort();
    await F.setDoc(F.doc(db, META_COLLECTION, META_DOC), {
      updatedAt: F.serverTimestamp(),
      updatedBy: state.user.email,
      companyCount: list.length,
      bidCount: all.length,
      periodStart: dates[0] || null,
      periodEnd: dates[dates.length - 1] || null,
      source: (json.meta && json.meta.source) || SOURCE_DEFAULT,
      dataNotes: (json.meta && json.meta.dataNotes) || [],
      seededAt: new Date().toISOString(),
    }, { merge: true });

    toast(`업로드 완료 — 업체 ${list.length}곳 · 낙찰 ${all.length}건`);
    await loadData();
  } catch (e) {
    console.error(e);
    toast("업로드 실패: " + (e?.message || e), true);
  } finally {
    setTimeout(() => { bar.classList.remove("on"); fill.style.width = "0"; }, 800);
  }
}
async function seedFromUrl() {
  try {
    const res = await fetch("data/seed.json", { cache: "no-store" });
    if (!res.ok) throw new Error("data/seed.json 을 읽을 수 없습니다 (" + res.status + ")");
    return await res.json();
  } catch (e) {
    toast("seed.json 을 불러오지 못했습니다 — 로컬 서버로 열었는지 확인하거나 파일을 직접 고르세요.", true);
    throw e;
  }
}

/* ---------------- 이벤트 연결 ---------------- */
function bindGlobal() {
  $("#btn-save").onclick = saveAll;
  $("#btn-revert-all").onclick = revertAll;
  $("#btn-signout").onclick = async () => {
    if (state.dirty.size && !confirm("저장하지 않은 변경이 있습니다. 그래도 로그아웃할까요?")) return;
    await signOut();
    state.loaded = false; state.companies = []; state.base = new Map(); state.dirty = new Set();
  };
  $("#btn-add").onclick = addCompany;
  $("#btn-seed").onclick = async () => { try { await uploadSeed(await seedFromUrl()); } catch { } };
  $("#btn-seed-file").onclick = () => $("#seed-file").click();
  $("#seed-file").onchange = async (e) => {
    const f = e.target.files?.[0];
    if (!f) return;
    try { await uploadSeed(JSON.parse(await f.text()), f.name); }
    catch (err) { toast("JSON을 읽지 못했습니다: " + err.message, true); }
    e.target.value = "";
  };

  $("#ed-close").onclick = closeEditor;
  $("#ed-done").onclick = closeEditor;
  $("#ed-save").onclick = saveAll;
  $("#scrim").onclick = () => { if ($("#editor").classList.contains("on")) closeEditor(); };
  $("#ed-revert").onclick = () => {
    const id = state.editingId;
    if (!id) return;
    if (!state.origin.has(id)) {
      state.companies = state.companies.filter((c) => c.id !== id);
      closeEditor(); recomputeDirty(); render(); toast("새 업체를 취소했습니다.");
      return;
    }
    if (!confirm("이 업체의 저장 안 된 변경을 버릴까요?")) return;
    const src = state.origin.get(id);
    const i = state.companies.findIndex((c) => c.id === id);
    if (i >= 0) state.companies[i] = clone(src);
    recomputeDirty();
    render();
    openEditor(id);
    toast("마지막 저장 상태로 되돌렸습니다.");
  };
  document.addEventListener("keydown", (e) => {
    if (e.key === "Escape") {
      if ($("#modal").classList.contains("on")) closeModal();
      else if ($("#editor").classList.contains("on")) closeEditor();
    }
    if ((e.metaKey || e.ctrlKey) && e.key.toLowerCase() === "s") { e.preventDefault(); saveAll(); }
  });
  $("#modal").addEventListener("click", (e) => { if (e.target.closest("[data-close]")) closeModal(); });
  window.addEventListener("beforeunload", (e) => {
    if (state.dirty.size) { e.preventDefault(); e.returnValue = ""; }
  });
  bindTable();
  bindEditorInputs();
}

/* ---------------- 시작 ---------------- */
async function boot() {
  bindGlobal();
  if (!isFirebaseConfigured()) { renderGate("noconfig"); return; }
  try {
    await initAuth();
  } catch (e) {
    console.error(e);
    state.loadError = e?.message || String(e);
    renderGate("error");
  }
}
boot();
