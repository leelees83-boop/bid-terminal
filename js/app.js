/* ============================================================
   공개 낙찰판 — 전국 폐기물 용역 (2022~2026, 기본 최근 1년)
   기간·연도 세그먼트 · 지역 탭(낙찰업체 소재지 / 수요기관) · 검색 · 업체 상세
   데이터: data/national/bids.json (나라장터 오픈API 개찰·낙찰 5개년 변환본)
   ============================================================ */
import { loadNational, loadPermits, loadCompanyPages } from "./data.js?v=20261214-1";

const OUTLIER = { min: 70, max: 130 }; // 평균 낙찰률에서 빼는 이상치
const PAGE = 60;                        // 한 번에 그리는 업체 수

const $ = (s, r = document) => r.querySelector(s);
const $$ = (s, r = document) => [...r.querySelectorAll(s)];

const state = {
  all: [],
  meta: {},
  orgIndex: {},
  region: "all",     // 'all' | 지역명
  basis: "bidder",   // bidder(낙찰업체 소재지) | org(수요기관)
  scope: "all",      // 'all' | nat(전국) | do(도·광역) | sg(시·군·구) | unk(분류 불명)
  sdo: "all",        // 도·광역 범위 안에서 고른 시·도 (입찰 범위의 도)
  type: "all",       // 'all' | 폐기물 유형(공고명 기준 추정)
  typeOpen: false,   // 모바일에서 유형 줄 펼침
  q: "",
  from: "",
  to: "",
  sort: "amount",
  openId: null,
  shown: PAGE,
  permitOnly: false,  // 허가 기록이 있는 업체만
};

/* ---------------- 폐기물 허가 (data/permits.json) ---------------- */
let COPAGES = null;      // 사업자번호 → 업체 페이지 경로
let PERMITS = null;      // 정규화 업체명 → [업종, 상태, 허가일, 기관, 전화, 주소, 근거, 시도]
let PERMIT_META = {};

/* 허가 룩업을 만든 파이썬 norm_name 과 같은 규칙이어야 매칭률이 유지된다 */
function normPermitName(s) {
  return String(s || "").replace(/\u3000/g, " ")
    .replace(/\(주\)|\(유\)|\(합\)|\(사\)|\(자\)|주식회사|유한회사|합자회사|유한책임회사|사단법인|㈜|（주）/g, "")
    .replace(/[\(\)\[\]\{\}\s.,\-\u00b7·&]/g, "")
    .toLowerCase();
}
function permitRecord(c) {
  if (!PERMITS || !c) return null;
  return PERMITS[normPermitName(c.name)] || null;
}
/* ok: 영업 정상 + 허가시설이 같은 시·도 / near: 영업 정상이나 시설이 다른 시·도 / off: 폐업·휴업 등 */
function permitState(c, rec) {
  if (!rec) return "";
  const statuses = (rec[1] || "").split("|").filter(Boolean);
  const active = !statuses.length || statuses.includes("영업/정상");
  if (!active) return "off";
  const regs = (rec[7] || "").split("|").filter(Boolean);
  if (regs.length && !regs.includes(c.region || "")) return "near";
  return "ok";
}
const PERMIT_LABEL = { ok: "허가", near: "허가·타지역", off: "영업중지" };
function permitBadge(c) {
  const rec = permitRecord(c);
  if (!rec) return "";
  const st = permitState(c, rec);
  if (!st) return "";
  return `<button type="button" class="pbadge ${st}" data-pcid="${escapeAttr(c.id)}" aria-haspopup="dialog" aria-label="${escapeAttr(c.name)} 폐기물 허가 정보">${PERMIT_LABEL[st]}</button>`;
}
const splitList = (v) => (v || "").split("|").filter(Boolean);
function fmtTel(t) {
  t = String(t || "").trim();
  const d = t.replace(/[^0-9]/g, "");
  if (t.includes("-")) return t;
  if (d.length === 8) return d.slice(0, 4) + "-" + d.slice(4);
  if (d.length === 9 && d.slice(0, 2) === "02") return "02-" + d.slice(2, 5) + "-" + d.slice(5);
  if (d.length === 10) return d.slice(0, 2) === "02" ? `02-${d.slice(2, 6)}-${d.slice(6)}` : `${d.slice(0, 3)}-${d.slice(3, 6)}-${d.slice(6)}`;
  if (d.length === 11) return `${d.slice(0, 3)}-${d.slice(3, 7)}-${d.slice(7)}`;
  return t;
}
function permitTipHtml(c) {
  const rec = permitRecord(c);
  if (!rec) return "";
  const st = permitState(c, rec);
  const kinds = splitList(rec[0]);
  const orgs = splitList(rec[3]);
  const tels = splitList(rec[4]);
  const srcs = splitList(rec[6]);
  const dl = [];
  if (kinds.length) dl.push(["업종", kinds.slice(0, 3).join(" · ") + (kinds.length > 3 ? ` 외 ${kinds.length - 3}` : "")]);
  if (rec[1]) dl.push(["영업상태", splitList(rec[1]).join(" · ")]);
  if (rec[2]) dl.push(["허가일", fmtDate(rec[2])]);
  if (orgs.length) dl.push(["관리기관", orgs[0] + (orgs.length > 1 ? ` 외 ${orgs.length - 1}` : "")]);
  if (tels.length) dl.push(["전화", `<a href="tel:${escapeAttr(tels[0].replace(/[^0-9+]/g, ""))}">${escapeHtml(fmtTel(tels[0]))}</a>`]);
  if (rec[5]) dl.push(["허가시설", escapeHtml(rec[5])]);
  if (srcs.length) dl.push(["근거", srcs.join(" · ")]);
  const head = st === "off" ? "영업 중인 허가가 아닙니다" : st === "near" ? "허가시설이 다른 시·도에 있습니다" : "폐기물 처리업 허가";
  return `<div class="ptip-h"><b>${head}</b><button type="button" class="ptip-x" aria-label="닫기">×</button></div>
    <div class="ptip-n">${escapeHtml(c.name)}</div>
    <dl>${dl.map(([k, v]) => `<dt>${k}</dt><dd>${v}</dd>`).join("")}</dl>
    <p class="ptip-f">업체명이 같은 허가 기록을 붙인 것입니다(사업자번호 대조 없음). 같은 이름의 다른 회사일 수 있으니 허가시설 주소를 함께 보세요.</p>`;
}

function permitBoxHtml(c) {
  const rec = permitRecord(c);
  if (!rec) return "";
  const st = permitState(c, rec);
  const kinds = splitList(rec[0]);
  const orgs = splitList(rec[3]);
  const tels = splitList(rec[4]);
  const srcs = splitList(rec[6]);
  const rows = [];
  if (kinds.length) rows.push(["업종", kinds.slice(0, 3).join(" · ") + (kinds.length > 3 ? ` 외 ${kinds.length - 3}` : "")]);
  if (rec[1]) rows.push(["영업상태", splitList(rec[1]).join(" · ")]);
  if (rec[2]) rows.push(["허가일", fmtDate(rec[2])]);
  if (orgs.length) rows.push(["관리기관", orgs[0] + (orgs.length > 1 ? ` 외 ${orgs.length - 1}` : "")]);
  if (tels.length) rows.push(["전화", `<a href="tel:${escapeAttr(tels[0].replace(/[^0-9+]/g, ""))}">${escapeHtml(fmtTel(tels[0]))}</a>`]);
  if (rec[5]) rows.push(["허가시설", escapeHtml(rec[5])]);
  if (srcs.length) rows.push(["근거", srcs.join(" · ")]);
  const tail = st === "off" ? "영업 정상 상태가 아닌 허가 기록입니다." : st === "near" ? "영업 중인 허가지만, 허가시설이 이 업체 낙찰 소재지와 다른 시·도에 있습니다." : "업체명이 같은 허가 기록입니다.";
  return `<div class="permitbox ${st}">
    <div class="pb-h"><span class="pbadge ${st}">${PERMIT_LABEL[st]}</span><b>폐기물 처리업 허가</b></div>
    <dl>${rows.map(([k, v]) => `<dt>${k}</dt><dd>${v}</dd>`).join("")}</dl>
    <p class="pb-f">${tail} 사업자번호 대조는 하지 않았습니다.</p>
  </div>`;
}

let tipEl = null, tipPin = null, tipAnchor = null, tipHideTimer = null;
function ensureTip() {
  if (tipEl) return tipEl;
  tipEl = document.createElement("div");
  tipEl.id = "ptip";
  tipEl.className = "ptip";
  tipEl.hidden = true;
  tipEl.setAttribute("role", "dialog");
  document.body.appendChild(tipEl);
  tipEl.addEventListener("mouseenter", () => clearTimeout(tipHideTimer));
  tipEl.addEventListener("mouseleave", () => { if (!tipPin) scheduleTipHide(); });
  tipEl.addEventListener("click", (e) => {
    if (e.target.closest(".ptip-x")) hidePermitTip();
  });
  return tipEl;
}
function placeTip(anchor, el) {
  if (!anchor || !el) return;
  if (window.innerWidth <= 560) { el.classList.add("sheet"); el.style.left = ""; el.style.top = ""; return; }
  el.classList.remove("sheet");
  const r = anchor.getBoundingClientRect();
  const w = el.offsetWidth, h = el.offsetHeight;
  let left = Math.min(Math.max(8, r.left), window.innerWidth - w - 8);
  let top = r.bottom + 8;
  if (top + h > window.innerHeight - 8) top = Math.max(8, r.top - h - 8);
  el.style.left = left + "px";
  el.style.top = top + "px";
}
function showPermitTip(cid, anchor) {
  const c = state.all.find((x) => x.id === cid);
  if (!c) return;
  const el = ensureTip();
  el.innerHTML = permitTipHtml(c);
  el.hidden = false;
  [...document.querySelectorAll(".pbadge.on")].forEach((b) => b.classList.remove("on"));
  if (anchor) anchor.classList.add("on");
  el.dataset.pcid = cid;
  tipAnchor = anchor || null;
  placeTip(anchor, el);
}
function hidePermitTip() {
  if (!tipEl) return;
  tipEl.hidden = true;
  tipPin = null;
  [...document.querySelectorAll(".pbadge.on")].forEach((b) => b.classList.remove("on"));
}
function scheduleTipHide() {
  clearTimeout(tipHideTimer);
  tipHideTimer = setTimeout(() => { if (!tipPin) hidePermitTip(); }, 140);
}

/* ---------------- 숫자·날짜 ---------------- */
const nf = new Intl.NumberFormat("ko-KR");
const fmtInt = (v) => (v == null || Number.isNaN(+v) ? "—" : nf.format(Math.round(+v)));
const fmtWon = (v) => (v == null ? "—" : nf.format(Math.round(v)) + "원");
function eok(v) {
  if (v == null || Number.isNaN(+v)) return { n: "—", u: "" };
  const a = Math.abs(+v);
  if (a >= 1e8) return { n: nf.format(+(v / 1e8).toFixed(1)), u: "억" };
  if (a >= 1e4) return { n: nf.format(Math.round(v / 1e4)), u: "만" };
  return { n: nf.format(Math.round(v)), u: "원" };
}
const eokHtml = (v) => { const { n, u } = eok(v); return `${n}<small>${u}</small>`; };
const fmtEokNum = (v) => (v == null ? "—" : nf.format(+(v / 1e8).toFixed(1)));
const fmtRate = (r) => (r == null || Number.isNaN(r) ? "—" : (Math.round(r * 10) / 10).toFixed(1) + "%");
const fmtDate = (d) => (d ? d.replace(/-/g, ".") : "—");
const isoToday = () => new Date().toISOString().slice(0, 10);

function addMonthsBack(iso, months) {
  const [y, m, d] = iso.split("-").map(Number);
  const dt = new Date(Date.UTC(y, m - 1 - months, d));
  dt.setUTCDate(dt.getUTCDate() + 1);
  return dt.toISOString().slice(0, 10);
}

/* ---------------- 지역 ---------------- */
const canonOrg = (r) => {
  const v = String(r || "").trim();
  if (!v) return "불명";
  return v === "전남" || v === "광주" ? "전남광주" : v;
};
const bidRegion = (b) => (state.basis === "org" ? canonOrg(b.orgReg) : b.reg);
function regionLabel(key) {
  if (key === "all") return "전국";
  if (key === "불명") return "발주지 불명";
  return key;
}

/* ---------------- 계산 ---------------- */
const bidInDate = (b) => (!state.from || b.date >= state.from) && (!state.to || b.date <= state.to);
const bidInRegion = (b) => state.region === "all" || bidRegion(b) === state.region;
const bidInType = (b) => state.type === "all" || b.type === state.type;
/* 입찰 범위 — 전국 / 도·광역 / 시·군·구 / 분류 불명. 도·광역이면 시·도까지 */
const bidInScope = (b) => (state.scope === "all" || b.scope === state.scope)
  && (state.scope !== "do" || state.sdo === "all" || b.scopeDo === state.sdo);
const isUnit = (b) => !!b.unit;

function sumAmount(bids) {
  return bids.reduce((s, b) => s + (isUnit(b) ? 0 : (+b.amount || 0)), 0);
}
function avgRate(bids) {
  const rates = bids.map((b) => b.rate).filter((r) => r != null && r >= OUTLIER.min && r <= OUTLIER.max);
  if (!rates.length) return null;
  return rates.reduce((a, b) => a + b, 0) / rates.length;
}
function companyMatches(c, q) {
  if (!q) return true;
  if (c.hay == null) {
    c.hay = [c.name, c.ceo, ...c.bids.flatMap((b) => [b.name, b.org])]
      .filter(Boolean).join(" ").toLowerCase().replace(/\s+/g, "");
  }
  return c.hay.includes(q.toLowerCase().replace(/\s+/g, ""));
}

function hasPermit(c) {
  const rec = permitRecord(c);
  if (!rec) return false;
  return permitState(c, rec) !== "off";
}

function currentRows() {
  const rows = [];
  const narrow = state.scope !== "all" || state.sdo !== "all" || state.region !== "all" || state.type !== "all" || state.from || state.to || state.q || state.permitOnly;
  for (const c of state.all) {
    if (state.permitOnly && !hasPermit(c)) continue;
    if (!companyMatches(c, state.q)) continue;
    const bids = c.bids.filter((b) => bidInScope(b) && bidInRegion(b) && bidInType(b) && bidInDate(b));
    if (narrow && !bids.length) continue;
    rows.push({
      c,
      bids,
      count: bids.length,
      amount: sumAmount(bids),
      rate: avgRate(bids),
      unit: bids.filter(isUnit).length,
      latest: bids.reduce((m, b) => (b.date > m ? b.date : m), ""),
    });
  }
  const by = {
    amount: (a, b) => b.amount - a.amount || b.count - a.count || a.c.name.localeCompare(b.c.name, "ko"),
    count: (a, b) => b.count - a.count || b.amount - a.amount || a.c.name.localeCompare(b.c.name, "ko"),
    rate: (a, b) => (b.rate ?? -1) - (a.rate ?? -1) || b.amount - a.amount,
    name: (a, b) => a.c.name.localeCompare(b.c.name, "ko"),
  };
  return rows.sort(by[state.sort] || by.amount);
}

/* ---------------- 폐기물 유형 탭 ---------------- */
const TYPE_COLLAPSE = 6;   // 모바일에서 접었을 때 보이는 버튼 수
const typeLabel = (k) => (k === "all" ? "전체" : String(k).replace(/\s*\(.*\)\s*$/, "").trim());

function typeTabs() {
  const stats = state.meta.typeStats || [];
  const all = {
    k: "all",
    n: stats.reduce((s, r) => s + (r.n || 0), 0) || state.meta.n || 0,
    amt: stats.reduce((s, r) => s + (r.amt || 0), 0) || state.meta.amtTotal || 0,
  };
  return [all, ...stats.filter((r) => r.n > 0)];
}

function renderTypeTabs() {
  const wrap = $("#ttabs");
  if (!wrap) return;
  const tabs = typeTabs();
  wrap.innerHTML = tabs.map((t) => {
    const on = state.type === t.k;
    return `<button type="button" class="rtab ttab${on ? " on" : ""}" role="tab" data-type="${escapeAttr(t.k)}"
      aria-selected="${on ? "true" : "false"}" tabindex="${on ? 0 : -1}">
      <span class="rn">${escapeHtml(typeLabel(t.k))}</span>
      <span class="rm"><b>${fmtInt(t.n)}</b>건 · ${t.amt ? nf.format(Math.round(t.amt / 1e8)) + "억" : "—"}</span>
    </button>`;
  }).join("");
  wrap.classList.toggle("open", state.typeOpen);
  const tg = $("#tb-toggle");
  if (tg) {
    tg.hidden = tabs.length <= TYPE_COLLAPSE;
    tg.setAttribute("aria-expanded", state.typeOpen ? "true" : "false");
    tg.textContent = state.typeOpen ? "유형 접기" : `유형 더 보기 (${tabs.length - TYPE_COLLAPSE})`;
  }
  const oth = tabs.find((t) => t.k === "기타(폐기물처리용역 등)");
  const othEl = $("#tb-oth");
  if (othEl && oth) othEl.textContent = `${fmtInt(oth.n)}건(${Math.round((oth.n / (state.meta.n || oth.n)) * 100)}%)`;
}

function setType(k) {
  if (k === state.type) return;
  state.type = k;
  state.shown = PAGE;
  const idx = typeTabs().findIndex((t) => t.k === k);
  if (idx >= TYPE_COLLAPSE && window.innerWidth < 640) state.typeOpen = true;
  renderTypeTabs();
  syncURL("push");
  renderList();
}

/* ---------------- 입찰 범위 탭 ---------------- */
const SCOPE_ORDER = ["all", "nat", "do", "sg", "unk"];
const SCOPE_LABEL = { all: "전체", nat: "전국", do: "도·광역", sg: "시·군·구", unk: "분류 불명" };
const SCOPE_HINT = {
  nat: "지역제한 없음 — 전국 업체 참가",
  do: "참가가능지역이 시·도 단위",
  sg: "시·군·구로 좁힌 공고 · 집계 제외",
  unk: "지역을 가릴 수 없는 공고",
};
function scopeStats() {
  const src = state.meta.scopeStats || [];
  const map = {};
  src.forEach((s) => { map[s.k] = s; });
  const total = src.reduce((s, r) => s + (r.n || 0), 0);
  const amtAll = src.reduce((s, r) => s + (r.amt || 0), 0);
  return SCOPE_ORDER.map((k) => {
    const s = map[k] || { n: 0, amt: 0 };
    return { k, n: k === "all" ? total : s.n, amt: k === "all" ? amtAll : (s.amt || 0) };
  }).filter((s) => s.k === "all" || s.n > 0);
}
function renderScopeTabs() {
  const wrap = $("#stabs");
  if (!wrap) return;
  wrap.innerHTML = scopeStats().map((t) => {
    const on = state.scope === t.k;
    return `<button type="button" class="rtab${on ? " on" : ""}" role="tab" data-scope="${escapeAttr(t.k)}"
      aria-selected="${on ? "true" : "false"}" tabindex="${on ? 0 : -1}"
      title="${escapeAttr(SCOPE_HINT[t.k] || "")}">
      <span class="rn">${escapeHtml(SCOPE_LABEL[t.k])}</span>
      <span class="rm"><b>${fmtInt(t.n)}</b>건 · ${t.amt ? nf.format(Math.round(t.amt / 1e8)) + "억" : "—"}</span>
    </button>`;
  }).join("");
  const doWrap = $("#stabs-do");
  if (!doWrap) return;
  const doOn = state.scope === "do";
  doWrap.hidden = !doOn;
  if (!doOn) { doWrap.innerHTML = ""; return; }
  const src = state.meta.scopeRegions || [];
  const total = src.reduce((s, r) => s + (r.n || 0), 0);
  const amtAll = src.reduce((s, r) => s + (r.amt || 0), 0);
  const items = [{ k: "all", n: total, amt: amtAll }, ...src.filter((r) => r.n > 0)];
  doWrap.innerHTML = items.map((t) => {
    const on = state.sdo === t.k;
    return `<button type="button" class="rtab${on ? " on" : ""}" role="tab" data-sdo="${escapeAttr(t.k)}"
      aria-selected="${on ? "true" : "false"}" tabindex="${on ? 0 : -1}">
      <span class="rn">${escapeHtml(t.k === "all" ? "도 전체" : regionLabel(t.k))}</span>
      <span class="rm"><b>${fmtInt(t.n)}</b>건 · ${t.amt ? nf.format(Math.round(t.amt / 1e8)) + "억" : "—"}</span>
    </button>`;
  }).join("");
}
function setScope(k) {
  if (k === state.scope) return;
  state.scope = k;
  state.sdo = "all";
  state.shown = PAGE;
  renderScopeTabs();
  syncURL("push");
  renderList();
}
function setSdo(k) {
  if (k === state.sdo) return;
  state.sdo = k;
  state.shown = PAGE;
  renderScopeTabs();
  syncURL("push");
  renderList();
}

/* ---------------- 지역 탭 ---------------- */
function tabsData() {
  const meta = state.meta;
  const out = [{ k: "all", n: meta.n || 0, amt: 0 }];
  const src = state.basis === "org" ? state.orgRegions || [] : state.regions || [];
  const map = {};
  src.forEach((r) => { map[r.k] = r; });
  (meta.regionKeys || []).forEach((k) => {
    const r = map[k];
    if (r && r.n > 0) out.push({ k, n: r.n, amt: r.amt || 0 });
  });
  if (state.basis === "org" && map["불명"] && map["불명"].n > 0) out.push({ k: "불명", n: map["불명"].n, amt: map["불명"].amt || 0 });
  // 전국 금액 = 금액이 있는 지역 합
  out[0].amt = src.reduce((s, r) => s + (r.amt || 0), 0);
  return out;
}

function renderTabs() {
  const wrap = $("#rtabs");
  if (!wrap) return;
  wrap.innerHTML = tabsData().map((t) => {
    const on = state.region === t.k;
    return `<button type="button" class="rtab${on ? " on" : ""}" role="tab" data-region="${escapeAttr(t.k)}"
      aria-selected="${on ? "true" : "false"}" tabindex="${on ? 0 : -1}">
      <span class="rn">${escapeHtml(regionLabel(t.k))}</span>
      <span class="rm"><b>${fmtInt(t.n)}</b>건 · ${t.amt ? nf.format(Math.round(t.amt / 1e8)) + "억" : "—"}</span>
    </button>`;
  }).join("");
}

function setBasis(b) {
  if (b === state.basis) return;
  state.basis = b;
  $$(".rb-basis button").forEach((el) => {
    const on = el.dataset.basis === b;
    el.classList.toggle("on", on);
    el.setAttribute("aria-pressed", on ? "true" : "false");
  });
  const note = $("#rb-note");
  if (note) {
    note.innerHTML = b === "org"
      ? "지역은 <b>수요기관(발주지)</b> 소재지 기준입니다. 낙찰업체 소재지와 다를 수 있고, 발주지가 확인되지 않는 건은 <b>발주지 불명</b>으로 모았습니다. 전남·광주는 <b>전남광주</b>로 함께 셉니다. 탭의 건수·금액은 2023~2026년 전체 기준이고, 금액은 단가계약을 뺀 값입니다."
      : "지역은 <b>낙찰업체 주소</b>의 시·도를 나라장터 낙찰정보 그대로 씁니다. 발주 기관 소재지와는 다를 수 있어 위 버튼으로 기준을 바꿔 볼 수 있습니다. 탭의 건수·금액은 2023~2026년 전체 기준이고, 금액은 단가계약을 뺀 값입니다.";
  }
  state.shown = PAGE;
  // 새 기준에 없는 지역(예: 발주지 '불명')이 선택돼 있으면 전국으로 돌린다
  const keys = tabsData().map((t) => t.k);
  if (!keys.includes(state.region)) state.region = "all";
  renderTabs();
  syncURL("push");
  renderList();
}

function setRegion(k) {
  if (k === state.region) return;
  state.region = k;
  state.shown = PAGE;
  renderTabs();
  syncURL("push");
  renderList();
  const wrap = $("#rtabs");
  if (wrap) {
    const el = wrap.querySelector(".rtab.on");
    if (el && el.scrollIntoView) el.scrollIntoView({ block: "nearest", inline: "nearest" });
  }
}

/* ---------------- 목록 렌더 ---------------- */
function renderStats(rows) {
  const bids = rows.flatMap((r) => r.bids);
  const total = sumAmount(bids);
  const rate = avgRate(bids);
  const units = bids.filter(isUnit).length;
  $("#stat-companies").innerHTML = `${fmtInt(rows.length)}<small>개</small>`;
  $("#stat-bids").innerHTML = `${fmtInt(bids.length)}<small>건</small>`;
  $("#stat-amount").innerHTML = `${eokHtml(total)}<small>원</small>`;
  $("#stat-rate").innerHTML = rate == null ? "—" : `${rate.toFixed(1)}<small>%</small>`;
  const note = $("#stat-amount-note");
  if (note) note.textContent = units ? `단가계약 ${fmtInt(units)}건 제외` : "";
}

function rowHtml(r, i) {
  const c = r.c;
  const rateWarn = r.rate != null && (r.rate < OUTLIER.min || r.rate > OUTLIER.max) ? " warn" : "";
  return `<tr tabindex="0" data-id="${c.id}" aria-label="${escapeAttr(c.name)} 상세 보기">
    <td class="c"><span class="rank${i < 3 ? " top" : ""}">${i + 1}</span></td>
    <td><span class="cname">${coNameHtml(c)}</span>${permitBadge(c)}
      <span class="csub">${escapeHtml(c.ceo || "대표 미상")} · ${escapeHtml(c.region || "소재지 미상")}</span></td>
    <td class="r">${fmtInt(r.count)}<span class="dim">건</span></td>
    <td class="r money big">${eokHtml(r.amount)}</td>
    <td class="r"><span class="rate${rateWarn}">${fmtRate(r.rate)}</span></td>
    <td class="r hide-md"><span class="dim">${r.unit ? fmtInt(r.unit) + "건" : "—"}</span></td>
    <td class="chev" aria-hidden="true">›</td>
  </tr>`;
}

function cardHtml(r, i) {
  const c = r.c;
  return `<div class="ccard" role="button" tabindex="0" data-id="${c.id}" aria-label="${escapeAttr(c.name)} 상세 보기">
    <div class="ccard-top">
      <span class="rank${i < 3 ? " top" : ""}">${i + 1}</span>
      <div style="flex:1 1 auto;min-width:0">
        <div class="ccard-name">${coNameHtml(c)}${permitBadge(c)}</div>
        <div class="ccard-ceo">${escapeHtml(c.ceo || "대표 미상")} · ${escapeHtml(c.region || "소재지 미상")}</div>
      </div>
      <span class="chev" aria-hidden="true">›</span>
    </div>
    <div class="ccard-grid">
      <div><div class="k">낙찰 건</div><div class="v">${fmtInt(r.count)}<small>건</small></div></div>
      <div><div class="k">낙찰 합계</div><div class="v">${eokHtml(r.amount)}</div></div>
      <div><div class="k">평균 낙찰률</div><div class="v">${fmtRate(r.rate)}</div></div>
      <div><div class="k">단가계약</div><div class="v">${r.unit ? fmtInt(r.unit) + "<small>건</small>" : "—"}</div></div>
      <div><div class="k">최근 낙찰</div><div class="v">${r.latest ? fmtDate(r.latest) : "—"}</div></div>
      <div><div class="k">소재지</div><div class="v">${escapeHtml(c.region || "—")}</div></div>
    </div>
    <div class="ccard-foot">
      <span>${state.from || state.to ? `${fmtDate(state.from) || "처음"} ~ ${fmtDate(state.to) || "현재"} 집계` : "전체 기간 집계"}</span>
      <span class="go">상세 ›</span>
    </div>
  </div>`;
}

let rowsCache = [];
function renderList() {
  rowsCache = currentRows();
  const rows = rowsCache;
  renderStats(rows);
  const tbody = $("#rows");
  const cards = $("#cards");
  const more = $("#more");

  if (!rows.length) {
    tbody.innerHTML = `<tr><td colspan="7"><div class="empty"><b>조건에 맞는 업체가 없습니다</b>
      검색어를 줄이거나 기간·지역을 넓혀 보세요.<br><button class="chip on" id="reset-empty" style="margin-top:12px">전체 보기</button></div></td></tr>`;
    cards.innerHTML = "";
    $("#tablecard").style.display = "";
    if (more) more.hidden = true;
    if ($("#reset-empty")) $("#reset-empty").onclick = resetFilters;
  } else {
    const shown = Math.min(rows.length, state.shown);
    $("#tablecard").style.display = "";
    tbody.innerHTML = rows.slice(0, shown).map(rowHtml).join("");
    cards.innerHTML = rows.slice(0, shown).map(cardHtml).join("");
    if (more) {
      more.hidden = rows.length <= shown;
      more.textContent = `더 보기 (${fmtInt(rows.length - shown)}곳)`;
    }
  }

  const bTotal = rows.reduce((s, r) => s + r.count, 0);
  const permitN = rows.filter((r) => hasPermit(r.c)).length;
  const regionTxt = state.region === "all" ? "지역 전체" : regionLabel(state.region);
  const basisTxt = state.basis === "org" ? "발주지" : "업체 소재지";
  const scopeTxt = state.scope === "all" ? "" :
    (state.scope === "do" && state.sdo !== "all" ? `입찰 범위 <b>${escapeHtml(state.sdo === "전남광주" ? "전남·광주" : state.sdo)}</b> 도 단위` : `입찰 범위 <b>${escapeHtml(SCOPE_LABEL[state.scope])}</b>`);
  $("#resultbar").innerHTML = `<span><b>${fmtInt(rows.length)}</b>개 업체 · 낙찰 <b>${fmtInt(bTotal)}</b>건
    ${scopeTxt ? `· ${scopeTxt}` : ""}
    · ${escapeHtml(regionTxt)} <span class="dim">(${basisTxt} 기준)</span>
    ${state.type !== "all" ? `· 유형 <b>${escapeHtml(typeLabel(state.type))}</b>` : ""}
    · 허가(영업중) <b>${fmtInt(permitN)}</b>곳
    ${state.q ? `· <b>“${escapeHtml(state.q)}”</b> 검색` : ""}
    ${state.from || state.to ? `· ${fmtDate(state.from) || "처음"}~${fmtDate(state.to) || "현재"}` : "· 전체 기간"}</span>
    <span class="r">나라장터 API · 2026</span>`;

  renderSide(rows);
  bindRows();
}

/* 오른쪽 ‘한눈에 보기’ — 지금 목록(공개 집계)에서만 계산 */
function renderSide(rows) {
  const el = $("#bd-side");
  if (!el) return;
  if (!rows.length) { el.innerHTML = ""; return; }
  const total = rows.reduce((s, r) => s + (r.amount || 0), 0) || 1;
  const top10 = rows.slice().sort((a, b) => (b.amount || 0) - (a.amount || 0)).slice(0, 10);
  const top10Sum = top10.reduce((s, r) => s + (r.amount || 0), 0);
  const pct = (v) => Math.round((v / total) * 1000) / 10;
  const bar = (w) => `<i class="bd-bar"><b style="width:${Math.max(2, Math.min(100, w)).toFixed(1)}%"></b></i>`;
  // 지역
  const reg = new Map();
  rows.forEach((r) => { const k = r.c.region || "미상"; const o = reg.get(k) || { a: 0, n: 0 }; o.a += r.amount || 0; o.n += 1; reg.set(k, o); });
  const regs = [...reg.entries()].sort((a, b) => b[1].a - a[1].a).slice(0, 6);
  const regMax = regs.length ? regs[0][1].a || 1 : 1;
  // 낙찰률
  const bands = [["87% 미만", (x) => x < 87], ["87~88%", (x) => x >= 87 && x < 88], ["88~90%", (x) => x >= 88 && x < 90], ["90~95%", (x) => x >= 90 && x < 95], ["95% 이상", (x) => x >= 95]];
  const rated = rows.filter((r) => r.rate != null && r.rate >= OUTLIER.min && r.rate <= OUTLIER.max);
  const bandN = bands.map(([k, f]) => [k, rated.filter((r) => f(r.rate)).length]);
  const bandMax = Math.max(1, ...bandN.map((x) => x[1]));
  const med = (() => { const v = rated.map((r) => r.rate).sort((a, b) => a - b); if (!v.length) return null; const m = v.length >> 1; return v.length % 2 ? v[m] : (v[m - 1] + v[m]) / 2; })();
  // 허가·단가
  const permitN = rows.filter((r) => hasPermit(r.c)).length;
  const unitN = rows.reduce((s, r) => s + (r.unit || 0), 0);
  // 최근 낙찰
  const recent = rows.filter((r) => r.latest).sort((a, b) => (a.latest < b.latest ? 1 : -1)).slice(0, 5);
  el.innerHTML = `
    <section class="bd-box">
      <h3>TOP 10 SHARE<span>낙찰 합계 중 상위 10곳</span></h3>
      <div class="bd-big">${pct(top10Sum)}<small>%</small></div>
      ${bar(pct(top10Sum))}
      <p class="bd-note">1위 ${escapeHtml(top10[0] ? top10[0].c.name : "—")} 혼자 ${pct(top10[0] ? top10[0].amount || 0 : 0)}%</p>
    </section>
    <section class="bd-box">
      <h3>BY REGION<span>업체 소재지별 낙찰 합계</span></h3>
      <ul class="bd-list">${regs.map(([k, o]) => `<li><span class="k">${escapeHtml(k)}</span>${bar((o.a / regMax) * 100)}<span class="v">${eokHtml(o.a)}</span></li>`).join("")}</ul>
    </section>
    <section class="bd-box">
      <h3>AWARD RATE<span>업체별 평균 낙찰률 분포${med != null ? ` · 중앙값 ${med.toFixed(1)}%` : ""}</span></h3>
      <ul class="bd-list">${bandN.map(([k, n]) => `<li><span class="k">${k}</span>${bar((n / bandMax) * 100)}<span class="v">${fmtInt(n)}<small>곳</small></span></li>`).join("")}</ul>
    </section>
    <section class="bd-box bd-two">
      <div><h3>PERMIT</h3><div class="bd-mid">${Math.round((permitN / rows.length) * 100)}<small>%</small></div><p class="bd-note">허가(영업중) ${fmtInt(permitN)}곳</p></div>
      <div><h3>UNIT PRICE</h3><div class="bd-mid">${fmtInt(unitN)}<small>건</small></div><p class="bd-note">단가계약(합계 제외)</p></div>
    </section>
    ${recent.length ? `<section class="bd-box">
      <h3>LATEST<span>최근 낙찰 업체</span></h3>
      <ul class="bd-recent">${recent.map((r) => `<li data-id="${r.c.id}" tabindex="0" role="button"><b>${escapeHtml(r.c.name)}</b><span>${fmtDate(r.latest)} · ${escapeHtml(r.c.region || "—")}</span></li>`).join("")}</ul>
    </section>` : ""}`;
  el.querySelectorAll(".bd-recent li[data-id]").forEach((li) => {
    const go = () => { const tr = document.querySelector(`#rows tr[data-id="${li.dataset.id}"], #cards .ccard[data-id="${li.dataset.id}"]`); if (tr) tr.click(); };
    li.addEventListener("click", go);
    li.addEventListener("keydown", (e) => { if (e.key === "Enter") go(); });
  });
}

/* 업체 분석(scope.html) — 전국 자료 기준. 회사는 사업자번호로 넘긴다. */
const scopeHref = (c) => `scope.html?nat=${encodeURIComponent(c.biz || "")}&n=${encodeURIComponent(c.name || "")}`;

/* 공고 분석(analysis.html) — 공고 하나를 맨 위 '분석 대상 공고' 칸에 넣고 열린다 */
const anaBidHref = (b) => {
  const p = new URLSearchParams();
  p.set("no", b.notice || "");
  if (b.name) p.set("nm", b.name);
  if (b.org) p.set("org", b.org);
  if (b.type) p.set("ind", b.type);
  if (b.orgReg) p.set("reg", b.orgReg);
  if (b.base) p.set("base", String(b.base));
  if (b.date) p.set("date", b.date);
  return "admin-analysis.html?" + p.toString();
};
/* 사정률 분포 분석은 관리자 전용(2026-12-21) — 공개 낙찰판에서는 버튼을 그리지 않습니다 */
const anaBidBtn = () => "";
/* 업체 페이지(company/{사업자번호}/)가 있으면 이름을 그 링크로 */
const coPageHref = (c) => (COPAGES && c.biz && COPAGES[c.biz]) ? `company/${COPAGES[c.biz]}` : "";
const coNameHtml = (c) => {
  const h = coPageHref(c);
  return h ? `<a class="copage" href="${escapeAttr(h)}" data-copage title="${escapeAttr(c.name)} 업체 페이지">${escapeHtml(c.name)}</a>`
           : escapeHtml(c.name);
};

function bindRows() {
  $$("#rows [data-copage], #cards [data-copage]").forEach((a) => {
    a.addEventListener("click", (e) => e.stopPropagation());
    a.addEventListener("keydown", (e) => { if (e.key === "Enter" || e.key === " ") e.stopPropagation(); });
  });
  $$("#rows [data-ana]").forEach((a) => {
    a.addEventListener("click", (e) => e.stopPropagation());
    a.addEventListener("keydown", (e) => { if (e.key === "Enter" || e.key === " ") e.stopPropagation(); });
  });
  $$("#rows tr[data-id]").forEach((tr) => {
    tr.onclick = () => openDetail(tr.dataset.id);
    tr.onkeydown = (e) => { if (e.key === "Enter" || e.key === " ") { e.preventDefault(); openDetail(tr.dataset.id); } };
  });
  $$("#cards .ccard").forEach((el) => {
    el.onclick = () => openDetail(el.dataset.id);
    el.onkeydown = (e) => { if (e.key === "Enter" || e.key === " ") { e.preventDefault(); openDetail(el.dataset.id); } };
  });
}

/* ---------------- 상세 ---------------- */
function openDetail(id, push = true) {
  const c = state.all.find((x) => x.id === id);
  if (!c) return;
  state.openId = id;
  let scoped = c.bids.filter((b) => bidInScope(b) && bidInRegion(b));
  let dateCleared = false;
  if (state.from || state.to) {
    const inRange = scoped.filter(bidInDate);
    if (inRange.length) scoped = inRange;
    else dateCleared = true;
  }
  const useAll = !scoped.length && (state.scope !== "all" || state.sdo !== "all" || state.region !== "all" || dateCleared);
  const bids = (useAll ? c.bids.slice() : scoped).sort((a, b) => (b.date || "").localeCompare(a.date || ""));
  const amount = sumAmount(bids);
  const rate = avgRate(bids);
  const units = bids.filter(isUnit).length;
  const latest = lastDate(c.bids);
  const regionTxt = state.region === "all" ? "전국" : regionLabel(state.region);
  const basisTxt = state.basis === "org" ? "발주지" : "업체 소재지";

  const scopeTag = (b) => {
    if (!b.scope) return "";
    const t = b.scope === "do" && b.scopeDo ? `도 ${b.scopeDo === "전남광주" ? "전남·광주" : b.scopeDo}` : SCOPE_LABEL[b.scope];
    return `<span class="tagreg tscope">${escapeHtml(t)}</span>`;
  };
  const rows = bids.map((b) => {
    const warn = b.rate != null && (b.rate < OUTLIER.min || b.rate > OUTLIER.max) ? " warn" : "";
    const unit = b.unit ? `<span class="pill">단가계약</span> ` : "";
    return `<tr>
      <td class="bn">${unit}${escapeHtml(b.name || "(공고명 없음)")}${anaBidBtn(b)}
        <span class="bo">${escapeHtml(b.org || "수요기관 미상")}${b.orgReg ? `<span class="tagreg">발주 ${escapeHtml(b.orgReg)}</span>` : ""}${b.type ? `<span class="tagreg">${escapeHtml(b.type)}</span>` : ""}${scopeTag(b)}</span></td>
      <td class="r" style="white-space:nowrap">${fmtDate(b.date)}</td>
      <td class="r">${b.unit ? "단가 " + fmtWon(b.amount) : fmtWon(b.amount)}</td>
      <td class="r dim">${b.base ? fmtWon(b.base) : "—"}</td>
      <td class="r"><span class="rate${warn}">${fmtRate(b.rate)}</span></td>
    </tr>`;
  }).join("");

  const listItems = bids.map((b) => {
    const warn = b.rate != null && (b.rate < OUTLIER.min || b.rate > OUTLIER.max) ? " warn" : "";
    const unit = b.unit ? `<span class="pill">단가계약</span> ` : "";
    return `<li class="bitem">
      <div class="btop"><span>${fmtDate(b.date)}</span><span>${b.orgReg ? `<span class="tagreg">발주 ${escapeHtml(b.orgReg)}</span>` : ""}${b.type ? `<span class="tagreg">${escapeHtml(b.type)}</span>` : ""}${scopeTag(b)}</span></div>
      <div class="bname">${unit}${escapeHtml(b.name || "(공고명 없음)")}${anaBidBtn(b)}</div>
      <div class="borg">${escapeHtml(b.org || "수요기관 미상")}</div>
      <div class="bnum">
        <span class="bamtbox">
          <span class="amt">${b.unit ? "단가 " + fmtWon(b.amount) : fmtWon(b.amount)}</span>
          <span class="bbase">기초 ${b.base ? fmtWon(b.base) : "—"}</span>
        </span>
        <span class="brate${warn}">${fmtRate(b.rate)}</span>
      </div>
    </li>`;
  }).join("");

  const typeTop = topType(bids);
  $("#drawer-body").innerHTML = `
    <div class="kpis">
      <div class="kpi hl"><div class="k">낙찰 합계</div><div class="v">${eokHtml(amount)}</div></div>
      <div class="kpi"><div class="k">낙찰 건</div><div class="v">${fmtInt(bids.length)}<small>건</small></div></div>
      <div class="kpi"><div class="k">평균 낙찰률</div><div class="v">${fmtRate(rate)}</div></div>
    </div>
    <div class="info-grid">
      <div><span class="k">소재지</span><b>${escapeHtml(c.region || "—")}</b></div>
      <div><span class="k">사업자번호</span><b class="mono">${escapeHtml(c.biz || "—")}</b></div>
      <div><span class="k">단가계약</span><b>${units ? fmtInt(units) + "건" : "—"}</b></div>
      <div><span class="k">최근 낙찰</span><b>${latest ? fmtDate(latest) : "—"}</b></div>
      ${typeTop ? `<div><span class="k">주 유형</span><b>${escapeHtml(typeTop[0])} <span class="dim">${fmtInt(typeTop[1])}건</span></b></div>` : ""}
    </div>
    ${permitBoxHtml(c)}
    ${coPageHref(c) ? `<a class="copage-wide" href="${escapeAttr(coPageHref(c))}">업체 페이지 — 허가·낙찰 요약 →</a>` : ""}
    <div class="sec">
      <div class="sec-h">
        <h3>낙찰 내역</h3>
        <span class="hint">${useAll ? `전체 ${bidCountOf(c)}건` : `${escapeHtml(regionTxt)}(${basisTxt}) ${bids.length}건 / 전체 ${bidCountOf(c)}건`}</span>
      </div>
      ${(state.region !== "all" || dateCleared) ? `<div style="margin:-2px 0 8px"><button class="act" id="show-all-bids" style="border:1px solid var(--line);background:var(--card);border-radius:999px;padding:4px 10px;font-size:11.5px;color:var(--mint-deep);font-weight:700;cursor:pointer">${dateCleared ? "전체 기간 낙찰 보기" : "전체 지역 낙찰 보기"}</button></div>` : ""}
      <div class="tablecard bidtable-wrap" style="margin:0;overflow-x:auto">
        <table class="bidtable" style="min-width:520px">
          <thead><tr><th>공고명 · 수요기관</th><th style="text-align:right">낙찰일</th>
            <th style="text-align:right">낙찰금액</th><th style="text-align:right">기초금액</th>
            <th style="text-align:right">낙찰률</th></tr></thead>
          <tbody>${rows || `<tr><td colspan="5" class="muted" style="padding:18px 8px">낙찰 내역이 없습니다.</td></tr>`}</tbody>
        </table>
      </div>
      <ul class="bidlist">${listItems || `<li class="bitem muted">낙찰 내역이 없습니다.</li>`}</ul>
      <div class="note"><b>낙찰률</b>은 나라장터가 준 값입니다(없으면 낙찰금액÷기초금액). <b>단가계약</b>은 낙찰금액 자리에 단가가 들어 있어 금액 합계·평균·순위에서 빼고 건수에만 넣습니다.</div>
    </div>`;

  $("#drawer-kick").textContent = "업체 상세 · 2026 폐기물 낙찰";
  $("#drawer-title").textContent = c.name;
  $("#drawer-sub").textContent = `${c.ceo || "대표 미상"} · ${c.region || "소재지 미상"} · 낙찰 ${c.bids.length}건`;
  document.title = `${c.name} · 입찰터미널 낙찰 데이터`;

  const showAllBtn = $("#show-all-bids");
  if (showAllBtn) showAllBtn.onclick = () => {
    state.region = "all"; state.from = ""; state.to = "";
    syncFilterInputs(); renderTabs(); syncURL("push"); renderList(); openDetail(id, false);
  };

  $("#scrim").classList.add("on");
  $("#drawer").classList.add("on");
  document.body.classList.add("lock");
  $(".drawer-close").focus({ preventScroll: true });
  if (push) {
    const u = new URL(location.href);
    u.searchParams.set("c", id);
    history.replaceState(null, "", u);
  }
}
const bidCountOf = (c) => c.bids.length;
const lastDate = (bids) => bids.reduce((m, b) => ((b.date || "") > m ? b.date : m), "");
function topType(bids) {
  const m = new Map();
  for (const b of bids) if (b.type) m.set(b.type, (m.get(b.type) || 0) + 1);
  let best = null;
  for (const [k, n] of m) if (!best || n > best[1]) best = [k, n];
  return best;
}

function closeDetail() {
  state.openId = null;
  $("#scrim").classList.remove("on");
  $("#drawer").classList.remove("on");
  document.body.classList.remove("lock");
  document.title = "전국 폐기물 낙찰판 · 입찰터미널";
  const u = new URL(location.href);
  u.searchParams.delete("c");
  history.replaceState(null, "", u);
}

/* ---------------- URL ---------------- */
function syncURL(mode) {
  const u = new URL(location.href);
  const set = (k, v) => { if (v) u.searchParams.set(k, v); else u.searchParams.delete(k); };
  set("region", state.region === "all" ? "" : state.region);
  set("scope", state.scope === "all" ? "" : state.scope);
  set("sdo", state.scope === "do" && state.sdo !== "all" ? state.sdo : "");
  set("basis", state.basis === "bidder" ? "" : state.basis);
  set("type", state.type === "all" ? "" : state.type);
  set("q", state.q);
  set("from", state.from);
  set("to", state.to);
  set("year", activeYear());
  set("range", (!state.from && !state.to) ? "all" : "");
  set("sort", state.sort === "amount" ? "" : state.sort);
  set("permit", state.permitOnly ? "1" : "");
  const next = u.pathname + u.search;
  try { (mode === "push" ? history.pushState : history.replaceState).call(history, null, "", next); } catch (e) {}
}

/* ---------------- 기간 · 연도 세그먼트 ---------------- */
const yearList = () => (state.meta.yearStats || []).map((s) => s.y).filter(Boolean).sort().reverse();
function activeYear() {
  if (!state.from || !state.to) return "";
  const y = state.from.slice(0, 4);
  return state.from === y + "-01-01" && state.to === y + "-12-31" ? y : "";
}
function renderPeriodBar() {
  const wrap = $("#pseg-year");
  if (!wrap) return;
  const stat = {};
  (state.meta.yearStats || []).forEach((s) => { stat[s.y] = s; });
  wrap.innerHTML = yearList().map((y) => {
    const s = stat[y] || {};
    return `<button type="button" data-year="${escapeAttr(y)}" aria-pressed="false">${escapeHtml(y)}년<span class="n">${fmtInt(s.n)}건</span></button>`;
  }).join("");
  wrap.querySelectorAll("button[data-year]").forEach((b) => {
    b.onclick = () => applyYear(b.dataset.year);
  });
}
function applyYear(y) {
  state.from = y + "-01-01";
  state.to = y + "-12-31";
  state.shown = PAGE;
  syncFilterInputs(); syncURL("push"); renderList();
}

/* ---------------- 필터 ---------------- */
function syncFilterInputs() {
  $("#q").value = state.q;
  $("#from").value = state.from;
  $("#to").value = state.to;
  $("#sort").value = state.sort;
  const pf = $("#permit-only");
  if (pf) {
    pf.classList.toggle("on", state.permitOnly);
    pf.setAttribute("aria-pressed", state.permitOnly ? "true" : "false");
  }
  // 기간 칩·연도 버튼 — 지금 from/to 가 어느 빠른 선택과 같은지로 켜진다
  const end = state.meta.end || isoToday();
  const yr = activeYear();
  $$("#pseg-range button[data-range]").forEach((ch) => {
    const r = ch.dataset.range;
    const on = r === "all"
      ? (!state.from && !state.to)
      : (!!state.from && !!state.to && !yr && state.to === end && state.from === addMonthsBack(end, +r));
    ch.classList.toggle("on", on);
    ch.setAttribute("aria-pressed", on ? "true" : "false");
  });
  $$("#pseg-year button[data-year]").forEach((b) => {
    const on = b.dataset.year === yr;
    b.classList.toggle("on", on);
    b.setAttribute("aria-pressed", on ? "true" : "false");
  });
  const cur = $("#pb-cur");
  if (cur) cur.textContent = (state.from || state.to)
    ? `${fmtDate(state.from)} ~ ${fmtDate(state.to)}`
    : `${fmtDate(state.meta.start)} ~ ${fmtDate(state.meta.end)}`;
}
function applyRange(months) {
  const end = state.meta.end || isoToday();
  if (!months) { state.from = ""; state.to = ""; }
  else { state.from = addMonthsBack(end, months); state.to = end; }
  state.shown = PAGE;
  syncFilterInputs(); syncURL("push"); renderList();
}
function resetFilters() {
  state.q = ""; state.from = ""; state.to = ""; state.sort = "amount";
  state.region = "all"; state.basis = "bidder"; state.type = "all"; state.typeOpen = false; state.shown = PAGE;
  state.scope = "all"; state.sdo = "all";
  state.permitOnly = false;
  $$(".rb-basis button").forEach((el) => {
    const on = el.dataset.basis === "bidder";
    el.classList.toggle("on", on);
    el.setAttribute("aria-pressed", on ? "true" : "false");
  });
  renderTabs();
  renderScopeTabs();
  renderTypeTabs();
  syncFilterInputs(); syncURL("push"); renderList();
}

function wire() {
  let t;
  $("#q").addEventListener("input", (e) => {
    clearTimeout(t);
    const v = e.target.value;
    t = setTimeout(() => { state.q = v.trim(); state.shown = PAGE; syncURL("push"); renderList(); }, 140);
    $("#qclear").hidden = !v;
  });
  $("#qclear").onclick = () => { $("#q").value = ""; state.q = ""; state.shown = PAGE; $("#qclear").hidden = true; syncURL("push"); renderList(); $("#q").focus(); };
  $("#from").onchange = (e) => {
    state.from = e.target.value;
    if (state.from && state.to && state.from > state.to) { state.to = state.from; $("#to").value = state.to; }
    state.shown = PAGE; syncURL("push"); renderList();
  };
  $("#to").onchange = (e) => {
    state.to = e.target.value;
    if (state.from && state.to && state.from > state.to) { state.from = state.to; $("#from").value = state.from; }
    state.shown = PAGE; syncURL("push"); renderList();
  };
  $("#sort").onchange = (e) => { state.sort = e.target.value; state.shown = PAGE; syncURL("push"); renderList(); };
  $$("#pseg-range button[data-range]").forEach((ch) => {
    ch.onclick = () => applyRange(ch.dataset.range === "all" ? 0 : +ch.dataset.range);
  });
  const more = $("#more");
  if (more) more.onclick = () => { state.shown += PAGE; renderList(); };
  const pf = $("#permit-only");
  if (pf) pf.onclick = () => {
    state.permitOnly = !state.permitOnly;
    state.shown = PAGE;
    syncFilterInputs(); syncURL("push"); renderList();
    if (state.permitOnly && state.openId) closeDetail();
  };
  /* 허가 배지 → 정보 카드(호버·포커스·클릭) */
  const openBadge = (btn, pin) => {
    if (!btn) return;
    showPermitTip(btn.dataset.pcid, btn);
    tipPin = pin ? btn.dataset.pcid : null;
  };
  document.addEventListener("click", (e) => {
    const b = e.target.closest && e.target.closest(".pbadge");
    if (b) {
      e.preventDefault();
      e.stopPropagation();
      const pinned = tipPin === b.dataset.pcid && tipEl && !tipEl.hidden;
      if (pinned) hidePermitTip();
      else openBadge(b, true);
      return;
    }
    if (tipEl && !tipEl.hidden && !e.target.closest(".ptip")) hidePermitTip();
  }, true);
  document.addEventListener("keydown", (e) => {
    if (e.key === "Escape" && tipEl && !tipEl.hidden) { hidePermitTip(); }
  });
  document.addEventListener("mouseover", (e) => {
    const b = e.target.closest && e.target.closest(".pbadge");
    if (!b) return;
    clearTimeout(tipHideTimer);
    if (!tipEl || tipEl.hidden || tipEl.dataset.pcid !== b.dataset.pcid) showPermitTip(b.dataset.pcid, b);
  });
  document.addEventListener("mouseout", (e) => {
    const b = e.target.closest && e.target.closest(".pbadge");
    if (b && !tipPin) scheduleTipHide();
  });
  document.addEventListener("focusin", (e) => {
    const b = e.target.closest && e.target.closest(".pbadge");
    if (b) showPermitTip(b.dataset.pcid, b);
  });
  window.addEventListener("scroll", () => {
    if (!tipEl || tipEl.hidden) return;
    if (!tipAnchor || !tipAnchor.isConnected) { hidePermitTip(); return; }
    const r = tipAnchor.getBoundingClientRect();
    if (r.bottom < 0 || r.top > window.innerHeight) { hidePermitTip(); return; }
    placeTip(tipAnchor, tipEl);
  }, { passive: true, capture: true });
  window.addEventListener("resize", () => { if (tipEl && !tipEl.hidden) hidePermitTip(); });
  $("#rtabs").addEventListener("click", (e) => {
    const b = e.target.closest(".rtab");
    if (b) setRegion(b.dataset.region);
  });
  const stabs = $("#stabs");
  if (stabs) {
    stabs.addEventListener("click", (e) => {
      const b = e.target.closest(".rtab[data-scope]");
      if (b) setScope(b.dataset.scope);
    });
  }
  const stabsDo = $("#stabs-do");
  if (stabsDo) {
    stabsDo.addEventListener("click", (e) => {
      const b = e.target.closest(".rtab[data-sdo]");
      if (b) setSdo(b.dataset.sdo);
    });
  }
  const ttabs = $("#ttabs");
  if (ttabs) {
    ttabs.addEventListener("click", (e) => {
      const b = e.target.closest(".ttab");
      if (b) setType(b.dataset.type);
    });
    ttabs.addEventListener("keydown", (e) => {
      const keys = ["ArrowLeft", "ArrowRight", "Home", "End"];
      if (!keys.includes(e.key)) return;
      const btns = $$(".ttab", ttabs).filter((x) => x.offsetParent !== null);
      if (!btns.length) return;
      e.preventDefault();
      let i = btns.findIndex((x) => x.classList.contains("on"));
      if (i < 0) i = 0;
      if (e.key === "Home") i = 0;
      else if (e.key === "End") i = btns.length - 1;
      else i = (i + (e.key === "ArrowRight" ? 1 : -1) + btns.length) % btns.length;
      btns[i].focus();
      setType(btns[i].dataset.type);
    });
  }
  const tbToggle = $("#tb-toggle");
  if (tbToggle) tbToggle.onclick = () => { state.typeOpen = !state.typeOpen; renderTypeTabs(); };
  $("#rtabs").addEventListener("keydown", (e) => {
    const keys = ["ArrowLeft", "ArrowRight", "Home", "End"];
    if (!keys.includes(e.key)) return;
    const btns = $$(".rtab", $("#rtabs"));
    if (!btns.length) return;
    e.preventDefault();
    let i = btns.findIndex((x) => x.classList.contains("on"));
    if (i < 0) i = 0;
    if (e.key === "Home") i = 0;
    else if (e.key === "End") i = btns.length - 1;
    else i = (i + (e.key === "ArrowRight" ? 1 : -1) + btns.length) % btns.length;
    btns[i].focus();
    setRegion(btns[i].dataset.region);
  });
  $$(".rb-basis button").forEach((el) => { el.onclick = () => setBasis(el.dataset.basis); });
  $("#scrim").onclick = closeDetail;
  $(".drawer-close").onclick = closeDetail;
  document.addEventListener("keydown", (e) => { if (e.key === "Escape" && state.openId) closeDetail(); });
  window.addEventListener("popstate", () => { state.shown = PAGE; readURL(); renderPeriodBar(); renderScopeTabs(); renderTabs(); renderTypeTabs(); syncFilterInputs(); renderList(); });
}

/* ---------------- URL 읽기 ---------------- */
function readURL() {
  const p = new URLSearchParams(location.search);
  state.q = p.get("q") || "";
  state.from = p.get("from") || "";
  state.to = p.get("to") || "";
  state.basis = p.get("basis") === "org" ? "org" : "bidder";
  const reg = p.get("region") || "all";
  state.region = reg;
  const typ = p.get("type") || "all";
  state.type = typeTabs().some((t) => t.k === typ) ? typ : "all";
  const sc = p.get("scope") || "all";
  state.scope = SCOPE_ORDER.includes(sc) ? sc : "all";
  const sdo = p.get("sdo") || "all";
  const sdoKeys = (state.meta.scopeRegions || []).map((r) => r.k);
  state.sdo = state.scope === "do" && sdoKeys.includes(sdo) ? sdo : "all";
  // 기간: 주소에 from/to 가 있으면 그 값, 없으면 year(2022~2026), range(1·3·6·12·36·all), 둘 다 없으면 최근 1년이 기본
  const rng = p.get("range");
  const yrp = p.get("year");
  if (!state.from && !state.to) {
    if (yrp && /^20\d\d$/.test(yrp)) { state.from = yrp + "-01-01"; state.to = yrp + "-12-31"; }
    else if (rng === "all") { state.from = ""; state.to = ""; }
    else {
      const months = [1, 3, 6, 12, 36].includes(+rng) ? +rng : 12;
      const end = state.meta.end || isoToday();
      state.from = addMonthsBack(end, months);
      state.to = end;
    }
  }
  const sort = p.get("sort");
  state.sort = ["amount", "count", "rate", "name"].includes(sort) ? sort : "amount";
  state.permitOnly = p.get("permit") === "1";
  $$(".rb-basis button").forEach((el) => {
    const on = el.dataset.basis === state.basis;
    el.classList.toggle("on", on);
    el.setAttribute("aria-pressed", on ? "true" : "false");
  });
  // 주소에 이 기준에 없는 지역이 들어 있으면 전국으로
  const valid = tabsData().map((t) => t.k);
  if (!valid.includes(state.region)) state.region = "all";
}

/* ---------------- 유틸 ---------------- */
function escapeHtml(s) {
  return String(s ?? "").replace(/[&<>"']/g, (m) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[m]));
}
const escapeAttr = escapeHtml;

/* ---------------- 시작 ---------------- */
async function boot() {
  wire();
  let data;
  /* 허가 정보는 별도 경량 파일 — 실패해도 배지만 빈 채록 목록은 그대로 연다 */
  const copagesPromise = loadCompanyPages().then((d) => {
    if (d && d.p) COPAGES = d.p;
  }).catch(() => {});
  const permitsPromise = loadPermits().then((d) => {
    if (d && d.p) { PERMITS = d.p; PERMIT_META = d.meta || {}; }
  }).catch((e) => { console.warn("[permits] 허가 자료를 불러오지 못했습니다 — 배지 없이 진행", e && e.message); });
  try {
    data = await loadNational();
  } catch (e) {
    $("#rows").innerHTML = `<tr><td colspan="7"><div class="empty"><b>데이터를 불러오지 못했습니다</b>
      파일을 직접 열면 브라우저가 데이터를 막습니다. 폴더에서 <code>python3 -m http.server</code>로 띄워 여세요.<br>
      <span class="mono" style="font-size:11px">${escapeHtml(e.message || e)}</span></div></td></tr>`;
    $("#tablecard").style.display = "";
    return;
  }
  await Promise.all([permitsPromise, copagesPromise]);
  state.meta = data.meta || {};
  state.meta.regionKeys = (data.regions || []).map((r) => r.k);
  state.meta.typeStats = data.typeStats || [];
  if (!(data.scopeStats && data.scopeStats.length)) {
    const sb = $(".scopebar"); if (sb) sb.hidden = true;   // 옛 자료(캐시)면 범위 탭을 숨긴다
  }
  state.meta.scopeStats = data.scopeStats || [];
  state.meta.scopeRegions = data.scopeRegions || [];
  state.meta.scopeRule = data.scopeRule || {};
  if (data.scopeLabel) Object.assign(SCOPE_LABEL, data.scopeLabel);
  state.meta.amtTotal = (data.regions || []).reduce((s, r) => s + (r.amt || 0), 0);
  state.regions = data.regions || [];
  state.orgRegions = data.orgRegions || [];
  state.all = (data.companies || []).map((c, i) => ({
    id: "n" + String(i + 1).padStart(4, "0"),
    name: c.n,
    ceo: c.c,
    biz: c.b,
    region: (data.regions[c.r] || {}).k || "",
    bids: (c.bids || []).map((b) => ({
      name: b[0], org: data.orgNames[b[1]] || "", date: b[2], amount: b[3], base: b[4],
      rate: b[5], type: data.types[b[6]] || "", reg: (data.regions[b[7]] || {}).k || "",
      orgReg: data.orgRegionNames[b[8]] || "", unit: b[9], notice: b[10],
      method: data.methods[b[11]] || "",
      scope: (data.scopes && data.scopes[b[12]]) || "",
      scopeDo: (data.scopeRegions && b[13] >= 0 ? (data.scopeRegions[b[13]] || {}).k : "") || "",
    })),
  }));

  const badge = $("#conn");
  badge.classList.remove("static");
  badge.querySelector("span").textContent = "나라장터 API";

  const ps = state.meta.start, pe = state.meta.end;
  $("#period").innerHTML = ps ? `${fmtDate(ps)} ~ ${fmtDate(pe)}` : "—";
  $("#company-count").textContent = `${fmtInt(state.all.length)}곳`;
  $("#bid-count").textContent = `${fmtInt(state.meta.n || state.all.reduce((s, c) => s + c.bids.length, 0))}건`;
  const upd = state.meta.builtAt;
  const updText = upd ? new Date(upd).toLocaleString("ko-KR", { dateStyle: "short", timeStyle: "short" }) : "정적 파일 기준";
  $("#updated").innerHTML = `최근 갱신 <b>${escapeHtml(updText)}</b>`;

  const notes = [`원본: ${state.meta.source || "나라장터 오픈API"} · ${state.meta.scope || ""}`,
    ...(state.meta.notes || [])];
  $("#notes").innerHTML = notes.map((n) => `<li>${escapeHtml(n)}</li>`).join("");

  $$("#pseg-range button[data-range]").forEach((ch) => {
    const m = ch.dataset.range;
    if (m === "all" || !pe) return;
    ch.title = `데이터 기준일 ${pe} 에서 ${m}개월 (${addMonthsBack(pe, +m)} ~ ${pe})`;
  });

  readURL();
  renderPeriodBar();
  renderScopeTabs();
  renderTabs(); renderTypeTabs(); syncFilterInputs(); renderList();

  const cid = new URL(location.href).searchParams.get("c");
  if (cid) openDetail(cid, false);
}

boot();
