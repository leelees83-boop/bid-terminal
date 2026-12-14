#!/usr/bin/env python3
# -*- coding: utf-8 -*-
"""고객 '내공고'용 자료 만들기 — data/customer-notices.json

두 갈래를 한 파일에 담는다.
  · open   : 나라장터 입찰공고정보서비스(BidPublicInfoService)에서 받은 **마감 전 공고**
             (공고명에 '폐기물' 포함, bidClseDt가 아직 지나지 않은 것)
  · closed : data/analysis.json의 **최근 개찰 공고**(마감된 공고, 참고용)

키는 환경변수 DATA_GO_KR_KEY 에서만 읽고 출력·저장하지 않는다.
키가 없으면 open은 비우고 closed만 새로 만든다(화면은 '마감 전 공고 준비 중' 안내로 대체).

사용:
    DATA_GO_KR_KEY=... python3 scripts/build_customer_notices.py            # 최근 14일 공고
    DATA_GO_KR_KEY=... python3 scripts/build_customer_notices.py --days 21
    python3 scripts/build_customer_notices.py --no-api                      # 개찰 공고만

업종 분류는 낙찰판(index.html)과 같은 규칙(waste_type)을 쓴다 — 공고명 글자 기준 추정값.
지역은 **발주기관(수요기관) 이름**에서 뽑은 시·도·시군구라 실제 사업지와 다를 수 있다.
"""
import argparse
import json
import os
import re
import sys
import urllib.parse
import urllib.request
from datetime import datetime, timedelta, timezone

HERE = os.path.dirname(os.path.abspath(__file__))
ROOT = os.path.dirname(HERE)
OUT = os.path.join(ROOT, "data", "customer-notices.json")
ANALYSIS = os.path.join(ROOT, "data", "analysis.json")

KST = timezone(timedelta(hours=9))
SERVICE = "https://apis.data.go.kr/1230000/ad/BidPublicInfoService/getBidPblancListInfoServcPPSSrch"

# ── 업종: 낙찰판과 같은 규칙(scripts/build_country_data.py 의 waste_type) ──
BASE_RULES = [
    ("건설폐기물", ("건설폐기물", "건설 폐기물")),
    ("음식물류", ("음식물",)),
    ("의료폐기물", ("의료",)),
    ("생활폐기물", ("생활",)),
    ("지정폐기물", ("지정",)),
    ("가연성", ("가연성",)),
    ("재활용", ("재활용",)),
]
SUB_RULES = [
    ("사업장폐기물", ("사업장폐기물", "사업장 폐기물", "위탁처리", "위탁 처리",
                  "소각재", "슬러지", "오니")),
    ("수집·운반", ("수집운반", "수집·운반", "수집 및 운반")),
]
CONSTRUCTION = re.compile(
    r"공사|철거|해체|신축|증축|개축|리모델링|건립|도로|하천|정비사업|정비공사|개설|포장|"
    r"준설|석축|호안|제방|교량|터널|상수도|하수도|하수관로|배수지|저류지|복개|굴착|벌목|"
    r"숲가꾸기|임목|사면|옹벽|관로|지하차도|아스콘|콘크리트|건설오니|건축물|건축|증설|"
    r"재해복구|도시침수|농촌공간정비|어촌신활력|산업단지|공업용수|확장공사|개보수|보수공사|"
    r"설치공사|조성사업|시설공사|환경개선공사|기타공사")
OTH = "기타(폐기물처리용역 등)"


def waste_type(name):
    n = name or ""
    for t, keys in BASE_RULES:
        if any(k in n for k in keys):
            return t
    for t, keys in SUB_RULES:
        if any(k in n for k in keys):
            return t
    if CONSTRUCTION.search(n):
        return "건설폐기물"
    return OTH


# ── 지역: 기관명 → 시·도(17) · 시군구 ──
REGION_ALIASES = [
    ("전남", ("전남광주통합특별시", "전라남도", "전남", "광주광역시", "광주")),
    ("서울", ("서울특별시", "서울")),
    ("부산", ("부산광역시", "부산")),
    ("대구", ("대구광역시", "대구")),
    ("인천", ("인천광역시", "인천")),
    ("대전", ("대전광역시", "대전")),
    ("울산", ("울산광역시", "울산")),
    ("세종", ("세종특별자치시", "세종")),
    ("경기", ("경기도", "경기")),
    ("강원", ("강원특별자치도", "강원도", "강원")),
    ("충북", ("충청북도", "충북")),
    ("충남", ("충청남도", "충남")),
    ("전북", ("전북특별자치도", "전라북도", "전북")),
    ("경북", ("경상북도", "경북")),
    ("경남", ("경상남도", "경남")),
    ("제주", ("제주특별자치도", "제주")),
]
SGG_RE = re.compile(r"([가-힣]{2,6}(?:시|군|구))")


def region_of(org):
    s = org or ""
    reg = None
    for key, aliases in REGION_ALIASES:
        if any(a in s for a in aliases):
            reg = key
            break
    if reg is None:
        return "전국", None
    # 기관명에서 시·도 이름을 지운 뒤 시·군·구를 찾는다
    rest = s
    for key, aliases in REGION_ALIASES:
        if key != reg:
            continue
        for a in sorted(aliases, key=len, reverse=True):
            rest = rest.replace(a, " ")
    sgg = None
    for m in SGG_RE.finditer(rest):
        cand = m.group(1)
        if cand.endswith("구") and (cand.endswith("본부") or cand in ("연구원", "지사")):
            continue
        sgg = cand
        break
    return reg, sgg


# ── API ──
def fetch_window(key, bgn, end, rows=500, page=1):
    q = {
        "serviceKey": key,
        "type": "json",
        "numOfRows": str(rows),
        "pageNo": str(page),
        "inqryDiv": "1",
        "inqryBgnDt": bgn.strftime("%Y%m%d%H%M"),
        "inqryEndDt": end.strftime("%Y%m%d%H%M"),
        "bidNtceNm": "폐기물",
    }
    url = SERVICE + "?" + urllib.parse.urlencode(q)
    req = urllib.request.Request(url, headers={"User-Agent": "bid-terminal-customer/1.0"})
    with urllib.request.urlopen(req, timeout=120) as r:
        body = r.read().decode("utf-8", "replace")
    d = json.loads(body)
    if "response" in d:
        head = (d.get("response", {}) or {}).get("header", {}) or {}
    else:
        head = (list(d.values())[0] or {}).get("header", {}) if d else {}
    if str(head.get("resultCode")) != "00":
        print("[debug] %s %s~%s raw=%s" % (head, bgn, end, body[:200]), file=sys.stderr)
        raise RuntimeError("api_error %s %s" % (head.get("resultCode"), head.get("resultMsg")))
    b = d["response"]["body"]
    return b.get("items") or [], int(b.get("totalCount") or 0)


def collect_open(key, days, chunk=6):
    """마감 전 공고 모으기 — 하루 경계로 자른 6일 창(API가 7일 초과 구간을 거부함)."""
    now = datetime.now(KST)
    today = now.replace(hour=23, minute=59, second=0, microsecond=0)
    items = {}
    for i in range(0, max(days, 1), chunk):
        end = today - timedelta(days=i)
        bgn = (end - timedelta(days=chunk - 1)).replace(hour=0, minute=0)
        try:
            row, total = fetch_window(key, bgn, end)
        except Exception as e:  # noqa: BLE001
            print("[warn] window %s~%s 실패: %s" % (bgn.date(), end.date(), e), file=sys.stderr)
            continue
        pages = (total + 499) // 500
        for p in range(2, min(pages, 3) + 1):
            try:
                more, _ = fetch_window(key, bgn, end, page=p)
                row += more
            except Exception as e:  # noqa: BLE001
                print("[warn] page %d 실패: %s" % (p, e), file=sys.stderr)
        for it in row:
            no = it.get("bidNtceNo") or ""
            if not no:
                continue
            items[no + "/" + str(it.get("bidNtceOrd") or "000")] = it
        print("[api] %s~%s : %d건 (전체 %d)" % (bgn.date(), end.date(), len(row), total), file=sys.stderr)
    return items


def parse_dt(s):
    s = (s or "").strip()
    for fmt in ("%Y-%m-%d %H:%M:%S", "%Y-%m-%d %H:%M", "%Y-%m-%d"):
        try:
            return datetime.strptime(s[:19] if len(s) >= 19 else s, fmt).replace(tzinfo=KST)
        except ValueError:
            continue
    return None


def build_open(items, now):
    out = []
    for it in items.values():
        nm = (it.get("bidNtceNm") or "").strip()
        if "폐기물" not in nm:
            continue
        close = parse_dt(it.get("bidClseDt"))
        if close is None or close <= now:
            continue
        org = (it.get("dminsttNm") or it.get("ntceInsttNm") or "").strip()
        reg, sgg = region_of(org)
        presmpt = it.get("presmptPrce") or ""
        bdgt = it.get("asignBdgtAmt") or ""
        try:
            presmpt = int(float(presmpt)) if str(presmpt).strip() else None
        except ValueError:
            presmpt = None
        try:
            bdgt = int(float(bdgt)) if str(bdgt).strip() else None
        except ValueError:
            bdgt = None
        out.append({
            "no": it.get("bidNtceNo"),
            "ord": str(it.get("bidNtceOrd") or "000"),
            "nm": nm,
            "org": org,
            "reg": reg,
            "sgg": sgg,
            "ind": waste_type(nm),
            "est": presmpt,
            "bdgt": bdgt,
            "close": it.get("bidClseDt") or "",
            "openg": it.get("opengDt") or "",
            "qual": it.get("bidQlfctRgstDt") or "",
            "method": it.get("cntrctCnclsMthdNm") or "",
            "url": it.get("bidNtceDtlUrl") or it.get("bidNtceUrl") or "",
        })
    out.sort(key=lambda x: (x["close"], x["nm"]))
    return out


def build_closed():
    if not os.path.exists(ANALYSIS):
        return [], {}
    d = json.load(open(ANALYSIS, encoding="utf-8"))
    out = []
    for b in d.get("bids", []):
        nm = b.get("nm") or ""
        p = b.get("p") or []
        win = None
        if p:
            amts = [x[1] for x in p if isinstance(x, list) and len(x) > 1 and isinstance(x[1], (int, float))]
            win = min(amts) if amts else None
        out.append({
            "no": b.get("no"),
            "ord": "000",
            "nm": nm,
            "org": b.get("org") or "",
            "reg": b.get("reg") or "전국",
            "sgg": b.get("sgg") or None,
            "ind": waste_type(nm),
            "est": b.get("est"),
            "win": win,
            "openg": (b.get("openg") or "")[:10],
            "cnt": b.get("cnt"),
        })
    out.sort(key=lambda x: x["openg"], reverse=True)
    return out, (d.get("meta") or {})


def main():
    ap = argparse.ArgumentParser()
    ap.add_argument("--days", type=int, default=14)
    ap.add_argument("--no-api", action="store_true")
    args = ap.parse_args()
    now = datetime.now(KST)
    key = os.environ.get("DATA_GO_KR_KEY", "").strip()
    open_rows = []
    if key and not args.no_api:
        try:
            open_rows = build_open(collect_open(key, args.days), now)
        except Exception as e:  # noqa: BLE001
            print("[warn] 공고 API 실패 → open 비움: %s" % e, file=sys.stderr)
    elif not args.no_api:
        print("[warn] DATA_GO_KR_KEY 없음 → open 비움", file=sys.stderr)
    closed_rows, meta = build_closed()
    doc = {
        "v": 1,
        "builtAt": now.isoformat(timespec="seconds"),
        "source": {
            "open": "나라장터 입찰공고정보서비스(BidPublicInfoService) — 공고명 '폐기물', 마감 전만",
            "closed": "data/analysis.json — 나라장터 개찰결과 상세 공개분",
        },
        "labels": {
            "ind": "공고명 글자 기준 추정 분류",
            "reg": "발주기관(수요기관) 소재지 기준 추정",
            "price": "추정가격(presmptPrce)",
        },
        "openMeta": {"count": len(open_rows), "windowDays": args.days,
                     "closedOn": None if open_rows else "준비 중"},
        "open": open_rows,
        "closed": closed_rows,
        "analysisMeta": {k: meta.get(k) for k in ("builtAt", "bids", "dateFrom", "dateTo")},
    }
    with open(OUT, "w", encoding="utf-8") as f:
        json.dump(doc, f, ensure_ascii=False, separators=(",", ":"))
    print("wrote %s — open %d · closed %d (%.0f KB)" % (
        os.path.relpath(OUT, ROOT), len(open_rows), len(closed_rows), os.path.getsize(OUT) / 1024))

    # 소개 페이지(about.html) 입찰정보 박스용 경량 사본도 같이 갱신
    try:
        sys.path.insert(0, HERE)
        from build_open_notices import write_slim
        slim = write_slim()
        print("wrote data/open-notices.json — %d/%d건" % (len(slim["open"]), slim["count"]))
    except Exception as e:  # 사본이 실패해도 본 파일은 이미 저장됐다
        print("[warn] open-notices.json 갱신 실패: %s" % e, file=sys.stderr)


if __name__ == "__main__":
    main()
