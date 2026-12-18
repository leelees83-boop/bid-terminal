/* ============================================================
   무료 진단 — js/diagnose.js
   ─────────────────────────────────────────────────────────────
   · data/diagnose-index.json 만 읽는다(업체 12,020곳 · 참여 109만건 집계본).
     원본 개찰 상세 41MB는 브라우저로 내리지 않는다.
   · 계산은 전부 브라우저 안에서. 입력한 사업자번호는 서버로 보내지 않는다.
   · 숫자는 index 파일에 이미 계산돼 있고, 여기서는 비교·환산만 한다.
     환산(성장 궤적)은 화면에도 "시뮬레이션·가정"을 명시한다.
   ============================================================ */
(function () {
  "use strict";

  var DATA_URL = "data/diagnose-index.json?v=20261215-2";
  var NOTICE_URL = "data/customer-notices.json?v=20261215-1";
  var TEL = "01099470078";
  var MAIL = "leelees83@naver.com";

  var $ = function (s, r) { return (r || document).querySelector(s); };
  var $$ = function (s, r) { return Array.prototype.slice.call((r || document).querySelectorAll(s)); };
  var nf = new Intl.NumberFormat("ko-KR");

  var state = {
    data: null,
    loading: null,
    mode: "biz",
    cur: null,
    notices: null,
    noticeLoading: null
  };

  /* ───────── 숫자·표기 ───────── */
  function fmtInt(v) { return v == null || isNaN(v) ? "—" : nf.format(Math.round(v)); }

  /* 금액은 만원 단위로 들어온다 */
  function eok(man) {
    if (man == null || isNaN(man)) return { n: "—", u: "" };
    var won = man * 10000;
    if (won >= 1e8) return { n: (won / 1e8).toFixed(won >= 1e10 ? 0 : 1), u: "억" };
    if (won >= 1e4) return { n: nf.format(Math.round(won / 1e4)), u: "만" };
    return { n: nf.format(Math.round(won)), u: "" };
  }
  function eokText(man) { var e = eok(man); return e.n + (e.u ? e.u + "원" : "원"); }
  function rangeTxt(b) { return b.hi ? b.lo + "~" + b.hi + "건" : b.lo + "건 이상"; }

  function rankTxt(v) {
    if (v == null) return "—";
    if (v < 1) return "상위 1%";
    if (v >= 99.5) return "최하위권";
    return "상위 " + Math.round(v) + "%";
  }

  function pct1(v) { return v == null || isNaN(v) ? "—" : (Math.round(v * 10) / 10).toFixed(1) + "%"; }
  function pct0(v) { return v == null || isNaN(v) ? "—" : Math.round(v) + "%"; }
  function bizFmt(d) {
    d = (d || "").replace(/[^0-9]/g, "");
    if (d.length !== 10) return d;
    return d.slice(0, 3) + "-" + d.slice(3, 5) + "-" + d.slice(5);
  }
  function esc(s) {
    return String(s == null ? "" : s).replace(/[&<>"']/g, function (c) {
      return { "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c];
    });
  }
  function normName(s) {
    return String(s || "").replace(/\s/g, "")
      .replace(/주식회사|\(주\)|㈜|유한회사|\(유\)|합자회사|\(합\)|\(사\)|사단법인|재단법인/g, "");
  }
  function ddday(s) {
    if (!s) return null;
    var t = new Date(String(s).replace(" ", "T")).getTime();
    if (isNaN(t)) return null;
    return Math.ceil((t - Date.now()) / 86400000);
  }
  function shortDate(s) {
    if (!s) return "—";
    var m = String(s).match(/(\d{4})-(\d{2})-(\d{2})/);
    return m ? m[1] + "." + m[2] + "." + m[3] : s;
  }
  /* 진단 자료의 수록 기간 — 연수로 단정하지 않고 실제 기준일만 보여 준다 */
  function periodTxt() {
    var d = state.data, mt = (d && d.meta) || {};
    var a = mt.dateFrom ? shortDate(mt.dateFrom) : null;
    var b = mt.dateTo ? shortDate(mt.dateTo) : null;
    if (a && b) return a + "~" + b;
    return b || a || "—";
  }

  /* ───────── 데이터 ───────── */
  function load() {
    if (state.data) return Promise.resolve(state.data);
    if (state.loading) return state.loading;
    state.loading = fetch(DATA_URL, { cache: "force-cache" })
      .then(function (r) {
        if (!r.ok) throw new Error("index_" + r.status);
        return r.json();
      })
      .then(function (d) {
        var rows = d.c || [];
        var byBiz = Object.create(null), names = [];
        for (var i = 0; i < rows.length; i++) {
          byBiz[rows[i][0]] = rows[i];
          names.push([rows[i][0], normName(rows[i][1]), rows[i][1], rows[i][4]]);
        }
        d._byBiz = byBiz;
        d._names = names;
        state.data = d;
        return d;
      });
    return state.loading;
  }

  function rowToObj(r) {
    var f = state.data.field, o = {};
    for (var i = 0; i < f.length; i++) o[f[i]] = r[i];
    return o;
  }

  function findByName(q) {
    var n = normName(q || "");
    if (n.length < 2) return [];
    var d = state.data, out = [];
    for (var i = 0; i < d._names.length; i++) {
      var it = d._names[i];
      if (it[1].indexOf(n) !== -1) out.push({ biz: it[0], name: it[2], p: it[3] });
    }
    out.sort(function (a, b) { return b.p - a.p; });
    return out.slice(0, 8);
  }

  /* ───────── 진단 계산 ───────── */
  function diagnose(c) {
    var d = state.data, base = d.base, b = base.buckets[c.bIdx] || base.buckets[0];
    var wrNow = c.p12 ? 100 * c.w12 / c.p12 : c.wr;      // 최근 12개월 참여 대비 낙찰률
    var valid12 = Math.max(0, c.p12 - c.u12);
    var wrValid = valid12 > 0 ? 100 * c.w12 / valid12 : null;
    var avgWin = c.w12 > 0 ? c.amt12 / c.w12 : null;      // 건당 평균 낙찰액(만원)

    /* 단계별 목표 — 모두 "참여 건수·건당 금액 유지" 가정 위의 환산 */
    var wins0 = c.w12;
    var wins2 = c.w12 + c.r212;                            // 2순위 → 1순위 전환
    var cap25 = Math.max(wins2, Math.round(c.p12 * b.wr.p25 / 100));
    var cap10 = Math.max(cap25, Math.round(c.p12 * b.wr.p10 / 100));
    function amountFor(w) { return avgWin != null ? avgWin * w : null; }

    /* 전국 무대 — 같은 규모에서 이미 상위권(성공률·낙찰액 모두 구간 상위 25% 이내)인 업체는
       자기 규모 목표선을 이미 지나쳤으므로, 전국 상위 5%·1%(낙찰액 순위 실측 그룹)와 견준다.
       두 축 모두 '같은 규모 낙찰액 상위 25%'를 조건에 넣는 이유: 참여가 적고 성공률만 높은 소규모
       업체를 전국 상위 5% 평균(113억)과 나란히 세우면 비교가 되지 않는다. */
    var nat = base.nat || null;
    var natTier = null;
    if (nat && nat.p5 && nat.p1 && c.bamtTop != null && c.amtTop != null &&
        c.bamtTop <= 25 && c.amtTop <= 25) {
      var m3amt = avgWin != null ? avgWin * wins2 : null;
      var reach = Math.max(c.amt12 || 0, m3amt || 0);   /* 3개월 뒤 환산까지 반영해 다음 칸을 고른다 */
      var next = reach >= nat.p1.mean ? null : (reach >= nat.p5.mean ? "p1" : "p5");
      natTier = { next: next, p5: nat.p5, p1: nat.p1, pool: nat.pool || base.pool };
    }

    var pts = [];
    pts.push({ key: "now", label: "지금", sub: "12개월", rate: wrNow, wins: wins0, amt: c.amt12 });
    if (natTier) {
      if (natTier.next === "p5") {
        pts.push({ key: "nat5", label: "전국 5%", sub: "상위 " + nf.format(natTier.p5.n) + "곳", rate: natTier.p5.wr, wins: null, amt: natTier.p5.mean, nat: true });
      }
      if (natTier.next === "p5" || natTier.next === "p1") {
        pts.push({ key: "nat1", label: "전국 1%", sub: "상위 " + nf.format(natTier.p1.n) + "곳", rate: natTier.p1.wr, wins: null, amt: natTier.p1.mean, nat: true });
      }
    } else {
      pts.push({ key: "m12", label: "상위 25%", sub: nf.format(b.n) + "곳 평균", rate: b.wr.p25, wins: cap25,
        amt: b.amt12.p25 || amountFor(cap25) });
      pts.push({ key: "top10", label: "상위 10%", sub: "평균", rate: b.wr.p10, wins: cap10,
        amt: b.amt12.p10 || amountFor(cap10) });
    }
    /* 표시용 단조 증가 보정 — 우리 기록에서 환산한 지점에만 적용한다.
       전국 상위 그룹 지점은 실측 평균이라 그대로 둔다(성공률이 낮게 나와도 사실대로). */
    for (var i = 1; i < pts.length; i++) {
      if (pts[i].nat || pts[i - 1].nat) continue;
      if (pts[i].amt != null && pts[i - 1].amt != null && pts[i].amt < pts[i - 1].amt) pts[i].amt = pts[i - 1].amt;
      if (pts[i].rate != null && pts[i - 1].rate != null && pts[i].rate < pts[i - 1].rate) pts[i].rate = pts[i - 1].rate;
    }

    /* 성공률은 같은 규모 상위 25% 안인데 낙찰액이 작은 업체 — 다음 목표는 성공률이 아니라 계약 규모 */
    var rateTop = !natTier && c.bwrTop != null && c.bwrTop <= 25 && c.p12 >= 3;

    return {
      c: c, base: base, b: b, natTier: natTier, rateTop: rateTop,
      wrNow: wrNow, wrValid: wrValid, valid12: valid12, avgWin: avgWin,
      lostValid: Math.max(0, c.p12 - c.w12 - c.u12 - c.r212),
      pts: pts
    };
  }

  /* ───────── 화면 ───────── */
  function show(el, on) { if (el) el.hidden = !on; }
  function showHero(on) { var h = document.getElementById("dg-hero"); if (h) h.hidden = !on; }

  function renderEmpty(title, text) {
    $("#dg-empty-t").textContent = title;
    $("#dg-empty-p").innerHTML = text;
    show($("#dg-body"), false); show($("#dg-loading"), false);
    show($("#dg-pick"), false); show($("#dg-empty"), true);
    $("#dg-result").hidden = false;
    showHero(false);
  }

  function renderRun(c) {
    var d = state.data, base = d.base;
    var info = diagnose(c);
    state.cur = info;

    show($("#dg-empty"), false); show($("#dg-pick"), false);
    show($("#dg-loading"), false); show($("#dg-body"), true);
    $("#dg-result").hidden = false;
    showHero(false);
    $("#dg-date-to").textContent = shortDate(d.meta.dateTo);
    var df = $("#dg-date-from"); if (df) df.textContent = shortDate(d.meta.dateFrom);

    /* 헤더 */
    $("#dg-co-name").textContent = c.name;
    var inds = (c.inds || []).map(function (x) { return d.meta.indList[x[0]]; }).filter(Boolean);
    var metaBits = [
      "사업자등록번호 <b>" + esc(bizFmt(c.biz)) + "</b>",
      c.reg && c.act && c.reg !== c.act ? "등록 <b>" + esc(c.reg) + "</b>" : null,
      c.act ? (c.reg === c.act ? "지역 <b>" : "주 활동 <b>") + esc(c.act) + "</b>"
        : (c.reg ? "지역 <b>" + esc(c.reg) + "</b>" : null),
      inds.length ? "주력 <b>" + esc(inds.join(" · ")) + "</b>" : null,
      c.last ? "최근 참여 <b>" + esc(shortDate(c.last)) + "</b>" : null
    ].filter(Boolean);
    $("#dg-co-meta").innerHTML = metaBits.join(" · ");

    var rankBox = $("#dg-co-rank");
    var rankLines = [
      { k: "성공률", v: c.wr12Top },
      { k: "낙찰액", v: c.amtTop }
    ].filter(function (x) { return x.v != null; }).map(function (x) {
      return "<div><span>" + esc(x.k) + " 기준</span><b>" + rankTxt(x.v) + "</b></div>";
    });
    if (rankLines.length) {
      rankBox.innerHTML = rankLines.join("") +
        "<em>성공률은 같은 규모 " + nf.format(info.b.n || base.pool) + "곳 중 · 낙찰액은 전국 " +
        nf.format((base.nat && base.nat.pool) || base.pool) + "곳 중</em>";
      rankBox.hidden = false;
    } else {
      rankBox.hidden = true;
    }

    var sub1 = $("#dg-sec1-sub");
    if (sub1) {
      sub1.innerHTML = info.natTier
        ? "같은 규모에서는 이미 상위권 — 이제 전국 낙찰액 상위 5%·1%와 나란히 세웠습니다."
        : "같은 규모로 뛰는 업체들과 나란히 세웠습니다.";
    }
    renderKpis(info);
    renderPct(info);
    renderChart1(info);
    renderChart2(info);
    renderLoss(info);
    renderOrgs(info);
    renderSteps(info);
    renderChart3(info);
    renderCta(info);
    renderNotices(info);

    /* 스크롤 */
    try {
      var y = $("#dg-result").getBoundingClientRect().top + window.pageYOffset - 12;
      window.scrollTo({ top: y, behavior: "smooth" });
    } catch (e) { window.scrollTo(0, 0); }
  }

  function renderKpis(info) {
    var c = info.c, base = info.base;
    var e12 = eok(c.amt12);
    var thin = c.p12 < 3;
    var per = periodTxt();
    var cards = [
      { k: "수록 기간 참여", v: fmtInt(c.p), u: "건", s: "최근 12개월 " + fmtInt(c.p12) + "건 · 수록 " + per },
      { k: "1순위 낙찰", v: fmtInt(c.w), u: "건", s: "최근 12개월 " + fmtInt(c.w12) + "건" },
      { k: thin ? "성공률(수록 기간)" : "낙찰 성공률",
        v: pct1(thin ? c.wr : info.wrNow), u: "",
        s: thin ? "수록 기간 참여 " + fmtInt(c.p) + "건 기준" : "같은 규모 평균 " + pct1(info.b.wr.all) },
      { k: "12개월 낙찰액", v: e12.n, u: e12.u, s: "수록 기간 합 " + eokText(c.amtAll) }
    ];
    $("#dg-kpis").innerHTML = cards.map(function (x) {
      return '<div class="dg-kpi"><span>' + esc(x.k) + "</span><b>" + esc(x.v) + (x.u ? "<small>" + esc(x.u) + "</small>" : "") +
        "</b><em>" + esc(x.s) + "</em></div>";
    }).join("");
  }

  function renderPct(info) {
    var c = info.c, b = info.b;
    var top = c.wr12Top != null ? c.wr12Top : null;
    var pos;
    var natNote = info.natTier ? " · 전국 낙찰액 <b>" + rankTxt(c.amtTop) + "</b>" : "";
    $("#dg-pct-val").textContent = pct1(info.wrNow) + (top != null ? "  ·  " + rankTxt(top) : "");
    if (top == null) {
      $("#dg-pct-bar").hidden = true;
      $("#dg-pct-foot").innerHTML = "최근 12개월 3건 미만 · 수록 기간 성공률 <b>" + pct1(c.wr) + "</b> (" +
        rankTxt(c.wrTop) + ")" + natNote;
      return;
    }
    $("#dg-pct-bar").hidden = false;
    pos = Math.max(2, Math.min(98, 100 - top));
    $("#dg-pct-fill").style.width = pos + "%";
    $("#dg-pct-mark").style.left = pos + "%";
    $("#dg-pct-t10").style.left = "90%";
    $("#dg-pct-t25").style.left = "75%";
    $("#dg-pct-foot").innerHTML = "같은 규모 <b>" + nf.format(b.n) + "곳</b> 중 <b>" + rankTxt(top) +
      "</b> · 상위 25% " + pct1(b.wr.p25) + natNote;
  }

  /* SVG 크기·글자 — 화면 폭에 맞춰 잡고, 글자는 화면에서 같은 크기로 보이게 보정 */
  function svgUnits(el, maxW, ratio) {
    var cw = el.clientWidth || el.getBoundingClientRect().width || 360;
    var W = Math.min(maxW || 720, Math.round(cw));
    var k = W / cw;                                  /* W 는 화면 폭 이하 → k ≤ 1 */
    var displayH = cw < 520 ? Math.round(cw * (ratio || 0.78)) : Math.round(cw * 0.40);
    return { W: W, k: k, H: Math.max(210, Math.round(displayH * k)) };
  }

  function barsSVG(el, items, opt) {
    var u = svgUnits(el, 720, 0.8);
    var W = u.W, H = u.H, k = u.k;
    var fs = function (v) { return (v * k).toFixed(1); };
    var padL = 48 * k, padR = 10 * k, padT = 34 * k, padB = 66 * k;
    var maxV = Math.max.apply(null, items.map(function (x) { return x.v || 0; }).concat([opt.ref ? (opt.ref.v || 0) : 0, 0]));
    if (maxV <= 0) maxV = 1;
    maxV = maxV * 1.16;
    var iw = (W - padL - padR) / items.length;
    var bw = Math.min(iw * 0.64, 96 * k);
    var chartH = H - padT - padB;
    var s = "", lastVX = null, lastVY = null;
    var ticks = 3;
    for (var t = 0; t <= ticks; t++) {
      var yy = padT + chartH - chartH * t / ticks;
      s += '<line x1="' + padL.toFixed(1) + '" x2="' + (W - padR).toFixed(1) + '" y1="' + yy.toFixed(1) + '" y2="' + yy.toFixed(1) + '" stroke="#e4e9e6" stroke-width="1"/>';
      s += '<text x="' + (padL - 7 * k).toFixed(1) + '" y="' + (yy + 4 * k).toFixed(1) + '" text-anchor="end" ' +
        'fill="#65727c" style="font-size:' + fs(14) + 'px;font-weight:700">' + esc(opt.tickFmt(maxV * t / ticks)) + "</text>";
    }
    var refY = (opt.ref && opt.ref.v > 0) ? padT + chartH - chartH * (opt.ref.v / maxV) : null;
    if (refY != null) {
      s += '<line x1="' + padL.toFixed(1) + '" x2="' + (W - padR).toFixed(1) + '" y1="' + refY.toFixed(1) + '" y2="' + refY.toFixed(1) +
        '" stroke="#8b9a95" stroke-width="1.8" stroke-dasharray="7 5"/>';
    }
    items.forEach(function (it, i) {
      var cx = padL + iw * i + iw / 2;
      var h = chartH * (Math.max(0, it.v || 0) / maxV);
      if (h < 2 && it.v > 0) h = 2;
      var y = padT + chartH - h;
      var x = cx - bw / 2;
      s += '<rect x="' + x.toFixed(1) + '" y="' + y.toFixed(1) + '" width="' + bw.toFixed(1) + '" height="' + Math.max(0, h).toFixed(1) +
        '" rx="' + (5 * k).toFixed(1) + '" fill="' + (it.fill || "#c9d3cf") + '"/>';
      /* 값 라벨이 차트 오른쪽·왼쪽 밖으로 잘리지 않게 당겨 붙인다 */
      var vFS = (items.length >= 4 ? 15 : 17) * k, tw = String(it.txt).length * vFS * 0.82;
      var lx = cx, anc = "middle", ly = y - 8 * k;
      if (cx + tw / 2 > W - padR) { lx = W - padR; anc = "end"; }
      else if (cx - tw / 2 < padL) { lx = padL; anc = "start"; }
      /* 옆 막대 값과 높이가 비슷해 라벨이 겹치면 한 칸 위로 */
      if (lastVX != null && Math.abs(cx - lastVX) < iw + 4 * k && Math.abs(ly - lastVY) < 20 * k) ly = lastVY - 22 * k;
      /* 기준선과 겹치면 한 칸 더 올린다 */
      if (refY != null && Math.abs(ly - refY) < 15 * k) ly = refY - 18 * k;
      s += '<text x="' + lx.toFixed(1) + '" y="' + ly.toFixed(1) + '" text-anchor="' + anc + '" ' +
        'fill="#0b1420" style="font-size:' + vFS.toFixed(1) + 'px;font-weight:900">' + esc(it.txt) + "</text>";
      lastVX = cx; lastVY = ly;
      s += '<text x="' + cx.toFixed(1) + '" y="' + (padT + chartH + 24 * k).toFixed(1) + '" text-anchor="middle" ' +
        'fill="#16232f" style="font-size:' + ((items.length >= 4 ? 13 : 15) * k).toFixed(1) + 'px;font-weight:800">' + esc(it.label) + "</text>";
      if (it.sub) {
        s += '<text x="' + cx.toFixed(1) + '" y="' + (padT + chartH + 42 * k).toFixed(1) + '" text-anchor="middle" ' +
          'fill="#65727c" style="font-size:' + fs(11.5) + 'px;font-weight:700">' + esc(it.sub) + "</text>";
      }
    });
    el.setAttribute("viewBox", "0 0 " + W + " " + H);
    el.innerHTML = s;
  }

  function renderChart1(info) {
    var c = info.c, b = info.b, nt = info.natTier;
    if (nt) {
      var natItems = [
        { label: "우리 회사", sub: "최근 12개월", v: info.wrNow, txt: pct1(info.wrNow), fill: "#0e8c78" },
        { label: "전국 5%", sub: nf.format(nt.p5.n) + "곳 평균", v: nt.p5.wr, txt: pct1(nt.p5.wr), fill: "#7fd9c6" },
        { label: "전국 1%", sub: nf.format(nt.p1.n) + "곳 평균", v: nt.p1.wr, txt: pct1(nt.p1.wr), fill: "#2ee6c5" }
      ];
      barsSVG($("#dg-chart1"), natItems, { tickFmt: function (v) { return (Math.round(v * 10) / 10) + "%"; } });
      $("#dg-chart1-sub").textContent = "전국 낙찰액 상위 5%·1% 업체와 비교";
      $("#dg-chart1-note").innerHTML = "낙찰액 상위 5%·1% 실측 그룹 · 건당 낙찰액 " + eokText(nt.p5.perWin);
      return;
    }
    var items = [
      { label: "우리 회사", sub: "12개월", v: info.wrNow, txt: pct1(info.wrNow), fill: "#0e8c78" },
      { label: "상위 25%", sub: "평균", v: b.wr.p25, txt: pct1(b.wr.p25), fill: "#7fd9c6" },
      { label: "상위 10%", sub: "평균", v: b.wr.p10, txt: pct1(b.wr.p10), fill: "#2ee6c5" }
    ];
    barsSVG($("#dg-chart1"), items, {
      tickFmt: function (v) { return (Math.round(v * 10) / 10) + "%"; },
      ref: { v: b.wr.all, label: "규모 평균 " + pct1(b.wr.all) }
    });
    $("#dg-chart1-sub").textContent = "같은 규모(12개월 참여 " + rangeTxt(b) + ") 업체와 비교";
    $("#dg-chart1-note").innerHTML = "점선 = 같은 규모 평균 <b>" + pct1(b.wr.all) + "</b> · " + nf.format(b.n) + "곳과 비교";
  }

  function renderChart2(info) {
    var c = info.c, b = info.b, nt = info.natTier;
    if (nt) {
      var nItems = [
        { label: "우리 회사", sub: "최근 12개월", v: c.amt12, txt: eokText(c.amt12), fill: "#0e8c78" },
        { label: "전국 5%", sub: nf.format(nt.p5.n) + "곳 평균", v: nt.p5.mean, txt: eokText(nt.p5.mean), fill: "#7fd9c6" },
        { label: "전국 1%", sub: nf.format(nt.p1.n) + "곳 평균", v: nt.p1.mean, txt: eokText(nt.p1.mean), fill: "#2ee6c5" }
      ];
      barsSVG($("#dg-chart2"), nItems, { tickFmt: function (v) { return eok(v).n + eok(v).u; } });
      $("#dg-chart2-note").innerHTML = "단가계약 제외 · 상위 5% 진입선 " + eokText(nt.p5.min) + " · 상위 1% " + eokText(nt.p1.min) +
        (c.amt12 >= nt.p5.min ? " · <b>이미 진입선 위</b>" : "");
      return;
    }
    var me = c.amt12, med = b.amt12.med, p25 = b.amt12.p25, p10 = b.amt12.p10;
    var items = [
      { label: "우리 회사", sub: "12개월", v: me, txt: eokText(me), fill: "#0e8c78" },
      { label: "상위 25%", sub: "평균", v: p25, txt: eokText(p25), fill: "#7fd9c6" },
      { label: "상위 10%", sub: "평균", v: p10, txt: eokText(p10), fill: "#2ee6c5" }
    ];
    barsSVG($("#dg-chart2"), items, {
      tickFmt: function (v) { return eok(v).n + eok(v).u; },
      ref: { v: med, label: "규모 중앙 " + eokText(med) }
    });
    $("#dg-chart2-note").innerHTML = "단가계약 제외 · 점선 = 규모 중앙 <b>" + eokText(med) + "</b>";
  }

  /* 실점 — 도넛 한 장 + 짧은 칩. 긴 해설은 두지 않는다. */
  function renderLoss(info) {
    var c = info.c;
    var total = c.p12 || 0;
    var under = c.u12 || 0;
    var valid = Math.max(0, total - under);
    var r2 = c.r212 || 0;
    var etc = Math.max(0, valid - c.w12 - r2);
    var segs = [
      { k: "낙찰", n: c.w12 || 0, col: "#0e8c78" },
      { k: "2순위", n: r2, col: "#f0a33a" },
      { k: "순위 밖", n: etc, col: "#c9d3cf" },
      { k: "하한 미달", n: under, col: "#e8523f" }
    ].filter(function (s) { return s.n > 0; });

    var R = 46, SW = 25, C = 2 * Math.PI * R, off = 0, arcs = "";
    segs.forEach(function (s) {
      var len = total ? C * s.n / total : 0;
      arcs += '<circle cx="70" cy="70" r="' + R + '" fill="none" stroke="' + s.col + '" stroke-width="' + SW +
        '" stroke-dasharray="' + len.toFixed(2) + " " + (C - len).toFixed(2) + '" stroke-dashoffset="' + (-off).toFixed(2) +
        '" transform="rotate(-90 70 70)"></circle>';
      off += len;
    });
    var legend = segs.map(function (s) {
      return '<span class="lg"><i style="background:' + s.col + '"></i>' + esc(s.k) + " <b>" + fmtInt(s.n) + "</b></span>";
    }).join("");
    var chips = [];
    chips.push('<span class="chip hot">하한 미달 <b>' + fmtInt(under) + "건</b>" +
      (c.gapU != null ? " · 낙찰자보다 " + Math.abs(c.gapU).toFixed(1) + "% 낮게" : "") + "</span>");
    if (r2 > 0) {
      chips.push('<span class="chip amber">2순위 <b>' + fmtInt(r2) + "건</b>" +
        (c.gapR2 != null ? " · " + Math.abs(c.gapR2).toFixed(1) + "% 높게" : "") + "</span>");
    }

    if (total === 0) {
      $("#dg-loss").innerHTML = '<div class="dg-chips"><span class="chip">최근 12개월 참여 기록 없음 — 상담에서 확인</span></div>';
      return;
    }

    $("#dg-loss").innerHTML =
      '<div class="dg-donut">' +
        '<svg viewBox="0 0 140 140" role="img" aria-label="최근 12개월 참여 판정 비율">' + arcs +
          '<text x="70" y="66" text-anchor="middle" class="dg-donut-v">' + esc(pct1(total ? 100 * valid / total : 0)) + "</text>" +
          '<text x="70" y="86" text-anchor="middle" class="dg-donut-k">유효 투찰</text>' +
        "</svg>" +
        '<div class="dg-donut-side"><p class="dg-donut-lead">' +
          (total === 0 ? "최근 12개월 참여 기록 없음"
            : under > 0 ? "참여 " + fmtInt(total) + "건 중 <b>" + fmtInt(under) + "건</b>이 예가 아래"
              : "참여 " + fmtInt(total) + "건 · 하한 미달 <b>0건</b>") +
          '</p><div class="dg-legend">' + legend + "</div></div>" +
      "</div>" +
      '<div class="dg-chips">' + chips.join("") + "</div>";
  }

  function renderOrgs(info) {
    var c = info.c, d = state.data;
    var orgs = (c.orgs || []).filter(function (o) { return o[1] >= 3; }).slice(0, 2);
    var box = $("#dg-orgs");
    if (!orgs.length) { box.innerHTML = ""; box.hidden = true; return; }
    box.hidden = false;
    var rows = orgs.map(function (o) {
      var nm = d.meta.orgList[o[0]] || "—";
      var gap = o[3];
      var cls = gap == null ? "" : (gap > 0 ? "up" : "dn");
      var gapTxt = gap == null ? "—" : (gap > 0 ? "+" + gap.toFixed(1) + "%" : gap.toFixed(1) + "%");
      return '<div class="dg-org-row"><div class="nm">' + esc(nm) + "</div>" +
        '<span class="gap ' + cls + '">' + esc(gapTxt) + "</span></div>";
    }).join("");
    box.innerHTML = "<h4>주력 발주처 — 낙찰자와의 오차</h4>" + rows;
  }

  function renderSteps(info) {
    var c = info.c, b = info.b, pts = info.pts, nt = info.natTier;
    var steps = [];

    if (c.p12 < 3) {
      $("#dg-steps").innerHTML = '<li class="dg-step"><div class="dg-step-h"><span class="when">기록 부족</span>' +
        "<h4>목표선은 내지 않았습니다</h4></div><p>최근 12개월 참여 " + fmtInt(c.p12) + "건 — 상담에서 같이 정합니다.</p></li>";
      return;
    }

    steps.push({
      when: "1개월",
      t: "하한 미달 0건",
      d: c.u12 > 0
        ? fmtInt(c.u12) + "건이 성공률을 가렸습니다 · 빼고 보면 " + pct1(info.wrValid) + " 낙찰"
        : "이미 0건 — 유지",
      tar: [{ k: "하한 미달", v: fmtInt(c.u12) + " → 0건" }]
    });

    steps.push({
      when: "3개월",
      t: "2순위를 1순위로",
      d: c.r212 > 0
        ? fmtInt(c.r212) + "건이 아까웠습니다" + (c.gapR2 != null ? " · 평균 " + Math.abs(c.gapR2).toFixed(1) + "% 높음" : "")
        : "아깝게 놓친 건 없음 — 다음 단계로",
      tar: c.r212 > 0
        ? [{ k: "낙찰", v: fmtInt(c.w12) + " → " + fmtInt(c.w12 + c.r212) + "건" }]
        : [{ k: "낙찰", v: fmtInt(c.w12) + "건 유지" }]
    });

    if (nt) {
      if (nt.next === "p5") {
        steps.push({
          when: "6~12개월",
          t: "전국 상위 5% 무대",
          d: "그룹 평균 " + eokText(nt.p5.mean) + " · 진입선 " + eokText(nt.p5.min),
          tar: [{ k: "연 낙찰액", v: eokText(c.amt12) + " → " + eokText(nt.p5.mean) }]
        });
      } else if (nt.next === "p1") {
        steps.push({
          when: "6~12개월",
          t: "전국 상위 1% 무대",
          d: "그룹 평균 " + eokText(nt.p1.mean) + " · 진입선 " + eokText(nt.p1.min),
          tar: [{ k: "연 낙찰액", v: eokText(c.amt12) + " → " + eokText(nt.p1.mean) }]
        });
      } else {
        steps.push({
          when: "유지",
          t: "전국 최상위권 방어",
          d: "이미 상위 1% 평균(" + eokText(nt.p1.mean) + ")을 넘었습니다",
          tar: [{ k: "연 낙찰액", v: eokText(c.amt12) + " 유지" }]
        });
      }
    } else if (info.rateTop) {
      steps.push({
        when: "6~12개월",
        t: "건당 계약 키우기",
        d: "성공률은 이미 상위 25% · 같은 규모 상위 25% 평균은 " + eokText(b.amt12.p25),
        tar: [{ k: "연 낙찰액", v: eokText(c.amt12) + " → " + eokText(b.amt12.p25) }]
      });
    } else {
      steps.push({
        when: "6~12개월",
        t: "같은 규모 상위 25%",
        d: "성공률 " + pct1(b.wr.p25) + " · 상위 10%는 " + pct1(b.wr.p10),
        tar: [
          { k: "성공률", v: pct1(info.wrNow) + " → " + pct1(b.wr.p25) },
          { k: "연 낙찰액(그룹 평균)", v: eokText(b.amt12.p25) }
        ]
      });
    }

    $("#dg-steps").innerHTML = steps.map(function (s) {
      return '<li class="dg-step"><div class="dg-step-h"><span class="when">' + esc(s.when) + "</span><h4>" + esc(s.t) + "</h4></div>" +
        "<p>" + esc(s.d) + '</p><div class="tar">' +
        s.tar.map(function (t) { return "<span><i>" + esc(t.k) + "</i>" + esc(t.v) + "</span>"; }).join("") +
        "</div></li>";
    }).join("");
  }

  /* Before/After 궤적 */
  function renderChart3(info) {
    var el = $("#dg-chart3");
    /* 금액이 없는 지점(예: 12개월 낙찰 0건이라 건당 환산 불가)은 선에서 빼고 그린다 */
    var myAmt0 = info.pts[0].amt || 0;
    var pts = info.pts.filter(function (p) { return p.amt != null && (p.key === "now" || p.amt > myAmt0 * 1.02); });
    var fig = el.closest ? el.closest("figure") : null;
    var maxAmt = Math.max.apply(null, pts.map(function (p) { return p.amt || 0; }).concat([0]));
    if (info.c.p12 < 3 || !maxAmt || pts.length < 2) {
      if (fig) fig.hidden = true;
      return;
    }
    if (fig) fig.hidden = false;
    /* 궤적의 마지막 지점이 실측 그룹 평균이면 한계 문구와 캡션을 그에 맞게 바꾼다 */
    var noteEl = $("#dg-chart3-note"), tagEl = $("#dg-chart3-tag");
    if (noteEl) {
      noteEl.innerHTML = "<b>한계</b> 과거 데이터 기반 시뮬레이션 · 낙찰 보장 아님" +
        (info.natTier ? " · 전국 지점은 실측 그룹 평균" : "");
    }
    if (tagEl) tagEl.textContent = info.natTier ? "환산 + 전국 실측" : "환산 + 그룹 평균";
    var u = svgUnits(el, 720, 0.72);
    var W = u.W, H = u.H, k = u.k;
    var fs = function (v) { return (v * k).toFixed(1); };
    var padL = 48 * k, padR = 18 * k, padT = 48 * k, padB = 78 * k;
    var chartH = H - padT - padB, chartW = W - padL - padR;
    var maxV = Math.max.apply(null, pts.map(function (p) { return p.amt || 0; }).concat([1]));
    maxV = maxV * 1.16;
    var s = "";

    /* 눈금 — 0 부터 (세로 과장 금지) */
    for (var t = 0; t <= 3; t++) {
      var yy = padT + chartH - chartH * t / 3;
      s += '<line x1="' + padL.toFixed(1) + '" x2="' + (W - padR).toFixed(1) + '" y1="' + yy.toFixed(1) + '" y2="' + yy.toFixed(1) + '" stroke="#e4e9e6" stroke-width="1"/>';
      var tv = eok(maxV * t / 3);
      s += '<text x="' + (padL - 7 * k).toFixed(1) + '" y="' + (yy + 4 * k).toFixed(1) + '" text-anchor="end" ' +
        'fill="#65727c" style="font-size:' + fs(12.5) + 'px;font-weight:700">' + esc(t === 0 ? "0" : tv.n + tv.u) + "</text>";
    }
    function X(i) { return padL + chartW * (i / (pts.length - 1)); }
    function Y(v) { return padT + chartH - chartH * (Math.max(0, v || 0) / maxV); }

    /* 지금 페이스(점선, 평평) */
    s += '<line x1="' + padL.toFixed(1) + '" x2="' + (W - padR).toFixed(1) + '" y1="' + Y(pts[0].amt).toFixed(1) + '" y2="' + Y(pts[0].amt).toFixed(1) +
      '" stroke="#98a5a0" stroke-width="1.6" stroke-dasharray="6 6"/>';
    s += '<text x="' + (W - padR).toFixed(1) + '" y="' + (Y(pts[0].amt) - 8 * k).toFixed(1) + '" text-anchor="end" ' +
      'fill="#7b898f" style="font-size:' + fs(12) + 'px;font-weight:700">지금 페이스</text>';

    /* 궤적 */
    var line = pts.map(function (p, i) { return (i ? "L" : "M") + X(i).toFixed(1) + " " + Y(p.amt).toFixed(1); }).join(" ");
    var area = line + " L" + X(pts.length - 1).toFixed(1) + " " + Y(0).toFixed(1) + " L" + X(0).toFixed(1) + " " + Y(0).toFixed(1) + " Z";
    s += '<path d="' + area + '" fill="url(#dgGrad)" opacity=".9"/>';
    s += '<path d="' + line + '" fill="none" stroke="#0e8c78" stroke-width="2.6" stroke-linejoin="round" stroke-linecap="round"/>';

    var lastLX = null, lastLY = null;
    var gapX = pts.length > 1 ? chartW / (pts.length - 1) : chartW;
    var vFS = (pts.length >= 4 ? 13.5 : 15) * k;
    pts.forEach(function (p, i) {
      var cx = X(i), cy = Y(p.amt);
      s += '<circle cx="' + cx.toFixed(1) + '" cy="' + cy.toFixed(1) + '" r="' + (5.5 * k).toFixed(1) + '" fill="#fff" stroke="#0e8c78" stroke-width="2.4"/>';
      if (p.amt != null && p.amt > 0) {
        var first = i === 0, last = i === pts.length - 1;
        var txt = eokText(p.amt), tw = txt.length * vFS * 0.82;
        var anc = first ? "start" : (last ? "end" : "middle");
        var lx = first ? cx + 3 * k : (last ? cx - 3 * k : cx);
        if (anc === "start") lx = Math.min(lx, W - padR - tw);
        if (anc === "end") lx = Math.max(lx, padL + tw);
        if (anc === "middle") lx = Math.min(Math.max(lx, padL + tw / 2), W - padR - tw / 2);
        var ly = cy - 13 * k;
        /* 앞 지점 라벨과 겹치면 한 칸 위로 올린다 */
        if (lastLX != null && Math.abs(cx - lastLX) < gapX + 10 * k && Math.abs(ly - lastLY) < 34 * k) ly = lastLY - 32 * k;
        s += '<text x="' + lx.toFixed(1) + '" y="' + ly.toFixed(1) + '" text-anchor="' + anc + '" ' +
          'fill="#0b1420" style="font-size:' + vFS.toFixed(1) + 'px;font-weight:900">' + esc(txt) + "</text>";
        lastLX = cx; lastLY = ly;
      }
      var anc2 = i === 0 ? "start" : (i === pts.length - 1 ? "end" : "middle");
      var tx = anc2 === "start" ? Math.min(cx, W - padR - gapX) : (anc2 === "end" ? Math.max(cx, padL + gapX) : cx);
      s += '<text x="' + tx.toFixed(1) + '" y="' + (padT + chartH + 24 * k).toFixed(1) + '" text-anchor="' + anc2 + '" ' +
        'fill="#16232f" style="font-size:' + fs(13) + 'px;font-weight:900">' + esc(p.label) + "</text>";
      s += '<text x="' + tx.toFixed(1) + '" y="' + (padT + chartH + 41 * k).toFixed(1) + '" text-anchor="' + anc2 + '" ' +
        'fill="#65727c" style="font-size:' + fs(11) + 'px;font-weight:700">' + esc(p.sub) + "</text>";
    });

    el.setAttribute("viewBox", "0 0 " + W + " " + H);
    el.innerHTML =
      '<defs><linearGradient id="dgGrad" x1="0" y1="0" x2="0" y2="1">' +
      '<stop offset="0%" stop-color="#2ee6c5" stop-opacity=".55"/>' +
      '<stop offset="100%" stop-color="#2ee6c5" stop-opacity=".04"/></linearGradient></defs>' + s;
  }

  /* ───────── 상담 ───────── */
  function buildDraft(info) {
    var c = info.c, b = info.b;
    var d = state.data;
    var inds = (c.inds || []).map(function (x) { return d.meta.indList[x[0]]; }).filter(Boolean).slice(0, 2).join("·");
    var topTxt = c.wr12Top != null ? "성공률 " + rankTxt(c.wr12Top) : "성공률 백분위 산출 불가";
    var amtTxt = c.amtTop != null ? "낙찰액 " + rankTxt(c.amtTop) : "";
    var lines = [
      "[입찰터미널 무료 진단 · 상담 신청]",
      "회사명: " + c.name,
      "사업자등록번호: " + bizFmt(c.biz),
      "진단: 수록 기간 참여 " + fmtInt(c.p) + "건 · 1순위 낙찰 " + fmtInt(c.w) + "건",
      "최근 12개월: 낙찰 " + fmtInt(c.w12) + "건 · " + eokText(c.amt12) + " (성공률 " + pct1(info.wrNow) + ")",
      "위치: " + topTxt + (amtTxt ? " · " + amtTxt : ""),
      "실점: 하한 미달 " + fmtInt(c.u12) + "건 · 2순위 " + fmtInt(c.r212) + "건 (최근 12개월)",
      "관심: " + (c.act || c.reg || "지역 무관") + (inds ? " · " + inds : ""),
      "연락처: "
    ];
    return lines.join("\n");
  }

  function renderCta(info) {
    var draft = buildDraft(info);
    $("#dg-draft").textContent = draft;

    var smsBody = encodeURIComponent(draft);
    $("#dg-sms").setAttribute("href", "sms:" + TEL + "?body=" + smsBody);
    $("#dg-tel").setAttribute("href", "tel:" + TEL);
    $("#dg-mail").setAttribute("href", "mailto:" + MAIL + "?subject=" +
      encodeURIComponent("[입찰터미널 상담] " + info.c.name + " 무료 진단 결과") + "&body=" + smsBody);

    var c = info.c;
    $("#dg-cta-title").textContent = c.name + " — 이 진단, 다음 공고 한 건부터 같이 해봅시다";
  }

  function renderNotices(info) {
    var c = info.c, box = $("#dg-notices");
    box.innerHTML = '<div class="dg-none">마감 전 공고를 불러오는 중입니다…</div>';
    var ready = state.notices ? Promise.resolve(state.notices) : (state.noticeLoading || (state.noticeLoading =
      fetch(NOTICE_URL, { cache: "force-cache" })
        .then(function (r) { return r.ok ? r.json() : { open: [] }; })
        .then(function (j) { state.notices = j; return j; })
        .catch(function () { return { open: [] }; })));

    ready.then(function (j) {
      if (state.cur !== info) return;
      var now = Date.now();
      var list = (j.open || []).filter(function (n) {
        var t = new Date(String(n.close || "").replace(" ", "T")).getTime();
        return !isNaN(t) && t > now;
      });
      var myInds = (c.inds || []).map(function (x) { return state.data.meta.indList[x[0]]; });
      var myReg = c.act || c.reg || "";
      function score(n) {
        var s = 0;
        if (n.reg && myReg && n.reg === myReg) s += 3;
        if (n.sgg && c.act && c.act === n.reg) s += 1;
        if (myInds.length && n.ind && myInds.indexOf(n.ind) !== -1) s += 3;
        else if (myInds.length && n.ind && myInds.some(function (m) { return m.indexOf(n.ind) !== -1 || n.ind.indexOf(m) !== -1; })) s += 1;
        return s;
      }
      list.forEach(function (n) { n._s = score(n); });
      /* 같은 공고가 여러 차수로 들어온 경우 한 번만 */
      var seen = Object.create(null);
      list = list.filter(function (n) {
        var key = (n.nm || "") + "|" + (n.org || "");
        if (seen[key]) return false;
        seen[key] = 1;
        return true;
      });
      var hit = list.filter(function (n) { return n._s >= 3; });
      hit.sort(function (a, b) {
        return (b._s - a._s) || (new Date(a.close.replace(" ", "T")) - new Date(b.close.replace(" ", "T")));
      });
      var show = hit.slice(0, 4);
      $("#dg-notice-sub").textContent = myReg
        ? (myReg + " 발주 · 주력 업종 위주로 " + nf.format(list.length) + "건 중에서 추렸습니다.")
        : ("마감 전 " + nf.format(list.length) + "건 중 주력 업종 위주로 추렸습니다.");

      if (!show.length) {
        box.innerHTML = '<div class="dg-none">지금 마감 전 공고 ' + nf.format(list.length) + "건 가운데 우리 지역·업종에 바로 맞는 건이 없습니다. " +
          "새 공고는 날마다 갱신되니, 다음 공고가 뜨면 그때 맞춰 드리겠습니다.</div>";
        return;
      }
      box.innerHTML = show.map(function (n) {
        var dd = ddday(n.close);
        var ddTxt = dd == null ? "" : (dd <= 0 ? "오늘 마감" : "D-" + dd);
        var ddCls = dd == null ? "" : (dd <= 1 ? " hot" : (dd <= 3 ? " soon" : ""));
        var est = n.est ? eokText(Math.round(n.est / 10000)) : "";
        return '<a class="dg-nt" href="' + esc(n.url || "#") + '" target="_blank" rel="noopener">' +
          '<span class="dg-nt-top"><span class="rg">' + esc(n.reg || "지역 무관") + '</span><span class="in">' + esc(n.ind || "업종 무관") + "</span>" +
          '<span class="dday' + ddCls + '">' + esc(ddTxt) + "</span></span>" +
          "<b>" + esc(n.nm) + "</b><span class=\"org\">" + esc(n.org || "") + "</span>" +
          (est ? '<span class="amt">추정가 ' + esc(est) + " · " + esc(n.method || "") + "</span>" : "") + "</a>";
      }).join("");
    });
  }

  /* ───────── 입력 · 실행 ───────── */
  function setMode(m) {
    state.mode = m;
    $$(".dg-tabs button").forEach(function (b) {
      var on = b.getAttribute("data-mode") === m;
      b.classList.toggle("on", on);
      b.setAttribute("aria-selected", on ? "true" : "false");
    });
    var q = $("#dg-q");
    if (m === "biz") {
      $("#dg-q-label").textContent = "사업자등록번호 10자리";
      q.setAttribute("inputmode", "numeric");
      q.setAttribute("placeholder", "000-00-00000");
      q.setAttribute("maxlength", "12");
      $("#dg-q-hint").textContent = "숫자만 넣어도 됩니다. 하이픈은 저절로 붙습니다.";
    } else {
      $("#dg-q-label").textContent = "업체명";
      q.setAttribute("inputmode", "text");
      q.setAttribute("placeholder", "예: 하나에너지");
      q.setAttribute("maxlength", "40");
      $("#dg-q-hint").textContent = "이름 일부만 넣어도 됩니다. 여러 곳이 나오면 골라 주세요.";
    }
    q.value = "";
    q.focus();
  }

  function err(msg) {
    var e = $("#dg-err");
    e.textContent = msg || "";
    e.hidden = !msg;
  }

  function run() {
    err("");
    var q = $("#dg-q").value.trim();
    if (state.mode === "biz") {
      var digits = q.replace(/[^0-9]/g, "");
      if (digits.length !== 10) { err("사업자등록번호는 숫자 10자리입니다. " + (digits.length ? "지금 " + digits.length + "자리 넣으셨습니다." : "")); return; }
      startBiz(digits);
    } else {
      if (normName(q).length < 2) { err("업체명을 두 글자 이상 넣어 주세요."); return; }
      show($("#dg-body"), false); show($("#dg-empty"), false); show($("#dg-pick"), false);
      show($("#dg-loading"), true);
      $("#dg-result").hidden = false;
      load().then(function () { searchName(q); }).catch(function () {
        renderEmpty("자료를 불러오지 못했습니다", "잠시 뒤 다시 시도해 주세요.");
      });
    }
  }

  function searchName(q) {
    show($("#dg-loading"), false);
    var hits = findByName(q);
    if (!hits.length) {
      renderEmpty("‘" + esc(q) + "’ 로 기록을 찾지 못했습니다",
        "나라장터 폐기물 용역 개찰 기록에 이 이름이 없습니다. 사업자등록번호로 찾아보시거나, 다른 이름(예: 줄임말 없이)으로 다시 넣어 주세요.");
      return;
    }
    if (hits.length === 1) { startBiz(hits[0].biz); return; }
    show($("#dg-body"), false); show($("#dg-empty"), false); show($("#dg-loading"), false);
    var ul = $("#dg-pick-list");
    ul.innerHTML = hits.map(function (h) {
      return '<li><button type="button" data-biz="' + esc(h.biz) + '"><b>' + esc(h.name) + "</b><span>" +
        esc(bizFmt(h.biz)) + " · 수록 기간 참여 " + fmtInt(h.p) + "건</span></button></li>";
    }).join("");
    $$("#dg-pick-list button").forEach(function (b) {
      b.addEventListener("click", function () { startBiz(b.getAttribute("data-biz")); });
    });
    show($("#dg-pick"), true);
    $("#dg-result").hidden = false;
    showHero(false);
  }

  function startBiz(biz) {
    err("");
    $("#dg-result").hidden = false;
    show($("#dg-body"), false); show($("#dg-empty"), false); show($("#dg-pick"), false);
    show($("#dg-loading"), true);
    load().then(function (d) {
      var row = d._byBiz[biz];
      if (!row) {
        renderEmpty("기록을 찾지 못했습니다",
          "사업자등록번호 <b>" + esc(bizFmt(biz)) + "</b>로는 폐기물 용역 개찰 기록이 없습니다. " +
          "다른 업종·업무로 참여하셨다면 아직 자료에 없습니다. 기록 없이도 상담은 가능합니다.");
        return;
      }
      renderRun(rowToObj(row));
      try { history.replaceState(null, "", "?biz=" + biz); } catch (e) {}
    }).catch(function (e) {
      renderEmpty("자료를 불러오지 못했습니다",
        "잠시 뒤 다시 시도해 주세요. (" + esc(e && e.message ? e.message : "network") + ")");
    });
  }

  /* 예시 업체 */
  var EXAMPLES = ["4078109778", "1348108890"];
  function renderExamples() {
    load().then(function (d) {
      var row = $("#dg-eg-row");
      row.innerHTML = EXAMPLES.map(function (biz) {
        var r = d._byBiz[biz];
        if (!r) return "";
        var o = rowToObj(r);
        return '<button type="button" data-biz="' + esc(biz) + '">' + esc(r[1]) + "<i>" + esc(o.act || o.reg || "") + " · 12개월 " +
          esc(eokText(o.amt12)) + "</i></button>";
      }).join("");
      $$("#dg-eg-row button").forEach(function (b) {
        b.addEventListener("click", function () { setMode("biz"); startBiz(b.getAttribute("data-biz")); });
      });
    }).catch(function () {});
  }

  /* ───────── 초기화 ───────── */
  function init() {
    $$(".dg-tabs button").forEach(function (b) {
      b.addEventListener("click", function () { setMode(b.getAttribute("data-mode")); });
    });
    $("#dg-q").addEventListener("input", function () {
      if (state.mode === "biz") {
        var d = this.value.replace(/[^0-9]/g, "").slice(0, 10);
        this.value = d.length > 5 ? d.slice(0, 3) + "-" + d.slice(3, 5) + "-" + d.slice(5)
          : d.length > 3 ? d.slice(0, 3) + "-" + d.slice(3) : d;
      }
      err("");
    });
    $("#dg-form").addEventListener("submit", function (e) { e.preventDefault(); run(); });
    $("#dg-again").addEventListener("click", function () {
      show($("#dg-body"), false); $("#dg-result").hidden = true;
      showHero(true);
      state.cur = null;
      try { history.replaceState(null, "", location.pathname); } catch (e) {}
      window.scrollTo({ top: 0, behavior: "smooth" });
      $("#dg-q").focus();
    });
    $("#dg-back").addEventListener("click", function () { $("#dg-again").click(); });
    $("#dg-pick-back").addEventListener("click", function () { $("#dg-again").click(); });
    $("#dg-copy").addEventListener("click", function () {
      var txt = $("#dg-draft").textContent;
      var done = function () {
        var m = $("#dg-copy-msg");
        m.textContent = "복사됨";
        setTimeout(function () { m.textContent = ""; }, 2000);
      };
      if (navigator.clipboard && navigator.clipboard.writeText) {
        navigator.clipboard.writeText(txt).then(done).catch(function () { fallbackCopy(txt, done); });
      } else fallbackCopy(txt, done);
    });
    $("#dg-sms").addEventListener("click", function () {
      /* 문자 앱이 없는 환경에서는 초안이 그대로 보이도록 안내만 남긴다 */
      setTimeout(function () {
        var m = $("#dg-copy-msg");
        if (m) { m.textContent = "문자 앱이 안 열리면 초안을 복사해 보내 주세요."; setTimeout(function () { m.textContent = ""; }, 4000); }
      }, 1200);
    });

    renderExamples();

    var qs = new URLSearchParams(location.search);
    var biz = (qs.get("biz") || "").replace(/[^0-9]/g, "");
    if (biz.length === 10) {
      startBiz(biz);
    } else if (qs.get("name")) {
      setMode("name");
      $("#dg-q").value = qs.get("name");
      run();
    }
  }

  function fallbackCopy(txt, done) {
    var ta = document.createElement("textarea");
    ta.value = txt;
    ta.setAttribute("readonly", "");
    ta.style.position = "fixed";
    ta.style.top = "-1000px";
    document.body.appendChild(ta);
    ta.select();
    try { document.execCommand("copy"); done(); } catch (e) {}
    document.body.removeChild(ta);
  }

  if (document.readyState === "loading") document.addEventListener("DOMContentLoaded", init);
  else init();
})();
