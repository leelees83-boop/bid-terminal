# -*- coding: utf-8 -*-
"""data/yeoga.json + data/yeoga-groups.json -> deploy-bid-terminal/yeoga.html"""
import json, html, datetime, pathlib

BASE = str(pathlib.Path(__file__).resolve().parents[2])  # 저장소 루트
reg = json.load(open(f"{BASE}/data/yeoga.json"))
g = json.load(open(f"{BASE}/data/yeoga-groups.json"))
AG = json.load(open(f"{BASE}/data/agency.json"))

E = lambda s: html.escape(str(s), quote=True)
sm = {s["scope"]: s for s in g["summary"]}
sma = {s["scope"]: s for s in g["summaryAg"]}
tot_b = g["sample"]["bids"]; tot_o = g["sample"]["orgs"]
DATE_FROM = g["sample"]["dateFrom"]; DATE_TO = g["sample"]["dateTo"]
pct = lambda a, b: f"{a / b * 100:.1f}"
# 개찰결과 편차로 ±2·±3을 확정한 발주처 수(이름 기준 분류를 데이터가 바꾼 곳)
n3d = sum(1 for r in g["orgs"] if r["scope"] == "3" and r["basis"] == "개찰결과 예정가격 편차 역산")
n2d = sum(1 for r in g["orgs"] if r["scope"] == "2" and r["basis"] == "개찰결과 예정가격 편차 역산")

COLOR = {"3": "#2f6df6", "2": "#0fb99b", "25": "#e08a1e", "check": "#8a97a8", "unknown": "#c0392b"}
SCOPE_KEY = {"3": "3", "2": "2", "2.5": "25", "need": "check", "unknown": "unknown"}
ORDER = ["3", "2", "2.5", "need", "unknown"]
NAME = {"3": "±3%", "2": "±2%", "2.5": "±2.5%", "need": "확인필요", "unknown": "미분류"}
DETAILS = {
    "3": "지방계약법 → 행안부 예규(±3%)",
    "2": "국가계약 예규·기관 기준(±2%)",
    "2.5": "기관 자체 기준(±2.5%)",
    "need": "자체 규정 가능 → 공고문 확인",
    "unknown": "규칙에 걸리지 않음",
}

# ---------- 요약 카드
def cards():
    out = []
    for k in ORDER:
        s = sm.get(k, {"orgs": 0, "bids": 0})
        if k == "unknown" and s["orgs"] == 0:
            continue
        out.append(f"""<div class="stat" style="--c:{COLOR[SCOPE_KEY[k]]}">
      <div class="sl">{NAME[k]}</div>
      <div class="sv">{s['bids']:,}<span>건</span></div>
      <div class="sm2">발주처 {s['orgs']:,}곳 · 전체 {pct(s['bids'], tot_b)}%</div>
    </div>""")
    return "\n".join(out)

# ---------- 비중 막대 (공고 건수 / 발주처 수)
def bar(field, total, label):
    segs = "".join(
        f'<i style="width:{sm.get(k,{field:0})[field] / total * 100:.2f}%;background:{COLOR[SCOPE_KEY[k]]}" title="{NAME[k]} {sm.get(k,{field:0})[field]:,}"></i>'
        for k in ORDER if sm.get(k, {field: 0})[field]
    )
    legend = " · ".join(
        f'<span><b style="background:{COLOR[SCOPE_KEY[k]]}"></b>{NAME[k]} {sm.get(k,{field:0})[field]:,}{"(건)" if field=="bids" else "(곳)"}</span>'
        for k in ORDER if sm.get(k, {field: 0})[field]
    )
    return f"""<div class="barline"><div class="bl">{label}</div><div class="bar">{segs}</div><div class="lg">{legend}</div></div>"""

# ---------- 규정 표
def regrows():
    out = []
    scmap = {"±2%": "2", "±2.5%": "2.5", "±3%": "3"}
    for r in reg["rows"]:
        link = (f'<a href="{E(r["link"])}" target="_blank" rel="noopener">{E(r["linkText"])}</a>'
                if r["link"].startswith("http") else f'<a href="{E(r["link"])}">{E(r["linkText"])}</a>')
        ck = SCOPE_KEY.get(scmap.get(r["scope"], "need"), "check")
        cval = COLOR[ck]
        out.append(f"""<tr id="reg-{r['id']}">
      <td><b>{E(r['owner'])}</b><div class="who">{E(r['who'])}</div></td>
      <td class="sc" style="--c:{cval}">{E(r['scope'])}</td>
      <td>{E(r['count'])}<div class="who">{E(r['split'])}</div></td>
      <td>{E(r['unit'])}</td>
      <td>{E(r['basis'])}<details><summary>조문 보기</summary><q>{E(r['quote'])}</q></details></td>
      <td>{link}</td>
    </tr>""")
    return "\n".join(out)

# ---------- 발주처 목록
def orglist(scope):
    rows = [r for r in g["orgs"] if r["scope"] == scope]
    if not rows:
        return f'<p class="empty">이 표본({DATE_FROM}~{DATE_TO} 개찰 {tot_b:,}건)에는 해당 발주처가 없습니다.</p>'
    items = []
    silent = {"기초금액 ±3%·15개(7/8)", "기초금액 ±2%·15개", "공고문 최종", "지방계약법 적용", "국가기관"}
    for r in rows:
        note = f'<span class="nt">{E(r["note"])}</span>' if r["note"] and r["note"] not in silent else ""
        items.append(f'<li data-n="{E(r["name"])}"><span class="nm">{E(r["name"])}</span>{note}<span class="ct">{r["bids"]:,}건</span></li>')
    return '<ul class="orgs">' + "".join(items) + "</ul>"


def checksplit():
    rows = [r for r in g["orgs"] if r["scope"] == "need"]
    parts = {}
    for r in rows:
        parts.setdefault(r["kind"], []).append(r)
    out = []
    for kind, sel in parts.items():
        items = "".join(
            f'<li data-n="{E(r["name"])}"><span class="nm">{E(r["name"])}</span><span class="nt">{E(r["note"])}</span><span class="ct">{r["bids"]:,}건</span></li>'
            for r in sorted(sel, key=lambda x: (-x["bids"], x["name"])))
        out.append(f'<h4>{E(kind)} <small>{len(sel):,}곳 · {sum(x["bids"] for x in sel):,}건</small></h4><ul class="orgs">{items}</ul>')
    return "".join(out)

# ---------- 발주처 유형별 플러스/마이너스 비중 (agency.html 카드와 같은 agency.json groups 값)
def bias(kind):
    gr = (AG.get("groups") or {}).get(kind, {})
    p, n = int(round(gr.get("posPct", 0))), int(round(gr.get("negPct", 0)))
    share = f"플러스 {p}% / 마이너스 {n}%"
    if p == n:
        return share, "두 쪽이 비슷"
    return share, ("플러스 쪽" if p > n else "마이너스 쪽")

# ---------- 기존 투찰률 그래프와의 연결
def linktable():
    rows = [("±2%", "98.0~102.0%", "86.24~89.76%", "3.5%p"),
            ("±2.5%", "97.5~102.5%", "85.80~90.20%", "4.4%p"),
            ("±3%", "97.0~103.0%", "85.36~90.64%", "5.3%p")]
    tr = "".join(f"<tr><td>{a}</td><td>{b}</td><td>{c}</td><td class='em'>{d}</td></tr>" for a, b, c, d in rows)
    return f"""<table class="t2"><thead><tr><th>예가범위</th><th>예정가격(사정률)이 나올 수 있는 구간</th><th>투찰률 88%일 때 투찰가(기초금액 대비)</th><th>벌어지는 폭</th></tr></thead><tbody>{tr}</tbody></table>"""

built = datetime.datetime.now().strftime("%Y-%m-%d %H:%M")
s3 = sm.get("3", {}); s2 = sm.get("2", {}); s25 = sm.get("2.5", {}); sn = sm.get("need", {})
LOC_SHARE, LOC_SIDE = bias("지자체")
EDU_SHARE, EDU_SIDE = bias("교육청")

HTML = f"""<!doctype html><html lang="ko"><head><meta charset="utf-8">
<meta name="viewport" content="width=device-width,initial-scale=1">
<title>발주처별 예가범위·근거 — 입찰터미널</title>
<meta name="description" content="복수예비가격(예가)을 기초금액의 ±2~±3% 중 어디서 만드는지 발주처 유형별로 정리했습니다. 행안부 예규·국가계약법 근거 조문과 유형별 분포, 군산시·전북특별자치도 발주처 사례까지.">
<link rel="canonical" href="https://leelees83-boop.github.io/bid-terminal/yeoga.html">
<style>
:root{{--ink:#0b2239;--ink2:#3c4f63;--muted:#7d8fa3;--line:#e5ecf4;--blue:#2f6df6;--orange:#e08a1e;--mint:#0fb99b;--red:#c0392b;--bg:#f5f8fc}}
*{{box-sizing:border-box}}
body{{margin:0;font-family:-apple-system,BlinkMacSystemFont,"Apple SD Gothic Neo","Malgun Gothic",sans-serif;color:var(--ink);background:var(--bg);line-height:1.55}}
.wrap{{max-width:980px;margin:0 auto;padding:16px 14px 70px}}
a{{color:var(--blue);text-decoration:none}} a:hover{{text-decoration:underline}}
.top{{display:flex;justify-content:space-between;align-items:center;gap:10px;flex-wrap:wrap;margin-bottom:8px}}
.top a{{font-size:12.5px;font-weight:700;color:var(--ink2)}}
h1{{font-size:21px;margin:4px 0 4px;letter-spacing:-.02em}}
.sub{{color:var(--muted);font-size:12.5px;margin:0 0 14px}}
.warn{{background:#fff6e8;border:1px solid #f3d9ae;color:#7a4a06;border-radius:12px;padding:10px 12px;font-size:12.5px;font-weight:700;margin-bottom:12px}}
.card{{background:#fff;border:1px solid var(--line);border-radius:14px;padding:14px;margin-bottom:12px}}
.card h2{{font-size:15px;margin:0 0 10px;letter-spacing:-.01em}}
.card h3{{font-size:13.5px;margin:16px 0 8px}}
.stats{{display:grid;grid-template-columns:repeat(auto-fit,minmax(160px,1fr));gap:8px}}
.stat{{border:1px solid var(--line);border-left:4px solid var(--c);border-radius:10px;padding:9px 10px;background:#fff}}
.sl{{font-size:12px;font-weight:900;color:var(--c)}}
.sv{{font-size:22px;font-weight:900;letter-spacing:-.02em;margin:2px 0 0}}
.sv span{{font-size:12px;font-weight:800;color:var(--muted);margin-left:2px}}
.sm2{{font-size:11px;color:var(--muted);margin-top:2px}}
.barline{{margin-top:12px}}
.bl{{font-size:11.5px;color:var(--ink2);font-weight:800;margin-bottom:4px}}
.bar{{display:flex;height:16px;border-radius:6px;overflow:hidden;background:#eef3f9}}
.bar i{{display:block;height:100%}}
.lg{{display:flex;flex-wrap:wrap;gap:10px;margin-top:6px;font-size:11px;color:var(--muted)}}
.lg span{{display:inline-flex;align-items:center;gap:4px}}
.lg b{{width:8px;height:8px;border-radius:2px;display:inline-block}}
table{{width:100%;border-collapse:collapse;font-size:12.5px}}
th,td{{text-align:left;padding:8px 8px;border-bottom:1px solid #eef3f9;vertical-align:top}}
td:last-child,th:last-child{{white-space:nowrap}}
td:last-child a{{font-weight:800}}
th{{font-size:11.5px;color:var(--muted);font-weight:800;background:#fafcff}}
td.sc{{font-weight:900;font-size:14px;color:var(--c);white-space:nowrap}}
.who{{font-size:10.5px;color:var(--muted);font-weight:600;margin-top:2px;line-height:1.45}}
details{{margin-top:4px}} summary{{cursor:pointer;font-size:11px;color:var(--blue);font-weight:700}}
q{{display:block;margin:4px 0 0;padding:6px 8px;background:#f7faff;border-left:2px solid var(--line);font-size:11px;color:var(--ink2);line-height:1.6;quotes:none}}
.scroll{{overflow-x:auto;-webkit-overflow-scrolling:touch}}
table.reg{{table-layout:fixed;min-width:760px}}
.t2 td.em{{font-weight:900;color:var(--orange);white-space:nowrap}}
.note{{font-size:12px;color:var(--ink2);line-height:1.75}}
.note b{{color:var(--ink)}}
.seg{{display:flex;gap:6px;flex-wrap:wrap;margin:10px 0}}
.seg button{{border:1px solid var(--line);background:#fff;border-radius:99px;padding:6px 11px;font-size:12.5px;font-weight:800;color:var(--ink2);cursor:pointer}}
.seg button[aria-pressed="true"]{{background:var(--ink);color:#fff;border-color:var(--ink)}}
input[type=search]{{width:100%;border:1px solid var(--line);border-radius:10px;padding:9px 11px;font-size:13px;margin:6px 0 2px;font-family:inherit}}
.grp{{display:none}} .grp.on{{display:block}}
.grp h3{{display:flex;align-items:center;gap:8px;margin:14px 0 6px;font-size:14px}}
.grp h3 i{{width:9px;height:9px;border-radius:2px;display:inline-block}}
.orgs{{list-style:none;margin:0;padding:0;columns:2;column-gap:18px}}
.orgs li{{break-inside:avoid;padding:5px 0;border-bottom:1px solid #f2f6fb;font-size:12.5px;display:flex;gap:6px;align-items:baseline}}
.orgs .nm{{font-weight:700;flex:1}}
.orgs .nt{{font-size:10.5px;color:var(--muted);white-space:nowrap;max-width:130px;overflow:hidden;text-overflow:ellipsis}}
.orgs .ct{{font-size:11px;color:var(--muted);font-weight:800;white-space:nowrap}}
.grp h4{{font-size:12.5px;color:var(--ink2);margin:12px 0 2px}}
.grp h4 small{{color:var(--muted);font-weight:700;margin-left:4px}}
.empty{{font-size:12.5px;color:var(--muted);padding:10px 0}}
.foot{{font-size:11px;color:var(--muted);line-height:1.9;margin-top:8px}}
@media(max-width:720px){{.stats{{grid-template-columns:repeat(2,1fr)}}.orgs{{columns:1}}th:nth-child(3),td:nth-child(3){{display:none}}}}
</style></head><body><div class="wrap">
<div class="top">
  <a href="agency.html">← 발주처별 투찰 편차</a>
  <a href="analysis.html">투찰률 분석</a>
</div>
<h1>발주처별 예가범위·근거</h1>
<p class="sub">복수예비가격(예가)을 기초금액의 몇 % 범위에서 만드는지, 발주처 유형별로 공식 규정 원문과 함께 정리했습니다.
표본: {g['sample']['dateFrom']}~{g['sample']['dateTo']} 개찰 <b>{tot_b:,}건</b> · 발주처 <b>{tot_o:,}곳</b>(상세 기관명 기준) · 짧은 이름 {g['sample']['agencies']:,}곳.</p>

<div class="warn">⚠ 이 표는 발주처 <u>유형별 기본값</u>입니다. 개별 공고문에 적힌 예가범위가 항상 최종입니다. 같은 발주처도 공고에 따라 ±2·±2.5·±3이 다르게 적힐 수 있습니다.</div>

<div class="card">
  <h2>1. 이 표본의 예가범위 분포</h2>
  <div class="stats">
    {cards()}
  </div>
  {bar('bids', tot_b, '공고 건수 비중')}
  {bar('orgs', tot_o, '발주처 수 비중')}
  <p class="note" style="margin-top:12px">표본에서 <b>±3(지방계약)이 {s3.get('bids',0):,}건({pct(s3.get('bids',0),tot_b)}%)</b>로 가장 많고, ±2(국가·공기업)가 {s2.get('bids',0):,}건({pct(s2.get('bids',0),tot_b)}%), 확인필요가 {sn.get('bids',0):,}건({pct(sn.get('bids',0),tot_b)}%)입니다.
  <b>±2.5는 {s25.get('bids',0)}건</b> — 한국수자원공사·국가철도공단이 이 표본({DATE_FROM}~{DATE_TO} 개찰 {tot_b:,}건)에 한 건도 없기 때문이며, 규정이 없는 것이 아닙니다.</p>
</div>

<div class="card">
  <h2>2. 투찰률 그래프와 이어지는 지점</h2>
  <p class="note">발주처별 투찰 편차 페이지의 0은 <b>투찰률 88%(예정가격 대비)</b>입니다. 예정가격 자체가 기초금액의 97~103%(또는 98~102%) 사이에서 추첨으로 정해지므로, 같은 88%라도 기초금액에 대고 보면 폭이 달라집니다.</p>
  <div class="scroll">{linktable()}</div>
  <p class="note" style="margin-top:10px">범위가 넓은 ±3에서는 같은 투찰률이라도 기초금액에 대고 보면 <b>5.3%p</b>가 벌어지고, ±2에서는 <b>3.5%p</b>로 좁습니다. 편차가 어느 쪽에 몰리는지는 발주처마다 다릅니다 — 투찰 편차 화면에서 참여 기준으로 지자체는 {LOC_SHARE}로 {LOC_SIDE}, 교육청은 {EDU_SHARE}로 {EDU_SIDE}입니다. 그래서 편차 통계는 그 발주처의 예가범위와 함께 봐야 합니다.</p>
</div>

<div class="card">
  <h2>3. 규정 원문 표</h2>
  <div class="scroll">
  <table class="reg">
    <colgroup><col style="width:29%"><col style="width:9%"><col style="width:13%"><col style="width:17%"><col style="width:25%"><col style="width:7%"></colgroup>
    <thead><tr><th>발주처 유형</th><th>예가범위</th><th>개수·분포</th><th>예정가격 원단위</th><th>근거 조문·문서</th><th>원문</th></tr></thead>
    <tbody>{regrows()}</tbody>
  </table>
  </div>
  <h3>4. 예외 — 전자입찰은 기관 기준을 따를 수 있습니다</h3>
  <p class="note">국가계약 예규 <b>제44조의4 제2항</b>(2018.12.31. 신설)은 나라장터나 기관 자체 전자조달시스템으로 전자입찰할 때는 제44조의3(±2%)을 적용하지 않고 <b>“해당 기관이 정하는 기준”</b>에 따라 예정가격을 정할 수 있게 했습니다. 한국수자원공사·국가철도공단의 ±2.5, 공기업의 ±2, 지방공기업·출자출연기관의 자체 기준은 이 조항을 근거로 한 <b>기관별 운영값</b>입니다. 법령 원문에 숫자로 박혀 있는 것은 국가 ±2(제44조의3②), 군 ±2(국방부 훈령 제7조②), 지방 ±3(행안부 예규 제2장 제3절 4) 세 가지입니다.</p>
  <p class="note">출처에 따라 값이 갈리는 <b>한국가스공사·한국수력원자력·인천국제공항공사·한국공항공사</b> 가운데, 개찰결과가 충분한 <b>한국공항공사 김포·제주공항은 ±2</b>로 확인했고, <b>인천국제공항공사·한국공항공사 김해공항 등은 표본이 적어 확인필요</b>로 두었습니다. 한국가스공사·한국수력원자력은 이 표본에 개찰 상세가 없어 판정하지 못했습니다.</p>
</div>

<div class="card">
  <h2>5. 발주처 {tot_o:,}곳 분류 목록</h2>
  <div class="seg" id="tabs">
    <button data-k="3" aria-pressed="true">±3 ({s3.get('orgs',0):,}곳)</button>
    <button data-k="2" aria-pressed="false">±2 ({s2.get('orgs',0):,}곳)</button>
    <button data-k="2.5" aria-pressed="false">±2.5 ({s25.get('orgs',0):,}곳)</button>
    <button data-k="need" aria-pressed="false">확인필요 ({sn.get('orgs',0):,}곳)</button>
    <button data-k="unknown" aria-pressed="false">미분류 ({sm.get('unknown',{}).get('orgs',0):,}곳)</button>
  </div>
  <input type="search" id="q" placeholder="발주처 이름으로 찾기 (예: 군산, 교육지원청, 도시공사)">
  <div class="grp on" data-k="3"><h3><i style="background:{COLOR['3']}"></i>±3% — 지방자치단체·교육청 + 개찰결과 ±3 판정 <small style="color:var(--muted);font-weight:700">{s3.get('orgs',0):,}곳 · {s3.get('bids',0):,}건</small></h3>
    <p class="note" style="margin:0">시·도 본청과 소속기관(도로관리사업소·상수도사업본부·건설본부 등), 시·군·구, 교육청·교육지원청과 그 산하 학교. 근거: 행안부 예규 제2장 제3절 4(±3%). 그 밖에 개찰결과 편차로 ±3을 확인한 지방공기업·공기업·대학·연구원 등 {n3d}곳을 포함합니다.</p>
    {orglist('3')}</div>
  <div class="grp" data-k="2"><h3><i style="background:{COLOR['2']}"></i>±2% — 국가기관·군·공기업 <small style="color:var(--muted);font-weight:700">{s2.get('orgs',0):,}곳 · {s2.get('bids',0):,}건</small></h3>
    <p class="note" style="margin:0">중앙부처와 지방청·관리사무소, 국립대학, 군부대(1원 미만 절사), 공기업·준정부기관(자체 기준). 근거: 예정가격 작성기준 제44조의3②(국가), 국방부 훈령 제7조②④(군), 제44조의4②(공기업). 개찰결과 편차로 ±2를 확인한 기관 {n2d}곳이 이 분류에 들어 있습니다.</p>
    {orglist('2')}</div>
  <div class="grp" data-k="2.5"><h3><i style="background:{COLOR['25']}"></i>±2.5% — 수자원공사·국가철도공단 <small style="color:var(--muted);font-weight:700">{s25.get('orgs',0):,}곳 · {s25.get('bids',0):,}건</small></h3>
    <p class="note" style="margin:0">한국수자원공사, 국가철도공단(구 철도시설공단) — 97.5~102.5%, 1원 미만 절사. 이 표본({DATE_FROM}~{DATE_TO} 개찰 {tot_b:,}건)에는 공고가 없습니다.</p>
    {orglist('2.5')}</div>
  <div class="grp" data-k="need"><h3><i style="background:{COLOR['check']}"></i>확인필요 <small style="color:var(--muted);font-weight:700">{sn.get('orgs',0):,}곳 · {sn.get('bids',0):,}건</small></h3>
    <p class="note" style="margin:0">개찰결과 유효 표본이 3건 미만이거나, 편차 분포가 ±2·±3 어느 쪽으로도 단정하기 어렵거나, 편차가 한쪽으로 치우쳐 기초금액(배정예산액) 불일치가 의심되는 곳입니다. 공고문의 예가범위를 확인하세요.</p>
    {checksplit()}</div>
  <div class="grp" data-k="unknown"><h3><i style="background:{COLOR['unknown']}"></i>미분류 <small style="color:var(--muted);font-weight:700">{sm.get('unknown',{}).get('orgs',0):,}곳</small></h3>
    {orglist('unknown')}</div>
</div>

<div class="card">
  <h2>6. 근거 문서</h2>
  <ul class="note" style="margin:0;padding-left:18px">
    {''.join(f'<li>{E(s["name"])} <span style="color:var(--muted)">{E(s["ver"])}</span> — <a href="{E(s["url"])}" target="_blank" rel="noopener">원문</a></li>' for s in reg["sources"])}
  </ul>
  <p class="foot">판정: 개찰 상세의 예정가격÷기초금액 편차로 발주처별 최대 편차와 분포를 계산해 ±2·±3을 판정했습니다(표본 3건 미만·애매·치우침은 이름 기준 유지).
  이름 규칙(수자원공사·국가철도공단 → ±2.5 / 교육청·지자체 → ±3 / 국방부·중앙부처·공기업 → ±2 / 지방공사·공단·출자출연·민간법인 → 확인필요 / 그 밖 → 미분류)은 개찰 표본이 부족할 때 쓰는 기본값입니다.
  데이터 기준 {DATE_FROM}~{DATE_TO} 개찰 {tot_b:,}건 · 갱신 {built} · 데이터 생성 {g['sample']['builtAt']}.</p>
</div>
</div>
<script>
"use strict";
const tabs=document.getElementById('tabs'), qs=document.getElementById('q');
const groups=[...document.querySelectorAll('.grp')];
function show(k){{ groups.forEach(g=>g.classList.toggle('on', g.dataset.k===k));
  tabs.querySelectorAll('button').forEach(b=>b.setAttribute('aria-pressed', String(b.dataset.k===k))); }}
tabs.addEventListener('click', e=>{{ const b=e.target.closest('button'); if(b) show(b.dataset.k); }});
qs.addEventListener('input', ()=>{{
  const v=qs.value.trim(); if(!v){{ [...document.querySelectorAll('.orgs li')].forEach(li=>li.hidden=false); return; }}
  [...document.querySelectorAll('.orgs li')].forEach(li=>{{ li.hidden = !li.dataset.n.includes(v); }});
  const on=groups.find(g=>g.classList.contains('on'));
  if(on && on.querySelectorAll('.orgs li:not([hidden])').length===0){{
    const hit=groups.find(g=>[...g.querySelectorAll('.orgs li')].some(li=>li.dataset.n.includes(v)));
    if(hit) show(hit.dataset.k);
  }}
}});
</script></body></html>"""

open(f"{BASE}/yeoga.html", "w").write(HTML)
print("written", len(HTML), "bytes")
