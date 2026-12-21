/* 공통 헤더 — 홈페이지 뼈대(로고 + GNB 4개 + 서브메뉴)를 모든 페이지에 같은 모양으로 붙인다.
   페이지마다 제각각이던 topbar/topnav/top-nav/nav 를 이 하나로 바꾼다.
   기존 페이지의 연결 상태(.conn)·로그인(.authchip)·관리자 링크(#admin-link)는 그대로 옮겨 쓴다. */
(function () {
  var s = document.currentScript;
  var src = (s && s.getAttribute('src')) || 'js/bt-header.js';
  var ROOT = src.replace(/js\/bt-header\.js.*$/, '');

  var MENU = [
    { k: '낙찰판', href: 'board.html', subs: [
      { t: '전국 폐기물 용역 낙찰판', h: 'board.html' },
      { t: '업체별 낙찰 이력', h: 'company/' },
      { t: '폐기물 입찰 6분류', h: 'waste.html' }
    ]},
    { k: '투찰 분석', href: 'agency.html', subs: [
      { t: '발주처별 투찰 편차', h: 'agency.html' },
      { t: '발주처별 예가범위', h: 'yeoga.html' },
      { t: '투찰가 계산기', h: 'calc.html' }
    ]},
    { k: '무료 진단', href: 'diagnose.html', subs: [
      { t: '우리 회사 낙찰 분석', h: 'diagnose.html' },
      { t: '내공고', h: 'my.html' }
    ]},
    { k: '가이드', href: 'guide/', subs: [
      { t: '처음 확인할 5가지', h: 'guide/waste-bid-checklist/' },
      { t: '적격심사 통과점수', h: 'guide/suitability-score-tips/' },
      { t: '기초금액·사정률', h: 'guide/base-price-sajeong/' },
      { t: '가이드 전체', h: 'guide/' }
    ]}
  ];

  var here = location.pathname.replace(/\/index\.html$/, '/').replace(/^.*\/bid-terminal\//, '');
  if (here === '' || here === 'index.html') here = 'board.html';
  function isOn(h) {
    if (h === 'company/') return here.indexOf('company/') === 0;
    if (h === 'guide/') return here.indexOf('guide/') === 0;
    return here === h;
  }
  function abs(h) { return ROOT + h; }

  // 이미 있으면 두 번 넣지 않는다
  if (document.getElementById('hd') && document.getElementById('hd').classList.contains('bt-hd')) return;

  var old = document.querySelector('.topbar') || null;
  var conn = document.querySelector('.conn');
  var chip = document.querySelector('.authchip') || document.getElementById('authchip');
  var adminLink = document.getElementById('admin-link');
  var adminWasHidden = adminLink ? adminLink.hidden : true;

  var hd = document.createElement('header');
  hd.id = 'hd';
  hd.className = 'bt-hd';

  var gnb = MENU.map(function (m) {
    var on = isOn(m.href) || m.subs.some(function (x) { return isOn(x.h); });
    return '<li><a href="' + abs(m.href) + '"' + (on ? ' class="on"' : '') + '>' + m.k + '</a>' +
      '<div class="sub">' + m.subs.map(function (x) {
        return '<a href="' + abs(x.h) + '">' + x.t + '</a>';
      }).join('') + '</div></li>';
  }).join('');

  var mnav = MENU.map(function (m) {
    var on = isOn(m.href) || m.subs.some(function (x) { return isOn(x.h); });
    return '<span class="g">' + m.k + '</span>' + m.subs.map(function (x) {
      return '<a href="' + abs(x.h) + '"' + (isOn(x.h) ? ' class="on"' : '') + '>' + x.t + '</a>';
    }).join('');
  }).join('');

  hd.innerHTML =
    '<div class="in">' +
      '<a class="logo" href="' + abs('') + '">' +
        '<img src="' + abs('assets/logo-dark.svg?v=3') + '" alt="">' +
        '<span><b>입찰 터미널</b><small>Bid Terminal</small></span>' +
      '</a>' +
      '<ul class="gnb">' + gnb + '<li id="hd-admin-slot" hidden>' + (adminLink ? adminLink.outerHTML : '') + '</li></ul>' +
      '<div class="hd-util"></div>' +
      '<button class="bt-burger" type="button" aria-label="메뉴"><svg viewBox="0 0 24 24"><path d="M3 6h18M3 12h18M3 18h18"/></svg></button>' +
      '<div class="bt-mnav">' + mnav + '</div>' +
    '</div>';

  document.body.insertBefore(hd, document.body.firstChild);

  // 기존 헤더의 기능 요소를 새 헤더로 옮긴다
  var util = hd.querySelector('.hd-util');
  if (conn) util.appendChild(conn);
  if (chip) util.appendChild(chip);

  // 관리자 링크 상태 반영
  var slot = hd.querySelector('#hd-admin-slot');
  var newAdmin = document.getElementById('admin-link');
  if (newAdmin && !adminWasHidden) slot.hidden = false;
  if (slot && window.MutationObserver) {
    new MutationObserver(function () {
      slot.hidden = !!(newAdmin && newAdmin.hidden);
    }).observe(newAdmin || slot, { attributes: true, attributeFilter: ['hidden'] });
  }

  // 옛 헤더·옛 메뉴 제거 (hero 헤더나 본문 내 .top/.bar는 건드리지 않음)
  if (old) old.remove();
  ['body > .top', 'body > .bar', '.top-nav', '.wrap > .nav', 'nav.nav'].forEach(function (sel) {
    document.querySelectorAll(sel).forEach(function (n) { if (!n.closest('#hd')) n.remove(); });
  });

  // 모바일 메뉴 토글
  var burger = hd.querySelector('.bt-burger');
  burger.addEventListener('click', function () { hd.classList.toggle('open'); });
  hd.querySelectorAll('.bt-mnav a').forEach(function (a) {
    a.addEventListener('click', function () { hd.classList.remove('open'); });
  });
})();
