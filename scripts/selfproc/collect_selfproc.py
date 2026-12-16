#!/usr/bin/env python3
# -*- coding: utf-8 -*-
"""자체 전자조달 4개 기관 OpenAPI 수집기 (재개 가능)

  python3 collect_selfproc.py kwater|lh|d2b|kogas|all [--max-seconds N]

- 키: 환경변수 DATA_GO_KR_KEY 만 사용(출력·저장 금지).
- 원천: artifacts/self-proc/raw/<기관>/<종류>.jsonl (한 줄 = API item 그대로)
- 상태: artifacts/self-proc/state.json (호출 수·완료 창·bidNum 진행 위치)
- 일일 한도: 수자원/가스공사 10,000 · LH 각 서비스 1,000 · D2B 100 → 여유 두고 멈춘다.
"""
import json
import os
import re
import sys
import time
import urllib.parse
import urllib.request
import xml.etree.ElementTree as ET
from datetime import datetime, timedelta

HERE = os.path.dirname(os.path.abspath(__file__))
RAW = os.path.join(HERE, "raw")
STATE_PATH = os.path.join(HERE, "state.json")
KEY = os.environ.get("DATA_GO_KR_KEY", "").strip()
assert KEY, "DATA_GO_KR_KEY missing"

START = "20230101"
END = "20261216"

URLS = {
    "kw_servc": "https://apis.data.go.kr/B500001/ebid/tndr3/servcList",
    "kw_rst": "https://apis.data.go.kr/B500001/ebid/tndr3/rstList",
    "lh_pblanc": "https://apis.data.go.kr/B552555/OpenBidInfoList/getOpenBidInfo",
    "lh_open": "https://apis.data.go.kr/B552555/OpenTenderopenList/getOpenTenderopenList",
    "lh_preprc": "https://apis.data.go.kr/B552555/OpenPreprcList/getOpenPreprcList",
    "d2b_pblanc": "https://apis.data.go.kr/1690000/BidPblancInfoService/getDmstcCmpetBidPblancList",
    "d2b_result": "https://apis.data.go.kr/1690000/BidResultInfoService/getDmstcCmpetBidResultList",
    "kogas": "https://apis.data.go.kr/B551210/bidInfoList2/getBidInfoList2",
}
LIMIT = {"kw_servc": 9500, "kw_rst": 9500, "lh_pblanc": 985, "lh_open": 985,
         "lh_preprc": 985, "d2b_pblanc": 95, "d2b_result": 95, "kogas": 9500}
FOLDER = {"kw_servc": "kwater", "kw_rst": "kwater", "lh_pblanc": "lh", "lh_open": "lh",
          "lh_preprc": "lh", "d2b_pblanc": "d2b", "d2b_result": "d2b", "kogas": "kogas"}
# 수자원공사는 numOfRows 100 초과를 거부한다(빈 응답)
ROWS = {"kw_servc": 100, "kw_rst": 100}


def state():
    if os.path.exists(STATE_PATH):
        return json.load(open(STATE_PATH, encoding="utf-8"))
    return {"calls": {}, "done": {}, "errors": {}}


def save_state(st):
    json.dump(st, open(STATE_PATH, "w", encoding="utf-8"), ensure_ascii=False, indent=1)


def call(name, params, st, rows=999, page=1):
    """1회 호출 → item 리스트, totalCount. 실패는 예외."""
    if st["calls"].get(name, 0) >= LIMIT[name]:
        raise RuntimeError("LIMIT %s" % name)
    p = dict(params)
    p.update({"serviceKey": KEY, "numOfRows": str(rows), "pageNo": str(page)})
    url = URLS[name] + "?" + urllib.parse.urlencode(p, safe="")
    req = urllib.request.Request(url, headers={"User-Agent": "bid-terminal-selfproc/1.0"})
    st["calls"][name] = st["calls"].get(name, 0) + 1
    for attempt in range(4):
        try:
            with urllib.request.urlopen(req, timeout=120) as r:
                raw = r.read()
            if raw.strip():
                return raw
        except Exception:  # noqa: BLE001
            if attempt == 3:
                raise
        time.sleep(2 * (attempt + 1))  # 빈 응답·순간 오류는 간격을 두고 재시도
    raise RuntimeError("empty response after retries: %s" % name)


def parse(raw):
    m = re.match(rb'<\?xml[^>]*encoding="([^"]+)"', raw)
    enc = m.group(1).decode().lower() if m else "utf-8"
    txt = raw.decode(enc, "replace").replace("\r", "")
    root = ET.fromstring(txt)
    head = root.find(".//resultCode")
    code = (head.text or "").strip() if head is not None else ""
    if code not in ("00", ""):
        msg = root.find(".//resultMsg")
        raise RuntimeError("api %s %s" % (code, (msg.text or "").strip() if msg is not None else ""))
    items = [{c.tag: (c.text or "").strip() for c in it} for it in root.findall(".//item")]
    t = root.find(".//totalCount")
    try:
        total = int((t.text or "0").strip())
    except Exception:  # noqa: BLE001
        total = len(items)
    return items, total


def append(name, items, tag):
    d = os.path.join(RAW, FOLDER.get(name, name))
    os.makedirs(d, exist_ok=True)
    fn = os.path.join(d, tag + ".jsonl")
    with open(fn, "a", encoding="utf-8") as f:
        for it in items:
            f.write(json.dumps(it, ensure_ascii=False) + "\n")


def months():
    out = []
    y, m = 2023, 1
    while (y, m) <= (2026, 12):
        out.append("%04d%02d" % (y, m))
        m += 1
        if m == 13:
            y, m = y + 1, 1
    return out


def month_windows():
    out = []
    y, m = 2023, 1
    while (y, m) <= (2026, 12):
        b = datetime(y, m, 1)
        e = (datetime(y + (m == 12), (m % 12) + 1, 1) - timedelta(days=1))
        if e > datetime(2026, 12, 16):
            e = datetime(2026, 12, 16)
        out.append((b.strftime("%Y%m%d"), e.strftime("%Y%m%d")))
        m += 1
        if m == 13:
            y, m = y + 1, 1
    return out


def paginate(name, params, st, tag, t0, max_sec, rows=None, sleep=0.15):
    """totalCount 까지 페이지 순회하며 append. 반환: 수집 건수."""
    rows = ROWS.get(name, rows or 999)
    got = 0
    page = 1
    total = None
    while True:
        if time.time() - t0 > max_sec:
            raise TimeoutError("time budget")
        items, total = parse(call(name, params, st, rows=rows, page=page))
        if items:
            append(name, items, tag)
        got += len(items)
        if not items or got >= total:
            break
        page += 1
        time.sleep(sleep)
    return got, total


def do_kwater(st, t0, max_sec):
    log = []
    for tag, params in (("servc", {}), ("rst", {"cntrctDivCd": "2"})):
        name = "kw_servc" if tag == "servc" else "kw_rst"
        for ym in months():
            key = "kw:%s:%s" % (tag, ym)
            if key in st["errors"]:
                st["errors"].pop(key)  # 재시도
            if st["done"].get(key):
                continue
            prm = dict(params)
            prm["searchDt"] = ym
            try:
                got, total = paginate(name, prm, st, tag, t0, max_sec)
            except TimeoutError:
                save_state(st)
                print("PAUSED kwater at %s calls=%s" % (key, st["calls"]))
                return log
            except Exception as e:  # noqa: BLE001
                st["errors"][key] = repr(e)[:200]
                save_state(st)
                print("ERR %s %r" % (key, e))
                continue
            st["done"][key] = {"got": got, "total": total}
            save_state(st)
            log.append((tag, ym, got, total))
            print("kw %s %s got=%d total=%d" % (tag, ym, got, total))
            time.sleep(0.35)
    return log


def do_kogas(st, t0, max_sec):
    key = "kogas:all"
    if st["done"].get(key):
        return
    try:
        got, total = paginate("kogas", {"DOCDATE_START": START, "DOCDATE_END": END}, st, "bid", t0, max_sec)
    except Exception as e:  # noqa: BLE001
        st["errors"][key] = repr(e)[:200]
        save_state(st)
        print("ERR %s %r" % (key, e))
        return
    st["done"][key] = {"got": got, "total": total}
    save_state(st)
    print("kogas got=%d total=%d" % (got, total))


def do_d2b(st, t0, max_sec):
    # 입찰결과 — 한 달 창 통조회(전체 창은 페이지가 겹쳐 중복이 생김)
    for b, e in month_windows():
        key = "d2b:result:%s" % b[:6]
        if st["done"].get(key):
            continue
        try:
            got, total = paginate("d2b_result", {"opengDateBegin": b, "opengDateEnd": e},
                                  st, "result", t0, max_sec, rows=999, sleep=0.15)
            st["done"][key] = {"got": got, "total": total}
            print("d2b result %s got=%d total=%d" % (b[:6], got, total))
        except TimeoutError:
            save_state(st)
            print("PAUSED d2b at %s" % b)
            return
        except Exception as e:  # noqa: BLE001
            st["errors"][key] = repr(e)[:200]
            print("ERR %s %r" % (key, e))
        save_state(st)
        time.sleep(0.2)
    # 입찰공고 — 2026-10 이후만 제공(과거 연도는 0건)
    key = "d2b:pblanc"
    if not st["done"].get(key):
        try:
            items, total = parse(call("d2b_pblanc", {"anmtDateStart": START, "anmtDateEnd": END},
                                      st, rows=999, page=1))
            append("d2b", items, "pblanc")
            st["done"][key] = {"got": len(items), "total": total}
            print("d2b pblanc got=%d total=%d" % (len(items), total))
        except Exception as e:  # noqa: BLE001
            st["errors"][key] = repr(e)[:300]
            print("ERR %s %r" % (key, e))
        save_state(st)


def do_lh(st, t0, max_sec):
    # 1) 공고 — 월 창 순회
    for b, e in month_windows():
        key = "lh:pblanc:%s" % b[:6]
        if st["done"].get(key):
            continue
        try:
            got, total = paginate("lh_pblanc", {"tndrbidRegDtStart": b, "tndrbidRegDtEnd": e},
                                  st, "pblanc", t0, max_sec)
        except TimeoutError:
            save_state(st)
            print("PAUSED lh pblanc at %s" % b)
            return
        except Exception as ex:  # noqa: BLE001
            st["errors"][key] = repr(ex)[:200]
            save_state(st)
            print("ERR %s %r" % (key, ex))
            continue
        st["done"][key] = {"got": got, "total": total}
        save_state(st)
        print("lh pblanc %s got=%d total=%d" % (b[:6], got, total))

    # 2) 폐기물 공고번호만 개찰결과 조회 — 일 1,000콜 안에서 낙찰→유찰→기타 순
    #    예정가격(getOpenPreprcList)은 개찰결과의 expectPrc와 중복이라 콜을 아끼려 생략
    bids = lh_waste_bidnums()
    q = st.setdefault("lh_queue", {})
    for bn in bids:
        rec = q.setdefault(bn, {"open": False})
        if rec.get("open"):
            continue
        if st["calls"].get("lh_open", 0) >= LIMIT["lh_open"] - 2 or time.time() - t0 > max_sec:
            save_state(st)
            print("PAUSED lh per-bid at %s calls=%s" % (bn, st["calls"]))
            return
        try:
            got, total = paginate("lh_open", {"openDtmStart": START, "openDtmEnd": END, "bidNum": bn},
                                  st, "open", t0, max_sec, rows=999, sleep=0.1)
            rec["open"] = True
            rec["n"] = got
            rec["total"] = total
        except TimeoutError:
            save_state(st)
            print("PAUSED lh per-bid at %s" % bn)
            return
        except Exception as ex:  # noqa: BLE001
            rec["err"] = repr(ex)[:200]
            print("ERR lh open %s %r" % (bn, ex))
        save_state(st)
    st["lh_queue_done"] = True
    save_state(st)
    print("lh per-bid done bids=%d calls=%s" % (len(bids), st["calls"]))


WASTE_ANCHOR = "폐기물"


def lh_waste_bidnums():
    """수집된 LH 공고에서 폐기물 용역 공고번호 — 낙찰·유찰·개찰/심사/진행 순, 취소공고 제외."""
    fn = os.path.join(RAW, "lh", "pblanc.jsonl")
    if not os.path.exists(fn):
        return []
    pri = {"낙찰": 0, "유찰": 1, "개찰": 2, "심사중": 3, "입찰진행중": 4, "마감": 5}
    rows = []
    seen = set()
    with open(fn, encoding="utf-8") as f:
        for line in f:
            try:
                it = json.loads(line)
            except Exception:  # noqa: BLE001
                continue
            if WASTE_ANCHOR not in (it.get("bidnmKor") or ""):
                continue
            if (it.get("bidKind") or "") == "취소공고":
                continue
            bn = it.get("bidNum")
            if bn and bn not in seen:
                seen.add(bn)
                rows.append((pri.get(it.get("bidProgrsStatus") or "", 9), bn))
    rows.sort()
    return [b for _, b in rows]


def main():
    which = sys.argv[1] if len(sys.argv) > 1 else "all"
    max_sec = 250
    for i, a in enumerate(sys.argv):
        if a == "--max-seconds":
            max_sec = int(sys.argv[i + 1])
    st = state()
    t0 = time.time()
    if which in ("kwater", "all"):
        do_kwater(st, t0, max_sec)
    if which in ("kogas", "all") and time.time() - t0 < max_sec:
        do_kogas(st, t0, max_sec)
    if which in ("d2b", "all") and time.time() - t0 < max_sec:
        do_d2b(st, t0, max_sec)
    if which in ("lh", "all") and time.time() - t0 < max_sec:
        do_lh(st, t0, max_sec)
    save_state(st)
    print("CALLS:", json.dumps(st["calls"], ensure_ascii=False))


if __name__ == "__main__":
    main()
