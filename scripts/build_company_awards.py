#!/usr/bin/env python3
"""내공고 2·3번 칸 자동 판정용 — 업체(사업자번호)별 최근 개찰결과 1·2순위 색인.

data/detail/YYYY-MM.json (개찰 상세) + data/companies.json (업체 색인) 을 읽어
최근 N일(기본 90일) 개찰 공고 가운데 **1순위·2순위·하한선 미달(탈락)** 만 뽑아
사업자번호 → [공고번호, 개찰일, 순위(0=하한 미달), 공고명, 지역, 업종, 내 투찰금액]
형태로 모읍니다. 3순위 이하는 싣지 않습니다(어차피 '희망 없음'으로 같은 칸).

사용:
  python3 scripts/build_company_awards.py [--days 90] [--out data/company-awards.json]
"""
import argparse, glob, json, os
from datetime import date, timedelta

ROOT = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
DATA = os.path.join(ROOT, "data")


def main():
    ap = argparse.ArgumentParser()
    ap.add_argument("--days", type=int, default=90)
    ap.add_argument("--out", default=os.path.join(DATA, "company-awards.json"))
    a = ap.parse_args()

    companies = json.load(open(os.path.join(DATA, "companies.json")))
    shards = sorted(glob.glob(os.path.join(DATA, "detail", "*.json")))
    dates = [os.path.basename(p)[:7] for p in shards]

    out = {}
    latest = ""
    for p in shards:
        for rec in json.load(open(p)):
            d = rec.get("d") or ""
            if len(d) >= 10 and d > latest:
                latest = d
            for i, ci in enumerate(rec.get("ci", [])):
                if i >= len(rec.get("p", [])):
                    continue
                pr = rec["p"][i]
                if not pr:
                    continue
                rank, amount, flag = (list(pr) + [None, None, None])[:3]
                if rank is not None and rank not in (1, 2):
                    continue          # 3순위 이하는 희망 없음 → 싣지 않음
                if rank is None and flag != 1:
                    continue          # 하한 미달(1)만 탈락으로 인정
                if not (0 <= ci < len(companies)):
                    continue
                name, biz = companies[ci][0], companies[ci][1]
                out.setdefault(biz, []).append([
                    rec.get("no", ""), d, int(rank or 0),
                    rec.get("n", ""), rec.get("rg", ""), rec.get("i", ""), int(amount or 0),
                ])

    since = (date.fromisoformat(latest) - timedelta(days=a.days)).isoformat()
    out = {k: sorted([r for r in v if r[1] >= since], key=lambda r: r[1], reverse=True) for k, v in out.items()}
    out = {k: v for k, v in out.items() if v}

    doc = {
        "v": 1,
        "builtAt": date.today().isoformat(),
        "from": since,
        "to": latest,
        "meta": {
            "source": "data/detail/YYYY-MM.json 개찰 상세(2025-05~)",
            "window": f"최근 {a.days}일",
            "row": "[공고번호, 개찰일, 순위(0=하한선 미달), 공고명, 지역, 업종, 내 투찰금액]",
            "note": "3순위 이하는 넣지 않음(희망 없음으로 판정). 1·2순위와 하한 미달만.",
        },
        "n": len(out),
        "map": out,
    }
    with open(a.out, "w", encoding="utf-8") as f:
        json.dump(doc, f, ensure_ascii=False, separators=(",", ":"))
    print(f"{a.out}: {len(out)}개 업체 · "
          f"{sum(len(v) for v in out.values())}건 · {os.path.getsize(a.out)/1024:.0f}KB · 기간 {since}~{latest}")


if __name__ == "__main__":
    main()
