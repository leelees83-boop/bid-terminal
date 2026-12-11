#!/usr/bin/env python3
# -*- coding: utf-8 -*-
"""낙찰 CSV → 입찰 범위(전국 / 도·광역 / 시·군·구) 분류표.

나라장터 용역 낙찰 API에는 '지역제한 지역명' 필드가 없다. 공고 상세의
'참가가능지역'은 공고마다 열어야 나오고 1만 건이 넘어 전수 확인이 불가능하다.
그래서 공고 API가 주는 두 신호로 범위를 추정한다.

  1) cmmnSpldmdCorpRgnLmtYn(공동수급지역제한) = Y
     → 참가가능지역이 시·도(광역) 단위. (검증: 광명시 → [경기도],
       해남군 → [전라남도], 서울아리수본부 → [서울][경기][인천])
  2) rgnLmtBidLocplcJdgmBssNm(지역제한 입찰장소 판단기준) 있음 + 1)이 N
     → 발주기관과 같은 급의 지역제한. 도·광역 발주 → 도 단위,
       시·군·구 발주 → 시·군·구 단위. (검증: 전라남도 → [전라남도],
       영양군 → [경상북도 영양군], 전남교육청 → [전라남도])
  3) 둘 다 없음 → 지역제한 표시 없음 → 전국(추정).
     (검증: 국방부 합동참모본부 → '지역제한 해당없음')
     단, 나라장터 상세가 '공고서참조'로만 적힌 건은 이 신호로 알 수 없다.

도·광역 범위의 '도'는 발주기관(수요기관) 소재 시·도로 잡는다. 발주기관이
국가기관·공기업 등이라 지역 표기가 없으면 기관명·공고명에 나오는 시·군 이름을
전국 낙찰업체 주소에서 만든 시·군→시·도 표로 되짚는다. 그래도 못 찾으면 '불명'.

출력: JSON 요약 + (--csv-out 이면) 행별 분류 CSV
"""
import argparse
import collections
import csv
import json
import os
import re

HERE = os.path.dirname(os.path.abspath(__file__))
DEFAULT_CSV = os.path.join(HERE, "낙찰-전국-폐기물-용역-2026.csv")

# 시·도 표기 → 화면 키 (사이트 지역 탭과 같은 16개 + 통합 전남광주)
PREFIX = [
    ("서울특별시", "서울"), ("서울시", "서울"), ("부산광역시", "부산"), ("부산시", "부산"),
    ("대구광역시", "대구"), ("대구시", "대구"), ("인천광역시", "인천"), ("인천시", "인천"),
    ("광주광역시", "광주"), ("광주시", "광주"), ("대전광역시", "대전"), ("대전시", "대전"),
    ("울산광역시", "울산"), ("울산시", "울산"), ("세종특별자치시", "세종"), ("세종시", "세종"),
    ("경기도", "경기"), ("강원특별자치도", "강원"), ("강원도", "강원"),
    ("충청북도", "충북"), ("충청남도", "충남"),
    ("전북특별자치도", "전북"), ("전라북도", "전북"),
    ("전라남도", "전남"), ("전남광주통합특별시", "전남광주"), ("광주전남통합특별시", "전남광주"),
    ("경상북도", "경북"), ("경상남도", "경남"), ("제주특별자치도", "제주"), ("제주도", "제주"),
]
# 도·광역 단위 키 (사이트 지역 탭의 16개)
DO_KEYS = ["경기", "전북", "서울", "전남광주", "경남", "충남", "경북", "충북",
           "강원", "대전", "인천", "울산", "부산", "세종", "제주", "대구"]
MERGE = {"전남": "전남광주", "광주": "전남광주"}
SG_RE = re.compile(r"^(\S+?(?:시|군|구))")


def split_region(name):
    """'경상북도 영양군' → ('경북','영양군') / '전라남도' → ('전남',None) / '해양환경공단' → (None,None)"""
    n = (name or "").strip()
    for p, k in PREFIX:
        if n.startswith(p):
            rest = n[len(p):].strip()
            m = SG_RE.match(rest)
            # '경기도 고양시' 같은 시는 시·군·구 단위, '경기도 경기도건설본부'는 도 단위
            sg = m.group(1) if m else None
            return MERGE.get(k, k), sg
    return None, None


def address_region(addr):
    """낙찰업체 주소의 시·도/시·군 (주소에 '경기 화성시'처럼 짧은 표기도 있다)"""
    a = (addr or "").strip()
    for p, k in PREFIX:
        if a.startswith(p):
            rest = a[len(p):].strip()
            m = SG_RE.match(rest)
            return k, (m.group(1) if m else None)
    first = a.split(" ")[0] if a else ""
    short = {"서울": "서울", "부산": "부산", "대구": "대구", "인천": "인천", "광주": "광주",
             "대전": "대전", "울산": "울산", "세종": "세종", "경기": "경기", "강원": "강원",
             "충북": "충북", "충남": "충남", "전북": "전북", "전남": "전남", "경북": "경북",
             "경남": "경남", "제주": "제주"}
    if first in short:
        rest = a[len(first):].strip()
        m = SG_RE.match(rest)
        return short[first], (m.group(1) if m else None)
    return None, None


def main():
    ap = argparse.ArgumentParser()
    ap.add_argument("--csv", default=DEFAULT_CSV)
    ap.add_argument("--out", default=os.path.join(HERE, "scope_report.json"))
    ap.add_argument("--csv-out", default=None, help="행별 분류 CSV 경로(선택)")
    args = ap.parse_args()

    with open(args.csv, encoding="utf-8-sig", newline="") as fh:
        rows = list(csv.DictReader(fh))

    # 1) 낙찰업체 주소 → 시·군 → 시·도 표 (기타기관 발주 건의 도를 되짚는 데 쓴다)
    sg2do = {}
    for r in rows:
        d, sg = address_region(r["주소"])
        if d and sg:
            sg2do.setdefault(sg, collections.Counter())[d] += 1
    sg2do = {sg: c.most_common(1)[0][0] for sg, c in sg2do.items()}
    # 긴 이름부터 맞도록 정렬. 기관명에는 '진주국토관리사무소'처럼 접미사 없이 붙어 쓰이므로
    # '진주시' → '진주' 줄기도 함께 본다(구 이름은 너무 흔해 뺀다).
    sg_tokens = sorted(sg2do, key=len, reverse=True)
    stems = {}
    for sg, d in sg2do.items():
        if sg[-1] not in "시군" or len(sg) <= 2:
            continue
        st = sg[:-1]
        if st in DO_KEYS or st in MERGE:   # '광주'는 경기 광주시보다 광주광역시로 읽는다
            d = MERGE.get(st, st)
        stems[st] = d
    stems = sorted(stems.items(), key=lambda x: -len(x[0]))

    def infer_do(*texts):
        """기관명에서 지역을 되짚는다. '…지방청 …사무소'처럼 여러 지역명이 있으면
        맨 뒤(현장을 맡은 사무소)에 나오는 이름을 쓴다."""
        for t in texts:
            t = t or ""
            def at_boundary(i):
                # 이름이 낱말 첫머리에 와야 한다 — '해양수산부' 안의 '양산' 같은 오인을 막는다
                return i == 0 or t[i - 1] in " (·,[]（）/"
            hits = []
            for sg in sg_tokens:
                for m in re.finditer(re.escape(sg), t):
                    if at_boundary(m.start()):
                        hits.append((m.start(), len(sg), sg2do[sg]))
            for st, d in stems:
                for m in re.finditer(re.escape(st), t):
                    if at_boundary(m.start()):
                        hits.append((m.start(), len(st), d))
            if hits:
                return max(hits, key=lambda h: (h[0], h[1]))[2]
        # 시·군 이름이 없으면 기관명에 든 시·도 이름으로 (예: 부산대학교 → 부산)
        for t in texts[:2]:
            hits = [(len(p), MERGE.get(k, k)) for p, k in PREFIX if p in (t or "")]
            if hits:
                return max(hits)[1]
        # 마지막으로 짧은 시·도 이름 (코레일테크 호남권처럼 못 찾는 건 남는다)
        for t in texts[:2]:
            hits = [(len(k), MERGE.get(k, k)) for k in DO_KEYS if k in (t or "")]
            if hits:
                return max(hits)[1]
        return None

    def classify(r):
        basis = (r["지역제한판단기준"] or "").strip()
        jy = (r["공동수급지역제한"] or "").strip().upper()
        do, sg = split_region(r["수요기관"])
        tier = "" if not do else ("시군" if sg else "도")
        if jy == "Y":
            # 시·도(광역) 단위 제한
            reg = do or infer_do(r["수요기관"], r["공고기관"], r["공고명"])
            return ("do", reg) if reg else ("unk", None)
        if basis:
            if tier == "도":
                return "do", do
            if tier == "시군":
                return "sg", do
            reg = infer_do(r["수요기관"], r["공고기관"], r["공고명"])
            return ("do", reg) if reg else ("unk", None)
        return "nat", None

    scope_stats = collections.OrderedDict([
        ("nat", {"n": 0, "amt": 0.0, "unit": 0}),
        ("do", {"n": 0, "amt": 0.0, "unit": 0}),
        ("sg", {"n": 0, "amt": 0.0, "unit": 0}),
        ("unk", {"n": 0, "amt": 0.0, "unit": 0}),
    ])
    do_stats = collections.OrderedDict((k, {"n": 0, "amt": 0.0, "unit": 0}) for k in DO_KEYS)
    type_stats = collections.defaultdict(lambda: collections.defaultdict(lambda: {"n": 0, "amt": 0.0}))
    do_sg = collections.Counter()          # 도 단위 건의 발주 급 (도 본청 / 시군 / 기타)
    sg_by_tier = collections.Counter()
    examples = collections.defaultdict(list)
    per_row = []

    for r in rows:
        sc, reg = classify(r)
        base = float(r["기초금액"] or 0) if (r["기초금액"] or "").strip() else 0.0
        amt = float(r["낙찰금액"] or 0) if (r["낙찰금액"] or "").strip() else 0.0
        unit = 1 if (base > 0 and amt < base * 0.1) else 0
        a = 0.0 if unit else amt
        st = scope_stats[sc]
        st["n"] += 1
        st["unit"] += unit
        st["amt"] += a
        if sc == "do":
            do_stats[reg]["n"] += 1
            do_stats[reg]["unit"] += unit
            do_stats[reg]["amt"] += a
            d_, s_ = split_region(r["수요기관"])
            do_sg["도·광역 본청" if d_ and not s_ else ("시·군·구" if s_ else "국가·공공기관")] += 1
        if sc == "sg":
            d_, s_ = split_region(r["수요기관"])
            sg_by_tier["시·군·구" if s_ else ("도·광역 본청" if d_ else "국가·공공기관")] += 1
        typ = r["폐기물유형"] or "기타"
        ts = type_stats[sc][typ]
        ts["n"] += 1
        ts["amt"] += a
        if len(examples[sc]) < 6:
            examples[sc].append({"공고번호": r["공고번호"], "공고명": r["공고명"][:60],
                                 "수요기관": r["수요기관"], "범위": sc, "도": reg})
        per_row.append([r["공고번호"], r["차수"], sc, reg or ""])

    total_n = len(rows)
    total_amt = sum(v["amt"] for v in scope_stats.values())
    total_unit = sum(v["unit"] for v in scope_stats.values())

    def pct(n):
        return round(n / total_n * 100, 1) if total_n else 0

    report = {
        "csv": os.path.basename(args.csv),
        "rows": total_n,
        "amount": int(round(total_amt)),
        "unit": total_unit,
        "basis": {"%s / %s" % (a, b): n for (a, b), n in
                  collections.Counter((r["지역제한판단기준"] or "(없음)", r["공동수급지역제한"] or "(없음)")
                                      for r in rows).items()},
        "scope": {k: {"n": v["n"], "pct": pct(v["n"]), "amt": int(round(v["amt"])), "unit": v["unit"]}
                  for k, v in scope_stats.items()},
        "do": {k: {"n": v["n"], "amt": int(round(v["amt"])), "unit": v["unit"]}
               for k, v in do_stats.items() if v["n"]},
        "doIssuerTier": dict(do_sg),
        "sgIssuerTier": dict(sg_by_tier),
        "types": {sc: {t: {"n": s["n"], "amt": int(round(s["amt"]))} for t, s in sorted(ts.items(), key=lambda x: -x[1]["n"])}
                  for sc, ts in type_stats.items()},
        "examples": examples,
    }
    with open(args.out, "w", encoding="utf-8") as fh:
        json.dump(report, fh, ensure_ascii=False, indent=1)
    if args.csv_out:
        with open(args.csv_out, "w", encoding="utf-8-sig", newline="") as fh:
            w = csv.writer(fh)
            w.writerow(["공고번호", "차수", "범위", "도"])
            w.writerows(per_row)

    print("rows      %d" % total_n)
    print("amount    %.1f억 (단가 %d건 제외)" % (total_amt / 1e8, total_unit))
    for k, v in scope_stats.items():
        print("  %-4s %5d건 %5.1f%%  %9.1f억" % (k, v["n"], pct(v["n"]), v["amt"] / 1e8))
    print("도 단위 발주 급:", dict(do_sg))
    print("도별:", ", ".join("%s %d" % (k, v["n"]) for k, v in do_stats.items() if v["n"]))


if __name__ == "__main__":
    main()
