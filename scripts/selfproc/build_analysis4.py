#!/usr/bin/env python3
# -*- coding: utf-8 -*-
"""detail(2025+2026) → 요약 우선 구조(v4).

출력 (deploy-bid-terminal/data/)
  · analysis-summary.json   첫 화면용 집계(200KB 이하 목표) — 기간별·사정률폭 구간별 bins/적분/지표/필터 건수
  · detail/YYYY-MM.json     월 샤드 — 막대 클릭·업체 동향 등 필요할 때만 받는 원본 투찰행
  · bid-index.json          공고 색인(검색·최근 공고·분석 대상) — 필요할 때만
  · companies.json          업체 이름·사업자번호 색인(샤드의 ci 가 가리킴)
  · analysis-sajeong.json   공고별 예정가격(호환용)
  · bar-companies.json      업체명 사이드카(호환용)
  · build/analysis-full.json  (로컬 전용) build_agency.py · build_rate_dist.py 가 읽는 옛 형식

계산 규칙은 analysis.html 과 같다: 투찰률 40~130% 밖은 빼고, x = 금액/(기초금액×낙찰하한율/100)−100.
"""
import json, os, sys, gzip, math, statistics as st
from collections import Counter, defaultdict
sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))
import geo

HERE = os.path.dirname(os.path.abspath(__file__))
DEPLOY = os.path.join(HERE, "..", "..", "deploy-bid-terminal")
DATA = os.environ.get("OUT_DATA") or os.path.join(DEPLOY, "data")
# 연도 배열 — 여기에 연도를 더하면 그 해 상세 파일이 통합에 들어간다
YEARS = [2023, 2024, 2025, 2026]
SRC_BY_YEAR = {2023: "detail_2023.jsonl", 2024: "detail_2024.jsonl", 2025: "detail_2025.jsonl", 2026: "detail.jsonl"}
SRCS = [os.path.join(HERE, SRC_BY_YEAR[y]) for y in YEARS]
# 자체 전자조달(수자원공사·LH·방위사업청·가스공사·도로공사·한전·철도공단) 병합분.
# 투찰내역(p)이 없는 공고 행이라 사정률 차트에는 안 들어가고 건수·발주처·가격대 집계에만 들어간다.
# 만들어 주는 곳: artifacts/self-proc/build_merge.py
EXTRA = os.environ.get("EXTRA_BIDS") or os.path.join(HERE, "extra_bids.jsonl")

IND = [
    ("건설폐기물", ["건설폐기물"]),
    ("지정폐기물", ["지정폐기물"]),
    ("임목폐기물", ["임목폐기물", "임목"]),
    ("생활폐기물", ["생활폐기물"]),
    ("음식물폐기물", ["음식물"]),
    ("하수·오니", ["슬러지", "오니", "분뇨", "정화조", "하수"]),
    ("의료폐기물", ["의료폐기물"]),
    ("재활용·선별", ["재활용", "선별", "소각", "매립"]),
    ("폐기물 일반", []),
]
FLAG = {"정상": 0, "낙찰하한선 미달": 1, "예가초과": 2}
BANDS = ["1억 미만", "1~2억", "2~3억", "3~5억", "5~10억", "10~30억", "30억 이상"]
VIEW, NB, ABW = 2.0, 20, 0.2
PERIODS = [("1", 1), ("3", 3), ("6", 6), ("12", 12), ("all", 0)]
# 연도 기간 — 화면의 연도 버튼(2026년~2023년)이 쓰는 키. 기간 키 "2026" 은 2026-01-01~12-31 을 뜻한다.
YEAR_KEYS = [str(y) for y in YEARS]
PERIOD_KEYS = [k for k, _ in PERIODS[:-1]] + YEAR_KEYS + ["all"]
WIDTHS = ["2", "3", "4", "4+"]


def industry(nm):
    for k, ws in IND:
        for w in ws:
            if w in nm:
                return k
    return "폐기물 일반"


def price_band(est):
    if not est:
        return "미상"
    if est < 1e8:
        return "1억 미만"
    if est < 2e8:
        return "1~2억"
    if est < 3e8:
        return "2~3억"
    if est < 5e8:
        return "3~5억"
    if est < 1e9:
        return "5~10억"
    if est < 3e9:
        return "10~30억"
    return "30억 이상"


def jround(v):            # JS Math.round
    return math.floor(v + 0.5)


def combo_curve(R, Rmax, nB, bw):
    vals = [-R + 2 * R * k / 14 for k in range(15)]
    ms = []
    for a in range(15):
        for b in range(a + 1, 15):
            for c in range(b + 1, 15):
                for d in range(c + 1, 15):
                    ms.append((vals[a] + vals[b] + vals[c] + vals[d]) / 4)
    sig, cut = 0.05, 0.2
    h = [0.0] * nB
    for m in ms:
        lo = max(0, math.ceil((m - cut + Rmax) / bw))
        hi = min(nB - 1, math.floor((m + cut + Rmax) / bw))
        for i in range(lo, hi + 1):
            c = -Rmax + i * bw
            h[i] += math.exp(-0.5 * ((m - c) / sig) ** 2)
    z = sum(h)
    if z > 0:
        h = [v * 1365 / z for v in h]
    return h


def width_band(b):
    mx = 0.0
    for p in b["p"]:
        x = p.get("x")
        if x is not None:
            mx = max(mx, abs(x))
    if mx <= 2 + 1e-9:
        return "2"
    if mx <= 3 + 1e-9:
        return "3"
    if mx <= 4 + 1e-9:
        return "4"
    return "4+"


def aggregate(bids):
    Rmax = 0.0
    for b in bids:
        if b["s"] is not None and abs(b["s"]) <= b["r"] + 1e-9:
            Rmax = max(Rmax, b["r"])
    if not Rmax:
        Rmax = 3
    bw = 0.1
    nB = jround(2 * Rmax / bw) + 1
    gray = [0] * nB
    green = [0] * nB
    binOk = [0] * nB
    binMiss = [0] * nB
    total = okAll = missN = drawn = clip = nox = noS = noSP = outS = outSP = n2 = n3 = 0
    xs_s = []
    for b in bids:
        ps = b["p"]
        total += len(ps)
        if b["s"] is None:
            noS += 1
            noSP += len(ps)
        elif abs(b["s"]) > b["r"] + 1e-9:
            outS += 1
            outSP += len(ps)
        else:
            if b["r"] == 2:
                n2 += 1
            else:
                n3 += 1
            i = min(nB - 1, max(0, jround((b["s"] + Rmax) / bw)))
            green[i] += 1
            xs_s.append(b["s"])
        for p in ps:
            fl = p["f"]
            if fl == 0:
                okAll += 1
            elif fl == 1:
                missN += 1
            x = p.get("x")
            if x is None:
                nox += 1
                continue
            if abs(x) > Rmax + 1e-9:
                clip += 1
                continue
            i = min(nB - 1, max(0, jround((x + Rmax) / bw)))
            gray[i] += 1
            drawn += 1
            if fl == 0:
                binOk[i] += 1
            elif fl == 1:
                binMiss[i] += 1
    h2 = combo_curve(2, Rmax, nB, bw)
    h3 = combo_curve(3, Rmax, nB, bw)
    curve = [h2[i] * n2 + h3[i] * n3 for i in range(nB)]
    # ── 적분값(±2%p 창, 0.2%p 칸) ──
    bins = [0] * NB
    lo = hi = 0
    for b in bids:
        for p in b["p"]:
            x = p.get("x")
            if x is None:
                continue
            if x < -VIEW:
                lo += 1
                continue
            if x >= VIEW:
                hi += 1
                continue
            bins[min(NB - 1, math.floor((x + VIEW) / ABW))] += 1
    inN = sum(bins)
    c02 = [0.0] * NB
    for i in range(nB):
        j = math.floor((-Rmax + i * bw + VIEW) / ABW)
        if 0 <= j < NB:
            c02[j] += curve[i]
    zc = sum(c02) or 1
    exp = [inN * v / zc for v in c02]
    short = [max(0.0, exp[i] - bins[i]) for i in range(NB)]
    segs = []
    for i in range(NB):
        if short[i] <= 1e-9:
            continue
        if segs and i == segs[-1]["b"] + 1:
            segs[-1]["b"] = i
        else:
            segs.append({"a": i, "b": i})
    out_segs = []
    for s in segs:
        a, b_ = s["a"], s["b"]
        d0 = round(-VIEW + a * ABW, 3)
        d1 = round(-VIEW + (b_ + 1) * ABW, 3)
        n_ = sum(bins[a:b_ + 1])
        e_ = round(sum(exp[a:b_ + 1]), 1)
        w_ = b_ - a + 1
        sh = sum(short[a:b_ + 1])
        integ = round(sh * ABW, 2)
        if integ >= 0.05:
            out_segs.append({"a": a, "b": b_, "d0": d0, "d1": d1, "n": n_, "e": e_, "w": w_, "integ": integ})
    out_segs.sort(key=lambda s: (-s["integ"], s["d0"]))
    for i, s in enumerate(out_segs):
        s["rank"] = i + 1 if i < 3 else 0
    gAvg = round(sum(xs_s) / len(xs_s), 3) if xs_s else None
    meds = round(sorted(xs_s)[(len(xs_s) - 1) // 2], 3) if xs_s else None if xs_s else None
    if xs_s:
        meds = round(sorted(xs_s)[(len(xs_s) - 1) // 2], 3)
    else:
        meds = None
    return {"Rmax": Rmax, "nB": nB, "binW": bw, "gray": gray, "green": green,
            "binOk": binOk, "binMiss": binMiss, "n2": n2, "n3": n3,
            "kpi": {"bids": len(bids), "persons": sum(len(b["p"]) for b in bids), "total": total,
                    "drawn": drawn, "okAll": okAll, "missN": missN, "nNot": n2 + n3,
                    "nox": nox, "clip": clip, "noS": noS, "noSP": noSP, "outS": outS, "outSP": outSP,
                    "meds": meds, "gAvg": gAvg},
            "an": {"bins": bins, "lo": lo, "hi": hi, "inN": inN, "segs": out_segs}}


def main():
    only = sys.argv[1] if len(sys.argv) > 1 else None   # 테스트: "2026" 이면 2026년만
    rows = []
    for f in SRCS:
        if not os.path.exists(f):
            continue
        for l in open(f, encoding="utf-8"):
            d = json.loads(l)
            if only and not (d.get("openg") or "").startswith(only):
                continue
            rows.append(d)
    print("detail rows", len(rows))
    # 업체 색인
    comp = {}
    names = []
    comp_idx = {}

    def ci(nm):
        i = comp_idx.get(nm)
        if i is None:
            i = len(names)
            comp_idx[nm] = i
            names.append(nm)
        return i

    yeoga = json.load(open(os.path.join(DATA, "yeoga-groups.json"), encoding="utf-8"))
    AG_R = {a["name"]: (2 if str(a.get("scope")) == "2" else 3) for a in yeoga.get("agencies", [])}

    bids = []
    for r in rows:
        ps = []
        cidx = []
        for x in r.get("p") or []:
            t = x.get("t")
            if t is None or not (40 <= t <= 130):
                continue
            fl = FLAG.get(x.get("r2"), 3)
            _lwr = float(r["lwr"]) if r.get("lwr") not in ("", None) else 0
            _base = r.get("base") or 0
            ps.append({"r": x.get("r"), "a": x.get("a"), "f": fl,
                       "x": (x["a"] / (_base * (_lwr / 100)) * 100 - 100)
                       if (x.get("a") and _base and _lwr) else None,
                       "t": t})
            nm = (x.get("n") or "").strip()
            cidx.append(ci(nm) if nm else -1)
        base = r.get("base") or 0
        reg, sgg = geo.parse(r.get("org") or "")
        ag, agl = geo.agency(r.get("org") or "", reg, sgg)
        s = round(r["pnpr"] / base * 100 - 100, 3) if (r.get("pnpr") and base) else None  # 화면과 같은 정밀도로 맞춘다
        est = int(round(base / 1.1 / 1000) * 1000) if base else 0
        b = {"no": r["no"], "ord": r.get("ord") or "", "nm": r["nm"], "org": r.get("org") or "",
             "ag": ag, "agl": agl, "reg": reg, "sgg": sgg, "ind": industry(r["nm"]),
             "base": base, "est": est, "band": price_band(est),
             "openg": (r.get("openg") or "")[:10],
             "cnt": r.get("cnt") or 0, "lwr": float(r["lwr"]) if r.get("lwr") not in ("", None) else None,
             "r": AG_R.get(ag, 3), "s": s, "p": ps, "ci": cidx,
             "np": len(r.get("p") or [])}   # 상세 참여행 원본 개수(투찰률 40~130 밖으로 걸러지기 전) — 유찰 판정용
        b["wd"] = width_band(b)
        bids.append(b)
    # ── 자체 전자조달 병합분을 색인에 더한다 (투찰내역 없음) ──
    n_extra = 0
    if os.path.exists(EXTRA):
        seen_keys = {(b["no"], b["ord"]) for b in bids}
        for l in open(EXTRA, encoding="utf-8"):
            l = l.strip()
            if not l:
                continue
            e = json.loads(l)
            if not e.get("openg"):
                continue
            if (e["no"], e.get("ord") or "") in seen_keys:
                continue
            seen_keys.add((e["no"], e.get("ord") or ""))
            bids.append({
                "no": e["no"], "ord": e.get("ord") or "", "nm": e["nm"], "org": e.get("org") or "",
                "ag": e["ag"], "agl": e["agl"], "reg": e["reg"], "sgg": e.get("sgg") or "",
                "ind": e.get("ind") or industry(e["nm"]), "base": e.get("base") or 0,
                "est": e.get("est") or 0, "band": e.get("band") or price_band(e.get("est")),
                "openg": e["openg"][:10], "cnt": e.get("cnt") or 0, "lwr": e.get("lwr"),
                "r": e.get("r") or 3, "s": e.get("s"), "p": [], "ci": [], "np": 0,
                "wd": e.get("wd") or "2", "u": int(e.get("u") or 0),
                "src": e.get("src") or "", "klass": e.get("klass") or ""})
            n_extra += 1
        print("extra bids(자체 전자조달)", n_extra)
    bids.sort(key=lambda b: (b["openg"], b["no"]), reverse=True)
    print("bids", len(bids), "persons", sum(len(b["p"]) for b in bids),
          "date", bids[-1]["openg"], "~", bids[0]["openg"])

    # ── 월 샤드 ──
    shard_dir = os.path.join(DATA, "detail")
    os.makedirs(shard_dir, exist_ok=True)
    for f in os.listdir(shard_dir):
        if f.endswith(".json"):
            os.remove(os.path.join(shard_dir, f))
    bym = defaultdict(list)
    for b in bids:
        bym[b["openg"][:7]].append(b)
    for m, bs in sorted(bym.items()):
        out = [{"no": b["no"], "o": b["ord"], "n": b["nm"], "g": b["org"], "ag": b["ag"], "rg": b["reg"],
                "sg": b["sgg"], "i": b["ind"], "b": b["base"], "d": b["openg"], "c": b["cnt"],
                "l": b["lwr"], "s": None if b["s"] is None else round(b["s"], 3), "r": b["r"],
                "p": [[p["r"], p["a"], p["f"]] for p in b["p"]], "ci": b["ci"]} for b in bs]
        with open(os.path.join(shard_dir, m + ".json"), "w", encoding="utf-8") as f:
            json.dump(out, f, ensure_ascii=False, separators=(",", ":"))
    print("shards", len(bym), "bytes", sum(os.path.getsize(os.path.join(shard_dir, f)) for f in os.listdir(shard_dir)))

    # ── 기간·폭 구간별 집계 ──
    meta_dates = [b["openg"] for b in bids]
    date_from, date_to = min(meta_dates), max(meta_dates)
    months = sorted(bym.keys())

    def months_since(m):
        # 화면(cutoff(): dateTo 에서 m개월을 뺀 날)과 같은 날짜를 쓴다 — 월 첫날로 내리면 화면과 어긋난다
        import calendar
        y, mo, dd = (int(x) for x in date_to.split("-"))
        mo -= m
        while mo <= 0:
            mo += 12
            y -= 1
        dd = min(dd, calendar.monthrange(y, mo)[1])
        return "%04d-%02d-%02d" % (y, mo, dd)

    periods, aggs, counts, counts_width = {}, {}, {}, {}
    for key in PERIOD_KEYS:
        if len(key) == 4 and key.isdigit():          # 연도 버튼 — 그 해 1월 1일~12월 31일
            sel = [b for b in bids if b["openg"].startswith(key)]
        else:
            thr = months_since(dict(PERIODS)[key]) if dict(PERIODS).get(key) else None
            sel = [b for b in bids if (not thr or b["openg"] >= thr)]
        periods[key] = {"from": sel[-1]["openg"] if sel else date_from, "to": sel[0]["openg"] if sel else date_to,
                        "bids": len(sel), "persons": sum(len(b["p"]) for b in sel)}
        aggs[key + "|0"] = aggregate(sel)
        for w in WIDTHS:
            aggs[key + "|" + w] = aggregate([b for b in sel if b["wd"] == w])
        # 필터 버튼 건수(그 기간 안에서, 다른 필터 없이)
        counts[key] = {
            "ind": dict(Counter(b["ind"] for b in sel)),
            "reg": dict(Counter(b["reg"] for b in sel)),
            "sgg": dict(Counter(b["reg"] + "|" + b["sgg"] for b in sel if b["sgg"])),
            "ag": dict(Counter(b["ag"] for b in sel)),
            "band": dict(Counter(b["band"] for b in sel)),
        }
        counts_width[key] = dict(Counter(b["wd"] for b in sel))
    bands = dict(Counter(b["wd"] for b in bids))

    # ── 공고 색인(검색·최근·대상) — 공고번호+차수(no|ord) 한 줄 = 한 건 ──
    #    예전엔 공고번호(no)로만 묶어 재공고 차수(000/001…)가 합쳐졌다. 차수를 나눠 두고,
    #    유찰(상세 참여행 0 + 목록 참여업체수 0)은 u=1 로 표시한다.
    #    참여업체수는 있는데 상세 내역이 비어 있는 건(미공개·범위 밖)은 유찰이 아니다(u=0, c=cnt).
    notices = []
    for b in bids:
        c = len(b["p"]) or b["cnt"] or 0
        unbid = int(b["u"]) if "u" in b else (1 if (not b.get("np") and not b["cnt"]) else 0)
        notices.append({"no": b["no"], "o": b["ord"], "n": b["nm"], "g": b["org"], "ag": b["ag"], "agl": b["agl"],
                        "i": b["ind"], "rg": b["reg"], "sg": b["sgg"], "bd": b["band"],
                        "b": b["base"], "d": b["openg"], "r": b["r"], "l": b["lwr"],
                        "s": None if b["s"] is None else round(b["s"], 3), "c": c, "wd": b["wd"], "u": unbid})
    notices.sort(key=lambda x: (x["d"], x["no"], x["o"]), reverse=True)
    n_unbid = sum(1 for x in notices if x["u"])
    with open(os.path.join(DATA, "bid-index.json"), "w", encoding="utf-8") as f:
        json.dump({"v": 2, "n": len(notices), "u": n_unbid, "bids": notices}, f, ensure_ascii=False, separators=(",", ":"))
    print("bid-index", len(notices), "unbid", n_unbid, os.path.getsize(os.path.join(DATA, "bid-index.json")))

    # ── 업체 색인 ──
    bizn = {}
    for r in rows:
        for x in r.get("p") or []:
            nm2 = (x.get("n") or "").strip()
            if nm2 and x.get("b") and nm2 not in bizn:
                bizn[nm2] = x["b"]
    with open(os.path.join(DATA, "companies.json"), "w", encoding="utf-8") as f:
        json.dump([[n, bizn.get(n, "")] for n in names], f, ensure_ascii=False, separators=(",", ":"))
    print("companies", len(names), os.path.getsize(os.path.join(DATA, "companies.json")))

    summary = {
        "v": 4,
        "meta": {"builtAt": __import__("datetime").datetime.now().astimezone().isoformat(timespec="seconds"),
                 "bids": len(bids), "persons": sum(len(b["p"]) for b in bids),
                 "dateFrom": date_from, "dateTo": date_to, "months": months,
                 "bidsWithP": sum(1 for b in bids if b["p"]),
                 "center": 88.0, "src": "나라장터 개찰결과 상세 공개화면(공공데이터포털 ScsbidInfoService 계열)",
                 "rowNote": "p = [순위, 투찰금액(원), 판정(0 정상·1 낙찰하한 미달·2 예가초과·3 기타)]"},
        "periods": periods,
        "periodOrder": PERIOD_KEYS,
        "widths": WIDTHS,
        "bands": bands,
        "industries": [k for k, _ in IND],
        "priceBands": BANDS,
        "regions": [{"k": r, "full": geo.DO_FULL.get(r, r)} for r in geo.DOS] + [{"k": "전국", "full": "전국(중앙부처·전국 기관)"}],
        "agencies": sorted(({"k": k, "l": l} for k, l in {(b["ag"], b["agl"]) for b in bids}), key=lambda x: x["k"]),
        "counts": counts,
        "countsWidth": counts_width,
        "aggs": aggs,
        "recent": [{ "no": n["no"], "o": n["o"], "u": n["u"], "nm": n["n"], "org": n["g"], "ag": n["ag"], "agl": n["agl"],
                     "ind": n["i"], "reg": n["rg"], "sgg": n["sg"], "band": n["bd"], "base": n["b"],
                     "est": int(round(n["b"] / 1.1 / 1000) * 1000) if n["b"] else 0,
                     "openg": n["d"], "r": n["r"], "lwr": n["l"], "s": n["s"], "cnt": n["c"],
                     "wd": n["wd"]} for n in notices[:120]],
    }
    out = os.path.join(DATA, "analysis-summary.json")
    with open(out, "w", encoding="utf-8") as f:
        json.dump(summary, f, ensure_ascii=False, separators=(",", ":"))
    print("summary", round(os.path.getsize(out) / 1024, 1), "KB")

    # ── 호환 파일 ──
    with open(os.path.join(DATA, "analysis-sajeong.json"), "w", encoding="utf-8") as f:
        json.dump({"pnpr": {b["no"] + "|" + b["ord"]: None for b in bids}}, f, ensure_ascii=False)
    # 예정가격은 detail 원본에서 다시 채운다
    pn = {}
    for r in rows:
        if r.get("pnpr"):
            pn[r["no"] + "|" + r.get("ord", "")] = r["pnpr"]
    with open(os.path.join(DATA, "analysis-sajeong.json"), "w", encoding="utf-8") as f:
        json.dump({"pnpr": pn}, f, ensure_ascii=False, separators=(",", ":"))
    print("sajeong", round(os.path.getsize(os.path.join(DATA, "analysis-sajeong.json")) / 1024, 1), "KB")

    # bar-companies (호환): 업체명 + 공고별 업체 index 배열
    bc_bids = {}
    for b in bids:
        bc_bids[b["no"] + "|" + b["ord"]] = b["ci"]
    biz = {}
    for r in rows:
        for x in r.get("p") or []:
            nm = (x.get("n") or "").strip()
            if nm and x.get("b"):
                biz[nm] = x["b"]
    with open(os.path.join(DATA, "bar-companies.json"), "w", encoding="utf-8") as f:
        json.dump({"companies": [[n, biz.get(n, "")] for n in names], "bids": bc_bids}, f,
                  ensure_ascii=False, separators=(",", ":"))
    print("bar-companies", round(os.path.getsize(os.path.join(DATA, "bar-companies.json")) / 1024, 1), "KB")

    # 로컬 전용 옛 형식(스크립트용)
    full = {"v": 3, "meta": summary["meta"],
            "inds": [{"k": k, "n": sum(1 for b in bids if b["ind"] == k)} for k, _ in IND],
            "regions": [], "agencies": summary["agencies"],
            "bids": [{"no": b["no"], "ord": b["ord"], "nm": b["nm"], "org": b["org"], "ag": b["ag"],
                      "reg": b["reg"], "sgg": b["sgg"], "ind": b["ind"], "base": b["base"],
                      "openg": b["openg"], "cnt": b["cnt"], "lwr": b["lwr"],
                      "p": [[p["r"], p["a"], p["f"]] for p in b["p"]]} for b in bids]}
    os.makedirs(os.path.join(HERE, "build"), exist_ok=True)
    with open(os.path.join(HERE, "build", "analysis-full.json"), "w", encoding="utf-8") as f:
        json.dump(full, f, ensure_ascii=False, separators=(",", ":"))

    print("widths", bands)
    print("agg all|0 kpi", aggs["all|0"]["kpi"])
    for k in ("all|0", "all|2", "all|3", "all|4", "all|4+"):
        a = aggs[k]
        print(k, "bids", a["kpi"]["bids"], "persons", a["kpi"]["persons"], "segs", len(a["an"]["segs"]))


if __name__ == "__main__":
    main()
