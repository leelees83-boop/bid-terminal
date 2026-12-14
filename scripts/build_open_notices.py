#!/usr/bin/env python3
# -*- coding: utf-8 -*-
"""소개 페이지(about.html) '지금 열린 주요 공고' 박스용 경량 파일 — data/open-notices.json

data/customer-notices.json(약 570KB)은 내공고 화면 전체가 쓰는 파일이라 소개 페이지에서
그대로 받으면 낭비다. 여기서는 마감일 기준으로 날짜마다 몇 건씩만 골라 **10KB 안쪽**으로 줄인다.

쓰는 곳: about.html 입찰정보 박스 (건수 칩 + 공고 4건).
갱신: build_customer_notices.py 가 customer-notices.json 을 새로 쓴 직후 자동 호출한다.
      단독 실행도 된다 —  python3 scripts/build_open_notices.py

고르는 규칙
  · 마감 전(close >= 지금) 공고만
  · 마감일(날짜)마다 최대 PER_DAY 건 — 하루가 지나 앞쪽이 마감돼도 뒤 날짜분이 남게
  · 같은 날짜 안에서는 건설폐기물 → 사업장/지정폐기물 → 나머지 순
  · 결과는 마감 이른 순
"""
import json
import os
from datetime import datetime, timedelta, timezone

HERE = os.path.dirname(os.path.abspath(__file__))
ROOT = os.path.dirname(HERE)
SRC = os.path.join(ROOT, "data", "customer-notices.json")
OUT = os.path.join(ROOT, "data", "open-notices.json")

KST = timezone(timedelta(hours=9))
PER_DAY = 5
FIELDS = ("no", "ord", "nm", "org", "reg", "sgg", "ind", "est", "close", "openg", "method", "url")
PRIORITY = {"건설폐기물": 0, "사업장폐기물": 1, "지정폐기물": 1, "의료폐기물": 2,
            "음식물류": 3, "생활폐기물": 3, "재활용": 4}


def _dt(s):
    try:
        return datetime.strptime(s, "%Y-%m-%d %H:%M:%S").replace(tzinfo=KST)
    except Exception:
        return None


def extract(doc, now=None):
    now = now or datetime.now(KST)
    rows = []
    for it in doc.get("open") or []:
        d = _dt(it.get("close") or "")
        if d is None or d < now:
            continue
        rows.append((d, it))
    rows.sort(key=lambda x: (PRIORITY.get(x[1].get("ind"), 5), x[0]))
    picked, per_day, seen = [], {}, set()
    for d, it in rows:
        k = d.strftime("%Y-%m-%d")
        if per_day.get(k, 0) >= PER_DAY:
            continue
        if it.get("no") in seen:      # 같은 공고의 차수(ord) 중복은 한 번만
            continue
        seen.add(it.get("no"))
        per_day[k] = per_day.get(k, 0) + 1
        picked.append((d, it))
    picked.sort(key=lambda x: x[0])
    open_rows = [{f: it.get(f) for f in FIELDS} for d, it in picked]
    return {
        "v": 1,
        "builtAt": doc.get("builtAt"),
        "count": len(doc.get("open") or []),
        "windowDays": (doc.get("openMeta") or {}).get("windowDays"),
        "source": (doc.get("source") or {}).get("open"),
        "note": "customer-notices.json 에서 마감 이른 순으로 날짜마다 %d건씩 줄인 사본. 전체 %d건 중 %d건." % (
            PER_DAY, len(doc.get("open") or []), len(open_rows)),
        "open": open_rows,
    }


def write_slim(now=None):
    with open(SRC, encoding="utf-8") as f:
        doc = json.load(f)
    slim = extract(doc, now=now)
    tmp = OUT + ".tmp"
    with open(tmp, "w", encoding="utf-8") as f:
        json.dump(slim, f, ensure_ascii=False, separators=(",", ":"))
    os.replace(tmp, OUT)
    return slim


if __name__ == "__main__":
    slim = write_slim()
    print("wrote %s — %d/%d건 (%.1f KB)" % (
        os.path.relpath(OUT, ROOT), len(slim["open"]), slim["count"],
        os.path.getsize(OUT) / 1024))
