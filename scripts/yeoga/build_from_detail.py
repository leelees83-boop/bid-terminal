# -*- coding: utf-8 -*-
"""개찰결과 상세(detail*.jsonl)의 예정가격/기초금액 편차로 발주처 예가범위 재판정.

- 발주처 키는 detail 레코드의 `org`(수요기관, 사이트의 발주처와 같은 값).
  (`norg`는 공고기관으로 조달청 지방청이 잡히는 경우가 있어 쓰지 않는다.)
- 편차(%) = (pnpr / base - 1) * 100   (pnpr = 참가자 투찰금액÷투찰률의 중앙값)
- 제외: 수의계약 단독 응찰 / pnpr·base 없음 / |편차| > 3.5% (이상치)
- 판정은 0을 중심으로 한 통계 검정:
    * ±2 참조분포: 이름 기준 ±2로 분류되는 기관 중 유효표본 30건 이상 &
      최대|편차| ≤ 1.5%인 기관 36곳 4,605건 → |편차|>1.5% 0건 (최대 1.49%).
      꼬리는 지수분포로 연장 P2(t)=0.04126*exp(-8.6*(t-1.0)) (t>1.0).
    * ±3 참조분포: 이름 기준 ±3(지자체·교육청) 기관 중 30건 이상인 곳 44,196건
      → |편차|>1.5% 4.8%, >1.9% 0.9%, >2.2% 0.13%.
      꼬리 연장 P3(t)=0.0482*exp(-5.1*(t-1.5)) (t>1.5).
    * ±2 기각(reject2): |편차|>1.5% 건수가 이항분포(n, 0.000554)에서 상측 p<0.001
    * ±3 기각(too_small_for3): P(max ≤ M | ±3) = (1-P3(M))^n < 0.01
    * 자료 불신(hold): |편차|>2.2% 건수가 이항(n, 0.00131) 상측 p<0.001 이거나
      (n≥10 이고 평균 편차가 -0.8% 미만/+0.5% 초과) → 기초금액 불일치 의심
  판정:
    hold → 이름 기준(prior) 유지
    reject2 → "3"  (단, prior=="3"인 지자체·교육청은 법령 근거를 우선해 "3" 유지)
    too_small_for3 → "2" (단, prior=="3"은 유지)
    그 외 → prior 유지 (need/unknown이면 그대로)
    n<3 → prior 유지
    prior "2.5"(수자원공사·국가철도공단 등, 표본 없음) → 유지
"""
import json, os, sys, math, bisect, collections, datetime, importlib.util

HERE = os.path.dirname(os.path.abspath(__file__))
BASE = str(os.path.dirname(os.path.dirname(os.path.dirname(HERE))))  # /workspace
SRC = os.path.join(BASE, "artifacts", "g2b-openg")
DATA = os.path.join(BASE, "deploy-bid-terminal", "data")
sys.path.insert(0, SRC)
import geo  # noqa: E402

spec = importlib.util.spec_from_file_location("cl", os.path.join(HERE, "classify.py"))
cl = importlib.util.module_from_spec(spec); spec.loader.exec_module(cl)

FILES = ["detail_2022.jsonl", "detail_2023.jsonl", "detail_2024.jsonl",
         "detail_2025.jsonl", "detail.jsonl"]
CUT_OOB = 3.5          # |편차| 이 값 초과는 이상치로 제외
ALPHA_REJ2 = 0.001
ALPHA_SMALL3 = 0.01
ALPHA_WILD3 = 0.005
P2_15 = 0.04126 * math.exp(-8.6 * 0.5)   # ±2 꼬리모형 P(|편차|>1.5%) ≈ 0.000554
P3_22 = 0.0482 * math.exp(-5.1 * 0.7)    # ±3 꼬리모형 P(|편차|>2.2%) ≈ 0.00131

LABEL = {"2": "±2%", "2.5": "±2.5%", "3": "±3%", "need": "확인필요", "unknown": "미분류"}
ORDER = {"3": 0, "2": 1, "2.5": 2, "need": 3, "unknown": 4}


def emp_tail(arr, t):
    return (len(arr) - bisect.bisect_right(arr, t)) / len(arr)


def logcomb(n, i):
    return math.lgamma(n + 1) - math.lgamma(i + 1) - math.lgamma(n - i + 1)


def binom_upper(k, n, p):
    if k <= 0:
        return 1.0
    tot = 0.0
    for i in range(k, n + 1):
        tot += math.exp(logcomb(n, i) + i * math.log(p) + (n - i) * math.log(1 - p))
    return min(1.0, tot)


# ── 1) 레코드 읽기 ──────────────────────────────────────────────
org_stat = collections.defaultdict(lambda: {"tot": 0, "c1": 0, "nop": 0, "oob": 0, "devs": [], "dates": []})
date_min, date_max = None, None
total_rows = 0
for fn in FILES:
    path = os.path.join(SRC, fn)
    if not os.path.exists(path):
        print("missing", path); continue
    for line in open(path, encoding="utf-8"):
        line = line.strip()
        if not line:
            continue
        d = json.loads(line)
        total_rows += 1
        org = (d.get("org") or "").strip()
        s = org_stat[org]
        s["tot"] += 1
        od = (d.get("openg") or "")[:10]
        if od:
            if date_min is None or od < date_min: date_min = od
            if date_max is None or od > date_max: date_max = od
        cnt = d.get("cnt") or 0
        cntr = d.get("cntr") or ""
        if cntr == "수의계약" and cnt <= 1:
            s["c1"] += 1
            continue
        try:
            base = float(d.get("base") or 0)
            pnpr = float(d.get("pnpr") or 0)
        except Exception:
            base = pnpr = 0.0
        if base <= 0 or pnpr <= 0:
            s["nop"] += 1
            continue
        dev = (pnpr / base - 1) * 100
        if abs(dev) > CUT_OOB:
            s["oob"] += 1
            continue
        s["devs"].append(round(dev, 4))

print("rows", total_rows, "orgs", len(org_stat),
      "valid", sum(len(s["devs"]) for s in org_stat.values()),
      "c1", sum(s["c1"] for s in org_stat.values()),
      "nop", sum(s["nop"] for s in org_stat.values()),
      "oob", sum(s["oob"] for s in org_stat.values()),
      "dates", date_min, "~", date_max)

# ── 2) 참조 분포 ────────────────────────────────────────────────
pool2, pool3 = [], []
for o, s in org_stat.items():
    if len(s["devs"]) < 30:
        continue
    sc = cl.classify(o)[0]
    if sc == "3":
        pool3 += [abs(x) for x in s["devs"]]
    elif sc == "2" and max(abs(x) for x in s["devs"]) <= 1.5:
        pool2 += [abs(x) for x in s["devs"]]
pool2.sort(); pool3.sort()
print("ref ±2", len(pool2), "max", round(pool2[-1], 3), "| ref ±3", len(pool3), "max", round(pool3[-1], 3))
# 꼬리모형 계수는 위 참조분포에서 추정 (스크립트 상단 상수)

def P2(t):
    return emp_tail(pool2, t) if t <= 1.0 else 0.04126 * math.exp(-8.6 * (t - 1.0))

def P3(t):
    return emp_tail(pool3, t) if t <= 1.5 else 0.0482 * math.exp(-5.1 * (t - 1.5))

def data_verdict(devs):
    """→ (verdict, info). verdict: '3'|'2'|'hold'|'none'"""
    n = len(devs)
    if n < 3:
        return "short", None
    M = max(abs(x) for x in devs)
    k15 = sum(1 for x in devs if abs(x) > 1.5)
    k22 = sum(1 for x in devs if abs(x) > 2.2)
    mean = sum(devs) / n
    p_wild = binom_upper(k22, n, P3_22) if k22 else 1.0
    if n >= 10:
        shift = (mean < -0.8 or mean > 0.5)
    elif n >= 6:
        shift = (mean < -0.8 or mean > 0.5)
    else:  # n 3~5: 표본이 적어 정상 ±3 변동을 고려해 기준을 더 넓게
        shift = (mean < -1.2 or mean > 0.8)
    info = {"n": n, "M": round(M, 2), "k15": k15, "mean": round(mean, 2)}
    if shift or p_wild < ALPHA_WILD3:
        return "hold", info
    p_rej2 = binom_upper(k15, n, P2_15) if k15 else 1.0
    if p_rej2 < ALPHA_REJ2:
        return "3", info
    p_small3 = (1 - P3(M)) ** n
    if p_small3 < ALPHA_SMALL3:
        return "2", info
    return "none", info


def decide(name, st):
    prior = cl.classify(name)
    pscope, kind, basis, pnote = prior
    devs = st["devs"]
    v, info = data_verdict(devs)
    n = len(devs)
    if pscope == "2.5":
        scope = "2.5"
        note = "기존 규정 기준(표본 없음)" if n == 0 else None
        return scope, kind, basis, (note or pnote), v, info
    if v == "short":
        return pscope, kind, basis, pnote, v, info
    if v == "hold":
        note = (pnote + " · " if pnote else "") + ("개찰 %d건 편차 치우침" % n)
        return pscope, kind, basis, note, v, info
    if v == "3":
        scope = "3"
        if pscope == "3":
            basis2 = basis
            note = "개찰 %d건·최대 %.2f%%" % (n, info["M"])
        else:
            basis2 = "개찰결과 예정가격 편차 역산"
            note = "개찰 %d건·최대 %.2f%%" % (n, info["M"])
        return scope, kind, basis2, note, v, info
    if v == "2":
        if pscope == "3":
            # 지방계약 예규(±3%)를 우선, 데이터 의견은 note에 남긴다
            note = "개찰 %d건·최대 %.2f%%(±3와 다름)" % (n, info["M"])
            return "3", kind, basis, note, v, info
        basis2 = "개찰결과 예정가격 편차 역산"
        note = "개찰 %d건·최대 %.2f%%" % (n, info["M"])
        return "2", kind, basis2, note, v, info
    # none → prior 유지
    if n >= 3 and pscope == "need":
        note = (pnote + " · " if pnote else "") + "개찰 %d건 최대 %.2f%%" % (n, info["M"])
        return pscope, kind, basis, note, v, info
    return pscope, kind, basis, pnote, v, info


# ── 3) 발주처(상세) 행 ──────────────────────────────────────────
rows = []
need_reasons = collections.Counter()
for name, st in org_stat.items():
    scope, kind, basis, note, v, info = decide(name, st)
    reg, sgg = geo.parse(name)
    ag, _agl = geo.agency(name, reg, sgg)
    rows.append({"name": name, "ag": ag, "bids": st["tot"], "scope": scope,
                 "kind": kind, "basis": basis, "note": note})
    if scope == "need":
        n = len(st["devs"])
        if n == 0:
            r = "표본 없음(pnpr/유효 편차 없음)"
        elif n <= 2:
            r = "표본 1~2건"
        elif v == "hold":
            r = "편차 치우침(기초금액 불일치 의심)"
        else:
            r = "편차 애매(±2/±3 판정 근거 부족)"
        need_reasons[r] += 1
rows.sort(key=lambda r: (ORDER[r["scope"]], -r["bids"], r["name"]))

# ── 4) 발주처(짧은 이름, agency.html 단위) ──────────────────────
ag_devs = collections.defaultdict(lambda: {"devs": [], "tot": 0})
for name, st in org_stat.items():
    reg, sgg = geo.parse(name)
    ag, _agl = geo.agency(name, reg, sgg)
    ag_devs[ag]["devs"] += st["devs"]
    ag_devs[ag]["tot"] += st["tot"]

ag_rows = []
for ag, st in ag_devs.items():
    scope, kind, basis, note, v, info = decide(ag, st)
    ag_rows.append({"name": ag, "bids": st["tot"], "scope": scope, "kind": kind,
                    "basis": basis, "note": note})
ag_rows.sort(key=lambda r: (-r["bids"], r["name"]))


def summary(items):
    out = []
    for s in ["3", "2", "2.5", "need", "unknown"]:
        sel = [r for r in items if r["scope"] == s]
        kinds = collections.Counter(r["kind"] for r in sel)
        kb = collections.Counter()
        for r in sel:
            kb[r["kind"]] += r["bids"]
        out.append({"scope": s, "label": LABEL[s], "orgs": len(sel),
                    "bids": sum(r["bids"] for r in sel),
                    "kinds": {k: {"orgs": kinds[k], "bids": kb[k]} for k in kinds}})
    return out


sample = {
    "bids": total_rows, "orgs": len(org_stat), "agencies": len(ag_rows),
    "dateFrom": date_min, "dateTo": date_max,
    "builtAt": datetime.datetime.now().strftime("%Y-%m-%dT%H:%M:%S+09:00"),
    "src": "나라장터 개찰결과 상세 공개화면(artifacts/g2b-openg/detail*.jsonl, 2022~2026)",
}

groups = {
    "v": 1,
    "builtAt": datetime.datetime.now().strftime("%Y-%m-%dT%H:%M:%S+09:00"),
    "sample": sample,
    "summary": summary(rows),
    "summaryAg": summary(ag_rows),
    "orgs": rows,
    "agencies": ag_rows,
}

out_path = os.path.join(DATA, "yeoga-groups.json")
json.dump(groups, open(out_path, "w", encoding="utf-8"), ensure_ascii=False, indent=1)

print("\n== summary (상세 발주처)")
for s in groups["summary"]:
    print("  %-8s %5d곳 %6d건" % (s["label"], s["orgs"], s["bids"]))
print("== summaryAg (짧은 이름)")
for s in groups["summaryAg"]:
    print("  %-8s %5d곳 %6d건" % (s["label"], s["orgs"], s["bids"]))
print("\nneed 사유:", dict(need_reasons))
print("written", out_path, os.path.getsize(out_path), "bytes")
