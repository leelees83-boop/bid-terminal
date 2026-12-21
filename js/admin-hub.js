/* ============================================================
   입찰터미널 — 관리자 창(허브)
   ------------------------------------------------------------
   · 상단 관리자 메뉴 바 + 첫 화면 대시보드 + 화면 전환(해시)
   · 잠금은 기존 그대로: admin.html 의 #admin(hidden) 뒤에서만 그려집니다.
     (js/admin.js + js/firebase-config.js ADMIN_EMAILS + firestore.rules isAdmin())
   · 대시보드는 **이미 사이트에 있는 정적 JSON만** 읽습니다. 새 API 호출·새 수집 없음.
       data/analysis-summary.json  — 전체 낙찰 건수·참여 기록·기간·발주처
       data/company-pages.json     — 업체 페이지(사업자번호) 수
       data/customer-notices.json  — 공고함 마감 전/개찰 완료 건수·자료 기준시각
     + 주요 페이지 HEAD 확인(HTTP 상태·응답 시간)

   ▶ 메뉴 추가하는 법
     아래 ADMIN_MENU 배열에 한 줄만 넣으면 위 메뉴 바에 그대로 나타납니다.
       { id:'키', label:'보일 이름', href:'#해시', pane:'dash|data|customers', ready:true }
     아직 화면이 없는 메뉴는 ready:false 로 두면 '준비 중'으로 표시되고 눌러도 이동하지 않습니다.
     다른 페이지로 나가는 메뉴(예: 분석판 admin-analysis.html)는 pane 대신 ext:true 로 둡니다.
       { id:'analysis', label:'분석판', href:'admin-analysis.html', pane:null, ready:true, ext:true }
       → 패널을 열지 않고 새 창에서 그 페이지를 엽니다(#adminh-jump 바로가기와 같은 톤).
   ============================================================ */

import { getFirebase } from './data.js';

/* ---------------- 정의 데이터 (여기만 고치면 됨) ---------------- */
const ICON = {
  dash: '<svg viewBox="0 0 24 24" aria-hidden="true"><rect x="3.5" y="3.5" width="7.5" height="7.5" rx="2"/><rect x="13" y="3.5" width="7.5" height="7.5" rx="2"/><rect x="3.5" y="13" width="7.5" height="7.5" rx="2"/><rect x="13" y="13" width="7.5" height="7.5" rx="2"/></svg>',
  data: '<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M4 6.5c0-1.7 3.6-3 8-3s8 1.3 8 3-3.6 3-8 3-8-1.3-8-3Z"/><path d="M4 6.5v11c0 1.7 3.6 3 8 3s8-1.3 8-3v-11"/><path d="M4 12c0 1.7 3.6 3 8 3s8-1.3 8-3"/></svg>',
  cust: '<svg viewBox="0 0 24 24" aria-hidden="true"><circle cx="10" cy="8.5" r="3.4"/><path d="M3.5 20c.6-3.5 3.3-5.4 6.5-5.4s5.9 1.9 6.5 5.4"/><path d="m16.5 8.5 2 2 3-3"/></svg>',
  notice: '<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M5 4.5h14v15H5z"/><path d="M8.5 9h7M8.5 12.5h7M8.5 16h4"/></svg>',
  edit: '<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M4 20h4L18.5 9.5l-4-4L4 16v4Z"/><path d="m14 6 4 4"/></svg>',
  stats: '<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M4 19.5h16"/><rect x="5.5" y="11" width="3.5" height="6.5" rx="1"/><rect x="10.5" y="7" width="3.5" height="10.5" rx="1"/><rect x="15.5" y="4" width="3.5" height="13.5" rx="1"/></svg>',
  report: '<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M6 3.5h8.5L19 8v12.5H6z"/><path d="M14 3.5V8h4.5"/><path d="M9 12h7M9 15.5h7M9 8.5h3"/></svg>',
  mkt: '<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M4 10.5v3.2a1.6 1.6 0 0 0 1.6 1.6H8l7 4.2V6.5L8 10.7H5.6A1.6 1.6 0 0 0 4 12.3Z"/><path d="M8 15.3V20"/><path d="M18 9.6c1.3 1.1 1.3 3.7 0 4.8"/></svg>',
  space: '<svg viewBox="0 0 24 24" aria-hidden="true"><rect x="3.5" y="4.5" width="17" height="15" rx="2.5"/><circle cx="8.6" cy="9.6" r="1.5"/><path d="m4 17 5-4.6 4 3.2 3-2.6 4 3.5"/></svg>',
  analysis: '<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M4 19.5h16"/><path d="m4.5 15.5 4.5-5 3.5 2.5 6.5-7"/><path d="M15.5 6H20v4.5"/></svg>',
};

/* 메뉴에서 다른 페이지로 나가는 항목에 붙는 화살표 — #adminh-jump 바로가기와 같은 모양/크기 */
const EXT_ARROW = '<svg viewBox="0 0 24 24" aria-hidden="true" style="width:11px;height:11px;flex:0 0 auto;fill:none;stroke:currentColor;stroke-width:1.8;stroke-linecap:round;stroke-linejoin:round;opacity:.7"><path d="M14 4h6v6"/><path d="M20 4 10 14"/><path d="M19 14v4.5a1.5 1.5 0 0 1-1.5 1.5h-12A1.5 1.5 0 0 1 4 18.5v-12A1.5 1.5 0 0 1 5.5 5H10"/></svg>';

const ADMIN_MENU = [
  { id: 'dashboard', label: '대시보드',   href: '#dashboard', pane: 'dash',      icon: ICON.dash,   ready: true },
  /* 대시보드 밑에 붙는 하위 메뉴 (2026-12-21 님 요청) — sub 에 부모 id */
  { id: 'stats',     label: '통계',      href: '#stats',     pane: 'stats',     icon: ICON.stats,  ready: true, sub: 'dashboard' },
  { id: 'customers', label: '고객 승인',   href: '#customers', pane: 'customers', icon: ICON.cust,   ready: true, sub: 'dashboard' },
  /* 리포트 메뉴는 2026-12-21 님 요청으로 뺐습니다 (화면·코드는 admin.html 에 그대로). */
  { id: 'marketing', label: '마케팅 기획', href: '#marketing', pane: 'marketing', icon: ICON.mkt,    ready: true },
  { id: 'data',      label: '업체·낙찰 데이터', href: '#data', pane: 'data',      icon: ICON.data,   ready: true },
  { id: 'space',     label: '이미지 소스', href: '#space', pane: 'space', icon: ICON.space, ready: true },
  { id: 'analysis',  label: '분석판',     href: 'admin-analysis.html', pane: null,    icon: ICON.analysis, ready: true, ext: true },
  { id: 'notices',   label: '공고함',     href: 'admin-analysis.html#notices', pane: null, icon: ICON.notice, ready: true, ext: true },
  { id: 'site',      label: '사이트 편집', href: '#site',     pane: null,        icon: ICON.edit,   ready: false },
];

/* 사이트 바로가기 — 새 창으로 엽니다. 분석판은 위 ADMIN_MENU 로 옮겨 여기서는 뺐습니다. */
const SITE_LINKS = [
  { label: '낙찰판',    href: 'board.html' },
  { label: '업체 이력', href: 'scope.html' },
  { label: '고객 화면', href: 'my.html' },
  { label: '홈페이지',  href: './' },
];

/* 대시보드 ‘바로 가기’ 카드 — 메뉴에서 빠진 분석판까지 한 줄로 */
const QUICK_LINKS = [
  { label: '분석판', href: 'admin-analysis.html' },
  ...SITE_LINKS,
];

/* 대시보드가 읽는 자료 (새 수집 없음) */
const SRC = {
  summary: 'data/analysis-summary.json',
  pages: 'data/company-pages.json',
  notices: 'data/customer-notices.json',
};
const SITE_PAGES = [
  { label: '낙찰판',        path: 'board.html' },
  { label: '분석판',        path: 'admin-analysis.html' },
  { label: '업체 낙찰 이력', path: 'scope.html' },
  { label: '고객 화면',      path: 'my.html' },
  { label: '홈페이지',       path: './' },
];
const KST = 'Asia/Seoul';
const nf = new Intl.NumberFormat('ko-KR');

/* ---------------- 잔심부름 ---------------- */
const $ = (s, r = document) => r.querySelector(s);
const esc = (s) => String(s ?? '').replace(/[&<>"']/g, (m) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[m]));
const fmt = (n) => (n == null || Number.isNaN(+n) ? '—' : nf.format(+n));

let toastTimer = null;
function toast(msg, isErr = false) {
  const el = $('#toast');
  if (!el) return;
  el.textContent = msg;
  el.classList.toggle('err', !!isErr);
  el.classList.add('on');
  clearTimeout(toastTimer);
  toastTimer = setTimeout(() => el.classList.remove('on'), isErr ? 4000 : 2200);
}

/* ---------------- 메뉴 바 ---------------- */
function renderNav() {
  const menu = $('#adminh-menu');
  if (!menu) return;
  const item = (it) => {
    const inner = `${it.icon ? `<span class="ah-ico">${it.icon}</span>` : ''}<span class="ah-tx">${esc(it.label)}</span>${it.ready ? '' : '<span class="ah-soon">준비 중</span>'}`;
    if (it.ext) {
      /* 패널을 여는 대신 다른 페이지를 새 창으로 엽니다 (data-menu 가 없어 클릭 가로채기를 타지 않음) */
      return `<a href="${esc(it.href)}" target="_blank" rel="noopener" data-ext="${esc(it.id)}" title="${esc(it.label)} — 새 창으로 열기">${inner}${EXT_ARROW}</a>`;
    }
    return it.ready
      ? `<a href="${esc(it.href)}" data-menu="${esc(it.id)}">${inner}</a>`
      : `<button type="button" class="soon" data-soon="${esc(it.label)}" title="준비 중입니다">${inner}</button>`;
  };
  menu.innerHTML = ADMIN_MENU.filter((it) => !it.sub).map((it) => {
    const kids = ADMIN_MENU.filter((k) => k.sub === it.id);
    if (!kids.length) return `<li>${item(it)}</li>`;
    return `<li class="ah-has-sub">${item(it)}<button type="button" class="ah-caret" aria-expanded="false" aria-label="${esc(it.label)} 하위 메뉴 열기">▾</button>`
      + `<ul class="ah-sub">${kids.map((k) => `<li>${item(k)}</li>`).join('')}</ul></li>`;
  }).join('');
  menu.querySelectorAll('.ah-caret').forEach((b) => {
    b.addEventListener('click', (e) => {
      e.stopPropagation();
      const li = b.closest('.ah-has-sub'); const on = !li.classList.contains('open');
      menu.querySelectorAll('.ah-has-sub.open').forEach((x) => { x.classList.remove('open'); x.querySelector('.ah-caret').setAttribute('aria-expanded', 'false'); });
      if (on) {
        const r = li.getBoundingClientRect(); const sub = li.querySelector('.ah-sub');
        sub.style.top = `${Math.round(r.bottom + 4)}px`; sub.style.left = `${Math.round(Math.max(8, r.left))}px`;
        li.classList.add('open'); b.setAttribute('aria-expanded', 'true');
      }
    });
  });
  const closeSubs = () => menu.querySelectorAll('.ah-has-sub.open').forEach((x) => { x.classList.remove('open'); x.querySelector('.ah-caret').setAttribute('aria-expanded', 'false'); });
  menu.parentElement.addEventListener('scroll', closeSubs, { passive: true });
  window.addEventListener('scroll', closeSubs, { passive: true });
  document.addEventListener('click', (e) => { if (!e.target.closest('.ah-has-sub')) menu.querySelectorAll('.ah-has-sub.open').forEach((x) => x.classList.remove('open')); });
  menu.addEventListener('click', (e) => { if (e.target.closest('.ah-sub a[data-menu]')) menu.querySelectorAll('.ah-has-sub.open').forEach((x) => x.classList.remove('open')); });

  const jump = $('#adminh-jump');
  if (jump) {
    jump.innerHTML = '<span class="lbl">사이트 바로가기</span>' + SITE_LINKS.map((l) =>
      `<a href="${esc(l.href)}" target="_blank" rel="noopener">${esc(l.label)}` +
      '<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M14 4h6v6"/><path d="M20 4 10 14"/><path d="M19 14v4.5a1.5 1.5 0 0 1-1.5 1.5h-12A1.5 1.5 0 0 1 4 18.5v-12A1.5 1.5 0 0 1 5.5 5H10"/></svg></a>'
    ).join('');
  }

  menu.addEventListener('click', (e) => {
    const soon = e.target.closest('[data-soon]');
    if (soon) {
      const label = soon.dataset.soon;
      toast(`‘${label}’${josa(label, '은', '는')} 준비 중입니다`);
      return;
    }
    const a = e.target.closest('a[data-menu]');
    if (!a) return;
    e.preventDefault();
    go(a.dataset.menu);
  });
}

const validId = (id) => {
  const it = ADMIN_MENU.find((m) => m.id === id);
  return it && it.ready && it.pane ? it.id : null;
};
const hashId = () => {
  const raw = (location.hash || '').replace(/^#/, '');
  const byHash = ADMIN_MENU.find((m) => m.ready && m.href === `#${raw}`);
  return (byHash && byHash.id) || validId(raw) || 'dashboard';
};

function go(id) {
  const okId = validId(id);
  if (!okId) return;
  const it = ADMIN_MENU.find((m) => m.id === okId);
  if (location.hash !== it.href) {
    try { history.replaceState(null, '', it.href); } catch (e) { location.hash = it.href; }
  }
  apply(okId);
}

function apply(id) {
  const gate = $('#admin');
  if (gate && gate.hidden) return;      // 잠금 화면에서는 아무것도 그리지 않습니다
  const key = validId(id) || 'dashboard';
  const pane = ADMIN_MENU.find((m) => m.id === key).pane;
  const dash = $('#pane-dash');
  const pd = $('#pane-data');
  const cu = $('#customers');
  const st = $('#pane-stats');
  const rp = $('#pane-reports');
  const mk = $('#pane-marketing');
  const sp = $('#pane-space');

  /* 마케팅 기획만 보이게 하는 줄 — 나머지 화면은 아래 분기에서 각각 감춥니다 */
  if (mk) mk.hidden = pane !== 'marketing';
  if (sp && pane !== 'space') sp.hidden = true;

  if (pane === 'dash') {
    if (pd) pd.hidden = true;
    if (cu) cu.hidden = true;
    if (st) st.hidden = true;
    if (rp) rp.hidden = true;
    if (dash) { dash.hidden = false; }
    loadDash();
  } else if (pane === 'stats') {
    if (pd) pd.hidden = true;
    if (cu) cu.hidden = true;
    if (dash) dash.hidden = true;
    if (rp) rp.hidden = true;
    if (st) st.hidden = false;
    loadStats();
  } else if (pane === 'reports') {
    if (dash) dash.hidden = true;
    if (st) st.hidden = true;
    if (pd) pd.hidden = true;
    if (cu) cu.hidden = true;
    if (rp) rp.hidden = false;
    loadReports();
  } else if (pane === 'marketing') {
    if (dash) dash.hidden = true;
    if (st) st.hidden = true;
    if (pd) pd.hidden = true;
    if (cu) cu.hidden = true;
    if (rp) rp.hidden = true;
    if (mk) mk.hidden = false;
    loadMarketing();
  } else if (pane === 'space') {
    if (dash) dash.hidden = true;
    if (st) st.hidden = true;
    if (rp) rp.hidden = true;
    if (pd) pd.hidden = true;
    if (cu) cu.hidden = true;
    if (mk) mk.hidden = true;
    if (sp) sp.hidden = false;
    initSpace();
    loadSpace();
  } else if (pane === 'data' || pane === 'customers') {
    if (dash) dash.hidden = true;
    if (st) st.hidden = true;
    if (rp) rp.hidden = true;
    const tab = $(`#atabs [data-atab="${pane}"]`);
    if (tab) tab.click();            // 기존 탭 로직(고객 승인 불러오기 포함)을 그대로 태웁니다
    else { if (pd) pd.hidden = pane !== 'data'; if (cu) cu.hidden = pane !== 'customers'; }
  }

  document.querySelectorAll('#adminh-menu a[data-menu]').forEach((a) => {
    if (a.dataset.menu === key) a.setAttribute('aria-current', 'page');
    else a.removeAttribute('aria-current');
  });
}


/* ---------------- 이미지 소스 (NASA 사진 후보) ---------------- */
let spaceData = null;
async function loadSpace(force) {
  const grid = $('#space-grid');
  const box = $('#space-filters');
  if (!grid) return;
  if (!spaceData || force) {
    grid.innerHTML = '<div class="rpt-empty">불러오는 중…</div>';
    try {
      const res = await fetch('data/space-images.json', { cache: 'no-store' });
      spaceData = await res.json();
    } catch (e) {
      grid.innerHTML = '<div class="rpt-empty">목록을 읽지 못했습니다.</div>';
      return;
    }
  }
  const items = (spaceData && spaceData.items) || [];
  const cats = ['전체', ...Array.from(new Set(items.map((i) => i.label)))];
  if (!box.dataset.cat || !cats.includes(box.dataset.cat)) box.dataset.cat = '전체';
  box.innerHTML = cats.map((c) =>
    `<button type="button" data-cat="${esc(c)}" aria-pressed="${c === box.dataset.cat}">${esc(c)}</button>`).join('');
  const list = items.filter((i) => box.dataset.cat === '전체' || i.label === box.dataset.cat);
  grid.innerHTML = list.map((i) => `
    <a class="sp-card" href="${esc(i.file)}" target="_blank" rel="noopener" title="${esc(i.title)}">
      <img src="${esc(i.thumb)}" alt="${esc(i.label)}" loading="lazy" width="520" height="390">
      <span class="t">${esc(i.label)}</span>
      <span class="d">${i.w}×${i.h}</span>
    </a>`).join('');
}
function initSpace() {
  const box = $('#space-filters');
  const btn = $('#space-refresh');
  if (box && !box.dataset.bound) {
    box.dataset.bound = '1';
    box.addEventListener('click', (e) => {
      const b = e.target.closest('button[data-cat]');
      if (!b) return;
      box.dataset.cat = b.dataset.cat;
      loadSpace();
    });
  }
  if (btn && !btn.dataset.bound) { btn.dataset.bound = '1'; btn.addEventListener('click', () => loadSpace(true)); }
}

/* ---------------- 대시보드 ---------------- */
const cache = new Map();
async function getJson(url) {
  if (cache.has(url)) return cache.get(url);
  try {
    const res = await fetch(url, { cache: 'no-store' });
    if (!res.ok) return { ok: false, error: `HTTP ${res.status}` };
    const data = await res.json();
    const out = { ok: true, data };
    cache.set(url, out);
    return out;
  } catch (e) {
    return { ok: false, error: e?.message || String(e) };
  }
}

async function checkSite(p) {
  const t0 = performance.now();
  try {
    const res = await fetch(p, { method: 'HEAD', cache: 'no-store' });
    return { ok: res.ok, status: res.status, ms: Math.round(performance.now() - t0) };
  } catch (e) {
    return { ok: false, status: 0, ms: Math.round(performance.now() - t0), error: e?.message || String(e) };
  }
}

/* Asia/Seoul 기준 날짜(YYYY-MM-DD) */
function kstDay(d) {
  try {
    return new Intl.DateTimeFormat('en-CA', { timeZone: KST, year: 'numeric', month: '2-digit', day: '2-digit' }).format(d);
  } catch (e) {
    return d.toISOString().slice(0, 10);
  }
}
function kstLabel(iso) {
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return '—';
  try {
    return new Intl.DateTimeFormat('ko-KR', {
      timeZone: KST, year: 'numeric', month: '2-digit', day: '2-digit', hour: '2-digit', minute: '2-digit', hour12: false,
    }).format(d);
  } catch (e) { return iso; }
}
function daysAgo(iso) {
  const d = new Date(iso);
  if (!iso || Number.isNaN(d.getTime())) return null;
  const a = Date.parse(kstDay(d) + 'T00:00:00Z');
  const b = Date.parse(kstDay(new Date()) + 'T00:00:00Z');
  return Math.round((b - a) / 864e5);
}
/* 0~1일 정상 · 2일 주의 · 3일 이상 경고 */
function ageTone(days) {
  if (days == null) return 'unknown';
  if (days >= 3) return 'hot';
  if (days >= 2) return 'warn';
  return 'ok';
}
function ageText(days) {
  if (days == null) return '기준일 없음';
  if (days <= 0) return '오늘 자료';
  return `${days}일 전`;
}
/* 받침에 맞춰 '은/는'을 고릅니다 (예: 공고함은 / 사이트 편집은) */
function josa(word, withJong, withoutJong) {
  const ch = String(word || '').slice(-1);
  const code = ch.charCodeAt(0);
  if (code < 0xac00 || code > 0xd7a3) return withJong;
  return (code - 0xac00) % 28 ? withJong : withoutJong;
}
const countOf = (v) => (Array.isArray(v) ? v.length : (typeof v === 'number' ? v : null));
const TONE_MARK = { ok: '정상', warn: '주의', hot: '경고', unknown: '확인 불가' };

let dashBusy = false;
async function loadDash() {
  const grid = $('#dash-grid');
  if (!grid || dashBusy) return;
  if (grid.dataset.ready === '1' && !grid.dataset.stale) return;

  dashBusy = true;
  grid.setAttribute('aria-busy', 'true');
  grid.innerHTML = '<div class="dcard dcard-loading"><span class="sk"></span><span class="sk w60"></span><span class="sk w40"></span></div>'
    + '<div class="dcard dcard-loading"><span class="sk"></span><span class="sk w60"></span></div>';

  const [sumR, pagesR, noticeR] = await Promise.all([
    getJson(SRC.summary), getJson(SRC.pages), getJson(SRC.notices),
  ]);
  const statuses = await Promise.all(SITE_PAGES.map(async (p) => ({ ...p, r: await checkSite(p.path) })));

  const s = sumR.ok ? sumR.data : null;
  const pg = pagesR.ok ? pagesR.data : null;
  const nt = noticeR.ok ? noticeR.data : null;

  const all = s?.periods?.all || {};
  const bids = all.bids ?? s?.meta?.bids;
  const persons = all.persons ?? s?.meta?.persons;
  const agencies = Array.isArray(s?.agencies) ? s.agencies.length : null;
  const companies = pg?.meta?.n ?? (pg?.p ? Object.keys(pg.p).length : null);
  const openN = countOf(nt?.open);
  const closedN = countOf(nt?.closed);

  const noticeDays = daysAgo(nt?.builtAt);
  const summaryDays = daysAgo(s?.meta?.builtAt);
  const pagesDays = daysAgo(pg?.meta?.builtAt);
  const failed = statuses.filter((x) => !x.r.ok);

  /* 갱신이 필요한 자료 한 줄 목록 */
  const todo = [];
  if (nt && noticeDays != null && noticeDays >= 2) todo.push({ tone: ageTone(noticeDays), text: `공고함 자료 ${ageText(noticeDays)} → 새로 받기 필요`, href: 'admin-analysis.html' });
  if (s && summaryDays != null && summaryDays >= 2) todo.push({ tone: ageTone(summaryDays), text: `낙찰 분석 요약 ${ageText(summaryDays)} → 낙찰 수집·분석 다시 돌리기`, href: 'admin-analysis.html' });
  if (pg && pagesDays != null && pagesDays >= 7) todo.push({ tone: ageTone(pagesDays), text: `업체 페이지 색인 ${ageText(pagesDays)} → 다시 만들기`, href: 'scope.html' });
  failed.forEach((f) => todo.push({ tone: 'hot', text: `${f.label} 응답 실패 (${f.r.status || '연결 오류'})`, href: f.path }));

  const errNote = [
    !sumR.ok ? `analysis-summary.json ${sumR.error}` : '',
    !pagesR.ok ? `company-pages.json ${pagesR.error}` : '',
    !noticeR.ok ? `customer-notices.json ${noticeR.error}` : '',
  ].filter(Boolean);

  grid.innerHTML = `
    <!-- 낙찰 데이터 -->
    <article class="dcard">
      <header class="dc-h">
        <h2>낙찰 데이터</h2>
        <a class="dc-go" href="admin-analysis.html" target="_blank" rel="noopener">분석판 ↗</a>
      </header>
      <div class="dc-kpis">
        <div class="kpi"><div class="k">전체 낙찰</div><div class="v">${fmt(bids)}<small>건</small></div></div>
        <div class="kpi"><div class="k">참여 기록</div><div class="v">${fmt(persons)}<small>건</small></div></div>
        <div class="kpi"><div class="k">발주처</div><div class="v">${fmt(agencies)}<small>곳</small></div></div>
        <div class="kpi"><div class="k">업체 페이지</div><div class="v">${fmt(companies)}<small>곳</small></div></div>
      </div>
      <p class="dc-foot">개찰일 ${esc(all.from || s?.meta?.dateFrom || '—')} ~ ${esc(all.to || s?.meta?.dateTo || '—')}
        · 자료 ${esc(kstLabel(s?.meta?.builtAt))}
        <span class="age ${ageTone(summaryDays)}">${ageText(summaryDays)}</span></p>
      <div class="dc-links">
        <a href="admin-analysis.html" target="_blank" rel="noopener">사정률 분석</a>
        <a href="scope.html" target="_blank" rel="noopener">업체 낙찰 이력</a>
        <a href="./" target="_blank" rel="noopener">낙찰판</a>
      </div>
    </article>

    <!-- 공고함 -->
    <article class="dcard">
      <header class="dc-h">
        <h2>공고함</h2>
        <a class="dc-go" href="admin-analysis.html" target="_blank" rel="noopener">열기 ↗</a>
      </header>
      <div class="dc-kpis tight">
        <div class="kpi"><div class="k">마감 전</div><div class="v">${fmt(openN)}<small>건</small></div></div>
        <div class="kpi"><div class="k">개찰 완료</div><div class="v">${fmt(closedN)}<small>건</small></div></div>
      </div>
      <p class="dc-foot">자료 ${esc(kstLabel(nt?.builtAt))}
        <span class="age ${ageTone(noticeDays)}">${ageText(noticeDays)}</span></p>
      <div class="dc-links">
        <a href="admin-analysis.html" target="_blank" rel="noopener">분석판에서 보기</a>
        <a href="my.html" target="_blank" rel="noopener">고객 화면</a>
      </div>
    </article>

    <!-- 사이트 상태 -->
    <article class="dcard span2">
      <header class="dc-h">
        <h2>사이트 상태</h2>
        <span class="dc-sub">${statuses.filter((x) => x.r.ok).length}/${statuses.length} 정상 · 지금 확인</span>
      </header>
      <div class="dstat">
        ${statuses.map((x) => `
          <a class="drow" href="${esc(x.path)}" target="_blank" rel="noopener">
            <span class="nm">${esc(x.label)}</span>
            <span class="url mono">${esc(x.path)}</span>
            <span class="badge ${x.r.ok ? 'ok' : 'hot'}">${x.r.ok ? 'HTTP ' + x.r.status : '실패'}</span>
            <span class="ms mono">${x.r.ms}ms</span>
          </a>`).join('')}
      </div>
    </article>

    <!-- 갱신 필요 -->
    <article class="dcard">
      <header class="dc-h"><h2>갱신이 필요한 자료</h2></header>
      ${todo.length
        ? `<ul class="dtodo">${todo.map((t) => `<li class="tone-${t.tone}"><a href="${esc(t.href)}" target="_blank" rel="noopener">${esc(t.text)}</a></li>`).join('')}</ul>`
        : '<p class="dnone">지금은 갱신할 자료가 없습니다.</p>'}
      ${errNote.length ? `<p class="dc-err">읽지 못한 파일: ${esc(errNote.join(' · '))}</p>` : ''}
    </article>

    <!-- 오늘 방문 -->
    <article class="dcard" id="dash-visit">
      <header class="dc-h">
        <h2>오늘 방문</h2>
        <a class="dc-go" href="#stats">통계 ↗</a>
      </header>
      <div class="dc-kpis tight">
        <div class="kpi"><div class="k">방문자</div><div class="v" id="dv-uv">—</div></div>
        <div class="kpi"><div class="k">조회수</div><div class="v" id="dv-pv">—</div></div>
      </div>
      <p class="dc-foot" id="dv-note">불러오는 중…</p>
    </article>

    <!-- 빠른 이동 -->
    <article class="dcard">
      <header class="dc-h"><h2>바로 가기</h2></header>
      <div class="dc-links col">
        ${QUICK_LINKS.map((l) => `<a href="${esc(l.href)}" target="_blank" rel="noopener">${esc(l.label)}</a>`).join('')}
        <a href="admin.html#data">업체·낙찰 데이터 편집</a>
        <a href="admin.html#customers">고객 승인</a>
      </div>
    </article>`;

  grid.dataset.ready = '1';
  grid.removeAttribute('aria-busy');
  dashBusy = false;
  const stamp = $('#dash-stamp');
  if (stamp) stamp.textContent = `확인 ${kstLabel(new Date().toISOString())}`;
  fillVisitCard();
}

/* ============================================================
   통계 (관리자 전용) — 공개 페이지 방문 집계
   ------------------------------------------------------------
   · 자료: Firestore siteStats/YYYY-MM-DD (한국시간) 문서
       pv = 그날 전체 조회수 · uv = 그날 방문자(브라우저당 1회) · pv_pages = 페이지별 조회수
   · 읽기는 관리자 로그인 세션(Firebase Auth)으로만 됩니다. (firestore.rules 의 isAdmin)
   · 규칙이 아직 콘솔에 올라가지 않았거나 그날 자료가 하나도 없으면 상태 카드만 보이고
     화면은 살아 있습니다. 숫자를 지어내지 않습니다.
   ============================================================ */
const STAT_START = '2026-12-14';   // 카운터를 켠 날 — 누적은 이 날부터 셉니다
const STAT_MAX = 200;              // 한 번에 읽는 최대 일수
const STAT_PAGES = [
  { k: 'index',    n: '낙찰판' },
  { k: 'analysis', n: '분석판' },
  { k: 'scope',    n: '업체 이력' },
  { k: 'my',       n: '고객 화면' },
  { k: 'about',    n: '홈페이지' },
  { k: 'waste',    n: '폐기물 입찰' },
  { k: 'yeoga',    n: '예가범위' },
  { k: 'agency',   n: '투찰 편차' },
  { k: 'company',  n: '업체 페이지' },
  { k: 'guide',    n: '입찰 가이드' },
  { k: 'diagnose', n: '무료 진단' },
];
const STAT_EMPTY = { pv: 0, uv: 0, pages: {} };
const num = (v) => (typeof v === 'number' && Number.isFinite(v) ? v : 0);
const dayAdd = (day, n) => new Date(Date.parse(day + 'T00:00:00Z') + n * 864e5).toISOString().slice(0, 10);
const mdLabel = (day) => `${+day.slice(5, 7)}.${day.slice(8, 10)}`;
const WD = ['일', '월', '화', '수', '목', '금', '토'];

let statsCache = null;
let statsBusy = false;
let statsWin = 0;        // 페이지 순위 기간 (0 = 전체·시작 이후, 1·7·30일)
let chartSeries = null;  // 마지막으로 그린 30일

async function firebaseCtx() {
  const ctx = await getFirebase();
  try { if (ctx.auth && ctx.auth.authStateReady) await ctx.auth.authStateReady(); } catch (e) { /* noop */ }
  if (!ctx.auth || !ctx.auth.currentUser) {
    const err = new Error('관리자 로그인 세션이 없습니다.');
    err.code = 'no-signin';
    throw err;
  }
  return ctx;
}
function statErr(e) {
  if (e && e.code === 'no-signin') return 'nosignin';
  const s = `${(e && e.code) || ''} ${(e && e.message) || e || ''}`;
  return /permission|insufficient|denied/i.test(s) ? 'denied' : 'error';
}

/* siteStats 문서를 기간으로 한 번에 읽습니다 (관리자만 통과) */
async function readStats(force) {
  if (statsCache && !force) return statsCache;
  const today = kstDay(new Date());
  const span = Math.round((Date.parse(today + 'T00:00:00Z') - Date.parse(STAT_START + 'T00:00:00Z')) / 864e5) + 1;
  const capped = span > STAT_MAX;
  const from = capped ? dayAdd(today, -(STAT_MAX - 1)) : (STAT_START <= today ? STAT_START : today);
  const out = { ok: false, days: [], from, to: today, capped, at: new Date().toISOString(), reason: null, error: '' };
  try {
    const { db, F } = await firebaseCtx();
    const q = F.query(
      F.collection(db, 'siteStats'),
      F.where(F.documentId(), '>=', from),
      F.where(F.documentId(), '<=', today)
    );
    const snap = await F.getDocs(q);
    snap.forEach((d) => {
      const v = d.data() || {};
      out.days.push({
        d: d.id,
        pv: num(v.pv),
        uv: num(v.uv),
        pages: v.pv_pages && typeof v.pv_pages === 'object' ? v.pv_pages : {},
      });
    });
    out.days.sort((a, b) => (a.d < b.d ? -1 : a.d > b.d ? 1 : 0));
    out.ok = true;
  } catch (e) {
    out.reason = statErr(e);
    out.error = (e && e.message) || String(e);
  }
  statsCache = out;
  return out;
}

/* 대시보드의 작은 ‘오늘 방문’ 카드 */
async function fillVisitCard() {
  const uvEl = $('#dv-uv'), pvEl = $('#dv-pv'), note = $('#dv-note');
  if (!uvEl || !pvEl) return;
  const day = kstDay(new Date());
  try {
    const { db, F } = await firebaseCtx();
    const snap = await F.getDoc(F.doc(db, 'siteStats', day));
    const v = snap.exists() ? (snap.data() || {}) : {};
    uvEl.textContent = fmt(num(v.uv));
    pvEl.textContent = fmt(num(v.pv));
    if (note) note.innerHTML = snap.exists()
      ? `${esc(mdLabel(day))} 기준 · <a href="#stats">통계에서 자세히</a>`
      : '오늘은 아직 기록이 없습니다. 공개 페이지가 열리면 자동으로 쌓입니다.';
  } catch (e) {
    uvEl.textContent = '—';
    pvEl.textContent = '—';
    if (note) note.textContent = statErr(e) === 'denied'
      ? '사이트 통계 규칙이 아직 올라가지 않아 읽지 못했습니다.'
      : '방문 통계를 읽지 못했습니다.';
  }
}

async function loadStats(force) {
  const host = $('#stats-body');
  if (!host || statsBusy) return;
  statsBusy = true;
  if (force || !statsCache) {
    host.innerHTML = '<div class="dcard dcard-loading"><span class="sk"></span><span class="sk w60"></span><span class="sk w40"></span></div>';
  }
  const r = await readStats(!!force);
  statsBusy = false;
  renderStats(r);
}

function statsStateCard(r) {
  const title = r.reason === 'denied' ? '통계를 읽을 권한이 없습니다'
    : r.reason === 'nosignin' ? '관리자 로그인이 필요합니다'
    : r.reason === 'error' ? '통계를 읽지 못했습니다'
    : '아직 집계 전입니다';
  const msg = r.reason === 'denied'
    ? 'Firestore 규칙에 siteStats 읽기 허용(isAdmin)이 아직 올라가지 않았습니다. 콘솔에 규칙을 올리면 이 화면에 숫자가 나타납니다.'
    : r.reason === 'nosignin' ? '관리자 계정으로 로그인한 뒤 이 화면을 열어 주세요.'
    : r.reason === 'error' ? `잠시 뒤 ‘다시 읽기’를 눌러 주세요.${r.error ? ' (' + esc(r.error) + ')' : ''}`
    : '공개 페이지가 열리면 자동으로 쌓입니다. 아직 방문 기록이 한 건도 없습니다.';
  return `<article class="dcard st-state">
      <div class="st-state-ico">${ICON.stats}</div>
      <h2>${esc(title)}</h2>
      <p>${msg}</p>
      <p class="st-state-sub">집계는 ${esc(STAT_START)}부터 시작합니다.</p>
    </article>`;
}

function renderStats(r) {
  const host = $('#stats-body');
  if (!host) return;
  const stamp = $('#stats-stamp');
  if (stamp) stamp.textContent = `읽음 ${kstLabel(r.at)}`;

  if (!r.ok || !r.days.length) {
    chartSeries = null;
    host.innerHTML = statsStateCard(r);
    return;
  }

  const today = kstDay(new Date());
  const map = new Map(r.days.map((x) => [x.d, x]));
  const day = (d) => map.get(d) || STAT_EMPTY;
  const backDays = (n, shift = 0) => {
    const out = [];
    for (let i = n - 1; i >= 0; i--) out.push(dayAdd(today, -(i + shift)));
    return out;
  };
  const sumPv = (list) => list.reduce((s, d) => s + day(d).pv, 0);
  const sumUv = (list) => list.reduce((s, d) => s + day(d).uv, 0);
  const sumPages = (list) => {
    const out = {};
    list.forEach((d) => {
      const p = day(d).pages || {};
      Object.keys(p).forEach((k) => { out[k] = (out[k] || 0) + num(p[k]); });
    });
    return out;
  };

  const t = day(today);
  const y = day(dayAdd(today, -1));
  const w7 = backDays(7);
  const w30 = backDays(30);
  const p7 = backDays(7, 7);
  const s7 = sumPv(w7);
  const s30 = sumPv(w30);
  const totPv = r.days.reduce((s, x) => s + x.pv, 0);
  const totUv = r.days.reduce((s, x) => s + x.uv, 0);
  const first = r.days[0].d;
  const nDays = r.days.length;
  const dayNo = Math.round((Date.parse(today + 'T00:00:00Z') - Date.parse(first + 'T00:00:00Z')) / 864e5) + 1;
  const avgPv = totPv / Math.max(1, nDays);
  const best = r.days.reduce((a, b) => (!a || b.pv > a.pv ? b : a), null);
  const peak = best && best.pv > 0 ? best : null;

  /* 전일 대비 — 어제 자료가 없으면 퍼센트를 만들지 않고 ‘기록 없음’이라고 씁니다 */
  const delta = (now, prev, u = '') => {
    if (!prev && !now) return { cls: 'flat', txt: '—', note: '어제 기록 없음' };
    if (!prev) return { cls: 'up', txt: `▲ +${fmt(now)}`, note: '어제 기록 없음' };
    if (now === prev) return { cls: 'flat', txt: '어제와 같음', note: `어제 ${fmt(prev)}${u}` };
    const pct = Math.round(((now - prev) / prev) * 100);
    return now > prev
      ? { cls: 'up', txt: `▲ ${fmt(now - prev)} (+${pct}%)`, note: `어제 ${fmt(prev)}${u}` }
      : { cls: 'down', txt: `▼ ${fmt(prev - now)} (${Math.abs(pct)}%)`, note: `어제 ${fmt(prev)}${u}` };
  };
  const dUv = delta(t.uv, y.uv, '명');
  const dPv = delta(t.pv, y.pv, '회');
  const hasY = map.has(dayAdd(today, -1));

  const kpi = (k, v, u, d, sub) => `
    <div class="st-kpi">
      <div class="st-kpi-k">${esc(k)}</div>
      <div class="st-kpi-v">${fmt(v)}<small>${esc(u)}</small></div>
      <div class="st-kpi-foot">${d ? `<span class="st-d ${d.cls}">${esc(d.txt)}</span>` : ''}<span class="st-kpi-sub">${esc(sub)}</span></div>
    </div>`;

  const cards = [
    kpi('오늘 방문자', t.uv, '명', dUv, dUv.note),
    kpi('오늘 조회수', t.pv, '회', dPv, dPv.note),
    kpi('누적 방문자', totUv, '명', null, `${mdLabel(first)}부터 ${nDays}일치`),
    kpi('누적 조회수', totPv, '회', null, `하루 평균 ${avgPv.toFixed(1)}회`),
  ].join('');

  /* 오늘 · 최근 · 누적 — 카드를 누르지 않아도 기간별 숫자가 다 보이게 */
  const recIn = (list) => list.filter((d) => map.has(d)).length;   // 그 기간에 자료가 있던 날 수
  const per = [
    { k: '오늘', pv: t.pv, uv: t.uv, n: 1, now: true },
    { k: '최근 7일', pv: s7, uv: sumUv(w7), n: recIn(w7) },
    { k: '최근 30일', pv: s30, uv: sumUv(w30), n: recIn(w30) },
    { k: '시작 이후 (누적)', pv: totPv, uv: totUv, n: nDays },
  ];
  const perRows = per.map((x) => `<tr${x.now ? ' class="now"' : ''}>`
    + `<th scope="row">${esc(x.k)}</th>`
    + `<td>${fmt(x.pv)}</td><td>${fmt(x.uv)}</td>`
    + `<td>${(x.pv / Math.max(1, x.n)).toFixed(1)}</td></tr>`).join('');

  const a7 = s7 / 7, a7p = sumPv(p7) / 7;
  const grow = (!a7p || p7[0] < first)
    ? '지난 주와 비교할 자료가 아직 없습니다.'
    : `이번 주 하루 평균 ${a7.toFixed(1)}회 · 지난 주 ${a7p.toFixed(1)}회 → <b>${(a7 / a7p).toFixed(1)}배</b>`;

  host.innerHTML = `
    <div class="st-cards">${cards}</div>

    <section class="st-panel st-chartpanel">
      <div class="st-ph">
        <h2>최근 30일</h2>
        <span class="st-ph-now">오늘 <b>${fmt(t.pv)}</b>회 · ${hasY ? `어제 <b>${fmt(y.pv)}</b>회` : '어제 기록 없음'}</span>
        <div class="st-legend"><span><i class="lg-pv"></i>조회수</span><span><i class="lg-uv"></i>방문자</span></div>
      </div>
      <div class="st-chartwrap" id="st-chart"></div>
      <p class="st-note">막대가 하루 조회수, 선이 그날 방문자입니다. 맨 오른쪽 짙은 막대가 오늘입니다.${nDays < 30 ? ` 집계를 켠 ${esc(mdLabel(first))} 뒤로 ${nDays}일치라 그 앞은 비어 있습니다.` : ''}</p>
    </section>

    <div class="st-two">
      <section class="st-panel">
        <div class="st-ph"><h2>기간별</h2><span class="st-sub">오늘 · 최근 · 누적</span></div>
        <table class="st-table">
          <thead><tr><th scope="col">기간</th><th scope="col">조회수</th><th scope="col">방문자</th><th scope="col">하루 평균</th></tr></thead>
          <tbody>${perRows}</tbody>
        </table>
        <p class="st-note">방문자는 브라우저마다 하루 한 번만 셉니다. 같은 사람이 여러 날 오면 누적 방문자에는 날마다 더해지고, 하루 평균은 자료가 있던 날 수로 나눕니다. ‘새 방문자 / 재방문자’ 구분은 지금 저장하는 자료에 없어 넣지 않았습니다.</p>
        <p class="st-note st-note-sum">${grow}${peak ? ` · 최고 ${esc(mdLabel(peak.d))}(${esc(WD[new Date(peak.d + 'T00:00:00Z').getUTCDay()])}) ${fmt(peak.pv)}회` : ''} · ${esc(mdLabel(first))}부터 ${dayNo}일째</p>
      </section>

      <section class="st-panel">
        <div class="st-ph">
          <h2>페이지별 순위</h2>
          <div class="st-tabs" id="st-tabs" role="group" aria-label="페이지 순위 기간">
            ${[[1, '오늘'], [7, '7일'], [30, '30일'], [0, '전체']].map(([n, lb]) => `<button type="button" data-stwin="${n}" aria-pressed="${n === statsWin}">${lb}</button>`).join('')}
          </div>
        </div>
        <div id="st-rank"></div>
      </section>
    </div>`;

  /* 차트 */
  chartSeries = backDays(30).map((d) => ({ d, pv: day(d).pv, uv: day(d).uv, has: map.has(d), wd: new Date(d + 'T00:00:00Z').getUTCDay() }));
  paintChart();

  /* 페이지 순위 — 기본은 ‘전체’(시작 이후 누적) */
  const rankEl = $('#st-rank');
  const paintRank = () => {
    if (!rankEl) return;
    const list = statsWin === 1 ? backDays(1) : statsWin === 7 ? w7 : statsWin === 30 ? w30 : r.days.map((x) => x.d);
    rankEl.innerHTML = rankHtml(sumPages(list));
  };
  paintRank();
  const tabs = $('#st-tabs');
  if (tabs) tabs.addEventListener('click', (e) => {
    const b = e.target.closest('[data-stwin]');
    if (!b) return;
    statsWin = +b.dataset.stwin;
    tabs.querySelectorAll('[data-stwin]').forEach((x) => x.setAttribute('aria-pressed', String(+x.dataset.stwin === statsWin)));
    paintRank();
  });
}

function rankHtml(pages) {
  const order = STAT_PAGES.map((p, i) => ({ ...p, i, v: num(pages[p.k]) }));
  const total = order.reduce((s, x) => s + x.v, 0);
  if (!total) return '<p class="dnone">이 기간에는 아직 조회 기록이 없습니다.</p>';
  const rows = order.sort((a, b) => b.v - a.v || a.i - b.i);
  return `<ul class="st-rank">${rows.map((r, i) => {
    const pct = (r.v / total) * 100;
    return `<li>
      <span class="no">${i + 1}</span>
      <span class="nm">${esc(r.n)}</span>
      <span class="bar"><i style="width:${r.v ? Math.max(2, Math.round(pct)) : 0}%"></i></span>
      <span class="n">${fmt(r.v)}<em>${r.v ? Math.round(pct) + '%' : ''}</em></span>
    </li>`;
  }).join('')}</ul>`;
}

/* ----- 30일 막대그래프 (SVG 직접) ----- */
function paintChart() {
  const host = $('#st-chart');
  if (!host || !chartSeries) return;
  const series = chartSeries;
  const W = Math.max(260, Math.round(host.clientWidth || host.parentElement?.clientWidth || 640));
  const H = 214;
  const PL = 38, PR = 10, PT = 26, PB = 24;   // PT = 막대 위 숫자가 들어갈 자리
  const iw = W - PL - PR, ih = H - PT - PB;
  const n = series.length;
  const slot = iw / n;
  const bw = Math.max(3, Math.min(18, slot * 0.66));
  const todayI = n - 1;
  const maxV = Math.max(1, ...series.map((x) => Math.max(x.pv, x.uv)));
  const niceMax = (() => {
    const p = Math.pow(10, Math.floor(Math.log10(maxV)));
    const m = Math.ceil(maxV / p);
    return m * p;
  })();
  const yOf = (v) => PT + ih - (v / niceMax) * ih;
  const xOf = (i) => PL + slot * i + slot / 2;
  const grid = [0, 0.5, 1].map((f) => niceMax * f);

  /* 오늘 칸 — 세로 띠 하나로 ‘내가 지금 어디’가 바로 보이게 */
  const band = `<rect x="${(PL + slot * todayI).toFixed(1)}" y="${PT - 10}" width="${slot.toFixed(1)}" height="${(ih + 10).toFixed(1)}" rx="3" fill="var(--mint-soft)" opacity=".6"></rect>`;

  const bars = series.map((x, i) => {
    const y = yOf(x.pv), h = Math.max(x.pv > 0 ? 2 : 0, PT + ih - y);
    return `<rect x="${(PL + slot * i + (slot - bw) / 2).toFixed(1)}" y="${y.toFixed(1)}" width="${bw.toFixed(1)}" height="${h.toFixed(1)}" rx="2" fill="${i === todayI ? 'url(#stg-now)' : 'url(#stg)'}"></rect>`;
  }).join('');

  /* 막대 위 숫자 — 누르지 않아도 읽히게, 오늘과 가장 높은 날만 바로 적습니다 */
  const peakI = series.reduce((ai, x, i, a) => (x.pv > a[ai].pv ? i : ai), 0);
  const lab = (i) => {
    const x = series[i];
    if (!x || !x.pv) return '';
    const cx = xOf(i), cy = Math.max(PT + 6, yOf(x.pv) - 7);
    const anchor = cx > W - 22 ? 'end' : cx < 22 ? 'start' : 'middle';
    const tx = anchor === 'end' ? cx + bw / 2 : anchor === 'start' ? cx - bw / 2 : cx;
    return `<text x="${tx.toFixed(1)}" y="${cy.toFixed(1)}" text-anchor="${anchor}" class="st-lab">${fmt(x.pv)}</text>`;
  };
  const labs = lab(todayI) + (peakI !== todayI ? lab(peakI) : '');

  /* 방문자 선 — 자료가 없는 날은 잇지 않습니다(0으로 이으면 없던 바닥처럼 보임) */
  const segs = [];
  let run = [];
  series.forEach((x, i) => {
    if (x.has) run.push([xOf(i), yOf(x.uv)]);
    else if (run.length) { segs.push(run); run = []; }
  });
  if (run.length) segs.push(run);
  const line = segs.map((sg) => (sg.length > 1
    ? `<polyline points="${sg.map(([x, y2]) => `${x.toFixed(1)},${y2.toFixed(1)}`).join(' ')}" fill="none" stroke="var(--violet)" stroke-width="1.6" stroke-linejoin="round" stroke-linecap="round"></polyline>`
    : `<circle cx="${sg[0][0].toFixed(1)}" cy="${sg[0][1].toFixed(1)}" r="2.6" fill="var(--violet)"></circle>`)).join('');
  const dots = series.map((x, i) => (x.has && x.uv ? `<circle cx="${xOf(i).toFixed(1)}" cy="${yOf(x.uv).toFixed(1)}" r="2.1" fill="var(--violet)"></circle>` : '')).join('');

  const xl = series.map((x, i) => {
    const show = i === 0 || i === todayI || i % 5 === 0;
    return show ? `<text x="${xOf(i).toFixed(1)}" y="${H - 6}" text-anchor="middle" class="st-ax${i === todayI ? ' now' : ''}">${i === todayI ? '오늘' : mdLabel(x.d)}</text>` : '';
  }).join('');

  const yl = grid.map((v) => `<line x1="${PL}" y1="${yOf(v).toFixed(1)}" x2="${W - PR}" y2="${yOf(v).toFixed(1)}" class="st-grid"></line>
      <text x="${PL - 6}" y="${(yOf(v) + 3).toFixed(1)}" text-anchor="end" class="st-ax">${fmt(Math.round(v))}</text>`).join('');

  host.innerHTML = `<div class="st-tip" id="st-tip"></div>
    <svg class="st-svg" viewBox="0 0 ${W} ${H}" role="img" aria-label="최근 30일 조회수·방문자 그래프">
      <defs>
        <linearGradient id="stg" x1="0" y1="0" x2="0" y2="1">
          <stop offset="0" stop-color="var(--mint-bright)"></stop>
          <stop offset="1" stop-color="var(--mint)"></stop>
        </linearGradient>
        <linearGradient id="stg-now" x1="0" y1="0" x2="0" y2="1">
          <stop offset="0" stop-color="var(--mint-deep)"></stop>
          <stop offset="1" stop-color="var(--mint-deep)" stop-opacity=".72"></stop>
        </linearGradient>
      </defs>
      ${yl}
      ${band}
      ${bars}
      ${line}
      ${dots}
      ${labs}
      ${xl}
    </svg>`;

  const tip = $('#st-tip');
  const svg = host.querySelector('svg');
  if (!svg || !tip) return;
  const show = (i) => {
    const x = series[i];
    if (!x) return;
    tip.innerHTML = `<b>${mdLabel(x.d)} (${WD[x.wd]})</b> · 조회 ${fmt(x.pv)} · 방문 ${fmt(x.uv)}`;
    const r = host.getBoundingClientRect();
    /* 툴팁은 그날 막대 위에 섭니다 — 양 끝에서는 안쪽으로 붙여 화면을 넘치지 않게 */
    const bx = xOf(i), w = r.width;
    const anchor = bx > w - 66 ? 'end' : bx < 66 ? 'start' : 'mid';
    tip.classList.toggle('end', anchor === 'end');
    tip.classList.toggle('start', anchor === 'start');
    tip.style.left = (anchor === 'end' ? Math.max(0, w - 4) : anchor === 'start' ? 0 : bx) + 'px';
    tip.style.top = Math.max(18, yOf(Math.max(x.pv, x.uv)) - 6) + 'px';
    tip.classList.add('on');
  };
  const pick = (clientX) => {
    const r = svg.getBoundingClientRect();
    const px = (clientX - r.left) * (W / r.width);
    const i = Math.round((px - PL - slot / 2) / slot);
    return Math.max(0, Math.min(n - 1, i));
  };
  svg.addEventListener('pointermove', (e) => show(pick(e.clientX)));
  svg.addEventListener('pointerdown', (e) => show(pick(e.clientX)));
  svg.addEventListener('pointerleave', () => tip.classList.remove('on'));
  svg.addEventListener('pointercancel', () => tip.classList.remove('on'));
}

/* ============================================================
   리포트 (관리자 전용) — 공개 사이트에서 내린 심층 분석
   ------------------------------------------------------------
   · 자료: js/admin-reports.js 의 window.ADMIN_REPORTS (배열)
   · 그 파일은 이 화면이 처음 열릴 때(= 관리자 로그인 뒤) 내려받습니다.
   · 그림은 base64 data URI 라 공개 저장소에 이미지 파일을 두지 않습니다.
   · 2호가 생기면 admin-reports.js 배열에 항목만 추가하면 목록·상세가 자동으로 늘어납니다.
   ============================================================ */
const RPT_SRC = 'js/admin-reports.js?v=20261214-1';
const rptState = { loaded: false, loading: null, list: null, openId: null };

function loadReportScript() {
  if (rptState.loaded) return Promise.resolve(rptState.list || []);
  if (rptState.loading) return rptState.loading;
  rptState.loading = new Promise((resolve, reject) => {
    const s = document.createElement('script');
    s.src = RPT_SRC;
    s.async = true;
    s.onload = () => {
      rptState.loaded = true;
      rptState.list = Array.isArray(window.ADMIN_REPORTS) ? window.ADMIN_REPORTS.slice() : [];
      rptState.list.sort((a, b) => String(b.published || '').localeCompare(String(a.published || '')));
      resolve(rptState.list);
    };
    s.onerror = () => reject(new Error('리포트 자료를 불러오지 못했습니다.'));
    document.head.appendChild(s);
  }).catch((e) => { rptState.loading = null; throw e; });
  return rptState.loading;
}

const rptDate = (d) => {
  const s = String(d || '');
  return /^\d{4}-\d{2}-\d{2}$/.test(s) ? `${s.slice(0, 4)}.${s.slice(5, 7)}.${s.slice(8, 10)}` : (s || '—');
};

async function loadReports() {
  const host = $('#rpt-body');
  if (!host) return;
  if (!rptState.loaded && !rptState.loading) host.innerHTML = '<div class="rpt-empty">리포트를 불러오는 중…</div>';
  let list;
  try {
    list = await loadReportScript();
  } catch (e) {
    host.innerHTML = `<div class="rpt-empty">${esc(e.message)}</div>`;
    return;
  }
  if (rptState.openId) {
    const it = list.find((r) => r.id === rptState.openId);
    if (it) { renderReport(it); return; }
  }
  rptState.openId = null;
  renderReportList(list);
}

function renderReportList(list) {
  const host = $('#rpt-body');
  if (!host) return;
  const back = $('#rpt-back');
  if (back) back.hidden = true;
  if (!list || !list.length) {
    host.innerHTML = '<div class="rpt-empty">아직 보관한 리포트가 없습니다.</div>';
    return;
  }
  host.innerHTML = `<div class="rpt-list">${list.map((r) => `
    <button type="button" class="rpt-card" data-rpt="${esc(r.id)}">
      <span class="rpt-no">${esc(r.no || '리포트')}</span>
      <h2>${esc(r.title)}</h2>
      <p>${esc(r.subtitle || '')}</p>
      <span class="rpt-kv">
        <span>발행 <b>${esc(rptDate(r.published))}</b></span>
        ${(r.kpi || []).slice(0, 2).map((k) => `<span>${esc(k.label)} <b>${esc(k.value)}${esc(k.note || '')}</b></span>`).join('')}
        ${(r.toc || []).length ? `<span>목차 <b>${(r.toc || []).length}장</b></span>` : ''}
      </span>
      <span class="rpt-more">읽기 →</span>
    </button>`).join('')}</div>`;
  host.querySelectorAll('[data-rpt]').forEach((b) => {
    b.addEventListener('click', () => {
      const it = rptState.list.find((x) => x.id === b.dataset.rpt);
      if (!it) return;
      rptState.openId = it.id;
      renderReport(it);
      window.scrollTo({ top: 0, behavior: 'smooth' });
    });
  });
}

function renderReport(r) {
  const host = $('#rpt-body');
  if (!host) return;
  const back = $('#rpt-back');
  if (back) back.hidden = false;
  const kpis = (r.kpi || []).map((k) => `<div class="rpt-kpi">`
    + `<div class="v">${esc(k.value)}<small>${esc(k.note || '')}</small></div>`
    + `<div class="l">${esc(k.label)}</div></div>`).join('');
  const toc = (r.toc || []).map((t, i) => `<li><a href="#s${i + 1}" data-rpt-jump="s${i + 1}">${esc(t)}</a></li>`).join('');
  host.innerHTML = `
    <div class="rpt-head">
      <span class="rpt-kick">${esc(r.kicker || r.no || 'REPORT')}</span>
      <h2>${esc(r.title)}</h2>
      <p class="rpt-sub">${esc(r.subtitle || '')}</p>
      <p class="rpt-meta">
        <span>발행 <b>${esc(rptDate(r.published))}</b></span>
        ${r.updated && r.updated !== r.published ? `<span>수정 <b>${esc(rptDate(r.updated))}</b></span>` : ''}
        ${(r.tags || []).map((t) => `<span class="rpt-tag">${esc(t)}</span>`).join('')}
      </p>
    </div>
    ${kpis ? `<div class="rpt-kpis">${kpis}</div>` : ''}
    ${toc ? `<nav class="rpt-toc"><h3>목차</h3><ol>${toc}</ol></nav>` : ''}
    <article class="rpt-art" id="rpt-article">${r.body_html || ''}</article>
    ${r.note ? `<div class="rpt-note"><b>주의</b> · ${esc(r.note)}</div>` : ''}`;

  host.querySelectorAll('[data-rpt-jump]').forEach((a) => {
    a.addEventListener('click', (e) => {
      e.preventDefault();
      const el = host.querySelector('#' + a.dataset.rptJump);
      if (el) el.scrollIntoView({ behavior: 'smooth', block: 'start' });
    });
  });
}

/* ============================================================
   마케팅 기획 (관리자 전용) — 2주 기획안 화면
   ------------------------------------------------------------
   · 내용은 js/admin-marketing.js 하나에 모아 두고, 이 화면을 처음 열 때만 내려받습니다.
   · 체크 상태·진행 수는 브라우저(localStorage)에만 저장합니다.
     서버(Firestore) 저장은 보안 규칙 재게시 승인이 필요해 넣지 않았습니다.
   ============================================================ */
const MKT_SRC = './admin-marketing.js?v=20261215-1';
const mktState = { mod: null, loading: null, painted: false };

async function loadMarketing() {
  const host = $('#pane-marketing');
  if (!host || mktState.painted) return;
  if (!mktState.mod) {
    if (!host.innerHTML.trim()) {
      host.innerHTML = '<div class="dcard dcard-loading" style="max-width:520px;margin:24px 0">'
        + '<span class="sk"></span><span class="sk w60"></span><span class="sk w40"></span></div>';
    }
    try {
      if (!mktState.loading) mktState.loading = import(MKT_SRC);
      mktState.mod = await mktState.loading;
    } catch (e) {
      mktState.loading = null;
      host.innerHTML = '<div class="rpt-empty" style="margin:24px 0">마케팅 기획 화면을 불러오지 못했습니다.'
        + ' 새로 고침한 뒤 다시 열어 주세요.</div>';
      return;
    }
  }
  try {
    mktState.mod.renderMarketing(host);
    mktState.painted = true;
  } catch (e) {
    host.innerHTML = '<div class="rpt-empty" style="margin:24px 0">마케팅 기획 화면을 그리지 못했습니다.</div>';
  }
}

/* ---------------- 시작 ---------------- */
let navReady = false;
function ensureNav() {
  if (navReady) return;
  navReady = true;
  renderNav();
}

function boot() {

  const refresh = $('#dash-refresh');
  if (refresh) refresh.onclick = () => {
    cache.clear();
    const grid = $('#dash-grid');
    if (grid) grid.dataset.ready = '';
    loadDash();
  };

  const sref = $('#stats-refresh');
  if (sref) sref.onclick = () => { statsCache = null; loadStats(true); };

  const rback = $('#rpt-back');
  if (rback) rback.onclick = () => {
    rptState.openId = null;
    renderReportList(rptState.list || []);
    window.scrollTo({ top: 0, behavior: 'smooth' });
  };

  /* 창 폭이 바뀌면 그래프만 다시 그립니다 */
  let rt = null;
  window.addEventListener('resize', () => {
    clearTimeout(rt);
    rt = setTimeout(() => paintChart(), 150);
  });

  window.addEventListener('hashchange', () => apply(hashId()));

  const admin = $('#admin');
  if (admin) {
    const paint = () => { if (!admin.hidden) { ensureNav(); apply(hashId()); } };
    new MutationObserver(paint).observe(admin, { attributes: true, attributeFilter: ['hidden'] });
    if (!admin.hidden) paint();
  }

  /* 로그인 뒤 이 창(허브)에 그대로 머무르게 — admin.js 의 로그인 후 '낙찰판으로' 이동을 피합니다.
     (URL 에 ?edit=1 이 있으면 admin.js 가 이동하지 않습니다) */
  try {
    const u = new URL(location.href);
    if (u.searchParams.get('edit') !== '1') {
      u.searchParams.set('edit', '1');
      history.replaceState(null, '', u.pathname + u.search + u.hash);
    }
  } catch (e) { /* noop */ }
}

if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', boot);
else boot();
