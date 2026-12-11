#!/usr/bin/env python3
"""나라장터 낙찰 CSV → 낙찰판(사이트 첫 화면)이 읽는 압축 JSON.

입력  : 낙찰-전국-폐기물-용역-2026.csv (UTF-8 BOM, 24열)
출력  : deploy-bid-terminal/data/national/bids.json
        (회사·기관·유형·지역을 사전으로 빼고 낙찰은 배열로 압축)

규칙
- 지역(탭) 기준: 낙찰업체 주소(bidwinnrAdrs)에서 뽑힌 '지역' 열 그대로 16개 시·도.
  나라장터 용역 낙찰 API에는 지역제한 지역명 필드가 없어 업체 소재지를 쓴다.
- 단가계약 판정: 기초금액 > 0 이고 낙찰금액 < 기초금액 × 0.1  → 559건.
  이 건은 '단가'가 낙찰금액 자리에 들어 있어 금액 합계·평균·순위에서 뺀다(건수에는 넣는다).
- 발주지(수요기관지역)는 원값을 그대로 두되, 탭 묶음에서는 전남·광주 → 전남광주로 합친다.
- 12월분·2027년분 추가: 같은 형식 CSV를 받아 이 스크립트를 다시 실행하면 된다.
  예) python3 build_portal_data.py --csv 새파일.csv --out <repo>/data/national/bids.json

사용:
  cd artifacts/bid-api
  python3 build_portal_data.py
"""
import argparse
import csv
import json
import os
import re
import datetime
import collections

REGIONS = ["경기", "전북", "서울", "전남광주", "경남", "충남", "경북", "충북",
           "강원", "대전", "인천", "울산", "부산", "세종", "제주", "대구"]
ORG_MERGE = {"전남": "전남광주", "광주": "전남광주"}  # 발주지 탭 묶음
TYPES = ["건설폐기물", "생활폐기물", "지정폐기물", "음식물류", "의료폐기물",
         "가연성", "재활용", "사업장폐기물", "수집·운반", "기타(폐기물처리용역 등)"]
OTH = "기타(폐기물처리용역 등)"

# 폐기물 유형은 나라장터 API가 주는 업종·면허 코드가 아니라 **공고명 글자로 나눈 추정값**이다.
# 1차 규칙 = 수집 때 쓴 규칙(build_csv.py)과 같게 두어, 이미 분류된 건은 그대로 둔다.
BASE_RULES = [
    ("건설폐기물", ("건설폐기물", "건설 폐기물")),
    ("음식물류", ("음식물",)),
    ("의료폐기물", ("의료",)),
    ("생활폐기물", ("생활",)),
    ("지정폐기물", ("지정",)),
    ("가연성", ("가연성",)),
    ("재활용", ("재활용",)),
]
# 2차 규칙 = 기타로 뭉친 건만 다시 나눈다(2026-12-11 추가).
SUB_RULES = [
    ("사업장폐기물", ("사업장폐기물", "사업장 폐기물", "위탁처리", "위탁 처리",
                  "소각재", "슬러지", "오니")),
    ("수집·운반", ("수집운반", "수집·운반", "수집 및 운반")),
]
# 3차 = 공고명에 공사·철거 같은 '건설 현장' 문맥이 있으면 건설폐기물(추정).
CONSTRUCTION = re.compile(
    r"공사|철거|해체|신축|증축|개축|리모델링|건립|도로|하천|정비사업|정비공사|개설|포장|"
    r"준설|석축|호안|제방|교량|터널|상수도|하수도|하수관로|배수지|저류지|복개|굴착|벌목|"
    r"숲가꾸기|임목|사면|옹벽|관로|지하차도|아스콘|콘크리트|건설오니|건축물|건축|증설|"
    r"재해복구|도시침수|농촌공간정비|어촌신활력|산업단지|공업용수|확장공사|개보수|보수공사|"
    r"설치공사|조성사업|시설공사|환경개선공사|기타공사")


def waste_type(notice):
    """공고명 → 폐기물 유형(추정). 원본 CSV의 폐기물유형 값은 건드리지 않는다."""
    n = notice or ""
    for t, keys in BASE_RULES:
        if any(k in n for k in keys):
            return t
    for t, keys in SUB_RULES:
        if any(k in n for k in keys):
            return t
    if CONSTRUCTION.search(n):
        return "건설폐기물"
    return OTH
METHODS = ["", "수의계약", "제한경쟁", "일반경쟁", "지명경쟁"]

# 입찰 범위 (참가 가능 지역). 나라장터 용역 API에 지역명 필드가 없어 공고의
# '지역제한 존재 신호'로 추정한다 — 자세한 규칙은 scripts/classify_scope.py 상단.
SCOPES = ["nat", "do", "sg", "unk"]
SCOPE_LABEL = {"nat": "전국", "do": "도·광역", "sg": "시·군·구", "unk": "분류 불명"}
SCOPE_DO = ["경기", "전북", "서울", "전남광주", "경남", "충남", "경북", "충북",
            "강원", "대전", "인천", "울산", "부산", "세종", "제주", "대구"]

DEFAULT_CSV = os.path.join(os.path.dirname(os.path.abspath(__file__)),
                           "낙찰-전국-폐기물-용역-2026.csv")
DEFAULT_OUT = "/workspace/deploy-bid-terminal/data/national/bids.json"


def fnum(v):
    try:
        if v is None or str(v).strip() == "":
            return None
        return float(v)
    except ValueError:
        return None


def nz(s):
    return re.sub(r"\s+", " ", (s or "").strip())


def canon_org(r):
    r = nz(r)
    if not r:
        return "불명"
    return ORG_MERGE.get(r, r)


def main():
    ap = argparse.ArgumentParser()
    ap.add_argument("--csv", default=DEFAULT_CSV)
    ap.add_argument("--out", default=DEFAULT_OUT)
    ap.add_argument("--built-at", default=None)
    ap.add_argument("--scope-csv", default=None,
                    help="입찰 범위 분류표(공고번호,차수,범위,도) — artifacts/bid-api/classify_scope.py --csv-out 결과")
    args = ap.parse_args()

    with open(args.csv, encoding="utf-8-sig", newline="") as fh:
        rows = list(csv.DictReader(fh))

    scope_map = {}
    if args.scope_csv:
        with open(args.scope_csv, encoding="utf-8-sig", newline="") as fh:
            for r in csv.DictReader(fh):
                scope_map[(r["공고번호"], r["차수"])] = (r["범위"], r["도"])
    scope_idx = {k: i for i, k in enumerate(SCOPES)}
    do_idx = {k: i for i, k in enumerate(SCOPE_DO)}

    region_idx = {k: i for i, k in enumerate(REGIONS)}
    type_idx = {k: i for i, k in enumerate(TYPES)}
    method_idx = {k: i for i, k in enumerate(METHODS)}
    org_region_names = []          # 원값 그대로 (표시용)
    org_region_idx = {}
    orgs = []                      # 수요기관명 사전
    org_idx = {}
    companies = {}                 # key -> dict
    region_stats = collections.OrderedDict((k, {"n": 0, "amt": 0.0, "unit": 0}) for k in REGIONS)
    type_stats = collections.OrderedDict((k, {"n": 0, "amt": 0.0, "unit": 0}) for k in TYPES)
    type_move = collections.Counter()     # 기존 CSV 유형 → 새 유형 (보고용)
    org_stats = collections.OrderedDict()
    scope_stats = collections.OrderedDict((k, {"n": 0, "amt": 0.0, "unit": 0}) for k in SCOPES)
    scope_do_stats = collections.OrderedDict((k, {"n": 0, "amt": 0.0, "unit": 0}) for k in SCOPE_DO)
    scope_type_stats = {k: collections.OrderedDict((t, {"n": 0, "amt": 0.0}) for t in TYPES) for k in SCOPES}
    scope_missing = 0
    unit_count = 0

    def oidx(name):
        name = nz(name) or "(수요기관 미상)"
        if name not in org_idx:
            org_idx[name] = len(orgs)
            orgs.append(name)
        return org_idx[name]

    def oridx(raw):
        raw = nz(raw)
        if raw not in org_region_idx:
            org_region_idx[raw] = len(org_region_names)
            org_region_names.append(raw)
        return org_region_idx[raw]

    for r in rows:
        name = nz(r["낙찰업체명"])
        biz = nz(r["사업자번호"])
        ceo = nz(r["대표자"])
        region = nz(r["지역"])
        if region not in region_idx:
            region = ""            # 예상 밖 값은 전국 탭에만 남는다
        rid = region_idx.get(region, -1)
        amount = fnum(r["낙찰금액"]) or 0.0
        base = fnum(r["기초금액"]) or 0.0
        rate = fnum(r["낙찰률"])
        if rate is None and base > 0 and amount > 0:
            rate = amount / base * 100   # API가 낙찰률을 비워 준 80건 보충
        unit = 1 if (base > 0 and amount < base * 0.1) else 0
        ocanon = canon_org(r["수요기관지역"])
        oidx_ = oidx(r["수요기관"])
        oreg_ = oridx(r["수요기관지역"])
        typ = waste_type(r["공고명"])
        tid = type_idx.get(typ, type_idx[OTH])
        was = nz(r["폐기물유형"])
        if was != typ:
            type_move[(was or "(빈값)", typ)] += 1
        meth = nz(r["계약방법"])
        mid = method_idx.get(meth, 0)

        sc, scdo = scope_map.get((nz(r["공고번호"]), nz(r["차수"])), ("unk", ""))
        if sc not in scope_idx:
            sc = "unk"
        sid = scope_idx[sc]
        did = do_idx.get(scdo, -1) if sc == "do" else -1
        if args.scope_csv and (nz(r["공고번호"]), nz(r["차수"])) not in scope_map:
            scope_missing += 1

        key = (name, biz)
        c = companies.get(key)
        if c is None:
            c = companies[key] = {"n": name, "c": ceo, "b": biz, "r": rid, "bids": [],
                                  "_regions": collections.Counter()}
        elif ceo and not c["c"]:
            c["c"] = ceo
        c["_regions"][region] += 1
        c["bids"].append([nz(r["공고명"]), oidx_, nz(r["낙찰일시"]), int(round(amount)),
                          int(round(base)), None if rate is None else round(rate, 3),
                          tid, rid, oreg_, unit, nz(r["공고번호"]), mid, sid, did])

        st = region_stats.get(region)
        if st is not None:
            st["n"] += 1
            st["unit"] += unit
            if not unit:
                st["amt"] += amount
        tst = type_stats[typ]
        tst["n"] += 1
        tst["unit"] += unit
        if not unit:
            tst["amt"] += amount
        sst = scope_stats[sc]
        sst["n"] += 1
        sst["unit"] += unit
        if not unit:
            sst["amt"] += amount
        if sc == "do" and did >= 0:
            dst = scope_do_stats[SCOPE_DO[did]]
            dst["n"] += 1
            dst["unit"] += unit
            if not unit:
                dst["amt"] += amount
        tst2 = scope_type_stats[sc][typ]
        tst2["n"] += 1
        if not unit:
            tst2["amt"] += amount
        ost = org_stats.setdefault(ocanon, {"n": 0, "amt": 0.0, "unit": 0})
        ost["n"] += 1
        ost["unit"] += unit
        if not unit:
            ost["amt"] += amount
        unit_count += unit

    comp_list = []
    for key, c in companies.items():
        # 회사 소재지 = 가장 많이 나온 낙찰 지역
        reg = c.pop("_regions").most_common(1)[0][0]
        c["r"] = region_idx.get(reg, -1)
        c["bids"].sort(key=lambda b: b[2], reverse=True)
        comp_list.append(c)
    comp_list.sort(key=lambda c: c["n"])

    dates = [nz(r["낙찰일시"]) for r in rows if nz(r["낙찰일시"])]
    start = "2026-01-01" if rows else ""   # 수집 창 시작일 (첫 낙찰은 01-02)
    end = max(dates) if dates else ""
    built = args.built_at or datetime.datetime.now().astimezone().isoformat(timespec="seconds")

    out = {
        "v": 2,
        "meta": {
            "source": "나라장터 오픈API — 낙찰정보(ScsbidInfoService)·입찰공고(BidPublicInfoService)",
            "scope": "2026-01-01~12-10 낙찰결과 등록분, 공고명에 '폐기물' 포함 용역",
            "start": start,
            "end": end,
            "builtAt": built,
            "n": len(rows),
            "companies": len(comp_list),
            "unitPrice": unit_count,
            "regionCount": len([k for k in REGIONS if region_stats[k]["n"] > 0]),
            "notes": [
                "지역은 나라장터 낙찰정보의 낙찰업체 주소에서 뽑은 시·도입니다. 발주 기관 소재지와 다를 수 있습니다.",
                "단가계약 %d건은 낙찰금액 자리에 단가가 들어 있어 금액 합계·평균·순위에서 제외하고 건수에만 넣었습니다." % unit_count,
                "낙찰률은 나라장터가 준 값입니다. 값이 없는 80건은 낙찰금액÷기초금액으로 계산했습니다. 평균은 70~130%% 밖의 값을 빼고 냈습니다.",
            ],
        },
        "regions": [{"k": k, "n": v["n"], "amt": int(round(v["amt"])), "unit": v["unit"]}
                    for k, v in region_stats.items()],
        "orgRegions": [{"k": k, "n": v["n"], "amt": int(round(v["amt"])), "unit": v["unit"]}
                       for k, v in sorted(org_stats.items(), key=lambda x: -x[1]["amt"])],
        "types": TYPES,
        "typeStats": [{"k": k, "n": v["n"], "amt": int(round(v["amt"])), "unit": v["unit"]}
                      for k, v in type_stats.items()],
        "methods": METHODS,
        "scopes": SCOPES,
        "scopeLabel": SCOPE_LABEL,
        "scopeStats": [{"k": k, "n": v["n"], "amt": int(round(v["amt"])), "unit": v["unit"]}
                       for k, v in scope_stats.items()],
        "scopeRegions": [{"k": k, "n": v["n"], "amt": int(round(v["amt"])), "unit": v["unit"]}
                         for k, v in scope_do_stats.items()],
        "scopeTypes": {k: [{"k": t, "n": v["n"], "amt": int(round(v["amt"]))} for t, v in ts.items()]
                       for k, ts in scope_type_stats.items()},
        "scopeRule": {
            "basis": "공동수급지역제한=Y → 도·광역 단위 / 지역제한 판단기준 있음 → 발주기관 급 / 둘 다 없음 → 전국",
            "unknown": scope_missing,
            "note": "공고 상세 '참가가능지역' 표본 10건 대조(9건 일치, 1건 '공고서참조'). 추정 분류입니다.",
        },
        "orgNames": orgs,
        "orgRegionNames": org_region_names,
        "companies": comp_list,
    }

    os.makedirs(os.path.dirname(os.path.abspath(args.out)), exist_ok=True)
    tmp = args.out + ".tmp"
    with open(tmp, "w", encoding="utf-8") as fh:
        json.dump(out, fh, ensure_ascii=False, separators=(",", ":"))
    os.replace(tmp, args.out)

    size = os.path.getsize(args.out)
    print("rows        %d" % len(rows))
    print("companies   %d" % len(comp_list))
    print("unit price  %d (%.2f억 제외)" % (unit_count, sum(
        b[3] for c in comp_list for b in c["bids"] if b[9]) / 1e8))
    print("total       %.1f억" % (sum(st["amt"] for st in region_stats.values()) / 1e8))
    print("out         %s (%.2f MB)" % (args.out, size / 1024 / 1024))
    print("regions     " + ", ".join("%s %d" % (k, v["n"]) for k, v in region_stats.items()))
    print("types       " + ", ".join("%s %d(%.1f억)" % (k, v["n"], v["amt"] / 1e8)
                                     for k, v in type_stats.items()))
    print("scopes      " + ", ".join("%s %d(%.1f억)" % (SCOPE_LABEL[k], v["n"], v["amt"] / 1e8)
                                     for k, v in scope_stats.items()))
    print("type moves  " + ", ".join("%s→%s %d" % (a, b, n) for (a, b), n in type_move.most_common(12)))


if __name__ == "__main__":
    main()
