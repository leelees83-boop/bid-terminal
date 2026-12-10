/* ============================================================
   공개 낙찰판 — 검색 · 기간 필터 · 업체 상세
   ============================================================ */
import { loadPortal } from "./data.js";

const OUTLIER = { min: 70, max: 130 }; // 낙찰률(기초 대비) 평균에서 빼는 이상치 범위

const $ = (s, r = document) => r.querySelector(s);
const $$ = (s, r = document) => [...r.querySelectorAll(s)];

const state = {
  all: [],
  meta: {},
  mode: "static",
  q: "",
  from: "",
  to: "",
  sort: "amount",
  openId: null,
};

/* ---------------- 숫자·날짜 ---------------- */
const nf = new Intl.NumberFormat("ko-KR");
const fmtInt = (v) => (v == null || Number.isNaN(+v) ? "—" : nf.format(Math.round(+v)));
const fmtWon = (v) => (v == null ? "—" : nf.format(Math.round(v)) + "원");
function eok(v) {
  if (v == null || Number.isNaN(+v)) return { n: "—", u: "" };
  const a = Math.abs(+v);
  if (a >= 1e8) return { n: (v / 1e8).toFixed(1), u: "억" };
  if (a >= 1e4) return { n: nf.format(Math.round(v / 1e4)), u: "만" };
  return { n: nf.format(Math.round(v)), u: "원" };
}
const eokHtml = (v) => { const { n, u } = eok(v); return `${n}<small>${u}</small>`; };
// 원본 매출 단위: 천원 → 억원
const cheonToEok = (v) => (v == null ? null : +v / 1e5);
const fmtRate = (r) => (r == null || Number.isNaN(r) ? "—" : (Math.round(r * 10) / 10).toFixed(1) + "%");
const fmtDate = (d) => (d ? d.replace(/-/g, ".") : "—");
const isoToday = () => new Date().toISOString().slice(0, 10);

function addMonthsBack(iso, months) {
  const [y, m, d] = iso.split("-").map(Number);
  const dt = new Date(Date.UTC(y, m - 1 - months, d));
  dt.setUTCDate(dt.getUTCDate() + 1);
  return dt.toISOString().slice(0, 10);
}

/* ---------------- 계산 ---------------- */
function bidRate(b) {
  if (!b || !b.base || !b.amount) return null;
  const r = (b.amount / b.base) * 100;
  return Number.isFinite(r) ? r : null;
}
function sumBids(bids) {
  return bids.reduce((s, b) => s + (+b.amount || 0), 0);
}
function avgRate(bids) {
  const rates = bids.map(bidRate).filter((r) => r != null && r >= OUTLIER.min && r <= OUTLIER.max);
  if (!rates.length) return null;
  return rates.reduce((a, b) => a + b, 0) / rates.length;
}
function bidsIn(company, from, to) {
  return (company.bids || []).filter((b) => {
    if (!b.date) return false;
    if (from && b.date < from) return false;
    if (to && b.date > to) return false;
    return true;
  });
}
function companyMatches(c, q) {
  if (!q) return true;
  const t = q.toLowerCase().replace(/\s+/g, "");
  const hay = [c.name, c.ceo, ...(c.bids || []).flatMap((b) => [b.name, b.org, b.region])]
    .filter(Boolean).join(" ").toLowerCase().replace(/\s+/g, "");
  return hay.includes(t);
}

/* ---------------- 목록 렌더 ---------------- */
function currentRows() {
  const rows = [];
  for (const c of state.all) {
    if (!companyMatches(c, state.q)) continue;
    const bids = bidsIn(c, state.from, state.to);
    if ((state.from || state.to) && !bids.length) continue;
    rows.push({
      c,
      bids,
      count: bids.length,
      amount: sumBids(bids),
      rate: avgRate(bids),
      rev2026: cheonToEok(c.y2026),
    });
  }
  const by = {
    amount: (a, b) => b.amount - a.amount || b.count - a.count,
    count: (a, b) => b.count - a.count || b.amount - a.amount,
    rev: (a, b) => (b.rev2026 ?? -1) - (a.rev2026 ?? -1),
    name: (a, b) => a.c.name.localeCompare(b.c.name, "ko"),
    rank: (a, b) => (a.c.rank ?? 9e9) - (b.c.rank ?? 9e9),
  };
  return rows.sort(by[state.sort] || by.amount);
}

function renderStats(rows) {
  const bids = rows.flatMap((r) => r.bids);
  const total = sumBids(bids);
  const rate = avgRate(bids);
  const { n, u } = eok(total);
  $("#stat-companies").innerHTML = `${rows.length}<small>개</small>`;
  $("#stat-bids").innerHTML = `${fmtInt(bids.length)}<small>건</small>`;
  $("#stat-amount").innerHTML = `${n}<small>${u}원</small>`;
  $("#stat-rate").innerHTML = rate == null ? "—" : `${rate.toFixed(1)}<small>%</small>`;
}

function rowHtml(r, i) {
  const c = r.c;
  const rateWarn = r.rate != null && (r.rate < 85 || r.rate > 105) ? " warn" : "";
  return `<tr tabindex="0" data-id="${c.id}" aria-label="${escapeAttr(c.name)} 상세 보기">
    <td class="c"><span class="rank${(c.rank ?? 99) <= 3 ? " top" : ""}" title="원본 현황판 순위 ${c.rank ?? "—"}">${c.rank ?? "—"}</span></td>
    <td><span class="cname">${escapeHtml(c.name)}</span>
      <span class="csub">${escapeHtml(c.ceo || "대표 미상")}</span></td>
    <td class="r hide-md">${fmtEokNum(cheonToEok(c.y2024))}</td>
    <td class="r hide-md">${fmtEokNum(cheonToEok(c.y2025))}</td>
    <td class="r money">${fmtEokNum(r.rev2026)}</td>
    <td class="r">${fmtInt(r.count)}<span class="dim">건</span></td>
    <td class="r money big">${eokHtml(r.amount)}</td>
    <td class="r"><span class="rate${rateWarn}">${fmtRate(r.rate)}</span></td>
    <td class="ana-cell"><a class="ana" href="scope.html?co=${encodeURIComponent(c.id)}" title="${escapeAttr(c.name)} 분석">분석</a></td>
    <td class="chev" aria-hidden="true">›</td>
  </tr>`;
}
const fmtEokNum = (v) => (v == null ? "—" : (Math.round(v * 10) / 10).toFixed(1));

function cardHtml(r) {
  const c = r.c;
  return `<div class="ccard" role="button" tabindex="0" data-id="${c.id}" aria-label="${escapeAttr(c.name)} 상세 보기">
    <div class="ccard-top">
      <span class="rank${(c.rank ?? 99) <= 3 ? " top" : ""}">${c.rank ?? "—"}</span>
      <div style="flex:1 1 auto;min-width:0">
        <div class="ccard-name">${escapeHtml(c.name)}</div>
        <div class="ccard-ceo">${escapeHtml(c.ceo || "대표 미상")}</div>
      </div>
      <span class="chev" aria-hidden="true">›</span>
    </div>
    <div class="ccard-grid">
      <div><div class="k">낙찰 건</div><div class="v">${fmtInt(r.count)}<small>건</small></div></div>
      <div><div class="k">낙찰 합계</div><div class="v">${eokHtml(r.amount)}</div></div>
      <div><div class="k">낙찰률</div><div class="v">${fmtRate(r.rate)}</div></div>
      <div><div class="k">2026 매출</div><div class="v">${r.rev2026 == null ? "—" : fmtEokNum(r.rev2026) + "<small>억</small>"}</div></div>
      <div><div class="k">2025 매출</div><div class="v">${c.y2025 == null ? "—" : fmtEokNum(cheonToEok(c.y2025)) + "<small>억</small>"}</div></div>
      <div><div class="k">2024 매출</div><div class="v">${c.y2024 == null ? "—" : fmtEokNum(cheonToEok(c.y2024)) + "<small>억</small>"}</div></div>
    </div>
    <div class="ccard-foot">
      <span>${state.from || state.to ? `${fmtDate(state.from) || "처음"} ~ ${fmtDate(state.to) || "현재"} 집계` : "전체 기간 집계"}</span>
      <span class="go">상세 ›</span>
    </div>
    <a class="ana wide" href="scope.html?co=${encodeURIComponent(c.id)}">이 업체 분석</a>
  </div>`;
}

function renderList() {
  const rows = currentRows();
  renderStats(rows);
  const tbody = $("#rows");
  const cards = $("#cards");
  if (!rows.length) {
    tbody.innerHTML = "";
    cards.innerHTML = `<div class="empty"><b>조건에 맞는 업체가 없습니다</b>
      검색어를 줄이거나 기간을 넓혀 보세요.<br><button class="chip on" id="reset-empty" style="margin-top:12px">전체 보기</button></div>`;
    $("#tablecard").style.display = "none";
    $("#reset-empty").onclick = resetFilters;
  } else {
    $("#tablecard").style.display = "";
    tbody.innerHTML = rows.map(rowHtml).join("");
    cards.innerHTML = rows.map(cardHtml).join("");
  }
  const bTotal = rows.reduce((s, r) => s + r.count, 0);
  $("#resultbar").innerHTML = `<span><b>${rows.length}</b>개 업체 · 낙찰 <b>${fmtInt(bTotal)}</b>건
    ${state.q ? `· <b>“${escapeHtml(state.q)}”</b> 검색` : ""}
    ${state.from || state.to ? `· ${fmtDate(state.from) || "처음"}~${fmtDate(state.to) || "현재"}` : "· 전체 기간"}</span>
    <span class="r">${state.mode === "live" ? "LIVE · FIRESTORE" : "STATIC · FALLBACK"}</span>`;

  $$("#rows tr").forEach((tr) => {
    tr.onclick = () => openDetail(tr.dataset.id);
    tr.onkeydown = (e) => { if (e.key === "Enter" || e.key === " ") { e.preventDefault(); openDetail(tr.dataset.id); } };
  });
  $$("#cards .ccard").forEach((el) => {
    el.onclick = () => openDetail(el.dataset.id);
    el.onkeydown = (e) => { if (e.key === "Enter" || e.key === " ") { e.preventDefault(); openDetail(el.dataset.id); } };
  });
  $$(".ana").forEach((a) => a.onclick = (e) => e.stopPropagation());
}

/* ---------------- 상세 ---------------- */
function openDetail(id, push = true) {
  const c = state.all.find((x) => x.id === id);
  if (!c) return;
  state.openId = id;
  const all = [...(c.bids || [])].sort((a, b) => (b.date || "").localeCompare(a.date || ""));
  const filtered = bidsIn(c, state.from, state.to);
  const useAll = !filtered.length;
  const bids = useAll ? all : filtered.sort((a, b) => (b.date || "").localeCompare(a.date || ""));
  const amount = sumBids(bids);
  const rate = avgRate(bids);
  const rawRate = c.avgRate;

  const revs = [
    { label: "2024", v: cheonToEok(c.y2024) },
    { label: "2025", v: cheonToEok(c.y2025) },
    { label: "2026", v: cheonToEok(c.y2026) },
    { label: "2027 추정", v: cheonToEok(c.y2027est), est: true },
  ];
  const maxRev = Math.max(1, ...revs.map((r) => r.v || 0));
  const bars = revs.map((r) => `
    <div class="yrbar${r.est ? " est" : ""}">
      <span class="yl">${r.label}</span>
      <span class="track"><span class="fill" style="width:${r.v ? Math.max(2, (r.v / maxRev) * 100) : 0}%"></span></span>
      <span class="yv">${r.v == null ? "—" : fmtEokNum(r.v)}<small>억</small></span>
    </div>`).join("");

  const regionTag = (r) => (r && r !== "-" ? `<span class="tagreg">${escapeHtml(r)}</span>` : "");

  const rows = bids.map((b) => {
    const r = bidRate(b);
    const warn = r != null && (r < OUTLIER.min || r > OUTLIER.max) ? " warn" : "";
    return `<tr>
      <td class="bn">${escapeHtml(b.name || "(공고명 없음)")}
        <span class="bo">${escapeHtml(b.org || "수요기관 미상")}${regionTag(b.region)}</span></td>
      <td class="r" style="white-space:nowrap">${fmtDate(b.date)}</td>
      <td class="r">${fmtWon(b.amount)}</td>
      <td class="r dim">${b.base ? fmtWon(b.base) : "—"}</td>
      <td class="r"><span class="rate${warn}" title="${warn ? "단가계약 등으로 기초금액과 단순 비교가 맞지 않을 수 있습니다" : ""}">${fmtRate(r)}</span></td>
    </tr>`;
  }).join("");

  const listItems = bids.map((b) => {
    const r = bidRate(b);
    const warn = r != null && (r < OUTLIER.min || r > OUTLIER.max) ? " warn" : "";
    const reg = b.region && b.region !== "-" ? `<span class="tagreg">${escapeHtml(b.region)}</span>` : "";
    return `<li class="bitem">
      <div class="btop"><span>${fmtDate(b.date)}</span><span>${reg}</span></div>
      <div class="bname">${escapeHtml(b.name || "(공고명 없음)")}</div>
      <div class="borg">${escapeHtml(b.org || "수요기관 미상")}</div>
      <div class="bnum">
        <span class="bamtbox">
          <span class="amt">${fmtWon(b.amount)}</span>
          <span class="bbase">기초 ${b.base ? fmtWon(b.base) : "—"}</span>
        </span>
        <span class="brate${warn}">${fmtRate(r)}</span>
      </div>
    </li>`;
  }).join("");

  $("#drawer-body").innerHTML = `
    <div class="kpis">
      <div class="kpi hl"><div class="k">낙찰 합계</div><div class="v">${eokHtml(amount)}</div></div>
      <div class="kpi"><div class="k">낙찰 건</div><div class="v">${fmtInt(bids.length)}<small>건</small></div></div>
      <div class="kpi"><div class="k">평균 낙찰률</div><div class="v">${fmtRate(rate)}</div></div>
    </div>
    <div class="sec">
      <div class="sec-h"><h3>연도별 매출</h3><span class="hint">단위 억원 · 원본 단위(천원) 환산</span></div>
      <div class="yrbars">${bars}</div>
      ${rawRate != null ? `<div class="hint" style="font-size:11px;color:var(--muted);margin-top:8px">
        원본 제공 평균 투찰률 <b class="mono">${fmtRate(rawRate)}</b> · 평균 입찰자수 <b class="mono">${c.avgBidders ?? "—"}명</b></div>` : `
        <div class="hint" style="font-size:11px;color:var(--muted);margin-top:8px">이 업체는 원본에 평균 투찰률·입찰자수 값이 없습니다.</div>`}
    </div>
    <div class="sec">
      <div class="sec-h">
        <h3>낙찰 내역</h3>
        <span class="hint">${useAll || (!state.from && !state.to) ? `전체 ${all.length}건` : `${fmtDate(state.from) || "처음"}~${fmtDate(state.to)} ${bids.length}건 / 전체 ${all.length}건`}</span>
      </div>
      ${(!useAll && (state.from || state.to)) ? `<div style="margin:-2px 0 8px"><button class="act" id="show-all-bids" style="border:1px solid var(--line);background:var(--card);border-radius:999px;padding:4px 10px;font-size:11.5px;color:var(--mint-deep);font-weight:700;cursor:pointer">전체 기간 낙찰 보기</button></div>` : ""}
      <div class="tablecard bidtable-wrap" style="margin:0;overflow-x:auto">
        <table class="bidtable" style="min-width:520px">
          <thead><tr><th>공고명 · 수요기관</th><th style="text-align:right">낙찰일</th>
            <th style="text-align:right">낙찰금액</th><th style="text-align:right">기초금액</th>
            <th style="text-align:right">낙찰률</th></tr></thead>
          <tbody>${rows || `<tr><td colspan="5" class="muted" style="padding:18px 8px">낙찰 내역이 없습니다.</td></tr>`}</tbody>
        </table>
      </div>
      <ul class="bidlist">${listItems || `<li class="bitem muted">낙찰 내역이 없습니다.</li>`}</ul>
      <div class="note"><b>낙찰률</b>은 낙찰금액 ÷ 기초금액으로 계산했습니다. 단가계약처럼 두 값의 비교가 맞지 않는 건은 흐리게(주황) 표시하고 평균에서 제외합니다.</div>
    </div>`;

  $("#drawer-kick").textContent = `업체 상세 · 전체 순위 ${c.rank ?? "—"}`;
  $("#drawer-title").textContent = c.name;
  $("#drawer-sub").textContent = `${c.ceo || "대표 미상"} · 낙찰 ${all.length}건 · 2026 매출 ${
    c.y2026 == null ? "—" : fmtEokNum(cheonToEok(c.y2026)) + "억"}`;
  document.title = `${c.name} · 입찰터미널 낙찰 데이터`;

  const showAllBtn = $("#show-all-bids");
  if (showAllBtn) showAllBtn.onclick = () => {
    state.from = ""; state.to = "";
    syncFilterInputs(); renderList(); openDetail(id, false);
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

function closeDetail() {
  state.openId = null;
  $("#scrim").classList.remove("on");
  $("#drawer").classList.remove("on");
  document.body.classList.remove("lock");
  document.title = "전북 건설폐기물 낙찰판 · 입찰터미널";
  const u = new URL(location.href);
  u.searchParams.delete("c");
  history.replaceState(null, "", u);
}

/* ---------------- 필터 ---------------- */
function syncFilterInputs() {
  $("#q").value = state.q;
  $("#from").value = state.from;
  $("#to").value = state.to;
  $("#sort").value = state.sort;
  $$(".chip[data-range]").forEach((ch) => {
    const r = ch.dataset.range;
    ch.classList.toggle("on", (r === "all" && !state.from && !state.to));
  });
}
function applyRange(months) {
  const end = state.meta.periodEnd || isoToday();
  if (!months) { state.from = ""; state.to = ""; }
  else { state.from = addMonthsBack(end, months); state.to = end; }
  syncFilterInputs(); renderList();
}
function resetFilters() {
  state.q = ""; state.from = ""; state.to = ""; state.sort = "amount";
  syncFilterInputs(); renderList();
}

function wire() {
  let t;
  $("#q").addEventListener("input", (e) => {
    clearTimeout(t);
    const v = e.target.value;
    t = setTimeout(() => { state.q = v.trim(); renderList(); }, 140);
    $("#qclear").hidden = !v;
  });
  $("#qclear").onclick = () => { $("#q").value = ""; state.q = ""; $("#qclear").hidden = true; renderList(); $("#q").focus(); };
  $("#from").onchange = (e) => {
    state.from = e.target.value;
    if (state.from && state.to && state.from > state.to) { state.to = state.from; $("#to").value = state.to; }
    renderList();
  };
  $("#to").onchange = (e) => {
    state.to = e.target.value;
    if (state.from && state.to && state.from > state.to) { state.from = state.to; $("#from").value = state.from; }
    renderList();
  };
  $("#sort").onchange = (e) => { state.sort = e.target.value; renderList(); };
  $$(".chip[data-range]").forEach((ch) => {
    ch.onclick = () => { applyRange(ch.dataset.range === "all" ? 0 : +ch.dataset.range); };
  });
  $("#scrim").onclick = closeDetail;
  $(".drawer-close").onclick = closeDetail;
  document.addEventListener("keydown", (e) => { if (e.key === "Escape" && state.openId) closeDetail(); });
  window.addEventListener("popstate", () => {
    const id = new URL(location.href).searchParams.get("c");
    if (id) openDetail(id, false); else if (state.openId) closeDetail();
  });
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
  try {
    data = await loadPortal();
  } catch (e) {
    $("#rows").innerHTML = `<tr><td colspan="9"><div class="empty"><b>데이터를 불러오지 못했습니다</b>
      파일을 직접 열면 브라우저가 데이터를 막습니다. 폴더에서 <code>python3 -m http.server</code>로 띄워 여세요.<br>
      <span class="mono" style="font-size:11px">${escapeHtml(e.message || e)}</span></div></td></tr>`;
    $("#tablecard").style.display = "";
    return;
  }
  state.all = data.companies || [];
  state.meta = data.meta || {};
  state.mode = data.mode;

  // 연결 상태 배지
  const badge = $("#conn");
  badge.classList.toggle("static", state.mode !== "live");
  badge.querySelector("span").textContent = state.mode === "live" ? "LIVE · FIRESTORE" : "정적 데이터";

  // 기간·갱신 정보
  const ps = state.meta.periodStart, pe = state.meta.periodEnd;
  $("#period").innerHTML = ps ? `${fmtDate(ps)} ~ ${fmtDate(pe)}` : "—";
  $("#company-count").textContent = `${fmtInt(state.all.length)}개`;
  $("#bid-count").textContent = `${fmtInt(state.all.reduce((s, c) => s + (c.bids || []).length, 0))}건`;
  const upd = state.meta.updatedAt;
  const updText = upd
    ? (typeof upd?.toDate === "function" ? upd.toDate() : new Date(upd)).toLocaleString("ko-KR", { dateStyle: "short", timeStyle: "short" })
    : "정적 파일 기준";
  $("#updated").innerHTML = `최근 갱신 <b>${escapeHtml(updText)}</b>`;

  // 데이터 각주
  const notes = state.meta.dataNotes || [];
  const source = state.meta.source;
  const srcLabel = state.mode === "live" ? "Firestore (관리자 편집)" : "data/awards.json (정적)";
  const items = [
    `<li>원본: ${escapeHtml(source || "전북 건설폐기물 낙찰현황판")} · 현재 ${srcLabel}</li>`,
    ...notes.map((n) => `<li>${escapeHtml(n)}</li>`),
  ];
  if (notes.length === 0) items.push("<li>원본 데이터 그대로 표시합니다.</li>");
  $("#notes").innerHTML = items.join("");

  // 칩: 데이터 기준일에서 역산
  $$(".chip[data-range]").forEach((ch) => {
    const m = ch.dataset.range;
    if (m === "all" || !pe) return;
    ch.title = `데이터 기준일 ${pe} 에서 ${m}개월 (${addMonthsBack(pe, +m)} ~ ${pe})`;
  });

  syncFilterInputs();
  renderList();

  // 딥링크
  const params = new URLSearchParams(location.search);
  const q = params.get("q");
  if (q) { state.q = q; syncFilterInputs(); renderList(); }
  const cid = params.get("c");
  if (cid) openDetail(cid, false);
}

boot();
