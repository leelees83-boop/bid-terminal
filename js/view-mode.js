/* ============================================================
   PC판 / 모바일판 보기 전환 (휴대폰에서만 버튼이 뜹니다)
   --------------------------------------------------------------
   · 휴대폰에서 'PC 버전'을 고르면 viewport 를 width=1280 으로 바꿔
     브라우저가 데스크톱 레이아웃을 축소해 보여 줍니다.
   · 선택은 localStorage 에 남아 새로고침해도 유지됩니다.
   ============================================================ */
(function () {
  var KEY = "bt.view";
  var isPhone = function () {
    return Math.min(screen.width, screen.height) <= 900 ||
      (navigator.maxTouchPoints > 1 && Math.min(innerWidth, innerHeight) <= 900);
  };
  if (!isPhone()) return;

  var meta = document.querySelector('meta[name="viewport"]');
  var mobileMeta = meta ? meta.getAttribute("content") : "width=device-width, initial-scale=1";
  var mode = "mobile";
  try { mode = localStorage.getItem(KEY) === "pc" ? "pc" : "mobile"; } catch (e) { /* 저장소 차단 */ }

  if (mode === "pc" && meta) meta.setAttribute("content", "width=1280");

  var css = document.createElement("style");
  css.textContent =
    ".bt-view{position:fixed;left:50%;transform:translateX(-50%);bottom:14px;z-index:2147483000;" +
    "display:inline-flex;align-items:center;gap:6px;padding:9px 14px;border-radius:999px;" +
    "background:rgba(10,22,32,.9);border:1px solid rgba(46,230,197,.45);color:#8ff5e2;" +
    "font:800 12px/1 Pretendard,system-ui,-apple-system,sans-serif;text-decoration:none;" +
    "box-shadow:0 6px 18px rgba(0,0,0,.28);-webkit-tap-highlight-color:transparent}" +
    ".bt-view:active{background:rgba(46,230,197,.22)}" +
    ".bt-view i{font-style:normal;font-size:11px;opacity:.75}";
  document.head.appendChild(css);

  var btn = document.createElement("a");
  btn.className = "bt-view";
  btn.href = "#";
  btn.setAttribute("role", "button");
  btn.innerHTML = mode === "pc"
    ? "<i>▤</i> 모바일 버전으로 보기"
    : "<i>▭</i> PC 버전으로 보기";
  btn.addEventListener("click", function (e) {
    e.preventDefault();
    try { localStorage.setItem(KEY, mode === "pc" ? "mobile" : "pc"); } catch (er) { /* noop */ }
    location.reload();
  });

  var put = function () { if (!btn.isConnected) document.body.appendChild(btn); };
  if (document.body) put(); else document.addEventListener("DOMContentLoaded", put);
})();
