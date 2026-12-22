/* ============================================================
   관리자 전용 분석 자료 (2026-12-21 · Firebase 판)
   ------------------------------------------------------------
   · 분석판 자료는 공개 저장소에 두지 않고 Firebase(Firestore) adminVault 에 둡니다.
     firestore.rules 가 관리자 계정만 읽기·쓰기를 허용합니다.
   · 이 파일은 페이지가 data/analysis-summary.json 같은 주소를 부르면
     관리자 로그인이 확인될 때까지 기다렸다가 Firebase 에서 읽어 돌려줍니다.
   · 로그인 확인과 Firebase 읽기는 js/vault-gate.js 가 합니다.
   ============================================================ */
(function () {
  'use strict';
  /* 분석판 자료(관리자 전용 adminVault) + 비공개 입찰 자료(privateData: 관리자·승인 고객) */
  var RX = /\/data\/(analysis-summary|analysis-sajeong|bid-index|agency-class|companies|rate-dist|company-index|company-awards|awards|bar-companies|gap-companies|bid-info|open-notices|yeoga|seed)\.json$|\/data\/detail\/(\d{4}-\d{2})\.json$|\/data\/national\/bids\.json$/;
  var origFetch = window.fetch.bind(window);
  var loader = null, admin = false, /* admin = 이 화면을 열 자격(관리자 또는 승인 고객) */ failFast = false, resolveReady, listeners = [], note = '';
  var ready = new Promise(function (r) { resolveReady = r; });
  function state() { return { admin: admin, loader: !!loader, ready: !!(loader && admin), note: note }; }
  function emit() {
    var st = state();
    listeners.forEach(function (f) { try { f(st); } catch (e) {} });
    if (loader && admin) resolveReady(loader);
  }
  window.fetch = function (input, init) {
    var url = typeof input === 'string' ? input : (input && input.url) || String(input || '');
    var p; try { p = new URL(url, location.href).pathname; } catch (e) { p = url; }
    var m = p.match(RX);
    if (!m) return origFetch(input, init);
    var name = m[1] || (m[2] ? ('detail-' + m[2]) : 'national-bids');
    var wait = failFast
      ? Promise.race([ready, new Promise(function (r) { setTimeout(function () { r(null); }, 9000); })])
      : ready;
    return wait.then(async function (load) {
      if (!load) { note = 'locked'; emit(); return origFetch(input, init).then(function (r) { return r.ok ? r : new Response('', { status: 403, statusText: 'locked' }); }); }
      try {
        var txt = await load(name);
        /* Firebase 에 아직 없으면(옮기기 전) 원래 주소로 — 공개 파일을 지운 뒤에는 404 */
        if (txt == null) return origFetch(input, init);
        return new Response(txt, { status: 200, headers: { 'content-type': 'application/json' } });
      } catch (e) {
        note = (e && e.code) || 'read_failed'; emit();
        return new Response('', { status: 403, statusText: note });
      }
    });
  };
  window.BTVault = {
    RX: RX,
    state: state,
    onChange: function (f) { listeners.push(f); f(state()); },
    setAdmin: function (ok) { admin = !!ok; emit(); },
    setLoader: function (fn) { loader = fn; emit(); },
    setNote: function (s) { note = s || ''; emit(); },
    setFailFast: function (on) { failFast = !!on; },
    deny: function () { resolveReady(null); },
  };
})();
