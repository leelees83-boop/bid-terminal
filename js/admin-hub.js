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
   ============================================================ */

/* ---------------- 정의 데이터 (여기만 고치면 됨) ---------------- */
const ICON = {
  dash: '<svg viewBox="0 0 24 24" aria-hidden="true"><rect x="3.5" y="3.5" width="7.5" height="7.5" rx="2"/><rect x="13" y="3.5" width="7.5" height="7.5" rx="2"/><rect x="3.5" y="13" width="7.5" height="7.5" rx="2"/><rect x="13" y="13" width="7.5" height="7.5" rx="2"/></svg>',
  data: '<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M4 6.5c0-1.7 3.6-3 8-3s8 1.3 8 3-3.6 3-8 3-8-1.3-8-3Z"/><path d="M4 6.5v11c0 1.7 3.6 3 8 3s8-1.3 8-3v-11"/><path d="M4 12c0 1.7 3.6 3 8 3s8-1.3 8-3"/></svg>',
  cust: '<svg viewBox="0 0 24 24" aria-hidden="true"><circle cx="10" cy="8.5" r="3.4"/><path d="M3.5 20c.6-3.5 3.3-5.4 6.5-5.4s5.9 1.9 6.5 5.4"/><path d="m16.5 8.5 2 2 3-3"/></svg>',
  notice: '<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M5 4.5h14v15H5z"/><path d="M8.5 9h7M8.5 12.5h7M8.5 16h4"/></svg>',
  edit: '<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M4 20h4L18.5 9.5l-4-4L4 16v4Z"/><path d="m14 6 4 4"/></svg>',
};

const ADMIN_MENU = [
  { id: 'dashboard', label: '대시보드',   href: '#dashboard', pane: 'dash',      icon: ICON.dash,   ready: true },
  { id: 'data',      label: '업체·낙찰 데이터', href: '#data', pane: 'data',      icon: ICON.data,   ready: true },
  { id: 'customers', label: '고객 승인',   href: '#customers', pane: 'customers', icon: ICON.cust,   ready: true },
  { id: 'notices',   label: '공고함',     href: '#notices',  pane: null,        icon: ICON.notice, ready: false },
  { id: 'site',      label: '사이트 편집', href: '#site',     pane: null,        icon: ICON.edit,   ready: false },
];

/* 사이트 바로가기 — 새 창으로 엽니다 */
const SITE_LINKS = [
  { label: '낙찰판',    href: './' },
  { label: '분석판',    href: 'analysis.html' },
  { label: '업체 이력', href: 'scope.html' },
  { label: '고객 화면', href: 'my.html' },
  { label: '홈페이지',  href: 'about.html' },
];

/* 대시보드가 읽는 자료 (새 수집 없음) */
const SRC = {
  summary: 'data/analysis-summary.json',
  pages: 'data/company-pages.json',
  notices: 'data/customer-notices.json',
};
const SITE_PAGES = [
  { label: '낙찰판',        path: './' },
  { label: '분석판',        path: 'analysis.html' },
  { label: '업체 낙찰 이력', path: 'scope.html' },
  { label: '고객 화면',      path: 'my.html' },
  { label: '홈페이지',       path: 'about.html' },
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
  menu.innerHTML = ADMIN_MENU.map((it) => {
    const inner = `${it.icon ? `<span class="ah-ico">${it.icon}</span>` : ''}<span class="ah-tx">${esc(it.label)}</span>${it.ready ? '' : '<span class="ah-soon">준비 중</span>'}`;
    return it.ready
      ? `<li><a href="${esc(it.href)}" data-menu="${esc(it.id)}">${inner}</a></li>`
      : `<li><button type="button" class="soon" data-soon="${esc(it.label)}" title="준비 중입니다">${inner}</button></li>`;
  }).join('');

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

  if (pane === 'dash') {
    if (pd) pd.hidden = true;
    if (cu) cu.hidden = true;
    if (dash) { dash.hidden = false; }
    loadDash();
  } else if (pane === 'data' || pane === 'customers') {
    if (dash) dash.hidden = true;
    const tab = $(`#atabs [data-atab="${pane}"]`);
    if (tab) tab.click();            // 기존 탭 로직(고객 승인 불러오기 포함)을 그대로 태웁니다
    else { if (pd) pd.hidden = pane !== 'data'; if (cu) cu.hidden = pane !== 'customers'; }
  }

  document.querySelectorAll('#adminh-menu a[data-menu]').forEach((a) => {
    if (a.dataset.menu === key) a.setAttribute('aria-current', 'page');
    else a.removeAttribute('aria-current');
  });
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
  if (nt && noticeDays != null && noticeDays >= 2) todo.push({ tone: ageTone(noticeDays), text: `공고함 자료 ${ageText(noticeDays)} → 새로 받기 필요`, href: 'analysis.html' });
  if (s && summaryDays != null && summaryDays >= 2) todo.push({ tone: ageTone(summaryDays), text: `낙찰 분석 요약 ${ageText(summaryDays)} → 낙찰 수집·분석 다시 돌리기`, href: 'analysis.html' });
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
        <a class="dc-go" href="analysis.html" target="_blank" rel="noopener">분석판 ↗</a>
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
        <a href="analysis.html" target="_blank" rel="noopener">사정률 분석</a>
        <a href="scope.html" target="_blank" rel="noopener">업체 낙찰 이력</a>
        <a href="./" target="_blank" rel="noopener">낙찰판</a>
      </div>
    </article>

    <!-- 공고함 -->
    <article class="dcard">
      <header class="dc-h">
        <h2>공고함</h2>
        <a class="dc-go" href="analysis.html" target="_blank" rel="noopener">열기 ↗</a>
      </header>
      <div class="dc-kpis tight">
        <div class="kpi"><div class="k">마감 전</div><div class="v">${fmt(openN)}<small>건</small></div></div>
        <div class="kpi"><div class="k">개찰 완료</div><div class="v">${fmt(closedN)}<small>건</small></div></div>
      </div>
      <p class="dc-foot">자료 ${esc(kstLabel(nt?.builtAt))}
        <span class="age ${ageTone(noticeDays)}">${ageText(noticeDays)}</span></p>
      <div class="dc-links">
        <a href="analysis.html" target="_blank" rel="noopener">분석판에서 보기</a>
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

    <!-- 빠른 이동 -->
    <article class="dcard">
      <header class="dc-h"><h2>바로 가기</h2></header>
      <div class="dc-links col">
        ${SITE_LINKS.map((l) => `<a href="${esc(l.href)}" target="_blank" rel="noopener">${esc(l.label)}</a>`).join('')}
        <a href="admin.html#data">업체·낙찰 데이터 편집</a>
        <a href="admin.html#customers">고객 승인</a>
      </div>
    </article>`;

  grid.dataset.ready = '1';
  grid.removeAttribute('aria-busy');
  dashBusy = false;
  const stamp = $('#dash-stamp');
  if (stamp) stamp.textContent = `확인 ${kstLabel(new Date().toISOString())}`;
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
