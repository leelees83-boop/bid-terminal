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

  var DATA_URL = "data/diagnose-index.json?v=20261215-1";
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

    var pts = [];
    pts.push({ key: "now", label: "지금", sub: "최근 12개월", rate: wrNow, wins: wins0, amt: c.amt12 });
    pts.push({ key: "m3", label: "3개월", sub: "1·2단계 반영", rate: c.p12 ? 100 * wins2 / c.p12 : null, wins: wins2, amt: amountFor(wins2) });
    pts.push({ key: "m12", label: "6~12개월", sub: "같은 규모 상위 25%", rate: b.wr.p25, wins: cap25, amt: amountFor(cap25) });
    pts.push({ key: "top10", label: "그 다음", sub: "같은 규모 상위 10%", rate: b.wr.p10, wins: cap10, amt: amountFor(cap10) });
    /* 표시용 단조 증가 보정 (목표가 이미 달성돼 있으면 그 값을 유지) */
    for (var i = 1; i < pts.length; i++) {
      if (pts[i].amt != null && pts[i - 1].amt != null && pts[i].amt < pts[i - 1].amt) pts[i].amt = pts[i - 1].amt;
      if (pts[i].rate != null && pts[i - 1].rate != null && pts[i].rate < pts[i - 1].rate) pts[i].rate = pts[i - 1].rate;
    }

    return {
      c: c, base: base, b: b,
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
      rankBox.innerHTML = rankLines.join("") + "<em>같은 규모 " + nf.format(info.b.n || base.pool) + "곳 중</em>";
      rankBox.hidden = false;
    } else {
      rankBox.hidden = true;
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
    var cards = [
      { k: "4년 참여", v: fmtInt(c.p), u: "건", s: "최근 12개월 " + fmtInt(c.p12) + "건" },
      { k: "1순위 낙찰", v: fmtInt(c.w), u: "건", s: "최근 12개월 " + fmtInt(c.w12) + "건" },
      { k: thin ? "성공률(4년)" : "낙찰 성공률",
        v: pct1(thin ? c.wr : info.wrNow), u: "",
        s: thin ? "4년 참여 " + fmtInt(c.p) + "건 기준" : "같은 규모 평균 " + pct1(info.b.wr.all) },
      { k: "12개월 낙찰액", v: e12.n, u: e12.u, s: "4년 합 " + eokText(c.amtAll) }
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
    $("#dg-pct-val").textContent = pct1(info.wrNow) + (top != null ? "  ·  " + rankTxt(top) : "");
    if (top == null) {
      $("#dg-pct-bar").hidden = true;
      $("#dg-pct-foot").innerHTML = "최근 12개월 참여가 3건 미만이라 백분위는 내지 않습니다. 4년 전체 낙찰 성공률은 <b>" +
        pct1(c.wr) + "</b>이고, 전체 " + nf.format(state.data.base.pool) + "곳 가운데 <b>" +
        rankTxt(c.wrTop) + "</b>입니다.";
      return;
    }
    $("#dg-pct-bar").hidden = false;
    pos = Math.max(2, Math.min(98, 100 - top));
    $("#dg-pct-fill").style.width = pos + "%";
    $("#dg-pct-mark").style.left = pos + "%";
    $("#dg-pct-t10").style.left = "90%";
    $("#dg-pct-t25").style.left = "75%";
    $("#dg-pct-foot").innerHTML = "같은 규모(최근 12개월 참여 " + rangeTxt(b) + ") 업체 <b>" +
      nf.format(b.n) + "곳</b> 가운데 <b>" + rankTxt(top) + "</b>. " +
      "상위 25% 평균 <b>" + pct1(b.wr.p25) + "</b> · 상위 10% 평균 <b>" + pct1(b.wr.p10) + "</b>.";
  }

  /* SVG 그래프 공통 — 화면 폭에 맞춰 viewBox 폭을 잡고, 글자는 화면에서 같은 크기로 보이게 보정 */
  function svgUnits(el, maxW, ratio) {
    var cw = el.clientWidth || el.getBoundingClientRect().width || 360;
    var W = Math.min(maxW || 720, Math.round(cw));
    var k = W / cw;                                  /* W 는 화면 폭 이하 → k ≤ 1 */
    var displayH = cw < 520 ? Math.round(cw * (ratio || 0.62)) : Math.round(cw * 0.36);
    return { W: W, k: k, H: Math.max(180, Math.round(displayH * k)) };
  }

  function barsSVG(el, items, opt) {
    var u = svgUnits(el, 720, 0.5);
    var W = u.W, H = u.H, k = u.k;
    var fs = function (v) { return (v * k).toFixed(1); };
    var padL = 46 * k, padR = 10 * k, padT = 30 * k, padB = 58 * k;
    var maxV = Math.max.apply(null, items.map(function (x) { return x.v || 0; }).concat([0]));
    if (maxV <= 0) maxV = 1;
    maxV = maxV * 1.16;
    var iw = (W - padL - padR) / items.length;
    var bw = Math.min(iw * 0.64, 96 * k);
    var chartH = H - padT - padB;
    var s = "";
    var ticks = 3;
    for (var t = 0; t <= ticks; t++) {
      var yy = padT + chartH - chartH * t / ticks;
      s += '<line x1="' + padL.toFixed(1) + '" x2="' + (W - padR).toFixed(1) + '" y1="' + yy.toFixed(1) + '" y2="' + yy.toFixed(1) + '" stroke="#e4e9e6" stroke-width="1"/>';
      s += '<text x="' + (padL - 7 * k).toFixed(1) + '" y="' + (yy + 4 * k).toFixed(1) + '" text-anchor="end" ' +
        'fill="#65727c" style="font-size:' + fs(13) + 'px;font-weight:700">' + esc(opt.tickFmt(maxV * t / ticks)) + "</text>";
    }
    items.forEach(function (it, i) {
      var cx = padL + iw * i + iw / 2;
      var h = chartH * (Math.max(0, it.v || 0) / maxV);
      if (h < 2 && it.v > 0) h = 2;
      var y = padT + chartH - h;
      var x = cx - bw / 2;
      s += '<rect x="' + x.toFixed(1) + '" y="' + y.toFixed(1) + '" width="' + bw.toFixed(1) + '" height="' + Math.max(0, h).toFixed(1) +
        '" rx="' + (5 * k).toFixed(1) + '" fill="' + (it.fill || "#c9d3cf") + '"/>';
      s += '<text x="' + cx.toFixed(1) + '" y="' + (y - 7 * k).toFixed(1) + '" text-anchor="middle" ' +
        'fill="#0b1420" style="font-size:' + fs(15.5) + 'px;font-weight:900">' + esc(it.txt) + "</text>";
      s += '<text x="' + cx.toFixed(1) + '" y="' + (padT + chartH + 22 * k).toFixed(1) + '" text-anchor="middle" ' +
        'fill="#16232f" style="font-size:' + fs(13.5) + 'px;font-weight:800">' + esc(it.label) + "</text>";
      if (it.sub) {
        s += '<text x="' + cx.toFixed(1) + '" y="' + (padT + chartH + 38 * k).toFixed(1) + '" text-anchor="middle" ' +
          'fill="#65727c" style="font-size:' + fs(12) + 'px;font-weight:700">' + esc(it.sub) + "</text>";
      }
    });
    el.setAttribute("viewBox", "0 0 " + W + " " + H);
    el.innerHTML = s;
  }

  function renderChart1(info) {
    var c = info.c, b = info.b;
    var items = [
      { label: "우리 회사", sub: "최근 12개월", v: info.wrNow, txt: pct1(info.wrNow), fill: "#0e8c78" },
      { label: "같은 규모 평균", sub: nf.format(b.n) + "곳", v: b.wr.all, txt: pct1(b.wr.all), fill: "#c9d3cf" },
      { label: "상위 25% 평균", sub: "같은 규모", v: b.wr.p25, txt: pct1(b.wr.p25), fill: "#7fd9c6" },
      { label: "상위 10% 평균", sub: "같은 규모", v: b.wr.p10, txt: pct1(b.wr.p10), fill: "#2ee6c5" }
    ];
    barsSVG($("#dg-chart1"), items, { tickFmt: function (v) { return (Math.round(v * 10) / 10) + "%"; } });
    $("#dg-chart1-sub").textContent = "같은 규모(12개월 참여 " + rangeTxt(b) + ") 업체와 비교";
    $("#dg-chart1-note").innerHTML = "성공률 = <b>참여 건수 대비 1순위 낙찰 건수</b>입니다(예정가 대비 낙찰률과 다른 지표). 참여가 많은 업체는 경쟁이 센 공고를 많이 뛰므로 성공률이 낮게 나오고, 그래서 같은 규모끼리 비교했습니다.";
  }

  function renderChart2(info) {
    var c = info.c, b = info.b;
    var me = c.amt12, med = b.amt12.med, p25 = b.amt12.p25, p10 = b.amt12.p10;
    var items = [
      { label: "우리 회사", sub: "최근 12개월", v: me, txt: eokText(me), fill: "#0e8c78" },
      { label: "같은 규모 중앙", sub: nf.format(b.n) + "곳", v: med, txt: eokText(med), fill: "#c9d3cf" },
      { label: "상위 25% 평균", sub: "같은 규모", v: p25, txt: eokText(p25), fill: "#7fd9c6" },
      { label: "상위 10% 평균", sub: "같은 규모", v: p10, txt: eokText(p10), fill: "#2ee6c5" }
    ];
    barsSVG($("#dg-chart2"), items, { tickFmt: function (v) { return eok(v).n + eok(v).u; } });
    var posTxt = c.amtTop != null ? "낙찰액 " + rankTxt(c.amtTop) : "순위 계산 불가(낙찰액 0)";
    $("#dg-chart2-note").innerHTML = "단가계약은 금액 합계에서 뺐습니다. 우리 회사는 <b>" + esc(posTxt) + "</b>.";
  }

  function renderLoss(info) {
    var c = info.c;
    var items = [];

    items.push({
      cls: c.u12 === 0 ? "ok" : "",
      n: fmtInt(c.u12),
      p: c.p12 ? pct1(100 * c.u12 / c.p12) : "—",
      t: "낙찰하한 미달",
      d: "최근 12개월 참여 중 예가 아래로 써서 순위에 못 든 건" +
        (c.gapU != null ? " — 그때 우리는 낙찰자보다 평균 " + Math.abs(c.gapU).toFixed(1) + "% 낮게 썼습니다" : "") +
        " (4년 " + fmtInt(c.u) + "건)"
    });
    items.push({
      cls: c.r212 === 0 ? "ok" : "",
      n: fmtInt(c.r212),
      p: c.p12 ? pct1(100 * c.r212 / c.p12) : "—",
      t: "2순위 — 아깝게 놓친 건",
      d: "지금 쓰는 금액보다 조금만 낮았으면 1순위였던 건" +
        (c.gapR2 != null ? " — 낙찰자보다 평균 " + Math.abs(c.gapR2).toFixed(1) + "% 높았습니다" : "") +
        " (4년 " + fmtInt(c.r2) + "건)"
    });
    items.push({
      cls: info.lostValid === 0 ? "ok" : "",
      n: fmtInt(info.lostValid),
      p: c.p12 ? pct1(100 * info.lostValid / c.p12) : "—",
      t: "유효 투찰이었지만 순위 밖",
      d: "자격 미달·예가 초과 없이 정상 투찰했으나 순위에 못 든 건 (최근 12개월)"
    });

    var extra = "";
    if (c.rateAvg != null) {
      extra = '<p class="dg-loss-foot">낙찰받은 건의 평균 낙찰률(예정가 대비)은 <b>' + esc(pct1(c.rateAvg)) +
        "</b>입니다. 예가가 어디로 떨어지는지에 대한 감각이 이 숫자에 드러납니다.</p>";
    }
    $("#dg-loss").innerHTML = items.map(function (x) {
      return '<div class="dg-loss-item ' + x.cls + '"><span class="n">' + esc(x.n) + "<small>건</small></span>" +
        '<span class="p">' + esc(x.p) + "</span>" +
        '<span class="t"><b>' + esc(x.t) + "</b><span>" + esc(x.d) + "</span></span></div>";
    }).join("") + extra;
  }

  function renderOrgs(info) {
    var c = info.c, d = state.data;
    var orgs = (c.orgs || []).filter(function (o) { return o[1] >= 3; }).slice(0, 3);
    var box = $("#dg-orgs");
    if (!orgs.length) { box.innerHTML = ""; box.hidden = true; return; }
    box.hidden = false;
    var rows = orgs.map(function (o) {
      var nm = d.meta.orgList[o[0]] || "—";
      var gap = o[3];
      var cls = gap == null ? "" : (gap > 0 ? "up" : "dn");
      var gapTxt = gap == null ? "—" : (gap > 0 ? "+" + gap.toFixed(1) + "%" : gap.toFixed(1) + "%");
      var readTxt = gap == null ? "" :
        (gap > 0 ? "낙찰자보다 높게 씀" : "낙찰자보다 낮게 써 하한 미달");
      return '<div class="dg-org-row"><div class="nm">' + esc(nm) + "<i>참여 " + fmtInt(o[1]) + "건 · 낙찰 " +
        fmtInt(o[2]) + "건" + (readTxt ? " · " + esc(readTxt) : "") + "</i></div>" +
        '<span class="gap ' + cls + '">' + esc(gapTxt) + "</span></div>";
    }).join("");
    box.innerHTML = "<h4>주력 발주처에서 얼마나 어긋났나</h4>" +
      "<p>같은 발주처에서 낙찰자 투찰가와 우리 투찰가의 평균 차이입니다. 0%에 가까울수록 가격을 잘 맞춘 것입니다.</p>" + rows;
  }

  function renderSteps(info) {
    var c = info.c, b = info.b, pts = info.pts;
    var steps = [];

    if (c.p12 < 3) {
      $("#dg-steps").innerHTML = '<li class="dg-step"><div class="dg-step-h"><span class="when">기록이 적습니다</span>' +
        "<h4>단계별 목표는 내지 않았습니다</h4></div><p>최근 12개월 참여가 <b>" + fmtInt(c.p12) + "건</b>이라 " +
        "성공률·목표선을 계산하면 숫자가 우연에 좌우됩니다. 4년 전체 기록은 참여 <b>" + fmtInt(c.p) + "건</b> · 1순위 낙찰 <b>" +
        fmtInt(c.w) + "건</b>입니다. 상담에서 공고를 함께 고르면 그때 어디를 맞출지 정합니다.</p></li>";
      return;
    }

    steps.push({
      when: "1단계 · 1개월",
      t: "낙찰하한 미달 0건으로 — 자격부터 살리기",
      d: c.u12 > 0
        ? "최근 12개월 참여 <b>" + fmtInt(c.p12) + "건</b> 가운데 <b>" + fmtInt(c.u12) + "건(" + pct1(c.p12 ? 100 * c.u12 / c.p12 : null) +
          ")</b>이 예가 아래로 써서 순위에도 못 들었습니다. 이 건들을 빼고 보면 유효 투찰 " + fmtInt(info.valid12) + "건 중 <b>" +
          pct1(info.wrValid) + "</b>가 낙찰받았습니다 — 화면의 " + pct1(info.wrNow) + "는 이 " + fmtInt(c.u12) +
          "건에 가려진 값입니다. 첫 달 과제는 그 " + fmtInt(c.u12) + "건을 자격이 살아 있는 투찰로 바꾸는 것입니다."
        : "최근 12개월 하한 미달이 <b>0건</b>입니다. 이 상태를 유지하면서 다음 단계로 갑니다.",
      tar: [
        { k: "하한 미달", v: fmtInt(c.u12) + "건 → 0건" },
        { k: "자격이 살아 있는 투찰", v: pct1(c.p12 ? 100 * info.valid12 / c.p12 : null) + " → 100%" }
      ]
    });

    steps.push({
      when: "2단계 · 3개월",
      t: "2순위를 1순위로 — 가격 한 칸 맞추기",
      d: "12개월에 <b>" + fmtInt(c.r212) + "건</b>이 2순위였습니다" +
        (c.gapR2 != null ? " (낙찰자보다 평균 " + Math.abs(c.gapR2).toFixed(1) + "% 높음)" : "") +
        ". 주력 발주처 " + (c.orgs && c.orgs[0] ? "<b>" + esc(state.data.meta.orgList[c.orgs[0][0]] || "") + "</b>" : "") +
        "처럼 참여가 몰린 곳의 사정률 폭을 좁혀, 이 건들을 1순위로 바꾸는 단계입니다.",
      tar: [
        { k: "2순위", v: fmtInt(c.r212) + "건 → 1순위" },
        { k: "낙찰 건수(환산)", v: fmtInt(c.w12) + " → " + fmtInt(c.w12 + c.r212) + "건" }
      ]
    });

    steps.push({
      when: "3단계 · 6~12개월",
      t: "같은 규모 상위 25% 궤도에 올리기",
      d: "최근 12개월 참여 " + rangeTxt(b) + "인 업체 " + nf.format(b.n) + "곳의 상위 25% 평균 낙찰 성공률은 <b>" +
        pct1(b.wr.p25) + "</b>입니다. 참여 건수와 건당 금액을 그대로 두고 이 성공률까지 올리면 " +
        (info.avgWin != null ? "연 <b>" + eokText(pts[2].amt) + "</b> 규모가 됩니다."
          : "낙찰 건수가 " + fmtInt(Math.round(c.p12 * b.wr.p25 / 100)) + "건이 됩니다(최근 12개월 낙찰이 없어 금액 환산은 내지 않습니다).") +
        " 그다음 목표선이 상위 10%(" + pct1(b.wr.p10) + ")입니다.",
      tar: info.avgWin != null ? [
        { k: "성공률", v: pct1(info.wrNow) + " → " + pct1(b.wr.p25) },
        { k: "연 낙찰액(환산)", v: eokText(c.amt12) + " → " + eokText(pts[2].amt) }
      ] : [
        { k: "성공률", v: pct1(info.wrNow) + " → " + pct1(b.wr.p25) },
        { k: "낙찰 건수(환산)", v: fmtInt(c.w12) + " → " + fmtInt(Math.round(c.p12 * b.wr.p25 / 100)) + "건" }
      ]
    });

    $("#dg-steps").innerHTML = steps.map(function (s) {
      return '<li class="dg-step"><div class="dg-step-h"><span class="when">' + esc(s.when) + "</span><h4>" + esc(s.t) + "</h4></div>" +
        "<p>" + s.d + "</p><div class=\"tar\">" +
        s.tar.map(function (t) { return "<span><i>" + esc(t.k) + "</i>" + esc(t.v) + "</span>"; }).join("") +
        "</div></li>";
    }).join("");
  }

  /* Before/After 궤적 */
  function renderChart3(info) {
    var el = $("#dg-chart3");
    var pts = info.pts;
    var fig = el.closest ? el.closest("figure") : null;
    var maxAmt = Math.max.apply(null, pts.map(function (p) { return p.amt || 0; }));
    if (info.c.p12 < 3 || !maxAmt) {
      if (fig) fig.hidden = true;
      return;
    }
    if (fig) fig.hidden = false;
    var u = svgUnits(el, 720, 0.72);
    var W = u.W, H = u.H, k = u.k;
    var fs = function (v) { return (v * k).toFixed(1); };
    var padL = 48 * k, padR = 16 * k, padT = 34 * k, padB = 78 * k;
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

    pts.forEach(function (p, i) {
      var cx = X(i), cy = Y(p.amt);
      s += '<circle cx="' + cx.toFixed(1) + '" cy="' + cy.toFixed(1) + '" r="' + (5.5 * k).toFixed(1) + '" fill="#fff" stroke="#0e8c78" stroke-width="2.4"/>';
      if (p.amt != null && p.amt > 0) {
        var first = i === 0, last = i === pts.length - 1;
        var ax = first ? cx + 3 * k : (last ? cx - 3 * k : cx);
        s += '<text x="' + ax.toFixed(1) + '" y="' + (cy - 12 * k).toFixed(1) + '" text-anchor="' +
          (first ? "start" : (last ? "end" : "middle")) + '" ' +
          'fill="#0b1420" style="font-size:' + fs(14.5) + 'px;font-weight:900">' + esc(eokText(p.amt)) + "</text>";
      }
      var anc = i === 0 ? "start" : (i === pts.length - 1 ? "end" : "middle");
      s += '<text x="' + cx.toFixed(1) + '" y="' + (padT + chartH + 22 * k).toFixed(1) + '" text-anchor="' + anc + '" ' +
        'fill="#16232f" style="font-size:' + fs(13.5) + 'px;font-weight:900">' + esc(p.label) + "</text>";
      s += '<text x="' + cx.toFixed(1) + '" y="' + (padT + chartH + 38 * k).toFixed(1) + '" text-anchor="' + anc + '" ' +
        'fill="#65727c" style="font-size:' + fs(11.5) + 'px;font-weight:700">' + esc(p.sub) + "</text>";
      if (p.rate != null) {
        s += '<text x="' + cx.toFixed(1) + '" y="' + (padT + chartH + 55 * k).toFixed(1) + '" text-anchor="' + anc + '" ' +
          'fill="#0e8c78" style="font-size:' + fs(12.5) + 'px;font-weight:900">성공률 ' + esc(pct1(p.rate)) + "</text>";
      }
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
      "진단: 4년 참여 " + fmtInt(c.p) + "건 · 1순위 낙찰 " + fmtInt(c.w) + "건",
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
        esc(bizFmt(h.biz)) + " · 4년 참여 " + fmtInt(h.p) + "건</span></button></li>";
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
