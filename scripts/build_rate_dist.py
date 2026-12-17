#!/usr/bin/env python3
# -*- coding: utf-8 -*-
"""투찰률(사정률) 분포 색인 — data/rate-dist.json

고객이 적은 투찰가를 **과거 낙찰률 분포 위의 한 점**으로 보여 주기 위한 자료.
원본: data/analysis.json(공고 목록) + artifacts/g2b-openg/detail.jsonl(낙찰자 투찰률 bdrt)

키
  "<업종>|<지역>"  같은 업종·지역의 과거 낙찰률
  "<업종>"         업종만 같은 과거 낙찰률
  "ag:<발주기관>"  같은 발주기관의 과거 낙찰률
  "all"            전체
값: {"n": 건수, "r": [낙찰률×10 정수, 오름차순]}   (예: 88.4% → 884)

이 자료가 말하는 것은 **과거 개찰 결과**뿐이다. 지금 다른 업체가 얼마를 쓸지는 알 수 없다.

사용:
    python3 scripts/build_rate_dist.py
"""
import json
import os
from datetime import datetime, timedelta, timezone

HERE = os.path.dirname(os.path.abspath(__file__))
ROOT = os.path.dirname(HERE)
SRC = os.path.join(ROOT, "..", "artifacts", "g2b-openg", "build", "analysis-full.json")
OUT = os.path.join(ROOT, "data", "rate-dist.json")
KST = timezone(timedelta(hours=9))


def main():
    d = json.load(open(SRC, encoding="utf-8"))
    keys = {}

    def add(k, rate):
        if not k:
            return
        keys.setdefault(k, []).append(int(round(rate * 10)))

    n_used = 0
    det = {}
    for fn in ("detail.jsonl", "detail_2025.jsonl", "detail_2024.jsonl", "detail_2023.jsonl", "detail_2022.jsonl"):
        path = os.path.join(ROOT, "..", "artifacts", "g2b-openg", fn)
        if not os.path.exists(path):
            continue
        for line in open(path, encoding="utf-8"):
            r = json.loads(line)
            det[(r["no"], r.get("ord"))] = r

    for b in d.get("bids", []):
        # analysis.json v3의 p[]에는 투찰률이 없다(경량화) — 낙찰자 투찰률(bdrt)은 원본 detail에서 읽는다.
        d0 = det.get((b.get("no"), b.get("ord")))
        try:
            rate = float((d0["p"][0] or {}).get("t"))
        except (TypeError, ValueError, IndexError, KeyError):
            continue
        if not (70 <= rate <= 130):      # 단가계약·이상치 제외(사이트 낙찰률 평균과 같은 기준)
            continue
        ind = b.get("ind") or ""
        reg = b.get("reg") or ""
        ag = b.get("ag") or ""
        add(f"{ind}|{reg}" if ind and reg else "", rate)
        add(ind, rate)
        add("ag:" + ag if ag else "", rate)
        add("all", rate)
        n_used += 1

    out = {}
    for k, arr in keys.items():
        arr.sort()
        if len(arr) < 3:                  # 표본 3건 미만은 분포로 쓰지 않음
            continue
        out[k] = {"n": len(arr), "r": arr}

    doc = {
        "v": 1,
        "builtAt": datetime.now(KST).isoformat(timespec="seconds"),
        "src": "analysis-summary.json·detail/YYYY-MM.json(요약·월 샤드) 원본 — 나라장터 개찰결과 상세 공개분의 낙찰자 투찰률",
        "basis": {"bids": n_used, "from": (d.get("meta") or {}).get("dateFrom"),
                  "to": (d.get("meta") or {}).get("dateTo")},
        "note": "과거 낙찰률 분포입니다. 지금 다른 업체의 투찰가는 알 수 없습니다.",
        "keys": out,
    }
    with open(OUT, "w", encoding="utf-8") as f:
        json.dump(doc, f, ensure_ascii=False, separators=(",", ":"))
    print("wrote %s — keys %d, bids %d (%.0f KB)" % (
        os.path.relpath(OUT, ROOT), len(out), n_used, os.path.getsize(OUT) / 1024))


if __name__ == "__main__":
    main()
