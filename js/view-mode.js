/* ============================================================
   PC판 / 모바일판 보기 전환 (휴대폰에서만 버튼이 뜹니다)
   --------------------------------------------------------------
   · 휴대폰에서 'PC 버전'을 고르면 viewport 를 width=1280 으로 바꿔
     데스크톱 레이아웃을 보여 줍니다. viewport 는 각 페이지 head 의 짧은 인라인 스크립트가
     페이지가 그려지기 전에 정합니다 — 화면 폭에 맞춘 배율(initial-scale)까지 함께 넣어
     1280px 판이 화면 밖으로 잘려 나가지 않게 합니다.
     (이 파일에서 나중에 meta 를 고치면 배율이 무시되어 다시 잘리기 때문에 여기서는 건드리지 않습니다.)
   · 버튼은 화면 왼쪽 아래에 붙습니다. 1280px 판에서는 브라우저가 배율을 무시하는 경우가 있어
     가운데에 두면 버튼이 화면 밖으로 밀려 나가 되돌아올 수 없었습니다(2026-12-14).
   · 모바일판에서는 페이지 맨 위에서만 보이고, 스크롤하면 사라져 본문을 가리지 않습니다.
     (가운데 떠 있던 버튼을 스크롤 중에 잘못 눌러 PC판으로 바뀌는 일을 막습니다.)
   · 선택은 localStorage 에 남습니다. 키를 바꾸면 이전에 남은 선택은 버려집니다.
   ============================================================ */
(function () {
  var KEY = "bt.view.v2";
  var isPhone = function () {
    return Math.min(screen.width, screen.height) <= 900 ||
      (navigator.maxTouchPoints > 1 && Math.min(innerWidth, innerHeight) <= 900);
  };
  if (!isPhone()) return;

  var mode = "mobile";
  try { mode = localStorage.getItem(KEY) === "pc" ? "pc" : "mobile"; } catch (e) { /* 저장소 차단 */ }

  /* viewport(1280+배율)는 페이지 head 의 인라인 스크립트가 그리기 전에 정한다.
     여기서 다시 meta 를 쓰면 브라우저가 배율을 버리고 100%로 그려 잘리는 원인이 된다. */

  var css = document.createElement("style");
  css.textContent =
    ".bt-view{position:fixed;left:12px;bottom:14px;z-index:2147483000;" +
    "display:inline-flex;align-items:center;gap:6px;padding:8px 12px;border-radius:999px;" +
    "background:rgba(10,22,32,.9);border:1px solid rgba(46,230,197,.45);color:#8ff5e2;" +
    "font:800 11.5px/1 Pretendard,system-ui,-apple-system,sans-serif;text-decoration:none;" +
    "box-shadow:0 6px 18px rgba(0,0,0,.28);-webkit-tap-highlight-color:transparent;" +
    "transition:opacity .18s}" +
    ".bt-view:active{background:rgba(46,230,197,.22)}" +
    ".bt-view i{font-style:normal;font-size:11px;opacity:.75}" +
    ".bt-view.off{opacity:0;pointer-events:none}";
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

  /* 모바일판에서는 맨 위에서만 — 스크롤 중에 본문을 덮지 않게 */
  if (mode !== "pc") {
    var sync = function () { btn.classList.toggle("off", (window.scrollY || 0) > 80); };
    window.addEventListener("scroll", sync, { passive: true });
    sync();
  }
})();
