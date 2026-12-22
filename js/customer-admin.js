/* ============================================================
   관리자 화면 — "고객 승인" 탭 (admin.html)
   ------------------------------------------------------------
   · 잠금은 기존 방식 그대로: ADMIN_EMAILS(화면) + firestore.rules isAdmin()(서버)
   · 보는 것: 가입 신청의 회사 정보(상호·사업자번호·낙찰 이력) — 가입서가 사업자번호 한 칸으로 줄어
     허가번호·허가관청·담당자·투찰분야·주력지역은 새 신청에는 없습니다(값이 있으면 그대로 보입니다).
   · 하는 것: 조건 수정 · 승인(확인 체크 2개 필요) · 거절(사유 메모)
   · 승인한 고객이 넣은 투찰가는 **읽기 전용**으로만 봅니다.
   · demo 모드(?demo=customers)는 localhost 에서만 동작합니다.
   ============================================================ */
import { getFirebase } from "./data.js";
import { isAdminEmail } from "./firebase-config.js";

const $ = (s, r = document) => r.querySelector(s);
const $$ = (s, r = document) => [...r.querySelectorAll(s)];
const esc = (s) => String(s ?? "").replace(/[&<>"']/g, (m) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[m]));
const nf = new Intl.NumberFormat("ko-KR");
const digits = (v) => String(v ?? "").replace(/\D/g, "");
const comma = (v) => (v === "" || v == null ? "" : Number(v).toLocaleString("ko-KR"));
const fmtBiz = (v) => String(v || "").replace(/(\d{3})(\d{2})(\d{5})/, "$1-$2-$3");
const fmtPhone = (v) => String(v || "").replace(/(\d{3})(\d{3,4})(\d{4})/, "$1-$2-$3");
const fmtDT = (v) => {
  if (!v) return "—";
  const d = v.toDate ? v.toDate() : (v.seconds ? new Date(v.seconds * 1000) : new Date(v));
  if (Number.isNaN(d.getTime())) return "—";
  return `${d.getFullYear()}.${String(d.getMonth() + 1).padStart(2, "0")}.${String(d.getDate()).padStart(2, "0")} ${String(d.getHours()).padStart(2, "0")}:${String(d.getMinutes()).padStart(2, "0")}`;
};
const DEMO = ["localhost", "127.0.0.1"].includes(location.hostname) &&
  new URLSearchParams(location.search).get("demo") === "customers";

const TYPES = ["건설폐기물", "생활폐기물", "지정폐기물", "음식물류", "의료폐기물",
  "가연성", "재활용", "사업장폐기물", "수집·운반", "기타(폐기물처리용역 등)"];
const REGIONS = ["전북", "전남", "경기", "서울", "부산", "대구", "인천", "대전",
  "울산", "세종", "강원", "충북", "충남", "경북", "경남", "제주", "전국"];

const state = {
  rows: [], open: new Set(), bids: new Map(), adminEmail: "", seq: new Map(),
  permits: null, companyIndex: null, refLoading: null,
};

/* ---------------- DB 기반 면허·지역 자동 채움 ---------------- */
const normName = (s) => String(s || "")
  .replace(/\(주\)|\(유\)|\(합\)|\(명\)|\(자\)|\(사\)|㈜|주식회사|유한회사|합자회사|합명회사|유한책임회사/g, "")
  .replace(/\s+/g, "");

const SIDO_MAP = [
  [/^(전북|전라북도)/, "전북"],
  [/^(전남|전라남도)/, "전남"],
  [/^(경기|경기도)/, "경기"],
  [/^(서울|서울특별시)/, "서울"],
  [/^(부산|부산광역시)/, "부산"],
  [/^(대구|대구광역시)/, "대구"],
  [/^(인천|인천광역시)/, "인천"],
  [/^(대전|대전광역시)/, "대전"],
  [/^(울산|울산광역시)/, "울산"],
  [/^(세종|세종특별자치시)/, "세종"],
  [/^(강원|강원도|강원특별자치도)/, "강원"],
  [/^(충북|충청북도)/, "충북"],
  [/^(충남|충청남도)/, "충남"],
  [/^(경북|경상북도)/, "경북"],
  [/^(경남|경상남도)/, "경남"],
  [/^(제주|제주도|제주특별자치도)/, "제주"],
];

function regionFromAddr(addr) {
  const s = String(addr || "").trim();
  if (!s) return "";
  for (const [re, r] of SIDO_MAP) if (re.test(s)) return r;
  return "";
}

function typesFromKinds(kinds) {
  const s = String(kinds || "");
  if (!s) return [];
  const out = [];
  const add = (t) => { if (!out.includes(t)) out.push(t); };
  if (/건설폐기물/.test(s)) add("건설폐기물");
  if (/생활폐기물/.test(s)) add("생활폐기물");
  if (/지정폐기물/.test(s)) add("지정폐기물");
  if (/음식물/.test(s)) add("음식물류");
  if (/의료폐기물/.test(s)) add("의료폐기물");
  if (/가연성/.test(s)) add("가연성");
  if (/재활용/.test(s)) add("재활용");
  if (/사업장/.test(s)) add("사업장폐기물");
  if (/수집|운반/.test(s)) add("수집·운반");
  if (!out.length) add("기타(폐기물처리용역 등)");
  return out;
}

async function ensureRefDB() {
  if (state.permits && state.companyIndex) return;
  if (state.refLoading) { await state.refLoading; return; }
  state.refLoading = (async () => {
    const [pRes, cRes] = await Promise.all([
      fetch("data/permits.json").catch(() => null),
      fetch("data/company-index.json").catch(() => null),
    ]);
    state.permits = pRes && pRes.ok ? ((await pRes.json())?.p || {}) : {};
    state.companyIndex = cRes && cRes.ok ? ((await cRes.json())?.map || {}) : {};
  })();
  await state.refLoading;
}

function lookupPermit(r) {
  const p = state.permits || {};
  const ci = state.companyIndex || {};
  const biz = digits(r.bizNo);
  const cands = [];
  if (biz && ci[biz] && ci[biz][0]) cands.push(ci[biz][0]);
  if (r.g2bName) cands.push(r.g2bName);
  if (r.history?.name) cands.push(r.history.name);
  if (r.company) cands.push(r.company);
  for (const nm of cands) {
    const k = normName(nm);
    if (k && p[k]) return { name: nm, row: p[k] };
  }
  return null;
}

function defaultsFor(r) {
  const saved = r.conditions || {};
  const hit = lookupPermit(r);
  const pKinds = hit ? hit.row[0] : "";
  const pAddr = hit ? hit.row[5] : "";
  const pReg = hit ? hit.row[7] : "";

  const savedTypes = Array.isArray(saved.types) ? saved.types.filter(Boolean) : [];
  const savedRegs = Array.isArray(saved.regions) ? saved.regions.filter(Boolean) : [];

  const dbTypes = typesFromKinds(pKinds);
  const docAddr = r.address || r.bizAddr || r.addr || r.permitOffice || "";
  const docReg = regionFromAddr(docAddr);
  const dbReg = REGIONS.includes(pReg) ? pReg : regionFromAddr(pAddr);
  const mainRegs = Array.isArray(r.mainRegions) ? r.mainRegions.filter((x) => REGIONS.includes(x)) : [];

  const types = savedTypes.length ? savedTypes : dbTypes;
  const regions = savedRegs.length ? savedRegs : (docReg ? [docReg] : (dbReg ? [dbReg] : mainRegs));

  const typeSrc = savedTypes.length ? "저장됨" : (dbTypes.length ? `DB 허가: ${pKinds}` : "DB 허가 기록 없음 — 직접 선택");
  const regSrc = savedRegs.length ? "저장됨"
    : (docReg ? `사업자 주소: ${docAddr}`
      : (dbReg ? `DB 사업자 주소: ${pAddr || pReg}`
        : (mainRegs.length ? "고객 설정 지역" : "사업자 주소 미확인 — 직접 선택")));

  return { types, regions, typeSrc, regSrc };
}

/* ---------------- 탭 ---------------- */
function initTabs() {
  const bar = $("#atabs");
  if (!bar) return;
  bar.hidden = false;
  bar.addEventListener("click", (e) => {
    const btn = e.target.closest("[data-atab]");
    if (!btn) return;
    const tab = btn.dataset.atab;
    $$("#atabs [data-atab]").forEach((b) => b.setAttribute("aria-selected", String(b === btn)));
    $("#pane-data").hidden = tab !== "data";
    $("#customers").hidden = tab !== "customers";
    if (tab === "customers") load();
  });
}

/* ---------------- 자료 ---------------- */
async function fetchRows() {
  if (DEMO) return demoRows();
  const { db, F } = await getFirebase();
  const snap = await F.getDocs(F.collection(db, "customers"));
  return snap.docs.map((d) => ({ uid: d.id, ...d.data() }));
}

function demoRows() {
  return [
    {
      uid: "demo-uid", email: "demo@example.com", displayName: "김데모",
      company: "(명)의림실업", bizNo: "2228102233",
      status: "approved",
      history: { bids: 1, name: "(명)의림실업" },
      conditions: { types: ["건설폐기물"], regions: ["전북"], sggs: [], priceMin: 0, priceMax: 0 },
      adminChecks: { userRegAt: new Date().toISOString(), bizCertAt: new Date().toISOString(), by: "leelees83@naver.com" },
      approvedAt: new Date(Date.now() - 86400000).toISOString(),
      createdAt: new Date(Date.now() - 86400000 * 2).toISOString(),
      _bids: [
        { id: "R26BK01887994", noticeName: "(계속비) 포천고 면암관 환경개선공사 폐기물 처리용역", amount: 10600000, updatedAt: Date.now() - 3600000 },
        { id: "R26BK01891253", noticeName: "군산시 생활폐기물 수집·운반 대행 용역", amount: 88400000, updatedAt: Date.now() - 86400000 },
      ],
    },
    {
      uid: "demo-uid-2", email: "newbiz@example.com", displayName: "이신규",
      company: "신규산업(주)", bizNo: "9876543210",
      status: "pending",
      history: { bids: 0, name: "" },
      conditions: { types: [], regions: ["충남"], sggs: [], priceMin: 50000000, priceMax: 0 },
      createdAt: new Date(Date.now() - 3600000 * 5).toISOString(),
    },
  ];
}

async function loadBids(uid) {
  if (state.bids.has(uid)) return state.bids.get(uid);
  if (DEMO) {
    const row = (await fetchRows()).find((r) => r.uid === uid);
    const b = row?._bids || [];
    state.bids.set(uid, b);
    return b;
  }
  try {
    const { db, F } = await getFirebase();
    const snap = await F.getDocs(F.collection(db, "customers", uid, "bids"));
    const b = snap.docs.map((d) => ({ id: d.id, ...d.data() }));
    b.sort((x, y) => (y.updatedAt?.seconds || 0) - (x.updatedAt?.seconds || 0));
    state.bids.set(uid, b);
    return b;
  } catch (e) {
    console.error(e);
    state.bids.set(uid, []);
    return [];
  }
}

/* 입찰터미널 제공가 — customers/{uid}/prices/{공고번호} (관리자만 쓰기, 고객 본인·관리자만 읽기) */
async function loadPrices(uid, force) {
  if (!state.prices) state.prices = new Map();
  if (!force && state.prices.has(uid)) return state.prices.get(uid);
  let m = new Map();
  if (!DEMO) {
    try {
      const { db, F } = await getFirebase();
      const snap = await F.getDocs(F.collection(db, "customers", uid, "prices"));
      m = new Map(snap.docs.map((d) => [d.id, d.data()]));
    } catch (e) { console.error(e); }
  }
  state.prices.set(uid, m);
  return m;
}
async function savePrice(uid, noticeNo, noticeName, price, note) {
  const { db, F } = await getFirebase();
  const ref = F.doc(db, "customers", uid, "prices", noticeNo);
  if (!price) { await F.deleteDoc(ref); return; }
  const { auth } = await getFirebase();
  await F.setDoc(ref, { noticeNo, noticeName: noticeName || "", price, note: note || "",
    setAt: F.serverTimestamp(), by: auth.currentUser?.email || "" });
}

/* ---------------- 그리기 ---------------- */
async function load() {
  const list = $("#cust-list");
  try {
    await ensureRefDB();
    state.rows = await fetchRows();
  } catch (e) {
    console.error(e);
    list.innerHTML = `<div class="cu-card"><p class="lead" style="margin:0">고객 목록을 불러오지 못했습니다.
      firestore.rules 를 게시했는지 확인해 주세요.</p></div>`;
    return;
  }
  render();
}

/** 가입 순번 — createdAt 이른 순으로 1번부터. 문서에 customerNo 가 있으면 그 값을 쓴다. */
function tsOf(v) {
  if (!v) return 0;
  if (typeof v === "number") return v;
  if (v.seconds) return v.seconds * 1000;
  const t = new Date(v).getTime();
  return Number.isNaN(t) ? 0 : t;
}
function seqMap() {
  const sorted = [...state.rows].sort((a, b) => tsOf(a.createdAt) - tsOf(b.createdAt) || String(a.uid).localeCompare(String(b.uid)));
  const m = new Map();
  sorted.forEach((r, i) => m.set(r.uid, r.customerNo || i + 1));
  return m;
}

function summaryHTML() {
  const n = { pending: 0, approved: 0, rejected: 0 };
  state.rows.forEach((r) => { n[r.status] = (n[r.status] || 0) + 1; });
  const total = state.rows.length || 1;
  const seg = (k, cls, label) => `<i class="${cls}" style="width:${(n[k] / total) * 100}%" title="${label} ${n[k]}명"></i>`;
  return `<div class="cu-card" style="padding:18px 20px;margin-bottom:16px">
    <div class="cu-head" style="margin:0">
      <h2 style="font-size:19px">신청 ${state.rows.length}명</h2>
      <span class="cu-count">대기 ${n.pending} · 승인 ${n.approved} · 거절 ${n.rejected}</span>
    </div>
    <div class="kbar" style="display:flex;height:14px;margin-top:12px;background:transparent;gap:3px">
      ${seg("approved", "ok", "승인")}${seg("pending", "wait", "대기")}${seg("rejected", "no", "거절")}
    </div>
    <p class="cu-note" style="margin-top:10px">막대 = 승인(초록) · 대기(노랑) · 거절(빨강) 비율</p>
  </div>`;
}

function flag(ok, text) {
  return `<span class="cust-flag ${ok ? "ok" : "no"}">${ok ? "✓" : "!"} ${esc(text)}</span>`;
}

/* VIP 등급 — 승인 고객 VIP 1 · 적격심사 관리(옵션 1) VIP 2 · 관공서 서류 자동화(옵션 2) VIP 3 */
function vipLevel(r) {
  if ((r.status || "pending") !== "approved") return 0;
  if (r.paidDoc === true) return 3;
  if (r.paidManage === true) return 2;
  return 1;
}
const VIP_NAME = { 1: "고객", 2: "적격심사 관리", 3: "관공서 서류 자동화" };
const VIP_LABEL = { 1: "VIP 1", 2: "VIP 2", 3: "VIP 3" };
function vipBadge(r) {
  const v = vipLevel(r);
  if (!v) return "";
  return `<span class="vip v${v}" title="${esc(VIP_NAME[v])}">${VIP_LABEL[v]}</span>`;
}

function customerHTML(r) {
  const open = state.open.has(r.uid);
  const st = r.status || "pending";
  const stName = { pending: "대기", approved: "승인", rejected: "거절" }[st] || st;
  const vl = vipLevel(r);
  const histN = r.history?.bids || 0;
  const maxHist = Math.max(10, ...state.rows.map((x) => x.history?.bids || 0));
  return `<article class="cust" data-uid="${esc(r.uid)}">
    <div class="cust-head" data-toggle>
      <span class="nm"><b class="cno">#${esc(String(state.seq.get(r.uid) || "—"))}</b> ${esc(r.company || "(상호 없음)")}</span>
      <span class="em">${esc(r.email || "")}</span>
      ${vipBadge(r)}
      <span class="st ${esc(st)}">${stName}</span>
      <button type="button" class="cu-btn sm primary cbox-btn" data-cbox>공고함</button>
    </div>
    ${open ? `<div class="cust-body">
      <h5>이 고객 내공고</h5>
      <p style="margin:0 0 6px"><a class="cu-btn sm primary" href="my.html?uid=${encodeURIComponent(r.uid)}&no=${esc(String(state.seq.get(r.uid) || ""))}">3칸 내공고 열기 · 분석</a></p>
      <p class="cu-note">관리자만 열립니다. 고객 화면과 같지만 위에 '관리자 보기' 띠가 붙습니다.</p>

      <h5>회사 정보</h5>
      <div class="cust-grid">
        <div class="kv"><dt>상호</dt><dd>${esc(r.company || "—")}</dd></div>
        <div class="kv"><dt>사업자등록번호</dt><dd class="mono">${esc(fmtBiz(r.bizNo) || "—")}</dd></div>
        <div class="kv"><dt>연락처</dt><dd class="mono">${esc(r.phone ? fmtPhone(r.phone) : "—")}</dd></div>
        <div class="kv"><dt>나라장터 낙찰 이력</dt><dd>${histN ? `${histN}건${r.history?.name ? ` (${esc(r.history.name)})` : ""}` : "없음"}</dd></div>
        <div class="kv"><dt>신청 시각</dt><dd>${esc(fmtDT(r.createdAt))}</dd></div>
      </div>

      <h5>확인 표시</h5>
      <div>
        ${flag(histN > 0, histN > 0 ? `나라장터 투찰·낙찰 이력 ${histN}건` : "낙찰 이력 없음 — 서류로 직접 확인")}
        ${r.attest ? flag(true, "직접 투찰 사업자 체크") : ""}
        ${r.oneAccount ? flag(true, "회사당 1인 동의") : ""}
        ${flag(!!r.adminChecks?.userRegAt, r.adminChecks?.userRegAt ? "이용자 등록 화면 확인" : "이용자 등록 미확인")}
        ${flag(!!r.adminChecks?.bizCertAt, r.adminChecks?.bizCertAt ? "사업자등록증 확인" : "사업자등록증 미확인")}
      </div>
      <div class="kbar" style="margin:10px 0 0;height:10px"><i style="width:${Math.round((histN / maxHist) * 100)}%"></i></div>
      <p class="cu-note">막대 = 낙찰 이력 건수(목록에서 가장 많은 고객 기준). 이력이 없다고 가입을 막지는 않고, 관리자가 서류로 확인합니다.</p>

      <h5>면허 정보 <span style="font-weight:600;color:var(--muted-2)">— 관리자만 고칠 수 있습니다 · 고객 내공고에 그대로 보입니다</span></h5>
      <div id="lic-${esc(r.uid)}">${licenseHTML(r, false)}</div>

      <h5>VIP 등급 <span style="font-weight:600;color:var(--muted-2)">— 승인 고객 VIP 1 · 적격심사 관리 VIP 2 · 관공서 서류 자동화 VIP 3</span></h5>
      <p class="cu-note" style="margin:0 0 8px;font-size:15px">${vl
        ? `<b>${VIP_LABEL[vl]}</b> — ${vl === 1 ? "승인된 고객입니다. 내공고와 분석만 열립니다."
          : vl === 2 ? "적격심사 관리까지 열립니다."
          : "관공서 서류 자동화까지 열립니다."}`
        : "승인되면 VIP 1이 됩니다."}</p>

      <h5>옵션 1 · 적격심사 관리 <span style="font-weight:600;color:var(--muted-2)">— 이 옵션을 맡긴 고객만 고객 공고함에 '적격심사 관리' 탭이 열립니다 (관리자는 항상 열 수 있습니다)</span></h5>
      <p class="cu-note" style="margin:0 0 8px">${r.paidManage === true
        ? "켜져 있습니다 — 고객 공고함에 적격심사 관리 탭이 보입니다."
        : "꺼져 있습니다 — 고객은 적격심사 관리 탭이 보이지 않습니다."}</p>
      <div class="cust-actions" style="margin-top:0">
        <button type="button" class="cu-btn sm ${r.paidManage === true ? "" : "primary"}" data-act="paid-toggle">${r.paidManage === true ? "적격심사 관리 끄기" : "적격심사 관리 옵션 켜기"}</button>
      </div>

      <h5>옵션 2 · 관공서 서류 자동화 <span style="font-weight:600;color:var(--muted-2)">— 이 옵션을 맡긴 고객은 VIP 3 — 낙찰된 공고에 관리 모드(진행률·단계)가 열립니다</span></h5>
      <p class="cu-note" style="margin:0 0 8px">${r.paidDoc === true
        ? "켜져 있습니다 — 낙찰된 공고마다 진행 막대와 '진행' 버튼이 보입니다."
        : "꺼져 있습니다 — 낙찰된 공고에 진행 막대가 보이지 않습니다."}</p>
      <div class="cust-actions" style="margin-top:0">
        <button type="button" class="cu-btn sm ${r.paidDoc === true ? "" : "primary"}" data-act="doc-toggle">${r.paidDoc === true ? "관공서 서류 자동화 끄기" : "관공서 서류 자동화 옵션 켜기"}</button>
      </div>

      <h5>희망 조건 <span style="font-weight:600;color:var(--muted-2)">— 승인할 때 고쳐 저장할 수 있습니다</span></h5>
      <div id="cond-${esc(r.uid)}">${condEditorHTML(r)}</div>

      ${st === "approved" ? `<h5>내공고 투찰가 · 입찰터미널 제공가 <span style="font-weight:600;color:var(--muted-2)">— 고객 투찰가는 읽기 전용, 제공가는 여기서 넣기</span></h5>
        <div id="bids-${esc(r.uid)}"><p class="cu-note">불러오는 중…</p></div>` : ""}

      ${st === "rejected" && r.adminNote ? `<h5>거절 사유</h5><p class="cu-note" style="font-size:15px">${esc(r.adminNote)}</p>` : ""}

      <h5>${st === "approved" ? "승인 정보" : "승인 / 거절"}</h5>
      ${st === "approved"
        ? `<p class="cu-note" style="font-size:15px">승인 ${esc(fmtDT(r.approvedAt))} · 확인자 ${esc(r.adminChecks?.by || "—")}</p>`
        : `<label class="cust-check" data-chk="userReg"><input type="checkbox" data-check="userReg">
             <span>나라장터 이용자(입찰담당자) 등록 화면을 확인했습니다</span></label>
           <label class="cust-check" data-chk="bizCert"><input type="checkbox" data-check="bizCert">
             <span>사업자등록증(상호·사업자번호·허가)을 확인했습니다</span></label>
           <div class="cu-field" style="margin:10px 0 0">
             <label for="note-${esc(r.uid)}" style="font-size:14px">메모 <span class="opt">거절 사유로도 쓰입니다</span></label>
             <input class="cu-in" id="note-${esc(r.uid)}" style="height:48px" value="${esc(r.adminNote || "")}" placeholder="예) 허가번호 확인 필요">
           </div>
           <div class="cust-actions">
             <button type="button" class="cu-btn primary" data-act="approve" disabled>승인</button>
             <button type="button" class="cu-btn" data-act="reject">거절</button>
           </div>`}
    </div>` : ""}
  </article>`;
}

/* 면허 정보 — customers/{uid}.license (관리자만 쓰기, 고객·관리자 읽기). 비어 있으면 고객이 설정에 적어 둔 옛 값을 먼저 보여 준다. */
function licenseOf(r) {
  const l = r.license || {};
  return {
    no: l.no ?? r.permitNo ?? "",
    office: l.office ?? r.permitOffice ?? "",
    codes: Array.isArray(l.codes) ? l.codes : [],
    end: l.end ?? r.conditions?.permitEnd ?? "",
    by: l.by || "", at: l.at || null, saved: !!r.license,
  };
}
function licenseHTML(r, edit) {
  const L = licenseOf(r);
  if (!edit) {
    const v = (x) => x ? esc(x) : `<span style="color:var(--muted-2)">—</span>`;
    return `<div class="cust-grid">
        <div class="kv"><dt>허가 번호</dt><dd class="mono">${v(L.no)}</dd></div>
        <div class="kv"><dt>허가 관청</dt><dd>${v(L.office)}</dd></div>
        <div class="kv"><dt>업종 코드</dt><dd class="mono">${v(L.codes.join(", "))}</dd></div>
        <div class="kv"><dt>유효기간</dt><dd class="mono">${v(String(L.end || "").replace(/-/g, "."))}</dd></div>
      </div>
      <p class="cu-note" style="margin:8px 0 0">${L.saved ? `관리자 저장 ${esc(fmtDT(L.at))}${L.by ? " · " + esc(L.by) : ""}` : "아직 관리자가 저장한 값이 없습니다 (고객이 설정에 적은 값이 있으면 그 값을 보여 줍니다)."}</p>
      <div class="cust-actions" style="margin-top:10px"><button type="button" class="cu-btn sm" data-act="lic-edit">수정</button></div>`;
  }
  return `<div class="cu-row" style="max-width:640px">
      <div class="cu-field" style="margin:0"><label style="font-size:14px">허가 번호</label>
        <input class="cu-in mono" data-lic="no" style="height:46px" maxlength="60" value="${esc(L.no)}" placeholder="예) 2012-0001"></div>
      <div class="cu-field" style="margin:0"><label style="font-size:14px">허가 관청</label>
        <input class="cu-in" data-lic="office" style="height:46px" maxlength="60" value="${esc(L.office)}" placeholder="예) 군산시청"></div>
    </div>
    <div class="cu-row" style="max-width:640px;margin-top:10px">
      <div class="cu-field" style="margin:0"><label style="font-size:14px">업종 코드 <span class="opt">여러 개면 쉼표로</span></label>
        <input class="cu-in mono" data-lic="codes" style="height:46px" maxlength="200" value="${esc(L.codes.join(", "))}" placeholder="예) 1162, 1164"></div>
      <div class="cu-field" style="margin:0"><label style="font-size:14px">유효기간</label>
        <input class="cu-in" data-lic="end" type="date" style="height:46px" value="${esc(L.end)}"></div>
    </div>
    <div class="cust-actions" style="margin-top:10px">
      <button type="button" class="cu-btn sm primary" data-act="lic-save">저장</button>
      <button type="button" class="cu-btn sm" data-act="lic-cancel">취소</button>
    </div>`;
}
async function saveLicense(uid) {
  const row = state.rows.find((r) => r.uid === uid);
  const box = $("#lic-" + uid);
  if (!row || !box) return;
  const g = (k) => (box.querySelector(`[data-lic="${k}"]`)?.value || "").trim();
  const codes = g("codes").split(/[,\s/·]+/).map((s) => s.trim()).filter(Boolean).slice(0, 20);
  const license = { no: g("no"), office: g("office"), codes, end: g("end"), by: state.adminEmail || "" };
  if (!DEMO) {
    const { db, F } = await getFirebase();
    await F.updateDoc(F.doc(db, "customers", uid), {
      license: { ...license, at: F.serverTimestamp() },
      updatedAt: F.serverTimestamp(),
    });
  }
  row.license = { ...license, at: new Date() };
}

/* 유료 관리 — 월 정액 관리비를 맡긴 고객만 고객 화면에 '적격심사 관리' 탭이 열린다. 관리자만 켜고 끈다 */
async function togglePaid(uid) {
  const row = state.rows.find((r) => r.uid === uid);
  if (!row) return;
  const next = row.paidManage !== true;
  try {
    if (!DEMO) {
      const { db, F } = await getFirebase();
      await F.updateDoc(F.doc(db, "customers", uid), {
        paidManage: next,
        updatedAt: F.serverTimestamp(),
      });
    }
    row.paidManage = next;
    toast(next ? "월 정액 관리 고객으로 켰습니다 — 고객 공고함에 적격심사 관리 탭이 열립니다." : "월 정액 관리를 껐습니다.");
    render();
  } catch (err) {
    console.error(err);
    toast(err?.code === "permission-denied"
      ? "저장 거부됨 — Firebase 콘솔에 firestore.rules(paidManage 관리자 필드)를 게시해야 저장됩니다."
      : "저장하지 못했습니다 — 잠시 뒤 다시 시도해 주세요.", true);
    render();
  }
}

/* 옵션 2 — 관공서 서류 자동화. 이 옵션을 맡긴 고객만 낙찰 공고에 관리 모드(진행률)가 열린다. 관리자만 켜고 끈다 */
async function toggleDoc(uid) {
  const row = state.rows.find((r) => r.uid === uid);
  if (!row) return;
  const next = row.paidDoc !== true;
  try {
    if (!DEMO) {
      const { db, F } = await getFirebase();
      await F.updateDoc(F.doc(db, "customers", uid), {
        paidDoc: next,
        updatedAt: F.serverTimestamp(),
      });
    }
    row.paidDoc = next;
    toast(next ? "관공서 서류 자동화 옵션을 켰습니다 — 낙찰 직공마다 진행 막대가 보입니다." : "관공서 서류 자동화 옵션을 껐습니다.");
    render();
  } catch (err) {
    console.error(err);
    toast(err?.code === "permission-denied"
      ? "저장 거부됨 — Firebase 콘솔에 firestore.rules(paidDoc 관리자 필드·track 규칙)를 게시해야 저장됩니다."
      : "저장하지 못했습니다 — 잠시 뒤 다시 시도해 주세요.", true);
    render();
  }
}

function condEditorHTML(r) {
  const c = r.conditions || {};
  const { types, regions, typeSrc, regSrc } = defaultsFor(r);
  const chip = (list, sel, key) => `<div class="cu-chips" data-cchips="${key}">` + list.map((v) =>
    `<button type="button" class="cu-chip sm" data-cval="${esc(v)}" aria-pressed="${sel.includes(v)}">${esc(v)}</button>`).join("") + `</div>`;
  return `
    <div class="cu-field" style="margin-bottom:12px">
      <label style="font-size:14px">업종 <span class="opt">${esc(typeSrc)}</span></label>
      ${chip(TYPES, types, "types")}
    </div>
    <div class="cu-field" style="margin-bottom:12px">
      <label style="font-size:14px">지역 <span class="opt">${esc(regSrc)}</span></label>
      ${chip(REGIONS, regions, "regions")}
    </div>
    <div class="cu-row" style="max-width:420px">
      <div class="cu-field" style="margin:0"><label style="font-size:14px">최소 (만원)</label>
        <input class="cu-in mono" data-price="min" style="height:48px" value="${c.priceMin ? comma(c.priceMin / 10000) : ""}"></div>
      <div class="cu-field" style="margin:0"><label style="font-size:14px">최대 (만원)</label>
        <input class="cu-in mono" data-price="max" style="height:48px" value="${c.priceMax ? comma(c.priceMax / 10000) : ""}"></div>
    </div>`;
}

async function renderBids(uid) {
  const box = $("#bids-" + uid);
  if (!box) return;
  const [rows, prices] = await Promise.all([loadBids(uid), loadPrices(uid)]);
  const max = Math.max(1, ...rows.map((b) => Number(b.amount) || 0));
  const extra = [...prices.keys()].filter((no) => !rows.some((b) => (b.noticeNo || b.id) === no))
    .map((no) => ({ noticeNo: no, noticeName: prices.get(no).noticeName || "", amount: 0, _priceOnly: true }));
  const all = rows.concat(extra);
  const priceCell = (no, name) => {
    const p = prices.get(no);
    return `<div class="bt-edit" data-bt-no="${esc(no)}" data-bt-name="${esc(name || "")}">
      <input class="cu-in mono" data-bt inputmode="numeric" style="height:40px;width:150px" value="${p ? nf.format(p.price) : ""}" placeholder="제공가(원)">
      <button type="button" class="cu-btn sm primary" data-act="bt-save">저장</button></div>`;
  };
  box.innerHTML = `${all.length ? `<table class="cbidlist">
    <thead><tr><th>공고</th><th class="r">고객 투찰가</th><th style="width:88px">크기</th><th>입찰터미널 제공가</th></tr></thead>
    <tbody>${all.map((b) => {
      const no = b.noticeNo || b.id || "";
      const amt = Number(b.amount) || 0;
      return `<tr>
        <td>${esc(b.noticeName || no)}<div class="cu-note" style="margin:0;font-size:12px">${esc(no)}</div></td>
        <td class="r mono">${amt ? nf.format(amt) + "원" : "—"}</td>
        <td>${amt ? `<div class="kbar" style="height:8px"><i style="width:${Math.round((amt / max) * 100)}%"></i></div>` : ""}</td>
        <td>${priceCell(no, b.noticeName)}</td>
      </tr>`;
    }).join("")}</tbody></table>` : `<p class="cu-note">아직 넣은 투찰가가 없습니다.</p>`}
    <div class="bt-edit bt-new" data-bt-new style="display:flex;gap:8px;flex-wrap:wrap;margin-top:10px;align-items:center">
      <input class="cu-in mono" data-bt-newno style="height:40px;width:190px" placeholder="공고번호 (예: R26BK01909720-000)">
      <input class="cu-in mono" data-bt inputmode="numeric" style="height:40px;width:150px" placeholder="제공가(원)">
      <button type="button" class="cu-btn sm" data-act="bt-save">공고 추가해 저장</button>
    </div>
    <p class="cu-note">제공가는 이 고객의 내공고에만 보입니다. 칸을 비우고 저장하면 지웁니다.</p>`;
}

function render() {
  state.seq = seqMap();
  $("#cust-pending").textContent = state.rows.filter((r) => r.status === "pending").length || "";
  $("#cust-summary").innerHTML = summaryHTML();
  $("#cust-list").innerHTML = state.rows.length
    ? [...state.rows].sort((a, b) => {
      const order = { pending: 0, approved: 1, rejected: 2 };
      return (order[a.status] ?? 3) - (order[b.status] ?? 3)
        || (state.seq.get(a.uid) || 0) - (state.seq.get(b.uid) || 0);
    }).map(customerHTML).join("")
    : `<div class="cu-card"><p class="lead" style="margin:0">아직 가입 신청이 없습니다.</p></div>`;
  const c = $("#customers");
  if (c && !c.hidden) {
    state.rows.filter((r) => r.status === "approved" && state.open.has(r.uid)).forEach((r) => renderBids(r.uid));
  }
}

/* ---------------- 동작 ---------------- */
async function saveConditions(uid) {
  const box = $("#cond-" + uid);
  if (!box) return null;
  const types = $$('[data-cchips="types"] [aria-pressed="true"]', box).map((b) => b.dataset.cval);
  const regions = $$('[data-cchips="regions"] [aria-pressed="true"]', box).map((b) => b.dataset.cval);
  const min = digits(box.querySelector('[data-price="min"]')?.value) * 10000;
  const max = digits(box.querySelector('[data-price="max"]')?.value) * 10000;
  return { types, regions, sggs: [], priceMin: min || 0, priceMax: max || 0 };
}

async function approve(uid) {
  const row = state.rows.find((r) => r.uid === uid);
  if (!row) return;
  const conditions = await saveConditions(uid);
  const note = $("#note-" + uid)?.value?.trim() || "";
  const checks = {
    userRegAt: new Date().toISOString(),
    bizCertAt: new Date().toISOString(),
    by: state.adminEmail,
  };
  try {
    if (!DEMO) {
      const { db, F } = await getFirebase();
      await F.updateDoc(F.doc(db, "customers", uid), {
        status: "approved",
        approvedAt: F.serverTimestamp(),
        adminChecks: checks,
        adminNote: note,
        conditions,
        updatedAt: F.serverTimestamp(),
      });
    }
    row.status = "approved"; row.adminChecks = checks; row.approvedAt = new Date(); row.conditions = conditions;
    toast("승인했습니다.");
    render();
  } catch (e) {
    console.error(e);
    toast("승인을 저장하지 못했습니다 — 규칙·권한을 확인해 주세요.", true);
  }
}

async function reject(uid) {
  const row = state.rows.find((r) => r.uid === uid);
  if (!row) return;
  const note = $("#note-" + uid)?.value?.trim() || "";
  if (!note) { toast("거절 사유를 메모에 적어 주세요.", true); $("#note-" + uid)?.focus(); return; }
  if (!confirm("이 신청을 거절할까요? 거절하면 같은 사업자번호로 다시 신청할 수 있습니다.")) return;
  try {
    if (!DEMO) {
      const { db, F } = await getFirebase();
      await F.updateDoc(F.doc(db, "customers", uid), {
        status: "rejected", adminNote: note, updatedAt: F.serverTimestamp(),
      });
      // 사업자번호 색인을 풀어 준다(다시 신청할 수 있게)
      if (row.bizNo) {
        try { await F.deleteDoc(F.doc(db, "bizNoIndex", digits(row.bizNo))); } catch (e) { console.warn(e); }
      }
    }
    row.status = "rejected"; row.adminNote = note;
    toast("거절로 표시했습니다.");
    render();
  } catch (e) {
    console.error(e);
    toast("저장하지 못했습니다 — 다시 시도해 주세요.", true);
  }
}

function bindList() {
  const list = $("#cust-list");
  if (!list) return;
  list.addEventListener("click", async (e) => {
    /* 2026-12-22 님 요청: 고객마다 공고함 — 그 고객이 보는 내공고 화면을 관리자 화면 안에서 연다 */
    const cb = e.target.closest("[data-cbox]");
    if (cb) {
      e.stopPropagation();
      const uid = cb.closest(".cust").dataset.uid;
      openCustBox(state.rows.find((r) => r.uid === uid) || { uid });
      return;
    }
    const head = e.target.closest("[data-toggle]");
    if (head) {
      const uid = head.closest(".cust").dataset.uid;
      if (state.open.has(uid)) state.open.delete(uid); else state.open.add(uid);
      render();
      if (state.open.has(uid)) {
        const row = state.rows.find((r) => r.uid === uid);
        if (row?.status === "approved") renderBids(uid);
      }
      return;
    }
    const chip = e.target.closest("[data-cval]");
    if (chip) {
      chip.setAttribute("aria-pressed", chip.getAttribute("aria-pressed") === "true" ? "false" : "true");
      return;
    }
    const chk = e.target.closest("[data-check]");
    if (chk) {
      const art = chk.closest(".cust");
      art.querySelectorAll("[data-check]").forEach((c) => {
        c.closest(".cust-check").classList.toggle("on", c.checked);
      });
      const both = art.querySelector('[data-check="userReg"]').checked && art.querySelector('[data-check="bizCert"]').checked;
      const btn = art.querySelector('[data-act="approve"]');
      if (btn) btn.disabled = !both;
      return;
    }
    const act = e.target.closest("[data-act]");
    if (!act) return;
    const uid = act.closest(".cust").dataset.uid;
    if (act.dataset.act === "bt-save") {
      const wrap = act.closest(".bt-edit");
      const no = wrap.hasAttribute("data-bt-new")
        ? (wrap.querySelector("[data-bt-newno]").value || "").trim()
        : wrap.dataset.btNo;
      const price = +digits(wrap.querySelector("[data-bt]").value || "");
      if (!no) { toast("공고번호를 적어 주세요.", true); return; }
      if (!/^[A-Za-z0-9-]{4,40}$/.test(no)) { toast("공고번호 형식을 확인해 주세요.", true); return; }
      act.disabled = true;
      try {
        await savePrice(uid, no, wrap.dataset.btName || "", price, "");
        await loadPrices(uid, true);
        toast(price ? "제공가를 저장했습니다." : "제공가를 지웠습니다.");
        renderBids(uid);
      } catch (err) {
        console.error(err);
        toast("저장하지 못했습니다 — Firebase 규칙 게시를 확인해 주세요.", true);
        act.disabled = false;
      }
      return;
    }
    if (act.dataset.act === "lic-edit" || act.dataset.act === "lic-cancel") {
      const row = state.rows.find((r) => r.uid === uid);
      const box = $("#lic-" + uid);
      if (row && box) box.innerHTML = licenseHTML(row, act.dataset.act === "lic-edit");
      return;
    }
    if (act.dataset.act === "lic-save") {
      act.disabled = true;
      try {
        await saveLicense(uid);
        toast("면허 정보를 저장했습니다.");
        const row = state.rows.find((r) => r.uid === uid);
        const box = $("#lic-" + uid);
        if (row && box) box.innerHTML = licenseHTML(row, false);
      } catch (err) {
        console.error(err);
        toast(err?.code === "permission-denied"
          ? "저장 거부됨 — Firebase 콘솔에 새 규칙(2026-12-22)을 게시해야 저장됩니다."
          : "면허 정보를 저장하지 못했습니다.", true);
        act.disabled = false;
      }
      return;
    }
    if (act.dataset.act === "paid-toggle") {
      act.disabled = true;
      await togglePaid(uid);
      return;
    }
    if (act.dataset.act === "doc-toggle") {
      act.disabled = true;
      await toggleDoc(uid);
      return;
    }
    if (act.dataset.act === "approve") await approve(uid);
    if (act.dataset.act === "reject") await reject(uid);
  });
  list.addEventListener("input", (e) => {
    const bt = e.target.closest("[data-bt]");
    if (bt) { const raw = digits(bt.value).slice(0, 12); bt.value = raw ? nf.format(+raw) : ""; return; }
    const el = e.target.closest("[data-price]");
    if (!el) return;
    const raw = digits(el.value).slice(0, 9);
    el.value = comma(raw);
  });
}

function openCustBox(r) {
  const box = $("#cbox"); if (!box) return;
  const no = String(state.seq?.get(r.uid) || "");
  const q = `uid=${encodeURIComponent(r.uid)}&no=${encodeURIComponent(no)}`;
  $("#cbox-t").textContent = `#${no || "—"} ${r.company || r.email || "고객"} · 공고함 (고객이 보는 화면)`;
  $("#cbox-new").href = `my.html?${q}`;
  $("#cbox-fr").src = `my.html?${q}&embed=1&v=2`;
  box.hidden = false;
  document.body.style.overflow = "hidden";
}
function closeCustBox() {
  const box = $("#cbox"); if (!box || box.hidden) return;
  box.hidden = true; $("#cbox-fr").src = "about:blank"; document.body.style.overflow = "";
  /* 공고함에서 바꾼 것이 목록에도 보이게 투찰가·제공가를 다시 읽는다 */
  state.bids?.clear?.(); state.prices?.clear?.(); render();
}
document.addEventListener("click", (e) => { if (e.target.closest("[data-cbox-close]")) closeCustBox(); });
document.addEventListener("keydown", (e) => { if (e.key === "Escape") closeCustBox(); });

let toastTimer = null;
function toast(msg, isErr) {
  const el = document.getElementById("toast");
  if (!el) return;
  el.textContent = msg;
  el.classList.toggle("err", !!isErr);
  el.classList.add("on");
  clearTimeout(toastTimer);
  toastTimer = setTimeout(() => el.classList.remove("on"), isErr ? 4600 : 2600);
}

/* ---------------- 시작 ---------------- */
async function boot() {
  initTabs();
  bindList();
  if (DEMO) {
    state.adminEmail = "leelees83@naver.com";
    await ensureRefDB();
    state.rows = await fetchRows();
    const c = $("#customers");
    if (c) c.hidden = false;
    const pd = $("#pane-data"); if (pd) pd.hidden = true;
    const tabBtn = $('#atabs [data-atab="customers"]');
    if (tabBtn) tabBtn.setAttribute("aria-selected", "true");
    document.documentElement.setAttribute("data-demo", "customers");
    const admin = $("#admin"); if (admin) admin.hidden = false;
    const gate = $("#gate"); if (gate) gate.hidden = true;
    state.open.add("demo-uid");
    render();
    return;
  }
  try {
    const { auth, A } = await getFirebase();
    A.onAuthStateChanged(auth, async (u) => {
      if (!u || !isAdminEmail(u.email)) { $("#atabs")?.setAttribute("hidden", ""); return; }
      state.adminEmail = u.email;
      $("#atabs")?.removeAttribute("hidden");
      state.rows = await fetchRows().catch(() => []);
      const pending = state.rows.filter((r) => r.status === "pending").length;
      $("#cust-pending").textContent = pending || "";
      if (!$("#customers").hidden) render();
    });
  } catch (e) {
    console.error(e);
  }
}

boot();
