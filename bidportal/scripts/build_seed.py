#!/usr/bin/env python3
"""낙찰 데이터 이싱(seed) 빌더 — 입찰 터미널 낙찰 데이터 포털

원본: /workspace/artifacts/waste-jeonbuk/awards_raw.json (전북 건설폐기물 낙찰현황판)

만들어 내는 파일 두 개
  1) data/awards.json  — 공개 페이지(index.html)가 Firebase 없이도 도는 정적 폴백
  2) data/seed.json    — Firestore 업로드용 (admin.html '데이터 업로드' 또는 firebase CLI)

숫자는 원본에서만 가져오고 새로 만들지 않는다.
원본에 없는 값은 None 으로 두고 화면에서 '—' 로 표시한다.

쓰는 법
  python3 scripts/build_seed.py                     # 기본 경로 사용
  python3 scripts/build_seed.py --src <raw.json> --out .
"""

from __future__ import annotations

import argparse
import json
import os
from datetime import datetime, timezone, timedelta
from pathlib import Path

KST = timezone(timedelta(hours=9))
DEFAULT_SRC = Path("/workspace/artifacts/waste-jeonbuk/awards_raw.json")
DEFAULT_OUT = Path(__file__).resolve().parent.parent  # work-bidportal/

SOURCE_LABEL = "전북 건설폐기물 처리업체 낙찰현황판 (원본 awards_raw.json)"
BID_KEYS = ("name", "item", "region", "org", "date", "amount", "base")


def clean_bid(b: dict) -> dict:
    """낙찰 1건 — 화면·저장에 필요한 필드만 남긴다."""
    out = {}
    for k in BID_KEYS:
        v = b.get(k)
        if k in ("amount", "base") and v is not None:
            v = int(round(float(v)))
        out[k] = v
    return out


def round_or_none(v, nd=3):
    return None if v is None else round(float(v), nd)


def build(src: Path) -> tuple[list, dict]:
    raw = json.loads(src.read_text(encoding="utf-8"))
    companies = []
    for i, c in enumerate(sorted(raw, key=lambda x: x.get("rank") or 9999), start=1):
        bids = [clean_bid(b) for b in c.get("bids") or []]
        bids.sort(key=lambda b: (b.get("date") or "", b.get("name") or ""))
        companies.append({
            "id": f"c{i:03d}",
            "rank": i,
            "origRank": c.get("origRank"),
            "name": (c.get("name") or "").strip(),
            "ceo": (c.get("ceo") or "").strip(),
            "y2024": c.get("y2024"),
            "y2025": c.get("y2025"),
            "y2026": c.get("y2026"),
            "y2027est": c.get("y2027est"),
            "bids2026": c.get("bids2026", len(bids)),
            "avgRate": round_or_none(c.get("avgRate")),
            "avgBidders": round_or_none(c.get("avgBidders"), 1),
            "bids": bids,
        })

    all_bids = [b for c in companies for b in c["bids"]]
    dates = [b["date"] for b in all_bids if b.get("date")]
    no_base = sum(1 for b in all_bids if b.get("base") is None)
    no_rate = sum(1 for c in companies if c["avgRate"] is None)
    no_bidders = sum(1 for c in companies if c["avgBidders"] is None)

    meta = {
        "source": SOURCE_LABEL,
        "companyCount": len(companies),
        "bidCount": len(all_bids),
        "periodStart": min(dates) if dates else None,
        "periodEnd": max(dates) if dates else None,
        "builtAt": datetime.now(KST).isoformat(timespec="seconds"),
        "dataNotes": [
            f"낙찰 {len(all_bids)}건 중 {no_base}건은 원본에 기초금액이 없어 낙찰률을 계산하지 않았습니다.",
            f"평균 투찰률·평균 입찰자수는 원본에 값이 있는 {len(companies) - no_rate}개 업체"
            f"(입찰자수 {len(companies) - no_bidders}개)만 표시됩니다.",
            "연도별 매출은 원본 단위(천원)를 억원으로 환산해 표시합니다.",
            "2026년 매출은 원본 현황판 기준 2026년 1~8월까지의 값입니다.",
        ],
    }
    return companies, meta


def main():
    ap = argparse.ArgumentParser()
    ap.add_argument("--src", type=Path, default=DEFAULT_SRC)
    ap.add_argument("--out", type=Path, default=DEFAULT_OUT)
    args = ap.parse_args()

    companies, meta = build(args.src)
    data_dir = args.out / "data"
    data_dir.mkdir(parents=True, exist_ok=True)

    # 1) 공개 페이지 정적 폴백
    awards = {"meta": meta, "companies": companies}
    (data_dir / "awards.json").write_text(
        json.dumps(awards, ensure_ascii=False, indent=1), encoding="utf-8")

    # 2) Firestore 업로드용 (문서 1개 = 업체 1개)
    seed = {
        "collection": "companies",
        "metaCollection": "meta",
        "metaDocId": "portal",
        "meta": {
            "source": meta["source"],
            "companyCount": meta["companyCount"],
            "bidCount": meta["bidCount"],
            "periodStart": meta["periodStart"],
            "periodEnd": meta["periodEnd"],
            "builtAt": meta["builtAt"],
            "dataNotes": meta["dataNotes"],
        },
        "companies": companies,
    }
    (data_dir / "seed.json").write_text(
        json.dumps(seed, ensure_ascii=False, indent=1), encoding="utf-8")

    print(f"업체 {meta['companyCount']}개 · 낙찰 {meta['bidCount']}건 "
          f"({meta['periodStart']} ~ {meta['periodEnd']})")
    print(f" - {data_dir / 'awards.json'}  ({os.path.getsize(data_dir / 'awards.json'):,} bytes) 정적 폴백")
    print(f" - {data_dir / 'seed.json'}    ({os.path.getsize(data_dir / 'seed.json'):,} bytes) Firestore 업로드용")


if __name__ == "__main__":
    main()
