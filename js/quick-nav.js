/* ============================================================
   페이지 바로가기 — 오른쪽 아래 동그란 버튼 (모든 공개 페이지)
   --------------------------------------------------------------
   · 누르면 위로 작은 메뉴가 펼쳐집니다. 현재 페이지는 강조 + 비활성.
   · 바깥을 누르거나 ESC 로 닫힙니다. 스크롤해도 같은 자리.
   · view-mode.js(하단 가운데 PC/모바일 토글)와 겹치지 않게 오른쪽 아래에 붙습니다.
   · 스타일은 이 파일이 <style> 로 넣습니다 — 페이지 HTML은 스크립트 한 줄만.
   ============================================================ */
(function () {
  if (document.getElementById("bt-qnav")) return;   /* 두 번 불러도 하나만 */

  /* 이 스크립트가 놓인 js/ 의 한 단계 위 = 사이트 루트. 어느 폴더에서 불러도 링크가 맞는다. */
  var BASE = (function () {
    var s = document.currentScript || document.querySelector('script[src*="quick-nav.js"]');
    return s ? s.src.replace(/js\/quick-nav\.js.*$/, "") : "./";
  })();
  var ROOTPATH = (function () { try { return new URL(BASE).pathname; } catch (e) { return "/"; } })();
  var REL = location.pathname.indexOf(ROOTPATH) === 0
    ? location.pathname.slice(ROOTPATH.length) : location.pathname.replace(/^\/+/, "");

  var ICON = {
    home: '<path d="M3.5 11 12 4l8.5 7"/><path d="M6 9.6V20h12V9.6"/>',
    chart: '<path d="M4 20V10"/><path d="M10 20V4"/><path d="M16 20v-7"/><path d="M3 20h18"/>',
    analysis: '<path d="M4 19h16"/><path d="M4 19V5"/><path d="M7 15l4-5 3 3 5-7"/>',
    doc: '<rect x="5" y="3.5" width="14" height="17" rx="2.2"/><path d="M9 8h6M9 12h6M9 16h4"/>',
    building: '<path d="M4 20h16"/><path d="M6 20V5.5h8V20"/><path d="M14 9h4v11"/><path d="M9 9h2M9 13h2M9 17h2"/>',
    target: '<circle cx="12" cy="12" r="8"/><circle cx="12" cy="12" r="3.4"/><path d="M12 2v3M12 19v3M2 12h3M19 12h3"/>'
  };
  function svg(name) {
    return '<svg viewBox="0 0 24 24" aria-hidden="true" fill="none" stroke="currentColor"' +
      ' stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round">' + (ICON[name] || "") + "</svg>";
  }

  var ITEMS = [
    { path: "about.html", label: "홈", icon: "home" },
    { path: "index.html", label: "낙찰판", icon: "chart", also: [""] },
    { path: "diagnose.html", label: "무료 진단", icon: "target" },
    { path: "analysis.html", label: "사정률 분석", icon: "analysis" },
    { path: "my.html", label: "내공고", icon: "doc" },
    { path: "company/", label: "업체 이력", icon: "building", also: ["company/index.html"] }
  ];
  var SUB = [
    { path: "guide/", label: "가이드" },
    { path: "waste.html", label: "폐기물" },
    { path: "yeoga.html", label: "예가범위" },
    { path: "agency.html", label: "발주처별 편차" },
    { path: "admin.html", label: "관리자" }
  ];
  function isHere(it) {
    if (REL === it.path) return true;
    if (it.path.slice(-1) === "/" && REL.indexOf(it.path) === 0) return true;
    return !!(it.also && it.also.indexOf(REL) !== -1);
  }

  var css = document.createElement("style");
  css.textContent =
    ".bt-qnav{position:fixed;right:16px;bottom:16px;z-index:2147483000;display:flex;" +
    "flex-direction:column;align-items:flex-end;gap:10px;" +
    "font-family:Pretendard,system-ui,-apple-system,sans-serif;-webkit-tap-highlight-color:transparent}" +
    ".bt-qnav-btn{width:50px;height:50px;padding:0;border-radius:50%;cursor:pointer;" +
    "border:1px solid rgba(46,230,197,.5);background:linear-gradient(160deg,#0e2431,#08131b);" +
    "color:#8ff5e2;display:grid;place-items:center;box-shadow:0 8px 22px rgba(0,0,0,.34)}" +
    ".bt-qnav-btn:hover,.bt-qnav-btn:focus-visible{border-color:#2ee6c5;color:#dffff8;outline:none}" +
    ".bt-qnav-btn svg{width:22px;height:22px}" +
    ".bt-qnav-card{width:252px;max-width:calc(100vw - 32px);padding:8px;border-radius:16px;" +
    "background:rgba(8,19,27,.96);border:1px solid rgba(46,230,197,.34);" +
    "box-shadow:0 18px 44px rgba(0,0,0,.46);-webkit-backdrop-filter:blur(10px);backdrop-filter:blur(10px);" +
    "display:grid;gap:2px}" +
    ".bt-qnav-card[hidden]{display:none}" +
    ".bt-qnav-h{font-size:10px;font-weight:800;letter-spacing:.14em;color:#7f9aa8;padding:6px 10px 4px}" +
    ".bt-qnav-item{display:flex;align-items:center;gap:9px;min-height:38px;padding:0 10px;" +
    "border-radius:10px;color:#dfeeea;font-size:13px;font-weight:700;text-decoration:none}" +
    ".bt-qnav-item:hover{background:rgba(46,230,197,.12);color:#fff;text-decoration:none}" +
    ".bt-qnav-item svg{width:16px;height:16px;flex:0 0 auto;opacity:.9}" +
    ".bt-qnav-item[aria-current=\"page\"]{color:#2ee6c5;background:rgba(46,230,197,.1);" +
    "cursor:default;pointer-events:none;opacity:.9}" +
    ".bt-qnav-sub{display:flex;flex-wrap:wrap;gap:6px;padding:7px 4px 2px;margin-top:4px;" +
    "border-top:1px solid rgba(255,255,255,.09)}" +
    ".bt-qnav-sub a{flex:1 1 calc(50% - 3px);min-width:0;text-align:center;min-height:30px;line-height:30px;border-radius:8px;" +
    "font-size:11.5px;font-weight:700;color:#a9c3bd;text-decoration:none;background:rgba(255,255,255,.05);" +
    "white-space:nowrap;overflow:hidden;text-overflow:ellipsis;padding:0 6px}" +
    ".bt-qnav-sub a:hover{background:rgba(46,230,197,.14);color:#dffff8}" +
    "@media print{.bt-qnav{display:none !important}}" +
    "@media (prefers-reduced-motion:no-preference){.bt-qnav-card{animation:bt-qn-in .16s ease-out}}" +
    "@keyframes bt-qn-in{from{opacity:0;transform:translateY(6px)}to{opacity:1;transform:none}}";
  document.head.appendChild(css);

  var wrap = document.createElement("div");
  wrap.className = "bt-qnav";
  wrap.id = "bt-qnav";

  var itemsHTML = ITEMS.map(function (it) {
    var cur = isHere(it);
    return '<a class="bt-qnav-item" href="' + BASE + it.path + '"' +
      (cur ? ' aria-current="page" tabindex="-1"' : "") + ">" +
      svg(it.icon) + "<span>" + it.label + "</span></a>";
  }).join("");

  var subHTML = SUB.map(function (it) {
    var cur = isHere(it);
    return '<a href="' + BASE + it.path + '"' + (cur ? ' aria-current="page" tabindex="-1"' : "") + ">" +
      it.label + "</a>";
  }).join("");

  wrap.innerHTML =
    '<nav class="bt-qnav-card" id="bt-qnav-card" aria-label="페이지 바로가기" hidden>' +
      '<span class="bt-qnav-h">페이지 바로가기</span>' +
      itemsHTML +
      '<div class="bt-qnav-sub">' + subHTML + "</div>" +
    "</nav>" +
    '<button type="button" class="bt-qnav-btn" id="bt-qnav-btn" aria-label="페이지 바로가기"' +
    ' aria-expanded="false" aria-controls="bt-qnav-card">' +
      '<svg viewBox="0 0 24 24" aria-hidden="true" fill="none" stroke="currentColor"' +
      ' stroke-width="2" stroke-linecap="round" stroke-linejoin="round">' +
      '<path d="M4 7h16M4 12h16M4 17h16"/></svg>' +
    "</button>";

  var card = wrap.querySelector("#bt-qnav-card");
  var btn = wrap.querySelector("#bt-qnav-btn");

  function setOpen(on) {
    card.hidden = !on;
    btn.setAttribute("aria-expanded", on ? "true" : "false");
  }
  btn.addEventListener("click", function () { setOpen(card.hidden); });
  document.addEventListener("click", function (e) {
    if (!card.hidden && !wrap.contains(e.target)) setOpen(false);
  });
  document.addEventListener("keydown", function (e) {
    if (e.key === "Escape" && !card.hidden) { setOpen(false); btn.focus(); }
  });

  function put() { if (!wrap.isConnected) document.body.appendChild(wrap); }
  if (document.body) put(); else document.addEventListener("DOMContentLoaded", put);
})();
