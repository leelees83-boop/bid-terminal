#!/usr/bin/env python3
# -*- coding: utf-8 -*-
"""자체 전자조달 진행 중 공고를 고객 공고함(customer-notices.json) open 목록에 합친다.

  python3 apply_open.py            # customer-notices.json open 목록 갱신
  python3 apply_open.py --dry      # 무엇이 바뀔지만 보기

읽는 것  merged-preview/self-proc-open.json
쓰는 것  ../../deploy-bid-terminal/data/customer-notices.json
         (이어서 scripts/build_open_notices.py 를 돌려 open-notices.json 사본을 새로 만든다)

· 우리가 넣은 행은 no 접두어(EX-·KEPCO-·KR-·LH-·KWATER-·D2B-·KOGAS-)로 구분해 다시 돌려도
  두 번 들어가지 않게 한다.
· 마감(close)이 지난 행은 넣지 않는다.
"""
import json
import os
import sys
from datetime import datetime, timedelta, timezone

HERE = os.path.dirname(os.path.abspath(__file__))
ROOT = os.path.abspath(os.path.join(HERE, "..", ".."))
SRC = os.path.join(HERE, "merged-preview", "self-proc-open.json")
TARGET = os.path.join(ROOT, "deploy-bid-terminal", "data", "customer-notices.json")
KST = timezone(timedelta(hours=9))
PREFIX = ("EX-", "KEPCO-", "KR-", "LH-", "KWATER-", "D2B-", "KOGAS-")
URL = {"EX": "https://ebid.ex.co.kr", "KEPCO": "https://srm.kepco.net"}


def to_site_dt(s):
    """'2026-12-23 14:00+09:00' → '2026-12-23 14:00:00'"""
    s = (s or "").strip()
    if not s:
        return ""
    s = s.replace("+09:00", "")
    if len(s) == 16:
        s += ":00"
    return s


def main():
    dry = "--dry" in sys.argv
    doc = json.load(open(SRC, encoding="utf-8"))
    rows = doc.get("rows") or []
    out = json.load(open(TARGET, encoding="utf-8"))
    keep = [x for x in out.get("open", []) if not (x.get("no") or "").startswith(PREFIX)]
    removed = len(out.get("open", [])) - len(keep)
    now = datetime.now(KST)
    added = []
    for r in rows:
        # 마감일이 없는 소스(방위사업청 결과 목록)는 개찰일을 마감으로 쓴다 — 실제 마감보다
        # 늦은 시각이라 공고를 일찍 감추지 않는다.
        close = to_site_dt(r.get("close_dt")) or to_site_dt(r.get("open_dt"))
        cdt = None
        if close:
            try:
                cdt = datetime.strptime(close, "%Y-%m-%d %H:%M:%S").replace(tzinfo=KST)
            except ValueError:
                cdt = None
        if cdt and cdt < now:
            continue
        no = r.get("bidno") or (r["src"] + "-" + (r.get("no") or ""))
        added.append({
            "no": no, "ord": r.get("ord") or "000", "nm": r.get("nm") or "",
            "org": r.get("org") or "", "reg": r.get("reg") or "", "sgg": r.get("sgg") or "",
            "ind": r.get("ind") or "폐기물 일반", "est": r.get("est") or r.get("base") or 0,
            "bdgt": None, "close": close,
            "openg": to_site_dt(r.get("open_dt")) or close,
            "qual": "", "method": ((r.get("extra") or {}).get("ctrmthd")
                                   or (r.get("extra") or {}).get("cont_method")
                                   or (r.get("extra") or {}).get("cntrctMth") or ""),
            "url": r.get("url") or URL.get(r["src"], ""), "src": r["src"],
        })
    merged = keep + added
    merged.sort(key=lambda x: x.get("close") or "9999")
    print("기존 %d → %d (자체조달 %d건, 이전 실행분 %d건 교체)" % (
        len(out.get("open", [])), len(merged), len(added), removed))
    for a in added:
        print("  +", a["src"], a["no"], a["close"], a["nm"][:50])
    if dry:
        return
    out["open"] = merged
    om = out.setdefault("openMeta", {})
    om["count"] = len(merged)
    om["selfProc"] = {"addedAt": now.isoformat(timespec="seconds"), "count": len(added),
                      "source": "자체 전자조달(수자원공사·LH·방위사업청·가스공사·도로공사·한전·철도공단) 수집분"}
    tmp = TARGET + ".tmp"
    with open(tmp, "w", encoding="utf-8") as f:
        json.dump(out, f, ensure_ascii=False, separators=(",", ":"))
    os.replace(tmp, TARGET)
    print("wrote", os.path.relpath(TARGET, ROOT))


if __name__ == "__main__":
    main()
