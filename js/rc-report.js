/* ============================================================
   우리회사 입찰 성적표 — 2026 통계 자료 엑셀 (메인 페이지 팝업의 내려받기 버튼)
   ------------------------------------------------------------
   · 공개 자료만 씁니다: data/diagnose-index.json (무료 진단·성적표와 같은 집계)
     + 그 업체의 공개 업체 페이지(company/{사업자번호}/)에 있는 낙찰 내역 표.
     사정률 분석·관리자 자료·Firebase 비공개 자료는 쓰지 않습니다.
   · 그래프 5개는 브라우저 캔버스로 그려 그림으로 넣습니다(엑셀 도구가 차트를 직접 못 만듦).
   · 그래프 6개(연도별 건수·연도별 금액·결과 구성·업종별·발주처별·전국 비교)
   · 시트: 요약(그래프) / 연도별 / 결과 구성 / 업종별 / 발주처별 / 전국 비교 / 낙찰 내역 / 자료 설명
   ============================================================ */
(function (root) {
  'use strict';
  var FONT = 'Pretendard, "Apple SD Gothic Neo", "Malgun Gothic", "Noto Sans KR", "WenQuanYi Zen Hei", sans-serif';
  var C = { ink: '#14202a', sub: '#5d6b74', line: '#e3e9ec', green: '#0b3d2e', mint: '#19b394', mint2: '#7fdcc4',
    gold: '#f3c969', red: '#e8523f', amber: '#f0a02b', gray: '#b9c3c8', bg: '#ffffff' };
  var UN = '확인 불가';

  /* ---------- 숫자 ---------- */
  function nf(n) { return n == null || isNaN(n) ? UN : Number(n).toLocaleString('ko-KR'); }
  function won(man) { // 만원 → 읽기 쉬운 표기
    if (man == null) return UN;
    if (!man) return '0';
    if (man >= 10000) return (man / 10000).toFixed(man >= 100000 ? 0 : 1) + '억';
    return nf(Math.round(man)) + '만';
  }
  function rankTxt(v) { return v == null ? UN : (v < 1 ? '상위 1%' : (v >= 99.5 ? '최하위권' : '상위 ' + Math.round(v) + '%')); }
  function day(s) { var x = String(s || '').match(/(\d{4})-(\d{2})-(\d{2})/); return x ? x[1] + '.' + x[2] + '.' + x[3] : UN; }
  function bizFmt(b) { b = String(b || ''); return b.length === 10 ? b.slice(0, 3) + '-' + b.slice(3, 5) + '-' + b.slice(5) : b; }

  /* ---------- 자료 정리 ---------- */
  /* 지난 연도 성적표: 그 해 참여·낙찰·낙찰액은 그 연도 값, 평균 낙찰률은 수록 기간 값 */
  function yearKpi(c, yrs, y) {
    var i = yrs.indexOf(y), p = i >= 0 ? (c.pYear || [])[i] : null, w = i >= 0 && c.wYear ? c.wYear[i] : null, a = i >= 0 ? (c.amtYear || [])[i] : null;
    return [[y + '년 참여', p == null ? UN : nf(p) + '건'], [y + '년 낙찰', w == null ? UN : nf(w) + '건'],
      [y + '년 낙찰 비율', p && w != null ? (Math.round(1000 * w / p) / 10).toFixed(1) + '%' : UN],
      [y + '년 낙찰액', a == null ? UN : (a ? won(a) + '원' : '0원')],
      ['평균 낙찰률(수록 기간)', c.rateAvg != null ? c.rateAvg.toFixed(1) + '%' : UN],
      ['자료 기간', y + '.01.01~' + y + '.12.31']];
  }
  function facts(c, data, year) {
    var m = data.meta || {}, base = data.base || {}, yrs = m.years || [], inds = m.indList || [], orgList = m.orgList || [];
    var bk = (base.buckets || [])[c.bIdx] || null;
    var p12 = c.p12 || 0, w12 = c.w12 || 0, r2 = c.r212 || 0, u = c.u12 || 0;
    var other = Math.max(0, p12 - w12 - r2 - u);
    var avgWin = c.w12 ? c.amt12 / c.w12 : null;
    return {
      period: day(m.dateFrom) + ' ~ ' + day(m.dateTo), to: day(m.dateTo), cut12: day(m.cut12),
      years: yrs.map(function (y, i) { return { y: y, p: (c.pYear || [])[i], w: c.wYear ? c.wYear[i] : null, a: (c.amtYear || [])[i] }; }),
      mix: [{ k: '낙찰', n: w12, col: C.mint }, { k: '2순위(아깝게 놓침)', n: r2, col: C.gold },
            { k: '하한 미달', n: u, col: C.red }, { k: '그 밖의 순위', n: other, col: C.gray }],
      mixTotal: p12,
      inds: (c.inds || []).map(function (x) { return { k: inds[x[0]] || '기타', p: x[1], w: x[2] }; }),
      orgs: (c.orgs || []).map(function (o) { return { k: orgList[o[0]] || '기타', p: o[1], w: o[2], gap: o[3] }; }),
      bucket: bk, base: base, avgWin: avgWin, year: year || '2026',
      kpi: (year && year !== '2026') ? yearKpi(c, yrs, year) : [
        ['최근 12개월 참여', nf(c.p12) + '건'], ['최근 12개월 낙찰', nf(c.w12) + '건'],
        ['낙찰 성공률', c.p12 ? (c.wr12 != null ? c.wr12.toFixed(1) + '%' : UN) : UN],
        ['최근 12개월 낙찰액', c.amt12 ? won(c.amt12) + '원' : '0원'],
        ['평균 낙찰률', c.rateAvg != null ? c.rateAvg.toFixed(1) + '%' : UN],
        ['낙찰액 전국 위치', rankTxt(c.amtTop)]
      ]
    };
  }

  /* ---------- 캔버스 그래프 (PPT 느낌: 흰 바탕·굵은 제목·여백) ---------- */
  var W = 1200, H = 680;
  function canvas(doc) {
    var cv = doc.createCanvas ? doc.createCanvas(W, H) : Object.assign(doc.createElement('canvas'), { width: W, height: H });
    var x = cv.getContext('2d');
    x.fillStyle = C.bg; x.fillRect(0, 0, W, H);
    return { cv: cv, x: x };
  }
  function head(x, t, s) {
    x.fillStyle = C.green; x.fillRect(0, 0, 14, H);
    x.fillStyle = C.ink; x.font = '800 44px ' + FONT; x.textBaseline = 'alphabetic'; x.fillText(t, 56, 78);
    if (s) { x.fillStyle = C.sub; x.font = '500 24px ' + FONT; x.fillText(s, 58, 118); }
  }
  function foot(x, t) { x.fillStyle = '#8a979e'; x.font = '400 18px ' + FONT; x.fillText(t, 58, H - 26); }
  function niceMax(v) { if (!(v > 0)) return 1; var p = Math.pow(10, Math.floor(Math.log10(v))); var s = [1, 2, 2.5, 5, 10]; for (var i = 0; i < s.length; i++) if (s[i] * p >= v) return s[i] * p; return 10 * p; }
  function roundRect(x, a, b, w, h, r) { r = Math.min(r, w / 2, Math.abs(h) / 2); x.beginPath(); x.moveTo(a + r, b); x.lineTo(a + w - r, b); x.quadraticCurveTo(a + w, b, a + w, b + r); x.lineTo(a + w, b + h); x.lineTo(a, b + h); x.lineTo(a, b + r); x.quadraticCurveTo(a, b, a + r, b); x.closePath(); x.fill(); }
  function legend(x, items, ax, ay) {
    x.font = '600 22px ' + FONT; var cx = ax;
    items.forEach(function (it) { x.fillStyle = it[1]; roundRect(x, cx, ay - 16, 22, 22, 5); x.fillStyle = C.ink; x.fillText(it[0], cx + 32, ay + 2); cx += 52 + x.measureText(it[0]).width; });
  }

  function yLabel(x, y, f, cx, B) { x.fillStyle = C.sub; x.textAlign = 'center'; x.font = '700 24px ' + FONT; x.fillText(y.y + (y.y === '2026' ? ' (~' + f.to.slice(5) + ')' : ''), cx, B + 36); }
  function ticks(m) { var l = Math.round(m / Math.pow(10, Math.floor(Math.log10(m))) * 10) / 10; return l === 2 ? 4 : 5; }
  function grid(x, L, R, T, B, n, left, right) {
    x.strokeStyle = C.line; x.lineWidth = 2; x.font = '500 20px ' + FONT;
    for (var i = 0; i <= n; i++) { var yy = B - (B - T) * i / n; x.beginPath(); x.moveTo(L, yy); x.lineTo(R, yy); x.stroke();
      x.fillStyle = C.sub; x.textAlign = 'right'; x.fillText(left(i / n), L - 14, yy + 7);
      if (right) { x.textAlign = 'left'; x.fillText(right(i / n), R + 14, yy + 7); } }
  }
  /* 그래프 1: 막대 = 낙찰 건수(왼쪽 눈금) · 선 = 입찰 참여 건수(오른쪽 눈금) */
  function chartYears(doc, f) {
    var g = canvas(doc), x = g.x; head(x, '연도별 입찰 참여와 낙찰 건수', '막대 = 낙찰 건수 · 선 = 입찰 참여 건수');
    legend(x, [['낙찰 건수', C.mint2], ['입찰 참여 건수', C.green]], W - 470, 118);
    var L = 110, R = W - 120, T = 190, B = H - 90, ys = f.years;
    var mw = niceMax(Math.max.apply(null, ys.map(function (y) { return y.w || 0; }).concat([1])));
    var mp = niceMax(Math.max.apply(null, ys.map(function (y) { return y.p || 0; }).concat([1])));
    grid(x, L, R, T, B, ticks(mw), function (t) { return nf(mw * t); }, function (t) { return nf(mp * t); });
    x.save(); x.fillStyle = C.sub; x.font = '600 18px ' + FONT; x.textAlign = 'left'; x.fillText('낙찰(건)', L - 90, T - 22); x.textAlign = 'right'; x.fillText('참여(건)', R + 100, T - 22); x.restore();
    var bw = (R - L) / ys.length, pts = [];
    ys.forEach(function (y, i) {
      var cx = L + bw * i + bw / 2, h = y.w == null ? 0 : (B - T) * y.w / mw;
      x.fillStyle = C.mint2; if (h > 0) roundRect(x, cx - bw * 0.26, B - h, bw * 0.52, h, 10);
      var inside = h >= 56; x.fillStyle = y.w == null ? C.sub : (inside ? '#0B3D2E' : C.ink); x.textAlign = 'center'; x.font = '800 28px ' + FONT;
      x.fillText(y.w == null ? UN : '낙찰 ' + nf(y.w) + '건', cx, inside ? B - 22 : B - h - 14);
      yLabel(x, y, f, cx, B);
      if (y.p != null) pts.push([cx, B - (B - T) * y.p / mp, y.p]);
    });
    x.strokeStyle = C.green; x.lineWidth = 6; x.beginPath(); pts.forEach(function (p, i) { i ? x.lineTo(p[0], p[1]) : x.moveTo(p[0], p[1]); }); x.stroke();
    pts.forEach(function (p) { x.fillStyle = '#fff'; x.beginPath(); x.arc(p[0], p[1], 11, 0, 7); x.fill(); x.strokeStyle = C.green; x.lineWidth = 5; x.stroke();
      var tx = '참여 ' + nf(p[2]) + '건'; x.font = '800 22px ' + FONT; var tw = x.measureText(tx).width; x.fillStyle = 'rgba(255,255,255,.92)'; roundRect(x, p[0] - tw / 2 - 8, p[1] - 58, tw + 16, 32, 8); x.fillStyle = C.green; x.textAlign = 'center'; x.fillText(tx, p[0], p[1] - 34); });
    x.textAlign = 'left'; foot(x, '자료: 나라장터 폐기물 용역 개찰결과 ' + f.period + ' · 낙찰 = 1순위 낙찰');
    return g.cv;
  }
  /* 그래프 2: 막대 = 낙찰 금액 */
  function chartAmt(doc, f) {
    var g = canvas(doc), x = g.x; head(x, '연도별 낙찰 금액', '막대 = 그해 낙찰 금액 합계(원)');
    var L = 130, R = W - 70, T = 170, B = H - 90, ys = f.years;
    var ma = niceMax(Math.max.apply(null, ys.map(function (y) { return y.a || 0; }).concat([1])));
    grid(x, L, R, T, B, ticks(ma), function (t) { return won(ma * t); });
    var bw = (R - L) / ys.length;
    ys.forEach(function (y, i) {
      var cx = L + bw * i + bw / 2, h = y.a == null ? 0 : (B - T) * y.a / ma;
      x.fillStyle = C.green; if (h > 0) roundRect(x, cx - bw * 0.28, B - h, bw * 0.56, h, 10);
      x.fillStyle = y.a == null ? C.sub : C.green; x.textAlign = 'center'; x.font = '800 26px ' + FONT;
      x.fillText(y.a == null ? UN : won(y.a) + '원', cx, B - h - 14);
      yLabel(x, y, f, cx, B);
    });
    x.textAlign = 'left'; foot(x, '자료: 나라장터 낙찰정보 ' + f.period + ' · 단가계약 제외');
    return g.cv;
  }

  function chartMix(doc, f) {
    var g = canvas(doc), x = g.x; head(x, '최근 12개월 참여 결과', f.cut12 + ' ~ ' + f.to + ' · 참여 ' + nf(f.mixTotal) + '건');
    var cx = 360, cy = 400, R = 190, r = 112, a0 = -Math.PI / 2, tot = f.mixTotal || 0;
    if (!tot) { x.fillStyle = C.sub; x.font = '600 30px ' + FONT; x.fillText('최근 12개월 참여 기록이 없습니다', 160, 380); return g.cv; }
    f.mix.forEach(function (s) { if (!s.n) return; var a1 = a0 + 2 * Math.PI * s.n / tot; x.fillStyle = s.col; x.beginPath(); x.moveTo(cx, cy); x.arc(cx, cy, R, a0, a1); x.closePath(); x.fill(); a0 = a1; });
    x.fillStyle = '#fff'; x.beginPath(); x.arc(cx, cy, r, 0, 7); x.fill();
    x.textAlign = 'center'; x.fillStyle = C.ink; x.font = '900 56px ' + FONT;
    x.fillText((100 * (f.mix[0].n) / tot).toFixed(1) + '%', cx, cy + 10); x.fillStyle = C.sub; x.font = '600 22px ' + FONT; x.fillText('낙찰 비율', cx, cy + 44);
    x.textAlign = 'left'; var ly = 230;
    f.mix.forEach(function (s) { x.fillStyle = s.col; roundRect(x, 650, ly - 26, 34, 34, 8); x.fillStyle = C.ink; x.font = '700 28px ' + FONT; x.fillText(s.k, 702, ly);
      x.fillStyle = C.sub; x.font = '800 30px ' + FONT; var t = nf(s.n) + '건 · ' + (100 * s.n / tot).toFixed(1) + '%'; x.fillText(t, 702, ly + 40); ly += 100; });
    foot(x, '하한 미달 = 투찰가가 낙찰하한선 아래 · 2순위 = 1순위 바로 다음');
    return g.cv;
  }

  function hbar(doc, title, sub, rows, note) {
    var g = canvas(doc), x = g.x; head(x, title, sub);
    if (!rows.length) { x.fillStyle = C.sub; x.font = '600 30px ' + FONT; x.fillText('기록이 없습니다', 120, 380); return g.cv; }
    rows = rows.slice(0, 6);
    var L = 360, R = W - 90, T = 170, rowH = Math.min(78, (H - 120 - T) / rows.length);
    var mx = niceMax(Math.max.apply(null, rows.map(function (r) { return r.p || 0; }).concat([1])));
    legend(x, [['참여', C.mint2], ['낙찰', C.green]], W - 330, 140);
    rows.forEach(function (r, i) {
      var y = T + 30 + i * rowH, wp = (R - L) * (r.p || 0) / mx, ww = (R - L) * (r.w || 0) / mx;
      x.fillStyle = C.ink; x.font = '700 24px ' + FONT; x.textAlign = 'right';
      var nm = r.k.length > 13 ? r.k.slice(0, 12) + '…' : r.k; x.fillText(nm, L - 20, y + 30);
      x.textAlign = 'left'; x.fillStyle = C.mint2; roundRect(x, L, y + 4, Math.max(4, wp), rowH * 0.62, 8);
      x.fillStyle = C.green; roundRect(x, L, y + 4 + rowH * 0.18, Math.max(r.w ? 4 : 0, ww), rowH * 0.26, 5);
      x.fillStyle = C.ink; x.font = '700 22px ' + FONT; x.fillText(nf(r.p) + ' / ' + nf(r.w) + '건', L + Math.max(4, wp) + 14, y + 30);
    });
    foot(x, note);
    return g.cv;
  }

  function chartBench(doc, f, c) {
    var g = canvas(doc), x = g.x, b = f.bucket;
    var lab = b ? ('같은 규모 업체(4년 참여 ' + b.lo + (b.hi ? '~' + b.hi : '건 이상') + (b.hi ? '건' : '') + ', ' + nf(b.n) + '곳)와 비교') : '전국 비교';
    head(x, '낙찰 성공률 — 전국 비교', lab);
    var rows = [['우리 회사', c.p12 ? c.wr12 : null, C.gold]];
    if (b && b.wr) rows.push(['구간 중앙값', b.wr.med, C.gray], ['구간 상위 25%', b.wr.p25, C.mint2], ['구간 상위 10%', b.wr.p10, C.mint]);
    var mx = niceMax(Math.max.apply(null, rows.map(function (r) { return r[1] || 0; }).concat([1])));
    var L = 110, R = W - 110, B = H - 120, T = 190, bw = (R - L) / rows.length;
    x.strokeStyle = C.line; x.lineWidth = 2; x.beginPath(); x.moveTo(L, B); x.lineTo(R, B); x.stroke();
    rows.forEach(function (r, i) {
      var cx = L + bw * i + bw / 2, h = r[1] == null ? 0 : (B - T) * r[1] / mx;
      x.fillStyle = r[2]; roundRect(x, cx - bw * 0.28, B - h, bw * 0.56, h, 12);
      x.textAlign = 'center'; x.fillStyle = C.ink; x.font = '900 34px ' + FONT; x.fillText(r[1] == null ? UN : r[1].toFixed(1) + '%', cx, B - h - 16);
      x.fillStyle = i ? C.sub : C.ink; x.font = (i ? '600' : '800') + ' 24px ' + FONT; x.fillText(r[0], cx, B + 38);
    });
    x.textAlign = 'left';
    foot(x, '성공률 = 최근 12개월 낙찰 ÷ 참여 · 전국 위치 ' + rankTxt(c.wr12Top) + ' · 낙찰액 ' + rankTxt(c.amtTop));
    return g.cv;
  }

  function toPng(cv) {
    if (cv.toDataURL) return cv.toDataURL('image/png');
    return 'data:image/png;base64,' + cv.toBuffer('image/png').toString('base64');
  }

  /* ---------- 업체 페이지의 낙찰 내역 표 (공개) ---------- */
  function parseAwards(html) {
    if (!html) return [];
    var doc = root.DOMParser ? new root.DOMParser().parseFromString(html, 'text/html') : null;
    var out = [];
    if (doc) {
      var t = doc.querySelector('table'); if (!t) return [];
      t.querySelectorAll('tr').forEach(function (tr, i) {
        if (!i) return; var td = tr.querySelectorAll('td'); if (td.length < 5) return;
        out.push([td[0].textContent.trim(), td[1].textContent.trim(), td[2].textContent.replace(/[^0-9]/g, ''), td[3].textContent.trim(), td[4].textContent.trim()]);
      });
      var h = doc.querySelector('h2'); out.title = h ? h.textContent.trim() : '';
    } else {
      var tb = (html.match(/<table[\s\S]*?<\/table>/) || [''])[0], strip = function (z) { return z.replace(/<[^>]+>/g, '').replace(/&amp;/g, '&').replace(/\s+/g, ' ').trim(); };
      (tb.match(/<tr[\s\S]*?<\/tr>/g) || []).slice(1).forEach(function (tr) { var td = tr.match(/<td[\s\S]*?<\/td>/g) || []; if (td.length < 5) return;
        out.push([strip(td[0]), strip(td[1]), strip(td[2]).replace(/[^0-9]/g, ''), strip(td[3]), strip(td[4])]); });
      var hh = html.match(/<h2[^>]*>([\s\S]*?)<\/h2>/); out.title = hh ? strip(hh[1]) : '';
    }
    return out;
  }

  /* ---------- 엑셀 ---------- */
  async function build(opts) {
    var XL = opts.ExcelJS, c = opts.c, data = opts.data, doc = opts.doc || root.document;
    var f = facts(c, data, opts.year), wb = new XL.Workbook();
    wb.creator = '입찰 터미널'; wb.created = new Date();
    var G = 'FF0B3D2E', GOLD = 'FFF3C969', MINT = 'FFE8F7F2', LINE = 'FFD5DDE1';
    function box(cell) { cell.border = { top: { style: 'thin', color: { argb: LINE } }, bottom: { style: 'thin', color: { argb: LINE } }, left: { style: 'thin', color: { argb: LINE } }, right: { style: 'thin', color: { argb: LINE } } }; }
    function title(ws, cols, t, s) {
      ws.mergeCells(1, 1, 1, cols); var a = ws.getCell(1, 1); a.value = t; a.font = { bold: true, size: 16, color: { argb: 'FFFFFFFF' } };
      a.fill = { type: 'pattern', pattern: 'solid', fgColor: { argb: G } }; a.alignment = { vertical: 'middle', indent: 1 }; ws.getRow(1).height = 32;
      ws.mergeCells(2, 1, 2, cols); a = ws.getCell(2, 1); a.value = s; a.font = { size: 10, color: { argb: 'FF5D6B74' } }; a.alignment = { indent: 1 };
    }
    function table(ws, r0, head, rows, fmts) {
      head.forEach(function (h, i) { var x = ws.getCell(r0, i + 1); x.value = h; x.font = { bold: true, color: { argb: 'FFFFFFFF' } };
        x.fill = { type: 'pattern', pattern: 'solid', fgColor: { argb: 'FF1F5C48' } }; x.alignment = { horizontal: i ? 'center' : 'left', vertical: 'middle', wrapText: true }; box(x); });
      ws.getRow(r0).height = 22;
      rows.forEach(function (row, ri) { row.forEach(function (v, i) { var x = ws.getCell(r0 + 1 + ri, i + 1);
        x.value = v == null ? UN : v; box(x);
        if (ri % 2) x.fill = { type: 'pattern', pattern: 'solid', fgColor: { argb: MINT } };
        if (typeof x.value === 'number') { x.numFmt = (fmts && fmts[i]) || '#,##0'; x.alignment = { horizontal: 'right' }; }
        else if (x.value === UN) { x.font = { italic: true, color: { argb: 'FF9AA5AB' } }; x.alignment = { horizontal: 'right' }; } }); });
      return r0 + rows.length + 2;
    }
    var src = '자료: 나라장터 폐기물 용역 개찰결과 ' + f.period + ' · 입찰 터미널 집계 · 금액은 만원 단위 · 기록이 없는 값은 "확인 불가"';

    /* 요약 */
    var ws = wb.addWorksheet('요약', { views: [{ showGridLines: false }], pageSetup: { paperSize: 9, orientation: 'landscape', fitToPage: true, fitToWidth: 1, fitToHeight: 0 } });
    ws.columns = [{ width: 2 }].concat(Array.from({ length: 16 }, function () { return { width: 9.5 }; }));
    ws.mergeCells('B1:Q1'); var t1 = ws.getCell('B1'); t1.value = '입찰 터미널 · ' + f.year + ' 전국 폐기물 업체 낙찰 기록'; t1.font = { bold: true, size: 22, color: { argb: 'FFFFFFFF' } };
    t1.fill = { type: 'pattern', pattern: 'solid', fgColor: { argb: G } }; t1.alignment = { vertical: 'middle', indent: 1 }; ws.getRow(1).height = 46;
    ws.mergeCells('B2:Q2'); var t2 = ws.getCell('B2'); t2.value = c.name + '   ·   ' + bizFmt(c.biz) + '   ·   ' + (c.act || c.reg || UN);
    t2.font = { bold: true, size: 15, color: { argb: 'FF1B1B1B' } }; t2.fill = { type: 'pattern', pattern: 'solid', fgColor: { argb: GOLD } }; t2.alignment = { vertical: 'middle', indent: 1 }; ws.getRow(2).height = 30;
    ws.mergeCells('B3:Q3'); ws.getCell('B3').value = '자료 기간 ' + f.period + ' · 만든 날 ' + new Date().toLocaleDateString('ko-KR'); ws.getCell('B3').font = { size: 10, color: { argb: 'FF5D6B74' } };
    f.kpi.forEach(function (k, i) { var c1 = 4 + i * 2;
      ws.mergeCells(5, c1, 5, c1 + 1); ws.mergeCells(6, c1, 6, c1 + 1);
      var a = ws.getCell(5, c1); a.value = k[0]; a.font = { size: 9, bold: true, color: { argb: 'FF5D6B74' } }; a.alignment = { horizontal: 'center' };
      var v = ws.getCell(6, c1); v.value = k[1]; v.font = { size: 15, bold: true, color: { argb: G } }; v.alignment = { horizontal: 'center' };
      [a, v].forEach(function (z) { z.fill = { type: 'pattern', pattern: 'solid', fgColor: { argb: MINT } }; }); });
    ws.getRow(6).height = 28;
    var charts = [chartYears(doc, f), chartAmt(doc, f), chartMix(doc, f),
      hbar(doc, '업종별 참여와 낙찰', '수록 기간 ' + f.period, f.inds, '업종 = 공고 이름으로 나눈 입찰 터미널 분류'),
      hbar(doc, '주요 발주처별 참여와 낙찰', '참여가 많은 발주처 순', f.orgs, '발주처 = 공고를 낸 기관'),
      chartBench(doc, f, c)];
    var pos = [['B8', 'I24'], ['J8', 'Q24'], ['B26', 'I42'], ['J26', 'Q42'], ['B44', 'I60'], ['J44', 'Q60']];
    charts.forEach(function (cv, i) { var id = wb.addImage({ base64: toPng(cv), extension: 'png' }); ws.addImage(id, pos[i][0] + ':' + pos[i][1]); });
    ws.mergeCells('B62:Q66'); var nt = ws.getCell('B62');
    nt.value = '읽는 법\n· 참여 = 개찰결과에 이름이 있는 공고 수\n· 낙찰 = 1순위로 낙찰된 공고 수\n· 하한 미달 = 투찰가가 낙찰하한선 아래\n· 그래프 밑 자료는 시트 탭(연도별·결과 구성·업종별·발주처별·전국 비교·낙찰 내역)에 있습니다';
    nt.alignment = { wrapText: true, vertical: 'top' }; nt.font = { size: 10, color: { argb: 'FF34444C' } };
    ws.mergeCells('B68:Q68'); ws.getCell('B68').value = src; ws.getCell('B68').font = { size: 9, color: { argb: 'FF7A868C' } };

    /* 백데이터 시트들 */
    function sheet(name, cols, t, head, rows, fmts, extra) {
      var s = wb.addWorksheet(name, { views: [{ showGridLines: false, state: 'frozen', ySplit: 3 }] });
      s.columns = cols.map(function (w) { return { width: w }; });
      title(s, cols.length, t, src);
      var r = table(s, 3, head, rows, fmts);
      if (extra) extra(s, r);
      return s;
    }
    sheet('연도별', [14, 14, 14, 16, 16, 30], '연도별 입찰 참여 · 낙찰 건수 · 낙찰 금액', ['연도', '참여 건수', '낙찰 건수', '낙찰 비율(%)', '낙찰액(만원)', '비고'],
      f.years.map(function (y) { return [y.y + '년', y.p, y.w, y.p && y.w != null ? Math.round(1000 * y.w / y.p) / 10 : null, y.a, y.y === '2026' ? '2026.01.01~' + f.to : '']; }), [null, '#,##0', '#,##0', '0.0', '#,##0']);
    sheet('결과 구성', [22, 14, 12, 34], '최근 12개월 참여 결과 (' + f.cut12 + ' ~ ' + f.to + ')', ['결과', '건수', '비율(%)', '설명'],
      f.mix.map(function (m) { return [m.k, m.n, f.mixTotal ? Math.round(1000 * m.n / f.mixTotal) / 10 : null,
        { '낙찰': '1순위 낙찰', '2순위(아깝게 놓침)': '1순위 바로 다음', '하한 미달': '투찰가가 낙찰하한선 아래', '그 밖의 순위': '3순위 이하 등' }[m.k] || '']; })
        .concat([['합계', f.mixTotal, f.mixTotal ? 100 : null, '최근 12개월 참여']]), [null, '#,##0', '0.0']);
    sheet('업종별', [20, 14, 14, 14], '업종별 참여와 낙찰 (수록 기간)', ['업종', '참여 건수', '낙찰 건수', '낙찰 비율(%)'],
      f.inds.map(function (r) { return [r.k, r.p, r.w, r.p ? Math.round(1000 * r.w / r.p) / 10 : null]; }), [null, '#,##0', '#,##0', '0.0']);
    sheet('발주처별', [34, 14, 14, 22], '주요 발주처별 참여와 낙찰 (수록 기간)', ['발주처', '참여 건수', '낙찰 건수', '낙찰자와의 평균 오차(%)'],
      f.orgs.map(function (r) { return [r.k, r.p, r.w, r.gap]; }), [null, '#,##0', '#,##0', '+0.0;-0.0;0.0']);
    var b = f.bucket, bs = f.base || {};
    sheet('전국 비교', [26, 16, 16, 16, 16], '전국 비교 — 같은 규모 구간과 전국', ['항목', '우리 회사', '구간 중앙값', '구간 상위 25%', '구간 상위 10%'], [
      ['최근 12개월 낙찰 성공률(%)', c.p12 ? c.wr12 : null, b && b.wr ? b.wr.med : null, b && b.wr ? b.wr.p25 : null, b && b.wr ? b.wr.p10 : null],
      ['최근 12개월 낙찰액(만원)', c.amt12, b && b.amt12 ? b.amt12.med : null, b && b.amt12 ? b.amt12.p25 : null, b && b.amt12 ? b.amt12.p10 : null],
      ['성공률 전국 위치', rankTxt(c.wr12Top), '', '', ''], ['낙찰액 전국 위치', rankTxt(c.amtTop), '', '', ''],
      ['하한 미달 비율(4년, %)', c.uRatio, bs.under ? bs.under.med : null, '', ''],
      ['비교 구간', b ? ('4년 참여 ' + b.lo + (b.hi ? '~' + b.hi + '건' : '건 이상') + ' · ' + nf(b.n) + '곳') : UN, '', '', '']
    ], [null, '#,##0.0', '#,##0.0', '#,##0.0', '#,##0.0']);

    var aw = opts.awards || [];
    sheet('낙찰 내역', [46, 30, 16, 11, 13], aw.title || '낙찰 내역', ['공고명', '발주기관', '낙찰금액(원)', '낙찰률', '낙찰일'],
      aw.length ? aw.map(function (r) { return [r[0], r[1], r[2] ? Number(r[2]) : null, r[3], r[4]]; }) : [[UN + ' — 공개 업체 페이지에 낙찰 내역이 없습니다', '', '', '', '']]);
    var ex = wb.addWorksheet('자료 설명', { views: [{ showGridLines: false }] }); ex.columns = [{ width: 22 }, { width: 80 }];
    title(ex, 2, '자료 설명', src);
    [['자료', '나라장터 폐기물 용역 개찰결과 상세 · 낙찰정보 (' + f.period + '), 입찰 터미널 집계'],
     ['참여·낙찰·하한 미달·2순위', '개찰결과 상세에서 센 값'], ['낙찰액·평균 낙찰률', '낙찰정보 기준, 단가계약 제외, 만원 단위'],
     ['전국 비교', '4년 참여 5건 이상 업체를 참여 규모 구간으로 나눠 비교'], ['낙찰 내역', '입찰 터미널 공개 업체 페이지의 표 그대로 (최근 건 위주)'],
     ['확인 불가', '자료에 없는 값'], ['문의', '입찰 터미널 010-9947-0078']].forEach(function (r, i) {
      ex.getCell(4 + i, 1).value = r[0]; ex.getCell(4 + i, 1).font = { bold: true }; ex.getCell(4 + i, 2).value = r[1]; ex.getCell(4 + i, 2).alignment = { wrapText: true }; });
    return await wb.xlsx.writeBuffer();
  }

  root.BTReport = { build: build, parseAwards: parseAwards, facts: facts, charts: { chartYears: chartYears, chartAmt: chartAmt, chartMix: chartMix, hbar: hbar, chartBench: chartBench } };
})(typeof window !== 'undefined' ? window : globalThis);
