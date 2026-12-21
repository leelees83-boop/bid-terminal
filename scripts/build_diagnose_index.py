#!/usr/bin/env python3
# -*- coding: utf-8 -*-
"""무료 진단 페이지용 경량 색인 — data/diagnose-index.json

원본 (그대로는 브라우저에 내리기 무겁다)
  · data/detail/YYYY-MM.json   개찰 상세 76,925공고 · 투찰 1,350,218건
                               p=[순위, 투찰금액, 판정] / 판정 0=정상, 1=낙찰하한 미달, 2=예가초과, 3=기타
  · data/companies.json       사업자번호 ↔ 업체명 (detail 의 ci 가 이 배열의 인덱스)
  · data/national/bids.json   폐기물 낙찰 68,379건 · 4,431곳 (낙찰률·낙찰액·지역)
  · data/permits.json         업체명 기준 폐기물 처리업 허가(주소 시·도) — 지역 보조

계산하는 것 — 전부 원본에서 센 값. 추정·보간 없음
  참여 / 1순위 낙찰 / 낙찰하한 미달 / 예가초과 / 2순위(아깝게 놓친 건)
  낙찰액(연도별·최근 12개월), 평균 낙찰률(예정가 대비), 참여 대비 낙찰률
  주력 업종, 주력 발주처(그 발주처에서 낙찰자 투찰가보다 몇 % 높게 썼는지)
  상위 10%·25%·전체 평균선, 백분위(참여 5건 이상 업체 기준)

사용:
    python3 scripts/build_diagnose_index.py
"""
import glob
import json
import os
from collections import defaultdict
from datetime import datetime, timedelta, timezone

HERE = os.path.dirname(os.path.abspath(__file__))
ROOT = os.path.dirname(HERE)
DATA = os.environ.get("BT_DATA") or os.path.join(ROOT, "data")
OUT = os.environ.get("BT_OUT") or os.path.join(DATA, "diagnose-index.json")
KST = timezone(timedelta(hours=9))


def main():
    comp = json.load(open(os.path.join(DATA, "companies.json"), encoding="utf-8"))
    biz_of = [c[1] for c in comp]
    name_of = [c[0] for c in comp]
    name_by_biz = {}
    for i, c in enumerate(comp):
        if c[1]:
            name_by_biz.setdefault(c[1], c[0])

    nat = json.load(open(os.path.join(DATA, "national", "bids.json"), encoding="utf-8"))
    end = (nat.get("meta", {}).get("end") or "2026-12-10")[:10]
    cut12 = (datetime.strptime(end, "%Y-%m-%d") - timedelta(days=365)).strftime("%Y-%m-%d")

    part = defaultdict(int)
    part12 = defaultdict(int)
    win = defaultdict(int)
    win12 = defaultdict(int)
    under = defaultdict(int)
    under12 = defaultdict(int)
    over = defaultdict(int)
    rank2 = defaultdict(int)
    rank2_12 = defaultdict(int)
    gap_sum = defaultdict(float)     # 2순위·3순위 이하: 낙찰자 투찰가 대비 몇 % 높았나
    gap_n = defaultdict(int)
    under_gap = defaultdict(float)   # 하한 미달: 낙찰자 투찰가 대비 몇 % 낮았나
    under_gap_n = defaultdict(int)
    ind_stat = defaultdict(lambda: defaultdict(lambda: [0, 0]))
    org_stat = defaultdict(lambda: defaultdict(lambda: [0, 0, 0.0, 0]))
    reg_act = defaultdict(lambda: defaultdict(int))
    year_part = defaultdict(lambda: defaultdict(int))
    year_win = defaultdict(lambda: defaultdict(int))
    last_part = {}
    nbid = 0
    npart = 0

    for path in sorted(glob.glob(os.path.join(DATA, "detail", "*.json"))):
        for rec in json.load(open(path, encoding="utf-8")):
            nbid += 1
            ps = rec.get("p") or []
            cis = rec.get("ci") or []
            date = (rec.get("d") or "")[:10]
            year = date[:4]
            recent = date >= cut12
            rgn = rec.get("rg") or ""
            ind = rec.get("i") or ""
            org = rec.get("ag") or rec.get("g") or ""

            w_amt = None
            for i, ci in enumerate(cis):
                if i >= len(ps) or not ps[i] or not (0 <= ci < len(biz_of)):
                    continue
                rk, amt, flag = (list(ps[i]) + [None, None, None])[:3]
                if rk == 1 and not flag and amt:
                    w_amt = amt
                    break

            for i, ci in enumerate(cis):
                if i >= len(ps) or not ps[i] or not (0 <= ci < len(biz_of)):
                    continue
                bz = biz_of[ci]
                if not bz:
                    continue
                rk, amt, flag = (list(ps[i]) + [None, None, None])[:3]
                npart += 1
                part[bz] += 1
                year_part[bz][year] += 1
                if rgn:
                    reg_act[bz][rgn] += 1
                if recent:
                    part12[bz] += 1
                is_win = (rk == 1 and not flag)
                st = ind_stat[bz][ind]
                st[0] += 1
                if is_win:
                    st[1] += 1
                    win[bz] += 1
                    year_win[bz][year] += 1
                    if recent:
                        win12[bz] += 1
                o = org_stat[bz][org]
                o[0] += 1
                if is_win:
                    o[1] += 1
                elif amt and w_amt:
                    g = (amt / w_amt - 1) * 100
                    o[2] += g
                    o[3] += 1
                if flag == 1:
                    under[bz] += 1
                    if recent:
                        under12[bz] += 1
                    if amt and w_amt:
                        under_gap[bz] += (amt / w_amt - 1) * 100
                        under_gap_n[bz] += 1
                elif flag == 2:
                    over[bz] += 1
                elif rk == 2:
                    rank2[bz] += 1
                    if recent:
                        rank2_12[bz] += 1
                    if amt and w_amt:
                        gap_sum[bz] += (amt / w_amt - 1) * 100
                        gap_n[bz] += 1

    # ── national: 낙찰률·낙찰액·등록 지역 ──
    rate_sum = defaultdict(float)
    rate_n = defaultdict(int)
    amt_year = defaultdict(lambda: defaultdict(float))
    amt12 = defaultdict(float)
    amt_all = defaultdict(float)
    region_of = {}
    for c in nat.get("companies", []):
        bz = c.get("b") or ""
        if not bz:
            continue
        if c.get("r", -1) >= 0:
            try:
                region_of[bz] = (nat.get("regions") or [])[c["r"]].get("k", "")
            except Exception:
                pass
        for row in c.get("bids") or []:
            row = list(row) + [None] * 14
            date, amount, rate, unit = row[2], row[3], row[5], row[9]
            y = (date or "")[:4]
            if unit:
                continue
            amt_all[bz] += amount or 0
            amt_year[bz][y] += amount or 0
            if (date or "") >= cut12:
                amt12[bz] += amount or 0
            if rate is not None and 70 <= rate <= 130:
                rate_sum[bz] += rate
                rate_n[bz] += 1

    # ── permits: 업체명으로 주소 시·도 보조 ──
    perm = json.load(open(os.path.join(DATA, "permits.json"), encoding="utf-8")).get("p", {})
    perm_reg = {}
    for k, v in perm.items():
        try:
            r = (v[7] or "").split("|")[0]
            if r:
                perm_reg[k] = r
        except Exception:
            pass

    def norm_name(s):
        s = (s or "").replace(" ", "")
        for t in ("주식회사", "(주)", "㈜", "유한회사", "(유)", "합자회사", "(합)", "(사)", "사단법인", "재단법인"):
            s = s.replace(t, "")
        return s

    perm_by_norm = {}
    for k, r in perm_reg.items():
        perm_by_norm[norm_name(k)] = r

    # ── 업체 레코드 ──
    # 값은 만원 단위로 반올림해 싣는다(진단은 억·% 단위 표시라 만원 이하 무의미).
    # 주력 업종·발주처는 이름 대신 meta.indList / meta.orgList 의 인덱스로 싣는다(중복 제거).
    YEARS = ["2023", "2024", "2025", "2026"]
    ind_list, org_list = [], []
    ind_idx, org_idx = {}, {}

    def iidx(v):
        if v not in ind_idx:
            ind_idx[v] = len(ind_list)
            ind_list.append(v)
        return ind_idx[v]

    def oidx(v):
        if v not in org_idx:
            org_idx[v] = len(org_list)
            org_list.append(v)
        return org_idx[v]

    def man(v):
        return int(round((v or 0) / 10000))

    rows = []
    for bz, nm in name_by_biz.items():
        p = part.get(bz, 0)
        if not p:
            continue
        reg = region_of.get(bz, "")
        if not reg:
            reg = perm_by_norm.get(norm_name(nm), "")
        act = ""
        if reg_act.get(bz):
            act = max(reg_act[bz].items(), key=lambda kv: kv[1])[0]
        inds = sorted(ind_stat[bz].items(), key=lambda kv: (-kv[1][0], -kv[1][1]))[:2]
        orga = sorted(org_stat[bz].items(), key=lambda kv: (-kv[1][0], -kv[1][1]))[:2]
        rows.append([
            bz, nm, reg, act,
            p, part12.get(bz, 0),
            win.get(bz, 0), win12.get(bz, 0),
            under.get(bz, 0), under12.get(bz, 0), over.get(bz, 0),
            rank2.get(bz, 0), rank2_12.get(bz, 0),
            man(amt12.get(bz, 0)), man(amt_all.get(bz, 0)),
            [man(amt_year[bz].get(y, 0)) for y in YEARS],
            round(rate_sum[bz] / rate_n[bz], 1) if rate_n.get(bz) else None,
            [year_part[bz].get(y, 0) for y in YEARS],
            [[iidx(k), v[0], v[1]] for k, v in inds],
            [[oidx(k), v[0], v[1], round(v[2] / v[3], 1) if v[3] else None] for k, v in orga],
            round(gap_sum[bz] / gap_n[bz], 1) if gap_n.get(bz) else None,
            round(under_gap[bz] / under_gap_n[bz], 1) if under_gap_n.get(bz) else None,
            last_part.get(bz, ""),
        ])

    # ── 기준선: 5년 참여 5건 이상 업체를 모수로 백분위·평균선을 낸다 ──
    pool = [r for r in rows if r[4] >= 5]
    wr_all = sorted([100.0 * r[6] / r[4] for r in pool])
    wr12_sorted = sorted([100.0 * r[7] / r[5] for r in pool if r[5] >= 3])
    amt12_sorted = sorted([r[13] for r in pool if r[13] > 0])
    under_ratio_sorted = sorted([100.0 * r[8] / r[4] for r in pool])

    def quant(sorted_vals, q):
        if not sorted_vals:
            return 0
        return sorted_vals[min(len(sorted_vals) - 1, max(0, int(round(q * (len(sorted_vals) - 1)))))]

    def topmean(sorted_vals, frac):
        if not sorted_vals:
            return 0
        k = max(1, int(round(len(sorted_vals) * frac)))
        seg = sorted_vals[-k:]
        return sum(seg) / len(seg)

    def top_pct(sorted_vals, v):
        import bisect
        return 100.0 - 100.0 * bisect.bisect_left(sorted_vals, v) / max(1, len(sorted_vals))

    # 같은 참여 규모끼리 비교 — 경쟁이 센 공고를 많이 뛰는 업체와 적게 뛰는 업체를
    # 한 줄에 세우면 비교가 왜곡되므로, 최근 12개월 참여 건수로 묶어 기준선을 따로 낸다.
    BUCKETS = [(1, 9), (10, 29), (30, 99), (100, 299), (300, 10 ** 9)]

    def bucket_of(p12):
        for i, (lo, hi) in enumerate(BUCKETS):
            if lo <= p12 <= hi:
                return i
        return 0

    bstat = []
    for i, (lo, hi) in enumerate(BUCKETS):
        grp = [r for r in rows if lo <= r[5] <= hi]
        wrs = sorted([100.0 * r[7] / r[5] for r in grp if r[5] > 0])
        amts = sorted([r[13] for r in grp if r[13] > 0])
        bstat.append({
            "lo": lo, "hi": (hi if hi < 10 ** 8 else None), "n": len(grp),
            "wr": {"all": round(sum(wrs) / len(wrs), 1) if wrs else 0,
                   "p25": round(topmean(wrs, .25), 1) if wrs else 0,
                   "p10": round(topmean(wrs, .10), 1) if wrs else 0,
                   "med": round(wrs[len(wrs) // 2], 1) if wrs else 0},
            "amt12": {"p25": int(round(topmean(amts, .25))) if amts else 0,
                      "p10": int(round(topmean(amts, .10))) if amts else 0,
                      "med": int(quant(amts, .5)) if amts else 0},
            "wrs": wrs,
        })

    for r in rows:
        wr = 100.0 * r[6] / r[4] if r[4] else 0
        r.append(round(wr, 1))                                    # 23 참여 대비 낙찰률
        r.append(round(top_pct(wr_all, wr), 1))                   # 24 낙찰률 상위 %
        if r[5] >= 3:
            wr12 = 100.0 * r[7] / r[5]
            r.append(round(wr12, 1))                              # 25 최근 12개월 낙찰률
            r.append(round(top_pct(wr12_sorted, wr12), 1))        # 26 상위 %
        else:
            r.append(None)
            r.append(None)
        r.append(round(top_pct(amt12_sorted, r[13]), 1) if r[13] > 0 else None)   # 27 낙찰액 상위 %
        r.append(round(100.0 * r[8] / r[4], 1))                   # 28 하한미달 비율
        bi = bucket_of(r[5])
        r.append(bi)                                              # 29 규모 구간
        bw = 100.0 * r[7] / r[5] if r[5] else 0
        r.append(round(top_pct(bstat[bi]["wrs"], bw), 1) if bstat[bi]["wrs"] else None)  # 30 같은 규모 상위 %

    # 같은 규모 안에서 낙찰액(최근 12개월) 상위 % — 성공률 축과 별개로 '돈의 크기' 위치.
    # 이미 상위권인 업체를 전국 무대로 넘길지 가르는 기준으로 쓴다.
    bamt_sorted = {}
    for i in range(len(BUCKETS)):
        bamt_sorted[i] = sorted([r[13] for r in rows if r[29] == i and r[13] > 0])
    for r in rows:
        sv = bamt_sorted.get(r[29]) or []
        r.append(round(top_pct(sv, r[13]), 1) if (r[13] > 0 and sv) else None)   # 31 같은 규모 낙찰액 상위 %

    # ── 전국 무대: 같은 규모를 넘어선 업체가 다음으로 견줄 기준선 ──
    # 5년 참여 5건 이상(모수) 가운데 최근 12개월 낙찰액이 있는 업체를 금액 순으로 세우고,
    # 상위 5%·1%의 실제 평균·진입선·성공률·건당 낙찰액을 낸다. 추정 없음.
    nat_pool = sorted([r for r in pool if r[13] > 0], key=lambda r: -r[13])
    nat = {"pool": len(nat_pool), "basis": "5년 참여 5건 이상 · 최근 12개월 낙찰액 있는 업체를 낙찰액 순으로"}
    for key, frac in (("p5", .05), ("p1", .01)):
        k = max(1, int(round(len(nat_pool) * frac)))
        grp = nat_pool[:k]
        amts = [r[13] for r in grp]
        wrs = [100.0 * r[7] / r[5] for r in grp if r[5] >= 3]
        per = [r for r in grp if r[7]]
        nat[key] = {
            "n": k,
            "mean": int(round(sum(amts) / k)),          # 평균 연 낙찰액
            "min": min(amts),                            # 진입선 (그 그룹의 최저 연 낙찰액)
            "wr": round(sum(wrs) / len(wrs), 1) if wrs else None,   # 그룹 구성원 평균 최근 12개월 성공률
            # 건당 낙찰액 = 그룹 합계 ÷ 낙찰 건수 (낙찰이 있는 구성원만). 개별 비율의 중앙값은
            # 1건짜리 대형 계약에 끌려가므로 쓰지 않는다.
            "perWin": int(round(sum(r[13] for r in per) / sum(r[7] for r in per))) if per else None,
        }

    meta = {
        "builtAt": datetime.now(KST).isoformat(timespec="seconds"),
        "source": "나라장터 개찰결과 상세(2023-01-02~%s) · 폐기물 낙찰 %s" % (end, nat.get("meta", {}).get("end")),
        "bids": nbid,
        "persons": npart,
        "companies": len(rows),
        "pool": len(pool),
        "cut12": cut12,
        "dateFrom": (nat.get("meta", {}).get("start") or "2023-01-01"),
        "dateTo": end,
        "years": YEARS,
        "unit": "금액은 만원 단위",
        "indList": ind_list,
        "orgList": org_list,
        "note": "참여·낙찰·하한미달·2순위는 나라장터 개찰결과 상세에서 센 값. 낙찰액과 평균 낙찰률은 낙찰정보 기준(단가계약 제외). 백분위 모수는 4년 참여 5건 이상 업체. 전국 상위 5%·1%는 그 모수 가운데 최근 12개월 낙찰액 순위로 뽑은 실측 그룹.",
    }
    base = {
        "wr": {"all": round(sum(wr_all) / len(wr_all), 1), "p25": round(topmean(wr_all, .25), 1),
               "p10": round(topmean(wr_all, .10), 1), "med": round(wr_all[len(wr_all) // 2], 1)},
        "wr12": {"all": round(sum(wr12_sorted) / len(wr12_sorted), 1) if wr12_sorted else 0,
                 "p25": round(topmean(wr12_sorted, .25), 1), "p10": round(topmean(wr12_sorted, .10), 1),
                 "med": round(wr12_sorted[len(wr12_sorted) // 2], 1) if wr12_sorted else 0},
        "amt12": {"p25": int(round(topmean(amt12_sorted, .25))), "p10": int(round(topmean(amt12_sorted, .10))),
                  "med": int(quant(amt12_sorted, .5)), "all": int(round(sum(amt12_sorted) / max(1, len(amt12_sorted))))},
        "under": {"ratioAll": round(sum(under_ratio_sorted) / max(1, len(under_ratio_sorted)), 1),
                  "med": round(under_ratio_sorted[len(under_ratio_sorted) // 2], 1) if under_ratio_sorted else 0,
                  "zero": sum(1 for v in under_ratio_sorted if v == 0)},
        "n": len(rows), "pool": len(pool),
        "buckets": [{k: v for k, v in b.items() if k != "wrs"} for b in bstat],
        "nat": nat,
    }
    for r in rows:
        r.append([year_win[r[0]].get(y, 0) for y in YEARS])          # 연도별 낙찰 건수
    doc = {"v": 2, "meta": meta, "base": base, "field": [
        "biz", "name", "reg", "act", "p", "p12", "w", "w12", "u", "u12", "o", "r2", "r212",
        "amt12", "amtAll", "amtYear", "rateAvg", "pYear", "inds", "orgs", "gapR2", "gapU", "last",
        "wr", "wrTop", "wr12", "wr12Top", "amtTop", "uRatio", "bIdx", "bwrTop", "bamtTop", "wYear"], "c": rows}
    with open(OUT, "w", encoding="utf-8") as f:
        json.dump(doc, f, ensure_ascii=False, separators=(",", ":"))
    sz = os.path.getsize(OUT)
    print("공고 %d · 투찰 %d · 업체 %d (모수 %d)" % (nbid, npart, len(rows), len(pool)))
    print("기준선", json.dumps(base, ensure_ascii=False))
    print("→ %s  %.1f KB" % (OUT, sz / 1024))


if __name__ == "__main__":
    main()
