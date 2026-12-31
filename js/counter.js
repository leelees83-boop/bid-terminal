/* ============================================================
   입찰터미널 — 자체 방문 카운터 (익명 · 의존성 0)
   ------------------------------------------------------------
   · 공개 페이지 끝에서 <script src="js/counter.js" defer> 로 한 번만 불립니다.
   · Firebase SDK를 불러오지 않고 Firestore REST(commit + transform)에 직접 보냅니다.
     (공개 페이지에 추가되는 무게는 이 파일 하나, 약 6KB)
   · 저장하는 것: 날짜(문서 ID, 한국시간) · 조회수 · 방문자 수 · 페이지별 조회수.
     IP·UA·referrer·쿼리스트링·쿠키는 보내지도 저장하지도 않습니다.
   · 방문자 수(uv)는 브라우저마다 하루 한 번만 셉니다(localStorage bt_vid / bt_vlast).
   · 실패는 조용히 — 오류·타임아웃(2초)이어도 페이지에는 아무 영향이 없습니다.
   · 제외: ?noTrack=1 · localhost/127.0.0.1/file: · 봇 의심 UA · 관리자 화면(admin*.html, customers.html)
     · 자동화 브라우저(navigator.webdriver) · 다른 화면 안에 끼워 연 화면(iframe)
     · 데모·테스트 주소(?demo= ?uid= ?seed= ?embed= ?as=)
     · 관리자로 한 번이라도 로그인한 브라우저(localStorage bt_noTrack=1, 관리자 화면·내공고가 남김)
   ============================================================ */
(function () {
  'use strict';

  if (window.__btCounter) return;
  window.__btCounter = 1;

  /* ---- 설정 (js/firebase-config.js 의 FIREBASE_CONFIG 와 같은 값) ---- */
  var PROJECT = 'bid-terminal-portal';
  var API_KEY = 'AIzaSyBm4ySoOznCpOWpTifoESy9iJi9AhRTErc';
  var ENDPOINT = 'https://firestore.googleapis.com/v1/projects/' + PROJECT +
    '/databases/(default)/documents:commit?key=' + API_KEY;
  var DOC_PATH = 'projects/' + PROJECT + '/databases/(default)/documents/siteStats/';
  var TIMEOUT = 2000;

  /* ---- 세지 않을 상황 ---- */
  try {
    if (location.protocol === 'file:') return;
    if (/(^|[?&])noTrack=1(&|$)/.test(location.search || '')) return;
    var host = (location.hostname || '').toLowerCase();
    if (!host || host === 'localhost' || host === '127.0.0.1' || host === '0.0.0.0' ||
        host === '[::1]' || host === '::1' || /\.local$/.test(host)) return;
    var ua = (navigator.userAgent || '').toLowerCase();
    if (/bot|crawler|spider|headless|slurp|bingpreview|facebookexternalhit/.test(ua)) return;
    /* 관리자 화면은 세지 않습니다 — 관리자 본인 방문이 섞이지 않게 */
    if (/\/(admin[a-z0-9_-]*|customers)\.html?$/i.test(location.pathname || '')) { lsSet('bt_noTrack', '1'); return; }
    /* 사용자 본인·비서(자동 브라우저)·테스트로 연 건 세지 않습니다 */
    if (lsGet('bt_noTrack') === '1') return;
    if (navigator.webdriver) return;
    try { if (window.self !== window.top) return; } catch (e) { return; }
    if (/(^|[?&])(demo|uid|seed|embed|as)=/i.test(location.search || '')) return;

    var page = pageOf(location.pathname || '/');
    if (!page) return;

    var day = todayKST();
    var isNewDay = remember(day);

    var transforms = [
      { fieldPath: 'pv', increment: { integerValue: '1' } },
      { fieldPath: 'pv_pages.' + page, increment: { integerValue: '1' } }
    ];
    if (isNewDay) transforms.push({ fieldPath: 'uv', increment: { integerValue: '1' } });

    var body = JSON.stringify({
      writes: [{
        /* 문서가 없으면 만들고(upsert), 있으면 그대로 두고 transform 만 더합니다.
           update 로 보내는 이유: transform 만 보내는 쓰기는 문서를 새로 만드는지가
           서버 버전에 따라 달라서, `d`(날짜) 한 칸을 updateMask 로 함께 써서
           "없으면 만들기"를 확실히 합니다. */
        update: {
          name: DOC_PATH + day,
          fields: { d: { stringValue: day } }
        },
        updateMask: { fieldPaths: ['d'] },
        updateTransforms: transforms
      }]
    });

    send(body, isNewDay);
  } catch (e) { /* 조용히 */ }

  /* ---------------- 페이지 식별자 ---------------- */
  function pageOf(path) {
    var p = String(path).toLowerCase();
    /* 업체 페이지: /company/ · /company/index.html · /company/<사업자번호>/ (index.html 포함) */
    if (/(^|\/)company(\/[^/]*)?\/?(index\.html)?$/.test(p)) return 'company';
    /* 가이드 페이지: /guide/ · /guide/index.html · /guide/<slug>/ (index.html 포함) */
    if (/(^|\/)guide(\/[^/]*)?\/?(index\.html)?$/.test(p)) return 'guide';
    /* 폴더 주소·index.html 은 메인 홈페이지(2026-12-21부터), 낙찰판은 board.html */
    if (/\/$/.test(p) || /\/index\.html?$/.test(p)) return 'about';
    var m = p.match(/\/([a-z0-9_-]+)\.html?$/);
    var key = m ? m[1] : '';
    switch (key) {
      case 'index':    return 'index';
      case 'board':    return 'index';
      case 'analysis': return 'analysis';
      case 'scope':    return 'scope';
      case 'my':       return 'my';
      case 'about':    return 'about';
      case 'waste':    return 'waste';
      case 'yeoga':    return 'yeoga';
      case 'agency':   return 'agency';
      case 'diagnose': return 'diagnose';
      case 'calc':     return 'calc';
      case 'jeokgyeok':return 'jeokgyeok';
      case 'doc':      return 'doc';
      default:         return null;   /* 모르는 페이지는 보내지 않습니다 */
    }
  }

  /* ---------------- 한국시간 날짜(YYYY-MM-DD) ---------------- */
  function todayKST() {
    try {
      return new Intl.DateTimeFormat('en-CA', {
        timeZone: 'Asia/Seoul', year: 'numeric', month: '2-digit', day: '2-digit'
      }).format(new Date());
    } catch (e) {
      var d = new Date(Date.now() + 9 * 3600 * 1000);
      return d.toISOString().slice(0, 10);
    }
  }

  /* ---------------- localStorage (막혀 있으면 조용히 넘어감) ---------------- */
  function lsGet(k) { try { return window.localStorage.getItem(k); } catch (e) { return null; } }
  function lsSet(k, v) { try { window.localStorage.setItem(k, v); } catch (e) { /* 조용히 */ } }

  function rand16() {
    var s = '';
    try {
      var a = new Uint8Array(8);
      (window.crypto || window.msCrypto).getRandomValues(a);
      for (var i = 0; i < a.length; i++) s += ('0' + a[i].toString(16)).slice(-2);
    } catch (e) {
      while (s.length < 16) s += Math.random().toString(16).slice(2, 4);
      s = s.slice(0, 16);
    }
    return s;
  }

  /* 오늘 처음 방문이면 true(방문자 +1 대상). 방문자 ID는 만들어 두기만 합니다. */
  function remember(day) {
    var vid = lsGet('bt_vid');
    if (!/^[0-9a-f]{8,32}$/.test(vid || '')) {
      vid = rand16();
      lsSet('bt_vid', vid);
    }
    return lsGet('bt_vlast') !== day;
  }
  function markDay(day) { lsSet('bt_vlast', day); }

  /* ---------------- 전송 ---------------- */
  function send(body, isNewDay) {
    var day = todayKST();
    var done = function () { if (isNewDay) markDay(day); };

    if (typeof window.fetch === 'function') {
      var opt = {
        method: 'POST',
        /* text/plain = CORS 단순 요청(프리플라이트 없음). Firestore는 본문을 JSON으로 읽습니다. */
        headers: { 'Content-Type': 'text/plain' },
        body: body,
        keepalive: true,
        cache: 'no-store',
        credentials: 'omit',
        mode: 'cors'
      };
      var timer = null;
      try {
        var ctrl = new AbortController();
        opt.signal = ctrl.signal;
        timer = setTimeout(function () { try { ctrl.abort(); } catch (e) {} }, TIMEOUT);
      } catch (e) { /* AbortController 없으면 그냥 보냅니다 */ }

      window.fetch(ENDPOINT, opt).then(function (res) {
        if (timer) clearTimeout(timer);
        /* 규칙이 아직 없으면 403 — 그때도 방문자 수는 다시 세지 않도록 날짜를 남깁니다 */
        done();
        if (!res || !res.ok) { /* 조용히 */ }
      })['catch'](function () {
        if (timer) clearTimeout(timer);
        /* 네트워크 실패는 다음 방문에서 다시 시도할 수 있게 날짜를 남기지 않습니다 */
      });
      return;
    }

    /* fetch 가 없는 아주 오래된 브라우저: 결과를 알 수 없지만 보내기만 합니다 */
    try {
      if (navigator.sendBeacon) {
        var ok = navigator.sendBeacon(ENDPOINT, new Blob([body], { type: 'text/plain' }));
        if (ok) done();
      }
    } catch (e) { /* 조용히 */ }
  }
})();
