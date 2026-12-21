/* ============================================================
   관리자 전용 자료 잠금 (분석판 데이터)
   ------------------------------------------------------------
   · 분석판 자료는 공개 주소에 평문으로 두지 않고 data/vault/*.bin 으로 잠가 둡니다
     (gzip + AES-256-GCM). 열쇠 없이는 아무도 읽을 수 없습니다.
   · 이 파일은 페이지가 data/analysis-summary.json 같은 주소를 부르면
     관리자 로그인 + 열쇠 확인이 끝날 때까지 기다렸다가, 잠긴 파일을 풀어 돌려줍니다.
   · 열쇠는 관리자 기기의 브라우저(localStorage)에만 보관합니다. 저장소에는 없습니다.
   · 로그인 확인은 js/vault-gate.js 가 합니다.
   ============================================================ */
(function () {
  'use strict';
  var LS = 'bt.vault.k1';
  var RX = /\/data\/(analysis-summary|analysis-sajeong|bid-index|agency-class|companies)\.json$|\/data\/detail\/(\d{4}-\d{2})\.json$/;
  var origFetch = window.fetch.bind(window);
  var key = null, admin = false, failFast = false, resolveReady, listeners = [];
  var ready = new Promise(function (r) { resolveReady = r; });

  function vaultUrl(name) { return new URL('data/vault/' + name + '.bin', location.href).href; }
  function parse(txt) {
    var m = String(txt || '').trim().match(/^BTVAULT1:([A-Za-z0-9+/=]{40,})$/);
    if (!m) throw new Error('bad_key_format');
    var raw = Uint8Array.from(atob(m[1]), function (c) { return c.charCodeAt(0); });
    if (raw.length !== 32) throw new Error('bad_key_length');
    return crypto.subtle.importKey('raw', raw, 'AES-GCM', false, ['decrypt']);
  }
  async function open(k, buf) {
    var u = new Uint8Array(buf);
    var pt = await crypto.subtle.decrypt({ name: 'AES-GCM', iv: u.slice(0, 12) }, k, u.slice(12));
    var ds = new Blob([pt]).stream().pipeThrough(new DecompressionStream('gzip'));
    return await new Response(ds).text();
  }
  async function check(k) {
    var r = await origFetch(vaultUrl('check'), { cache: 'no-cache' });
    if (!r.ok) throw new Error('check_missing');
    return (await open(k, await r.arrayBuffer())) === 'bt-vault-ok';
  }
  function emit() {
    var st = state();
    listeners.forEach(function (f) { try { f(st); } catch (e) {} });
    if (key && admin) resolveReady(key);
  }
  function state() { return { admin: admin, key: !!key, ready: !!(key && admin) }; }

  window.fetch = function (input, init) {
    var url = typeof input === 'string' ? input : (input && input.url) || String(input || '');
    var p; try { p = new URL(url, location.href).pathname; } catch (e) { p = url; }
    var m = p.match(RX);
    if (!m) return origFetch(input, init);
    var name = m[1] || ('detail-' + m[2]);
    if (failFast && !(key && admin)) return Promise.resolve(new Response('', { status: 403, statusText: 'locked' }));
    return ready.then(async function (k) {
      var r = await origFetch(vaultUrl(name), { cache: 'no-cache' });
      if (!r.ok) return new Response('', { status: r.status });
      var txt = await open(k, await r.arrayBuffer());
      return new Response(txt, { status: 200, headers: { 'content-type': 'application/json' } });
    });
  };

  window.BTVault = {
    state: state,
    onChange: function (f) { listeners.push(f); f(state()); },
    setAdmin: function (ok) { admin = !!ok; emit(); },
    setFailFast: function (on) { failFast = !!on; },
    useKeyText: async function (txt) {
      var k = await parse(txt);
      if (!(await check(k))) throw new Error('wrong_key');
      key = k;
      try { localStorage.setItem(LS, String(txt).trim()); } catch (e) {}
      emit();
      return true;
    },
    forget: function () { try { localStorage.removeItem(LS); } catch (e) {} key = null; emit(); },
  };

  /* 이 기기에 저장해 둔 열쇠가 있으면 바로 확인 */
  try {
    var saved = localStorage.getItem(LS);
    if (saved) window.BTVault.useKeyText(saved).catch(function () { try { localStorage.removeItem(LS); } catch (e) {} emit(); });
  } catch (e) {}
})();
