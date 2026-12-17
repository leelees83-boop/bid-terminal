#!/usr/bin/env python3
# -*- coding: utf-8 -*-
"""5개년(2022~2026) 개찰·낙찰 DB → 낙찰판(data/national/bids.json) 압축 JSON.

입력 (우리가 모은 76,925건 개찰결과 DB)
  · artifacts/g2b-openg/detail.jsonl        2026년 개찰·낙찰 상세
  · artifacts/g2b-openg/detail_2022.jsonl   2022년
  · artifacts/g2b-openg/detail_2025.jsonl   2025년
  · artifacts/g2b-openg/detail_2024.jsonl   2024년
  · artifacts/g2b-openg/detail_2023.jsonl   2023년
  · artifacts/g2b-openg/pblanc_20XX_waste.jsonl.gz  공고 API(입찰 범위 판단 신호)
  · artifacts/bid-api/scope_rows.csv        2026년 입찰 범위 분류표(이미 검증된 것)
  · artifacts/company-enrich/jodaln-companies.csv   사업자번호 → 조달청 등록 주소(지역)
  · artifacts/self-proc/merged-preview/self-proc-awards.json  자체 전자조달 7개 기관 폐기물 건
    (수자원공사·LH·방위사업청·가스공사·도로공사·한전·철도공단. 낙찰판은 낙찰자 있는 건만 담으므로
     유찰·결과 미확정 건은 넣지 않는다. `--selfproc none` 으로 끌 수 있다.)

출력
  · deploy-bid-terminal/data/national/bids.json   (기존 스키마 그대로)
  · build/country-5y-summary.json                 (보고용 요약)

규칙
- 낙찰 1건 = 개찰결과에 1순위 낙찰자(r == 1)가 있는 공고 1건. 유찰·미공개는 뺀다.
- 지역(낙찰업체 소재지)은 조달청 등록 주소의 시·도. 없으면 기존 2026 자료 → 없으면 빈 값(전국 탭에만 남음).
- 발주지(수요기관 지역)는 기관명의 시·도 표기로 찾고, 없으면 geo.parse 추정. 못 찾으면 '불명'.
- 단가계약 판정: 기초금액 > 0 이고 낙찰금액 < 기초금액 × 0.1 → unit = 1 (금액 합계·순위에서 제외).
- 낙찰금액이 비어 있는 건(176건)은 금액 0으로 두고 건수에만 넣는다.
- 자체 전자조달은 낙찰자 이름을 조달청 등록 업체명과 대조해 사업자번호·소재지를 붙인다(동명이인이면 발주지로 좁히고, 그래도 여럿이면 붙이지 않는다).
  입찰 범위(지역제한) 신호가 없어 범위는 '분류 불명'으로 둔다.
- 낙찰률은 개찰결과의 t(예정가격 대비). 없으면 낙찰금액÷예정가격으로 계산.
- 입찰 범위는 2026년은 검증된 scope_rows.csv, 2022~2025년은 classify_scope.py 를 그대로 돌려 붙인다.

사용:
  python3 deploy-bid-terminal/scripts/build_country_data_5y.py
"""
import argparse
import collections
import csv
import datetime
import json
import os
import re
import subprocess
import sys
import tempfile

HERE = os.path.dirname(os.path.abspath(__file__))
REPO = os.path.dirname(HERE)                     # deploy-bid-terminal
WS = os.path.dirname(REPO)                       # workspace
G2B = os.path.join(WS, "artifacts", "g2b-openg")
BIDAPI = os.path.join(WS, "artifacts", "bid-api")
ENRICH = os.path.join(WS, "artifacts", "company-enrich")
OUT_DEFAULT = os.path.join(REPO, "data", "national", "bids.json")
SUMMARY_DEFAULT = os.path.join(REPO, "build", "country-5y-summary.json")
SELFPROC_DEFAULT = os.path.join(WS, "artifacts", "self-proc", "merged-preview", "self-proc-awards.json")

YEARS = [2022, 2023, 2024, 2025, 2026]
DETAIL = {2022: "detail_2022.jsonl", 2023: "detail_2023.jsonl", 2024: "detail_2024.jsonl",
          2025: "detail_2025.jsonl", 2026: "detail.jsonl"}

REGIONS = ["경기", "전북", "서울", "전남광주", "경남", "충남", "경북", "충북",
           "강원", "대전", "인천", "울산", "부산", "세종", "제주", "대구"]
UNKNOWN_REGION = "미상"   # 낙찰업체 소재지를 못 찾은 건(전국 합계가 지역 합과 맞도록 따로 모은다)
ORG_MERGE = {"전남": "전남광주", "광주": "전남광주"}
TYPES = ["건설폐기물", "생활폐기물", "지정폐기물", "음식물류", "의료폐기물",
         "가연성", "재활용", "사업장폐기물", "수집·운반", "기타(폐기물처리용역 등)"]
OTH = "기타(폐기물처리용역 등)"
METHODS = ["", "수의계약", "제한경쟁", "일반경쟁", "지명경쟁"]
SCOPES = ["nat", "do", "sg", "unk"]
SCOPE_LABEL = {"nat": "전국", "do": "도·광역", "sg": "시·군·구", "unk": "분류 불명"}
SCOPE_DO = ["경기", "전북", "서울", "전남광주", "경남", "충남", "경북", "충북",
            "강원", "대전", "인천", "울산", "부산", "세종", "제주", "대구"]

# ── 폐기물 유형 규칙 (build_country_data.py 와 같은 규칙) ──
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

# ── 시·도 표기 (지역 탭 16개 키) ──
FULL_SIDO = [("서울특별시", "서울"), ("부산광역시", "부산"), ("대구광역시", "대구"),
             ("인천광역시", "인천"), ("광주광역시", "광주"), ("대전광역시", "대전"),
             ("울산광역시", "울산"), ("세종특별자치시", "세종"), ("경기도", "경기"),
             ("강원특별자치도", "강원"), ("강원도", "강원"), ("충청북도", "충북"),
             ("충청남도", "충남"), ("전북특별자치도", "전북"), ("전라북도", "전북"),
             ("전라남도", "전남"), ("전남광주통합특별시", "전남광주"),
             ("광주전남통합특별시", "전남광주"), ("경상북도", "경북"),
             ("경상남도", "경남"), ("제주특별자치도", "제주"), ("제주도", "제주")]
FULL_SIDO.sort(key=lambda x: -len(x[0]))
SHORT_SIDO = [("서울", "서울"), ("부산", "부산"), ("대구", "대구"), ("인천", "인천"),
              ("광주", "광주"), ("대전", "대전"), ("울산", "울산"), ("세종", "세종"),
              ("경기", "경기"), ("강원", "강원"), ("충북", "충북"), ("충남", "충남"),
              ("전북", "전북"), ("전남", "전남"), ("경북", "경북"), ("경남", "경남"),
              ("제주", "제주")]


def nz(s):
    return re.sub(r"\s+", " ", (s or "").strip())


def sido_prefix(s):
    """'경기도 화성시 …' / '전라남도 순천시' → 시·도 키 (앞에서 시작하는 표기만)."""
    s = nz(s)
    for p, k in FULL_SIDO + SHORT_SIDO:
        if s.startswith(p):
            return ORG_MERGE.get(k, k)
    return ""


def org_region(org, geo):
    """수요기관명 → 시·도 키. 전체 이름이 어디든 있으면 그걸 쓰고, 없으면 geo.parse 추정."""
    o = nz(org)
    for p, k in FULL_SIDO:
        if p in o:
            return ORG_MERGE.get(k, k)
    reg, _ = geo.parse(o)
    if not reg or reg == "전국":
        return ""
    return ORG_MERGE.get(reg, reg)


def waste_type(notice):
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


def jnum(v):
    try:
        if v is None or str(v).strip() == "":
            return None
        return float(v)
    except (TypeError, ValueError):
        return None


def read_detail(path):
    with open(path, encoding="utf-8") as fh:
        for line in fh:
            line = line.strip()
            if line:
                yield json.loads(line)


def read_pblanc(path):
    import gzip
    out = {}
    with gzip.open(path, "rt", encoding="utf-8") as fh:
        for line in fh:
            line = line.strip()
            if not line:
                continue
            r = json.loads(line)
            out[(r.get("bidNtceNo") or "", r.get("bidNtceOrd") or "000")] = r
    return out


def load_bidder_sido():
    """사업자번호 → 낙찰업체 소재 시·도. 조달청 등록 주소(jodaln_region) 우선."""
    m = {}
    path = os.path.join(ENRICH, "jodaln-companies.csv")
    if os.path.exists(path):
        with open(path, encoding="utf-8-sig", newline="") as fh:
            for r in csv.DictReader(fh):
                b = nz(r.get("biz_no"))
                k = sido_prefix(r.get("jodaln_region") or r.get("jodaln_addr") or "")
                if b and k:
                    m[b] = k
    return m


def load_old_company_region(path):
    """기존 2026 자료의 업체 소재지(사업자번호 → 시·도) — 폴백용."""
    m = {}
    if not os.path.exists(path):
        return m
    with open(path, encoding="utf-8") as fh:
        d = json.load(fh)
    regs = [r.get("k") for r in d.get("regions") or []]
    for c in d.get("companies") or []:
        b = nz(c.get("b"))
        r = c.get("r", -1)
        if b and isinstance(r, int) and 0 <= r < len(regs):
            m.setdefault(b, regs[r])
    return m


def classify_scope_year(year, rows, geo, tmpdir):
    """2022~2025년: classify_scope.py 를 그대로 돌려 (공고번호,차수) → (범위,도) 를 받는다."""
    csv_in = os.path.join(tmpdir, "scope-in-%d.csv" % year)
    csv_out = os.path.join(tmpdir, "scope-out-%d.csv" % year)
    cols = ["공고번호", "차수", "공고명", "공고기관", "수요기관", "낙찰금액",
            "기초금액", "주소", "지역제한판단기준", "공동수급지역제한", "폐기물유형"]
    with open(csv_in, "w", encoding="utf-8-sig", newline="") as fh:
        w = csv.DictWriter(fh, fieldnames=cols)
        w.writeheader()
        w.writerows(rows)
    script = os.path.join(BIDAPI, "classify_scope.py")
    r = subprocess.run([sys.executable, script, "--csv", csv_in, "--csv-out", csv_out,
                        "--out", os.path.join(tmpdir, "scope-report-%d.json" % year)],
                       cwd=BIDAPI, capture_output=True, text=True)
    if r.returncode != 0:
        raise RuntimeError("classify_scope.py 실패(%d): %s" % (year, r.stderr[-800:]))
    out = {}
    with open(csv_out, encoding="utf-8-sig", newline="") as fh:
        for row in csv.DictReader(fh):
            out[(row["공고번호"], row["차수"])] = (row["범위"], row["도"])
    return out


def load_scope_2026():
    out = {}
    path = os.path.join(BIDAPI, "scope_rows.csv")
    with open(path, encoding="utf-8-sig", newline="") as fh:
        for row in csv.DictReader(fh):
            out[(row["공고번호"], row["차수"])] = (row["범위"], row["도"])
    return out


# ── 자체 전자조달 7개 기관(수자원공사·LH·방위사업청·가스공사·도로공사·한전·철도공단) ──
CORP_WORDS = ("주식회사", "유한회사", "합자회사", "합명회사", "유한책임회사",
              "(주)", "㈜", "(유)", "(합)", "(자)", "사단법인", "재단법인")
# 자체 전자조달의 입찰방식 표기 → 낙찰판 METHODS
SP_METHOD = {"일반경쟁": "일반경쟁", "제한경쟁": "제한경쟁", "지명경쟁": "지명경쟁",
             "지역제한": "제한경쟁", "수의공고": "수의계약",
             "수의견적(전자)": "수의계약", "소액전자": "수의계약"}


def corp_key(name):
    """업체명 대조용 정규형 — 공백·법인격 표기를 지운다."""
    s = re.sub(r"\s+", "", name or "")
    for t in CORP_WORDS:
        s = s.replace(t, "")
    return s


def load_name_index():
    """업체명 정규형 → {사업자번호: 조달청 등록행}. 낙찰자 이름으로 소재지를 찾는 데 쓴다."""
    out = {}
    path = os.path.join(ENRICH, "jodaln-companies.csv")
    if not os.path.exists(path):
        return out
    with open(path, encoding="utf-8-sig", newline="") as fh:
        for r in csv.DictReader(fh):
            b = nz(r.get("biz_no"))
            if not b:
                continue
            for nm in (r.get("name"), r.get("jodaln_name")):
                k = corp_key(nm)
                if k:
                    out.setdefault(k, {})[b] = r
    return out


def resolve_winner_biz(name_idx, winner, org_region_key):
    """낙찰자 이름 → 사업자번호. 같은 이름이 여럿이면 발주지 시·도로 좁힌다. 못 좁히면 빈 값."""
    cands = name_idx.get(corp_key(winner)) or {}
    if not cands:
        return ""
    if len(cands) == 1:
        return next(iter(cands))
    if org_region_key:
        hit = {b for b, r in cands.items()
               if sido_prefix(r.get("jodaln_region") or r.get("jodaln_addr") or "") == org_region_key
               or ORG_MERGE.get(nz(r.get("main_sido")), nz(r.get("main_sido"))) == org_region_key}
        if len(hit) == 1:
            return hit.pop()
    return ""


def selfproc_region(row):
    """자체 전자조달 행의 발주지 시·도 키. '전국'은 그대로 둔다(어느 도 탭에도 안 들어감)."""
    r = nz(row.get("reg"))
    if r == "전국":
        return "전국"
    r = ORG_MERGE.get(r, r)
    return r if r in REGIONS else ""


def load_selfproc(path, name_idx):
    """자체 전자조달 정규화 파일 → (연도별 [(r, w)], 통계). 낙찰자 없는 건은 낙찰판에 넣지 않는다."""
    with open(path, encoding="utf-8") as fh:
        doc = json.load(fh)
    rows = doc.get("rows") or []
    by_year = collections.defaultdict(list)
    stats = collections.Counter()
    src = collections.Counter()
    for row in rows:
        winner = nz(row.get("winner"))
        date = (row.get("open_dt") or row.get("notice_dt") or row.get("close_dt") or "")[:10]
        if not winner:
            stats["낙찰자 없음"] += 1
            continue
        if not date:
            stats["날짜 없음"] += 1
            continue
        year = int(date[:4])
        if year not in YEARS:
            stats["기간 밖"] += 1
            continue
        oreg = selfproc_region(row)
        biz = resolve_winner_biz(name_idx, winner, oreg)
        no = nz(row.get("bidno")) or (nz(row.get("src")) + "-" + nz(row.get("no")))
        extra = row.get("extra") or {}
        meth = SP_METHOD.get(nz(extra.get("tndrCtrctMed") or extra.get("ctrmthd")), "")
        amount = jnum(row.get("amt"))
        rate = jnum(row.get("rate"))
        r = {"no": no, "ord": nz(row.get("ord")) or "000", "nm": nz(row.get("nm")),
             "org": nz(row.get("org")) or nz(row.get("ag")), "base": jnum(row.get("base")),
             "cntr": meth, "openg": date, "oreg": oreg, "_sp": True}
        w = {"r": 1, "a": amount, "t": rate, "b": biz, "n": winner, "c": ""}
        by_year[year].append((r, w))
        stats["낙찰"] += 1
        src[nz(row.get("src"))] += 1
        if amount is None:
            stats["금액 없음"] += 1
    stats_doc = {"file": os.path.relpath(path, WS), "n": stats["낙찰"],
                 "bySource": dict(sorted(src.items())),
                 "skipped": {k: v for k, v in stats.items() if k not in ("낙찰",)}}
    return by_year, stats_doc


def main():
    ap = argparse.ArgumentParser()
    ap.add_argument("--out", default=OUT_DEFAULT)
    ap.add_argument("--summary", default=SUMMARY_DEFAULT)
    ap.add_argument("--built-at", default=None)
    ap.add_argument("--years", default=",".join(str(y) for y in YEARS))
    ap.add_argument("--selfproc", default=SELFPROC_DEFAULT,
                    help="자체 전자조달 정규화 파일(self-proc-awards.json). 'none'이면 넣지 않는다")
    args = ap.parse_args()
    years = [int(y) for y in args.years.split(",") if y.strip()]

    sys.path.insert(0, G2B)
    import geo  # 발주기관명 → 지역 추정

    old_path = args.out if os.path.exists(args.out) else None
    bidder_sido = load_bidder_sido()
    old_region = load_old_company_region(old_path) if old_path else {}
    scope_2026 = load_scope_2026()

    selfproc_by_year, selfproc_stats = {}, {"n": 0, "file": "", "bySource": {}, "skipped": {}}
    if args.selfproc and os.path.exists(args.selfproc):
        name_idx = load_name_index()
        selfproc_by_year, selfproc_stats = load_selfproc(args.selfproc, name_idx)
        selfproc_stats["matchedBiz"] = sum(
            1 for rows in selfproc_by_year.values() for r, w in rows if w.get("b"))
    elif args.selfproc and args.selfproc.lower() != "none":
        print("  [자체 전자조달] 파일이 없어 건너뜀: %s" % args.selfproc)

    region_idx = {k: i for i, k in enumerate(REGIONS + [UNKNOWN_REGION])}
    type_idx = {k: i for i, k in enumerate(TYPES)}
    method_idx = {k: i for i, k in enumerate(METHODS)}
    scope_idx = {k: i for i, k in enumerate(SCOPES)}
    do_idx = {k: i for i, k in enumerate(SCOPE_DO)}

    orgs, org_idx = [], {}
    org_region_names, org_region_idx = [], {}
    companies = {}
    region_stats = collections.OrderedDict((k, {"n": 0, "amt": 0.0, "unit": 0})
                                           for k in REGIONS + [UNKNOWN_REGION])
    type_stats = collections.OrderedDict((k, {"n": 0, "amt": 0.0, "unit": 0}) for k in TYPES)
    org_stats = collections.OrderedDict()
    scope_stats = collections.OrderedDict((k, {"n": 0, "amt": 0.0, "unit": 0}) for k in SCOPES)
    scope_do_stats = collections.OrderedDict((k, {"n": 0, "amt": 0.0, "unit": 0}) for k in SCOPE_DO)
    scope_type_stats = {k: collections.OrderedDict((t, {"n": 0, "amt": 0.0}) for t in TYPES) for k in SCOPES}

    def oidx(name):
        name = nz(name) or "(수요기관 미상)"
        i = org_idx.get(name)
        if i is None:
            i = len(orgs)
            org_idx[name] = i
            orgs.append(name)
        return i

    def oridx(raw):
        raw = nz(raw)
        i = org_region_idx.get(raw)
        if i is None:
            i = len(org_region_names)
            org_region_idx[raw] = i
            org_region_names.append(raw)
        return i

    unit_count = 0
    no_amount = 0
    no_rate = 0
    no_region = 0
    scope_unk_missing = 0
    dup = 0
    year_stats = collections.OrderedDict()
    all_dates = []

    tmpdir = tempfile.mkdtemp(prefix="bid4y-")
    try:
        for year in years:
            path = os.path.join(G2B, DETAIL[year])
            winners = []
            meta_rows = []
            n_rows = 0
            for r in read_detail(path):
                n_rows += 1
                w = None
                for x in r.get("p") or []:
                    if x.get("r") == 1:
                        w = x
                        break
                if not w:
                    continue
                winners.append((r, w))
                meta_rows.append({
                    "공고번호": r.get("no") or "",
                    "차수": r.get("ord") or "000",
                    "공고명": r.get("nm") or "",
                    "공고기관": "",
                    "수요기관": r.get("org") or "",
                    "낙찰금액": "" if w.get("a") is None else str(int(round(w["a"]))),
                    "기초금액": "" if r.get("base") is None else str(int(round(r["base"]))),
                    "주소": "",
                    "지역제한판단기준": "",
                    "공동수급지역제한": "",
                    "폐기물유형": waste_type(r.get("nm")),
                })
            # 입찰 범위
            if year == 2026:
                scope_map = scope_2026
            else:
                pb = read_pblanc(os.path.join(G2B, "pblanc_%d_waste.jsonl.gz" % year))
                rows_csv = []
                for i, (r, w) in enumerate(winners):
                    m = meta_rows[i]
                    g = pb.get((r.get("no") or "", r.get("ord") or "000"), {})
                    m["공고기관"] = g.get("ntceInsttNm") or ""
                    m["수요기관"] = g.get("dminsttNm") or r.get("org") or ""
                    m["지역제한판단기준"] = g.get("rgnLmtBidLocplcJdgmBssNm") or ""
                    m["공동수급지역제한"] = g.get("cmndSpldmdCorpRgnLmtYn") or g.get("cmmnSpldmdCorpRgnLmtYn") or ""
                    m["주소"] = ""
                    rows_csv.append(m)
                scope_map = classify_scope_year(year, rows_csv, geo, tmpdir)

            ys = {"y": year, "rows": n_rows, "win": len(winners), "amt": 0.0}
            # 자체 전자조달(낙찰자 확인분) — 범위 분류 신호가 없어 '분류 불명'으로 달고 같은 집계에 태운다
            sp_rows = selfproc_by_year.get(year) or []
            for r_sp, w_sp in sp_rows:
                scope_map[(r_sp["no"], r_sp["ord"])] = ("unk", "")
            winners.extend(sp_rows)
            ys["win"] = len(winners)
            for r, w in winners:
                no = nz(r.get("no"))
                ordv = r.get("ord") or "000"
                name = nz(r.get("nm"))
                org = nz(r.get("org")) or "(수요기관 미상)"
                oreg = r.get("oreg") or org_region(org, geo)
                oreg_name = oreg or "불명"
                base = jnum(r.get("base")) or 0.0
                pnpr = jnum(r.get("pnpr")) or 0.0
                amount = jnum(w.get("a"))
                if amount is None:
                    no_amount += 1
                    amount = 0.0
                rate = jnum(w.get("t"))
                if rate is None:
                    if pnpr > 0 and amount > 0:
                        rate = amount / pnpr * 100
                    else:
                        no_rate += 1
                unit = 1 if (base > 0 and amount > 0 and amount < base * 0.1) else 0
                unit_count += unit
                typ = waste_type(name)
                tid = type_idx[typ]
                meth = nz(r.get("cntr"))
                mid = method_idx.get(meth, 0)
                biz = nz(w.get("b"))
                reg = bidder_sido.get(biz) or old_region.get(biz) or ""
                rid = region_idx.get(reg, region_idx[UNKNOWN_REGION])
                if rid == region_idx[UNKNOWN_REGION]:
                    no_region += 1
                sc, scdo = scope_map.get((no, ordv), ("unk", ""))
                if sc not in scope_idx:
                    sc = "unk"
                sid = scope_idx[sc]
                did = do_idx.get(scdo, -1) if sc == "do" else -1
                if (no, ordv) not in scope_map:
                    scope_unk_missing += 1
                date = (r.get("openg") or "")[:10]
                all_dates.append(date)

                key = biz or ("name:" + nz(w.get("n")))
                c = companies.get(key)
                if c is None:
                    c = companies[key] = {"n": nz(w.get("n")), "c": nz(w.get("c")),
                                          "b": biz, "r": rid, "bids": [], "_d": ""}
                if date >= c["_d"]:
                    c["_d"] = date
                    # 자체 전자조달 행은 이미 있는 업체의 이름·대표를 바꾸지 않는다(표기만 다른 경우가 있다)
                    if nz(w.get("n")) and not r.get("_sp"):
                        c["n"] = nz(w.get("n"))
                    if nz(w.get("c")) and not r.get("_sp"):
                        c["c"] = nz(w.get("c"))
                c["bids"].append([name, oidx(org), date, int(round(amount)), int(round(base)),
                                  None if rate is None else round(rate, 3),
                                  tid, rid, oridx(oreg_name), unit, no, mid, sid, did])

                st = region_stats.get(reg or UNKNOWN_REGION)
                if st is not None:
                    st["n"] += 1
                    st["unit"] += unit
                    if not unit:
                        st["amt"] += amount
                ts = type_stats[typ]
                ts["n"] += 1
                ts["unit"] += unit
                if not unit:
                    ts["amt"] += amount
                ss = scope_stats[sc]
                ss["n"] += 1
                ss["unit"] += unit
                if not unit:
                    ss["amt"] += amount
                if sc == "do" and did >= 0:
                    ds = scope_do_stats[SCOPE_DO[did]]
                    ds["n"] += 1
                    ds["unit"] += unit
                    if not unit:
                        ds["amt"] += amount
                t2 = scope_type_stats[sc][typ]
                t2["n"] += 1
                if not unit:
                    t2["amt"] += amount
                os_ = org_stats.setdefault(oreg_name, {"n": 0, "amt": 0.0, "unit": 0})
                os_["n"] += 1
                os_["unit"] += unit
                if not unit:
                    os_["amt"] += amount
                ys["amt"] += 0.0 if unit else amount
            ys["companies"] = len({(nz(w.get("b")) or nz(w.get("n"))) for r, w in winners})
            year_stats[year] = ys
            print("  %d  개찰 %6d  낙찰 %6d  %9.1f억" % (year, n_rows, len(winners), ys["amt"] / 1e8))
    finally:
        for f in os.listdir(tmpdir):
            try:
                os.remove(os.path.join(tmpdir, f))
            except OSError:
                pass
        os.rmdir(tmpdir)

    comp_list = []
    for key, c in companies.items():
        regs = collections.Counter()
        for b in c["bids"]:
            if 0 <= b[7] < len(REGIONS):
                regs[REGIONS[b[7]]] += 1
        c["r"] = region_idx.get(regs.most_common(1)[0][0], -1) if regs else -1
        c.pop("_d", None)
        c["bids"].sort(key=lambda b: b[2], reverse=True)
        comp_list.append(c)
    comp_list.sort(key=lambda c: c["n"])

    dates = [d for d in all_dates if d]
    start = "%d-01-01" % min(years)
    end = max(dates) if dates else ""
    built = args.built_at or datetime.datetime.now().astimezone().isoformat(timespec="seconds")
    total_rows = sum(v["win"] for v in year_stats.values())

    selfproc_note = ""
    if selfproc_stats.get("n"):
        skip = selfproc_stats.get("skipped") or {}
        selfproc_note = (
            "자체 전자조달 7개 기관 폐기물 용역 중 낙찰자가 확인된 %d건을 더했습니다(유찰·결과 미확정 %d건은 "
            "낙찰이 아니어서 이 낙찰판에 넣지 않았습니다 — 낙찰 색인·분석판에는 있습니다). "
            "방위사업청·한국전력공사·국가철도공단은 공개 화면에 낙찰자가 없어 낙찰 기록이 없습니다. "
            "낙찰자 소재지는 업체명을 조달청 등록 업체와 대조해 붙였고(대조 %d건), 대조되지 않은 건은 '미상', "
            "입찰 범위는 지역제한 신호가 없어 '분류 불명'입니다."
            % (selfproc_stats["n"], skip.get("낙찰자 없음", 0), selfproc_stats.get("matchedBiz", 0)))

    out = {
        "v": 2,
        "meta": {
            "source": "나라장터 오픈API — 개찰결과(ScsbidInfoService)·입찰공고(BidPublicInfoService) 수집분"
                      + (" · 자체 전자조달 7개 기관(수자원공사·LH·방위사업청·가스공사·도로공사·한전·철도공단)"
                         if selfproc_stats.get("n") else ""),
            "scope": "%s~%s 개찰·낙찰 등록분, 공고명에 '폐기물' 포함 용역 (1순위 낙찰자 있는 건)" % (start, end)
                     + (" + 자체 전자조달 낙찰자 확인분 %d건" % selfproc_stats["n"]
                        if selfproc_stats.get("n") else ""),
            "start": start,
            "end": end,
            "builtAt": built,
            "n": total_rows,
            "companies": len(comp_list),
            "unitPrice": unit_count,
            "regionCount": len([k for k in REGIONS if region_stats[k]["n"] > 0]),            "years": [str(y) for y in years],
            "yearStats": [{"y": str(v["y"]), "n": v["win"], "amt": int(round(v["amt"])),
                           "companies": v["companies"]} for v in year_stats.values()],
            "selfProc": selfproc_stats if selfproc_stats.get("n") else None,
            "notes": [
                "지역은 조달청에 등록된 낙찰업체 주소의 시·도입니다(사업자번호로 붙임). 발주 기관 소재지와 다를 수 있습니다.",
                "발주지(수요기관 지역)는 기관명에 적힌 시·도로 찾고, 없으면 기관명으로 추정했습니다. 못 찾은 건은 '불명'입니다.",
                "단가계약 %d건은 낙찰금액 자리에 단가가 들어 있어 금액 합계·평균·순위에서 제외하고 건수에만 넣었습니다." % unit_count,
                "낙찰률은 개찰결과의 예정가격 대비 값입니다. 값이 없는 %d건은 낙찰금액÷예정가격으로 계산했습니다. 평균은 70~130%% 밖의 값을 빼고 냈습니다." % no_rate,
                "낙찰금액이 공개되지 않은 %d건은 금액 0으로 두고 건수에만 넣었습니다." % no_amount,
                "입찰 범위는 공고의 지역제한 신호와 발주기관 급으로 나눈 추정 분류입니다(2026년은 공고 상세 표본 대조 검증본).",
            ] + ([selfproc_note] if selfproc_note else []),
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
            "unknown": scope_unk_missing,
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

    summary = {
        "builtAt": built, "start": start, "end": end, "n": total_rows,
        "companies": len(comp_list), "unitPrice": unit_count, "noAmount": no_amount,
        "noRate": no_rate, "noRegion": no_region, "scopeMissing": scope_unk_missing,
        "years": list(year_stats.values()),
        "selfProc": selfproc_stats if selfproc_stats.get("n") else None,
        "regions": [{"k": k, "n": v["n"], "amt": int(round(v["amt"]))} for k, v in region_stats.items()],
        "types": [{"k": k, "n": v["n"], "amt": int(round(v["amt"]))} for k, v in type_stats.items()],
        "scopes": [{"k": k, "n": v["n"], "amt": int(round(v["amt"]))} for k, v in scope_stats.items()],
        "bytes": os.path.getsize(args.out),
    }
    os.makedirs(os.path.dirname(os.path.abspath(args.summary)), exist_ok=True)
    with open(args.summary, "w", encoding="utf-8") as fh:
        json.dump(summary, fh, ensure_ascii=False, indent=1)

    print("낙찰 %d건 / 업체 %d곳 / 단가 %d건 / 금액없음 %d / 지역없음 %d / 범위분류누락 %d"
          % (total_rows, len(comp_list), unit_count, no_amount, no_region, scope_unk_missing))
    if selfproc_stats.get("n"):
        print("자체 전자조달 %d건 반영 %s · 명의 대조 %d건"
              % (selfproc_stats["n"], selfproc_stats.get("bySource"), selfproc_stats.get("matchedBiz", 0)))
    print("기간 %s ~ %s · 총 %.1f억" % (start, end, sum(v["amt"] for v in region_stats.values()) / 1e8))
    print("out %s (%.2f MB)" % (args.out, summary["bytes"] / 1024 / 1024))
    print("regions " + ", ".join("%s %d" % (k, v["n"]) for k, v in region_stats.items()))
    print("scopes  " + ", ".join("%s %d(%.1f억)" % (SCOPE_LABEL[k], v["n"], v["amt"] / 1e8)
                                 for k, v in scope_stats.items()))
    print("types   " + ", ".join("%s %d" % (k, v["n"]) for k, v in type_stats.items()))


if __name__ == "__main__":
    main()
