/* ============================================================
   입찰터미널 — 관리자 '마케팅 기획' 화면 (#marketing)
   ------------------------------------------------------------
   · 이 파일은 관리자 로그인 뒤에 그 화면을 처음 열 때만 내려받습니다.
     (js/admin-hub.js 의 loadMarketing → 동적 import)
   · 자료의 출처는 work-marketing/plan-2026-12.md (2026-12-15 작성) 한 곳입니다.
     숫자를 바꿀 때는 이 파일의 아래 DATA 블록만 고치면 됩니다.
   · 체크 상태·진행 수는 이 브라우저(localStorage)에만 남습니다.
     서버 저장은 Firestore 규칙 재게시(승인)가 필요해 넣지 않았습니다.
   · 타겟 명단의 전화·대표자명 등 개인정보는 넣지 않습니다(공개 저장소).
   ============================================================ */

const LS_CHECKS = 'bidt:marketing:checks';
const LS_COUNTS = 'bidt:marketing:counts';

/* ---------------- 자료 (고칠 곳) ---------------- */

/* 목표 3칸 — 2026-12-15~12-28, 2주 누적 기준 */
const GOALS = [
  { k: 'dx',   label: '무료 진단', target: 40, unit: '건', hint: '업체 683장 CTA · 명함·우편 QR · 리틀리' },
  { k: 'talk', label: '상담',      target: 3,  unit: '건', hint: '진단 → 문의 10% 가정' },
  { k: 'deal', label: '계약',      target: 1,  unit: '건', hint: '문의 → 계약 25% 가정' },
];

/* 핵심 실측 수치 */
const NUMBERS = [
  { v: '10,612', u: '곳', l: '계속사업자 (투찰 10,890 − 휴·폐업 278)' },
  { v: '7,002',  u: '곳', l: '최근 12개월(2025-12-15 이후) 투찰 있음' },
  { v: '1,219',  u: '곳', l: '투찰 5건 이상·낙찰 0건 (10건 이상 537)' },
  { v: '81',     u: '곳', l: '전북 중간처리 — 그중 50곳이 차로 40분' },
  { v: '98만',   u: '원', l: '낙찰 1건 성공보수 (낙찰 중앙값 4,919만 원의 2%)' },
  { v: '0원',    u: '',   l: '기본 예산 (우편 23,500원·파워링크 3만 원은 옵션)' },
];

/* 2주 체크리스트 — 1주차 4 · 2주차 4로 압축 */
const WEEKS = [
  {
    id: 'w1',
    title: '1주차',
    range: '12/15(화) ~ 12/21(일)',
    items: [
      { id: 'w1-1', date: '12/15', who: '나',   t: '진단 집계 JSON·타겟 명단·진단 페이지 시안 → 대표 확인' },
      { id: 'w1-2', date: '12/16', who: '나',   t: '승인 시 진단 페이지 배포 · 업체 683장 CTA·내부링크 교체' },
      { id: 'w1-3', date: '12/17–18', who: '나', t: '리틀리 상단 진단 링크·QR, 명함 QR 연결 · 우편 초청 50부 문안·라벨 완성' },
      { id: 'w1-4', date: '12/19–20', who: '나', t: '구글 비즈니스 심사 결과 확인 · 1주차 결산 → 2주차 보정안' },
    ],
  },
  {
    id: 'w2',
    title: '2주차',
    range: '12/22(화) ~ 12/28(월)',
    items: [
      { id: 'w2-1', date: '12/22', who: '대표', t: '아는 인맥 20명에게 본인 문자·전화 (진단서 미리 준비해 둠)' },
      { id: 'w2-2', date: '12/23', who: '나',   t: '상담 1건 대응용 정밀 진단서 (발주처별 사정률)' },
      { id: 'w2-3', date: '12/24', who: '나',   t: '가이드 4호(견적서 3줄 읽는 법) · 커뮤니티 답변 3건 초안' },
      { id: 'w2-4', date: '12/26·28', who: '대표', t: '상담 2~3건·계약서 초안 검토 → 2주 결산과 다음 2주 계획' },
    ],
  },
];

/* 예산·법 규칙 — 관리자 내부 메모 (공개 페이지 금지) */
const LAW = [
  { t: '이메일(광고)', v: 'bad', vt: '동의 없으면 금지',
    d: '수신자의 명시적 사전 동의(시점·경로·IP 증빙)가 있어야 합니다. 거래관계 예외는 거래 종료일부터 6개월뿐이라 우리에겐 해당 없음 — 근거 제50조①, 시행령 제61조①' },
  { t: '문자·카카오(광고)', v: 'bad', vt: '동의 없으면 금지',
    d: '동의에 더해 본문 \'(광고)\' 표시, 전송자 명칭·연락처·수신거부 방법이 필수. 21시~08시 발송은 별도 동의 — 근거 제50조①③④' },
  { t: '팩스(광고)', v: 'bad', vt: '동의 없으면 금지(안전 해석)',
    d: '법의 \'전자적 전송매체\'에 팩스가 포함된다는 해석이 우세합니다. 근거와 한계는 아래 메모 참고.' },
  { t: '전화권유(영업 전화)', v: 'cond', vt: '가능 · 다만 우리가 먼저 걸지 않음',
    d: 'B2B(사업자가 상행위 목적으로 구매)는 방문판매법 적용 제외. 전화권유판매원을 두지 않은 1인 사업자라 신고 의무도 없습니다. 대표 지시 없이는 걸지 않는 원칙은 그대로입니다.' },
  { t: '우편(엽서·초청장)', v: 'ok', vt: '가능',
    d: '전자적 전송매체가 아니라 사전 동의가 필요 없습니다. 반복 발송·수신거부 요청은 존중. 일반우편 5g 470원(발송 시점 재확인).' },
  { t: '명함·대면 소개', v: 'ok', vt: '가능',
    d: '상대가 명함을 받는 것 자체는 광고 전송이 아닙니다.' },
  { t: '커뮤니티 게시글', v: 'cond', vt: '조건부',
    d: '카페·게시판 운영자 사전 동의 없이 광고 글 금지(누구나 쓰는 게시판은 예외). 각 카페 약관이 우선 — 정보성 답변만, 홍보 글 금지. 근거 제50조의7' },
  { t: '우리 사이트 게시(진단 페이지·가이드)', v: 'ok', vt: '가능',
    d: '접속자가 직접 보는 것이라 광고 전송이 아닙니다.' },
];

const BUDGET = [
  { t: '기본 운영', a: '0원', n: '확정', d: '홈페이지·가이드·리틀리·명함 200매·구글 비즈니스 모두 무료' },
  { t: '옵션① 우편 초청 50부', a: '23,500원', n: '1회 · 대표 발송 승인 필요', d: '470원×50, 40분 거리 50곳 한정' },
  { t: '옵션② 네이버 파워링크', a: '30,000원', n: '1개월 테스트', d: '\'폐기물처리업체\'는 경쟁 높음·광고 10개 만석. CPC 미확인 → 확인 후' },
];

/* 바로 다음 수 5개 */
const NEXT = [
  '오늘 — 진단 집계 JSON과 진단 페이지 시안을 올려 승인 요청 (집계는 1.8초·0.57MB로 검증 완료)',
  '오늘 — 타겟 명단 두 장 확정: 전북 81곳(50곳 표시)·전국 1,219곳, 엑셀로 전달',
  '내일 — 승인 나면 진단 페이지 배포 + 업체 683장 CTA·내부링크 교체 (지금 분석판·가이드로 가는 링크 0개)',
  '내일 — counter.js에 guide·dx 분기 추가 (가이드 유입·진단 수가 지금은 안 보임)',
  '이번 주 — 우편 초청 50부 문안 완성 후 발송 승인 요청(23,500원). 승인 전 발송 없음',
];

/* 타겟 명단 — 건수·분포만 (전화·대표자명 없음) */
const REGIONS = [
  { n: '군산', c: 16, near: true }, { n: '익산', c: 18, near: true }, { n: '김제', c: 9, near: true },
  { n: '전주', c: 7, near: true }, { n: '정읍', c: 6 }, { n: '부안', c: 5 }, { n: '남원', c: 4 },
  { n: '무주', c: 4 }, { n: '완주', c: 4 }, { n: '고창', c: 3 }, { n: '장수', c: 2 },
  { n: '진안', c: 2 }, { n: '순창', c: 1 },
];
const TARGET_B = [
  { k: '5건 이상·낙찰 0건', v: '1,219곳' },
  { k: '연락 가능(전화·팩스)', v: '1,119곳' },
  { k: '10건 이상·낙찰 0건', v: '537곳' },
  { k: '지역 분포', v: '경기 592 · 인천 111 · 서울 90 · 전북 13 · 공란 230' },
];

/* ---------------- 잔심부름 ---------------- */
const esc = (s) => String(s ?? '').replace(/[&<>"']/g, (m) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[m]));

function readJson(key, fallback) {
  try {
    const raw = localStorage.getItem(key);
    if (!raw) return fallback;
    const v = JSON.parse(raw);
    return v && typeof v === 'object' ? v : fallback;
  } catch (e) { return fallback; }
}
function writeJson(key, val) {
  try { localStorage.setItem(key, JSON.stringify(val)); } catch (e) { /* 저장 못 해도 화면은 살아 있게 */ }
}

/* ---------------- 그리기 ---------------- */
function goalHtml(g, cur) {
  const pct = Math.max(0, Math.min(100, Math.round((cur / g.target) * 100)));
  return `<div class="mkt-goal" data-goal="${esc(g.k)}">
      <div class="mkt-goal-k">${esc(g.label)}</div>
      <div class="mkt-goal-row">
        <span class="mkt-goal-v" data-v="${esc(g.k)}">${cur}</span>
        <span class="mkt-goal-t">/ ${g.target}${esc(g.unit)}</span>
      </div>
      <div class="mkt-bar"><i data-bar="${esc(g.k)}" style="width:${pct}%"></i></div>
      <div class="mkt-goal-hint">${esc(g.hint)}</div>
      <div class="mkt-step">
        <button type="button" class="mkt-stepbtn" data-step="-1" data-k="${esc(g.k)}" aria-label="${esc(g.label)} 하나 줄이기">−</button>
        <button type="button" class="mkt-stepbtn" data-step="1" data-k="${esc(g.k)}" aria-label="${esc(g.label)} 하나 늘리기">+</button>
      </div>
    </div>`;
}

function weekHtml(w, checks) {
  const rows = w.items.map((it) => `
    <label class="mkt-ck">
      <input type="checkbox" data-ck="${esc(it.id)}"${checks[it.id] ? ' checked' : ''}>
      <span class="mkt-ck-t">
        <b>${esc(it.t)}</b>
        <span class="mkt-ck-m">
          <span class="mkt-when">${esc(it.date)}</span>
          <span class="mkt-who ${esc(it.who === '대표' ? 'ceo' : 'me')}">${esc(it.who)}</span>
        </span>
      </span>
    </label>`).join('');
  return `<div class="mkt-week" data-week="${esc(w.id)}">
      <h3>${esc(w.title)}<span class="mkt-week-r">${esc(w.range)}</span></h3>
      ${rows}
    </div>`;
}

function totalChecks(checks) {
  return WEEKS.reduce((s, w) => s + w.items.filter((it) => checks[it.id]).length, 0);
}
const ALL_CHECKS = WEEKS.reduce((s, w) => s + w.items.length, 0);

export function renderMarketing(root) {
  const host = root || document.getElementById('pane-marketing');
  if (!host) return;

  const checks = readJson(LS_CHECKS, {});
  const counts = readJson(LS_COUNTS, {});
  GOALS.forEach((g) => { if (typeof counts[g.k] !== 'number') counts[g.k] = 0; });

  host.innerHTML = `
    <section class="hero dash-head mkt-head" style="padding-top:20px">
      <div class="hero-kicker">관리자 · 마케팅 기획</div>
      <div class="dash-headrow">
        <h1>마케팅 기획</h1>
        <span class="mkt-badge">2026-12-15 ~ 12-28 · 2주</span>
      </div>
      <p>2주 마케팅 기획안을 화면으로 옮겼습니다. 위에는 이번 목표, 아래에는 기획 한 장·체크리스트·법 규칙·다음 수·타겟입니다.
        체크와 진행 수는 <b>이 브라우저에만</b> 저장됩니다.</p>
    </section>

    <div class="mkt-goals">
      ${GOALS.map((g) => goalHtml(g, counts[g.k])).join('')}
    </div>
    <p class="mkt-goalfoot">2주 누적 기준 · 무료 진단 40 → 상담 문의 4 → 상담 3 → 계약 1. 숫자는 업계 전환율 벤치마크 없이 세운
      <b>가정</b>이라 1주차 실측으로 다시 계산합니다. <button type="button" class="mkt-reset" id="mkt-reset">진행 수 0으로</button></p>

    <section class="mkt-sec">
      <h2><span class="mkt-no">①</span>2주 기획 한 장</h2>
      <p class="mkt-lead">목표·타겟·퍼널·예산·법·일정을 한 장에 담았습니다. 좁은 화면에서는 그림을 눌러 원본 크기로 볼 수 있습니다.</p>
      <figure class="mkt-fig">
        <a href="assets/marketing-plan-overview.png" target="_blank" rel="noopener">
          <img src="assets/marketing-plan-overview.png" width="1240" height="1560" loading="lazy"
               alt="입찰터미널 초반 마케팅 기획안 도식 — 2주 목표, 타겟 두 곳, 무료 진단에서 상담까지 흐름, 예산·법 규칙, 2주 일정">
        </a>
        <figcaption>work-marketing/plan-2026-12.md 1장 요약 · 2026-12-15 작성 · 숫자는 모두 실측 또는 기획안의 가정</figcaption>
      </figure>
      <div class="mkt-nums">
        ${NUMBERS.map((n) => `<div class="mkt-num">
          <div class="mkt-num-v">${esc(n.v)}<small>${esc(n.u)}</small></div>
          <div class="mkt-num-l">${esc(n.l)}</div>
        </div>`).join('')}
      </div>
    </section>

    <section class="mkt-sec">
      <div class="mkt-sech">
        <h2><span class="mkt-no">②</span>2주 체크리스트</h2>
        <span class="mkt-count" id="mkt-count">0 / ${ALL_CHECKS}</span>
      </div>
      <div class="mkt-countbar" id="mkt-countbar"><i style="width:0"></i></div>
      <p class="mkt-lead">기획안 6절 일정을 1주차·2주차 각 4항목으로 묶었습니다. 끝난 항목을 눌러 표시하세요.</p>
      <div class="mkt-weeks">
        ${WEEKS.map((w) => weekHtml(w, checks)).join('')}
      </div>
      <p class="mkt-note"><b>저장 범위</b> — 체크는 이 브라우저(localStorage <code>bidt:marketing:checks</code>)에만 남습니다.
        다른 기기·휴대폰과 맞추려면 체크 상태를 Firestore에 넣어야 하고, 그러면 <b>보안 규칙 재게시 승인</b>이 따로 필요합니다.
        이번 화면에는 서버 저장을 넣지 않았습니다.</p>
    </section>

    <section class="mkt-sec">
      <h2><span class="mkt-no">③</span>예산과 법 규칙</h2>
      <p class="mkt-lead">동의 없는 대량 접촉은 이메일·문자·카톡·<b>팩스</b> 모두 막혀 있습니다. 남은 대량 채널은 우편과 검색·진단(인바운드) 둘뿐입니다.</p>
      <ul class="mkt-law">
        ${LAW.map((r) => `<li>
          <div class="mkt-law-h"><b>${esc(r.t)}</b><span class="mkt-verdict ${esc(r.v)}">${esc(r.vt)}</span></div>
          <p>${esc(r.d)}</p>
        </li>`).join('')}
      </ul>
      <div class="mkt-call">
        <b>팩스가 금지인 이유</b> — 정보통신망법 제2조 제1항 13호의 <b>‘전자적 전송매체’에 팩스가 포함</b>되고,
        KISA 불법스팸 방지 안내서와 통신사 스팸정책이 같은 해석을 씁니다. 동의 없는 광고성 정보 전송은 제50조①·제50조의8로 금지되며,
        위반 시 과태료 750·1,500·3,000만 원(시행령 별표9), <b>2026-10-02부터는 관련 매출 6% 이하 과징금</b>(제50조의9, 산정 곤란 시 20억 원 이하)입니다.
        ‘팩스는 적용 제외’라는 실무 주장도 있으나 근거가 약해 <b>보내기 전 방송미디어통신위원회 서면질의</b>가 필요합니다.
      </div>
      <p class="mkt-note mkt-internal"><b>내부용</b> — 이 표와 메모는 관리자 화면 안에만 둡니다. 공개 페이지(about·가이드·업체 페이지)에는 넣지 않습니다.
        오탐을 부르는 문장이라 고객이 보는 곳에는 쓰지 않습니다.</p>

      <h3 class="mkt-h3">예산</h3>
      <ul class="mkt-budget">
        ${BUDGET.map((b) => `<li>
          <div class="mkt-bd-h"><b>${esc(b.t)}</b><span class="mkt-bd-a">${esc(b.a)}</span></div>
          <div class="mkt-bd-d"><span class="mkt-bd-n">${esc(b.n)}</span>${esc(b.d)}</div>
        </li>`).join('')}
      </ul>
    </section>

    <section class="mkt-sec">
      <h2><span class="mkt-no">④</span>바로 다음 수 5개</h2>
      <ol class="mkt-next">
        ${NEXT.map((t) => `<li>${esc(t)}</li>`).join('')}
      </ol>
    </section>

    <section class="mkt-sec">
      <h2><span class="mkt-no">⑤</span>타겟 명단 — 건수와 분포만</h2>
      <p class="mkt-lead">전화번호·대표자명 같은 개인정보는 공개 저장소에 그대로 노출되므로 <b>이 화면에도 넣지 않았습니다.</b></p>
      <div class="mkt-targets">
        <div class="mkt-tcard">
          <div class="mkt-tcard-h"><b>A · 전북 중간처리 81곳</b><span class="mkt-tbadge">40분 거리 50곳</span></div>
          <div class="mkt-chips">
            ${REGIONS.map((r) => `<span class="mkt-chip${r.near ? ' near' : ''}">${esc(r.n)} <b>${r.c}</b></span>`).join('')}
          </div>
          <p class="mkt-tnote">연락 수단은 전화 79 · 팩스 69 · 이메일 1곳뿐 → 메일 채널이 원천적으로 없어 얼굴·소개·우편·명함으로 갑니다.
            초록으로 표시한 군산·익산·김제·전주 50곳이 차로 40분 거리입니다.</p>
        </div>
        <div class="mkt-tcard">
          <div class="mkt-tcard-h"><b>B · 최근 12개월 투찰 5건 이상 · 낙찰 0건</b><span class="mkt-tbadge">구매 의사가 증명된 곳</span></div>
          <dl class="mkt-dl">
            ${TARGET_B.map((x) => `<div><dt>${esc(x.k)}</dt><dd>${esc(x.v)}</dd></div>`).join('')}
          </dl>
          <p class="mkt-tnote">넓게는 최근 12개월 투찰 7,002곳. 이 1,219곳에는 광고가 아니라 계산 결과(사정률 진단서)를 보여 줍니다.</p>
        </div>
      </div>
      <p class="mkt-note"><b>명단 원본</b> — <code>target-a-jeonbuk-81.csv</code>(81곳)·<code>target-b-1219.csv</code>(1,219곳)는
        전화·팩스·대표자명이 들어 있어 공개 저장소에 올릴 수 없습니다. 비공개 DB(관리자 전용 문서)로 따로 올리는 것이 <b>별도 승인 사항</b>입니다.</p>
    </section>

    <section class="mkt-sec">
      <h2><span class="mkt-no">⑥</span>별도 승인이 필요한 것</h2>
      <ul class="mkt-approve">
        <li><b>체크 상태·진행 수의 서버 저장</b> — Firestore에 넣으려면 보안 규칙 재게시가 필요합니다. 지금은 브라우저 저장만.</li>
        <li><b>타겟 명부 원본 업로드</b> — 개인정보(전화·대표자명) 포함. 비공개 DB로 올리는 안은 승인 뒤에 진행합니다.</li>
        <li><b>우편 초청 50부 발송(23,500원)</b> — 문안·라벨만 준비해 두고, 발송은 대표 승인 뒤에 합니다.</li>
        <li><b>이 화면의 라이브 배포</b> — 시안 확인·승인 뒤에 git push·배포합니다.</li>
      </ul>
    </section>

    <p class="mkt-foot">자료 출처 · work-marketing/plan-2026-12.md (2026-12-15) · 숫자는 2026-12-13 국세청 상태조회, 2026-12-14 랭키닷컴, 개찰 61,601건 기준</p>`;

  /* ---- 목표 진행 수 ---- */
  const paintGoals = () => {
    GOALS.forEach((g) => {
      const v = typeof counts[g.k] === 'number' ? counts[g.k] : 0;
      const vEl = host.querySelector(`[data-v="${g.k}"]`);
      const bar = host.querySelector(`[data-bar="${g.k}"]`);
      if (vEl) vEl.textContent = String(v);
      if (bar) bar.style.width = Math.max(0, Math.min(100, Math.round((v / g.target) * 100))) + '%';
    });
  };
  host.querySelectorAll('[data-step]').forEach((b) => {
    b.addEventListener('click', () => {
      const k = b.dataset.k;
      const g = GOALS.find((x) => x.k === k);
      if (!g) return;
      const cur = typeof counts[k] === 'number' ? counts[k] : 0;
      counts[k] = Math.max(0, Math.min(g.target * 3, cur + Number(b.dataset.step)));
      writeJson(LS_COUNTS, counts);
      paintGoals();
    });
  });
  const reset = host.querySelector('#mkt-reset');
  if (reset) reset.addEventListener('click', () => {
    GOALS.forEach((g) => { counts[g.k] = 0; });
    writeJson(LS_COUNTS, counts);
    paintGoals();
  });

  /* ---- 체크리스트 ---- */
  const countEl = host.querySelector('#mkt-count');
  const paintCount = () => {
    if (!countEl) return;
    const n = totalChecks(checks);
    countEl.textContent = `${n} / ${ALL_CHECKS}`;
    countEl.classList.toggle('done', n === ALL_CHECKS);
    const bar = host.querySelector('#mkt-countbar i');
    if (bar) bar.style.width = Math.round((n / ALL_CHECKS) * 100) + '%';
  };
  host.querySelectorAll('[data-ck]').forEach((cb) => {
    cb.addEventListener('change', () => {
      checks[cb.dataset.ck] = cb.checked;
      if (!cb.checked) delete checks[cb.dataset.ck];
      writeJson(LS_CHECKS, checks);
      paintCount();
    });
  });
  paintCount();
  paintGoals();
}
