#!/usr/bin/env python3
# -*- coding: utf-8 -*-
"""사업자등록번호 → 업체명·낙찰 건수 색인 — data/company-index.json

가입 화면에서 고객이 적은 사업자번호가 **나라장터 낙찰·개찰 참여 이력에 있는지**
바로 보여 주기 위한 공개 자료 색인이다(브라우저에서 내려받아 대조).

원본
  · data/national/bids.json      — 전국 폐기물 낙찰 11,437건의 낙찰업체(사업자번호 포함)
  · data/bar-companies.json      — 나라장터 개찰 상세 공개분의 참여 업체명·사업자번호
결과
  {"v":1,"builtAt":..,"n":키수,"map":{"<사업자번호10자리>":["업체명", 낙찰건수]}}

주의: 이 색인이 말해 주는 것은 '낙찰/투찰 이력이 있다'뿐이다.
나라장터 입찰담당자(이용자) 등록 여부를 조회하는 공개 API는 없어 자동 확인하지 않는다.

사용:
    python3 scripts/build_company_index.py
"""
import json
import os
from datetime import datetime, timedelta, timezone

HERE = os.path.dirname(os.path.abspath(__file__))
ROOT = os.path.dirname(HERE)
OUT = os.path.join(ROOT, "data", "company-index.json")
KST = timezone(timedelta(hours=9))


def load(p):
    with open(p, encoding="utf-8") as f:
        return json.load(f)


def clean_biz(v):
    d = "".join(ch for ch in str(v or "") if ch.isdigit())
    return d if len(d) == 10 else ""


def main():
    idx = {}

    nb = os.path.join(ROOT, "data", "national", "bids.json")
    if os.path.exists(nb):
        d = load(nb)
        for c in d.get("companies", []):
            biz = clean_biz(c.get("b"))
            if not biz:
                continue
            name = (c.get("n") or "").strip()
            n = len(c.get("bids") or [])
            cur = idx.get(biz)
            if cur is None:
                idx[biz] = [name, n]
            else:
                if n > cur[1]:
                    cur[1] = n
                if not cur[0] and name:
                    cur[0] = name

    bc = os.path.join(ROOT, "data", "bar-companies.json")
    if os.path.exists(bc):
        d = load(bc)
        for row in d.get("companies", []):
            if not isinstance(row, list) or len(row) < 2:
                continue
            name, biz = (row[0] or "").strip(), clean_biz(row[1])
            if not biz:
                continue
            if biz not in idx:
                idx[biz] = [name, 0]
            elif not idx[biz][0] and name:
                idx[biz][0] = name

    doc = {
        "v": 1,
        "builtAt": datetime.now(KST).isoformat(timespec="seconds"),
        "n": len(idx),
        "note": "나라장터 낙찰·개찰 참여 이력 색인(공개 자료). 입찰담당자 등록 여부는 담기지 않음.",
        "map": dict(sorted(idx.items())),
    }
    with open(OUT, "w", encoding="utf-8") as f:
        json.dump(doc, f, ensure_ascii=False, separators=(",", ":"))
    print("wrote %s — %d keys (%.0f KB)" % (os.path.relpath(OUT, ROOT), len(idx),
                                            os.path.getsize(OUT) / 1024))


if __name__ == "__main__":
    main()
