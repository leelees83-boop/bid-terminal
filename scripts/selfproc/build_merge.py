#!/usr/bin/env python3
# -*- coding: utf-8 -*-
"""자체 전자조달 7개 기관 수집분 정제 → 기존 나라장터 자료와 대조 → 병합 준비물 만들기.

  python3 build_merge.py

기관 (7)
  OpenAPI 4 : 한국수자원공사 · LH · 방위사업청(D2B) · 한국가스공사
  화면수집 3 : 한국도로공사(EX) · 한국전력공사(KEPCO) · 국가철도공단(KR)

읽는 것
  raw/<기관>/*.jsonl              OpenAPI 원본
  ex/notices.jsonl results.jsonl details.jsonl
  kepco/notices.jsonl
  kr/notices.jsonl
  ../../deploy-bid-terminal/data/bid-index.json / customer-notices.json

쓰는 것 (merged-preview/)
  self-proc-awards.json    개찰·낙찰이 끝난 폐기물 건(정규화)
  self-proc-awards.csv     같은 내용 평면 CSV(엑셀용)
  self-proc-open.json      진행 중(미마감) 폐기물 공고
  bid-index-add.jsonl      bid-index.json 과 같은 필드명의 추가 행(참고·검증용)
  extra-bids.jsonl         build_analysis4.py 가 받는 병합분(투찰내역 없는 공고 행)
  detail-add.jsonl         투찰행(LH 개찰결과 업체별) — 분석판 확장 검토용
  agency-add.json          새 발주처 요약
  excluded.jsonl           제외한 건과 사유(업무구분·설비구매·점검정비·폐기물 아님)
  merge-report.json / merge-report.md

병합 기준 (2026-12-16 사용자 지시 반영)
  · '폐기물'이 공고명에 있으면 병합 대상(업무구분 용역).
  · '폐기물'이 없어도 폐기물 성격 물질어(오니·슬러지·소각·재활용·분뇨·정화조·수거·
    폐콘크리트·폐아스콘 + 폐유·폐수·폐합성수지·오염토·폐토사·쓰레기·부유물·침목·폐목재)와
    처리 동작(처리·운반·수집·수거·위탁·소각·매립·파쇄·선별·처분·자원화·재활용·감량)이
    함께 있는 용역은 병합 대상.
  · 설비·장비·기기 구매/제작/납품/설치/임차, 점검·정비·감리·설계·기본계획·시설관리 용역은 제외.
  · '청소'만 있는 용역(수도시설물·배수지·숙소 청소)은 폐기물 처리 용역이 아니라 제외한다
    (사용자가 든 키워드에 청소는 없다).  제외 내역은 excluded.jsonl 에 남긴다.

원칙
  · 라이브 파일(deploy-bid-terminal/data)은 읽기만 한다.
  · no(공고번호)에는 출처 접두어를 붙여 나라장터 번호와 섞이지 않게 한다.
"""
import json
import os
import re
import sys
import collections
from datetime import datetime, timezone, timedelta

HERE = os.path.dirname(os.path.abspath(__file__))
ROOT = os.path.abspath(os.path.join(HERE, "..", ".."))
RAW = os.path.join(HERE, "raw")
OUT = os.path.join(HERE, "merged-preview")
DATA = os.path.join(ROOT, "deploy-bid-terminal", "data")
G2B = os.path.join(ROOT, "artifacts", "g2b-openg")
sys.path.insert(0, G2B)

import build_analysis4 as b4  # industry / price_band (기존 분석판과 같은 분류)
import geo                     # 발주기관명 → 시·도·시군구·기관

KST = timezone(timedelta(hours=9))
NOW = datetime.now(KST)
os.makedirs(OUT, exist_ok=True)

# ── 폐기물 판정 ───────────────────────────────────────────────
ANCHOR = "폐기물"
MAT = ("오니", "슬러지", "분뇨", "정화조", "폐콘크리트", "폐아스콘", "폐유", "폐수", "폐합성수지",
       "오염토", "폐토사", "쓰레기", "부유물", "침목", "폐목재", "재활용", "소각")
HANDLE = ("처리", "운반", "수집", "수거", "위탁", "소각", "매립", "파쇄", "선별", "처분", "자원화",
          "재활용", "감량")
GOODS = ("구매", "제작", "납품", "설치", "임차", "기기", "장비", "구입", "교체")
CORE_HANDLE = ("처리", "운반", "수거", "위탁", "수집")
NOT_SERVICE = re.compile(r"(위탁)?관리\s*용역|운영\s*용역|유지관리|시설관리|점검|정비|감리|설계|기본계획|측정")


def waste_kind(nm, div):
    """(포함 여부, 근거) — 근거는 포함이면 '폐기물' / '폐기물 성격', 제외면 사유.

    점검·정비·감리·설계·기본계획은 '폐기물'이라는 말 뒤에 오는 서비스 내용만 본다 —
    '관망정비공사 폐콘크리트 처리용역'처럼 사업명에 정비가 들어간 건을 빼지 않기 위해서다.
    """
    nm = nm or ""
    if div and div != "용역":
        return False, div
    if ANCHOR in nm:
        tail = nm[nm.index(ANCHOR) + len(ANCHOR):]
        if NOT_SERVICE.search(tail):
            return False, "점검·정비·설계 등"
        if any(k in nm for k in GOODS) and not any(w in nm for w in CORE_HANDLE):
            return False, "설비·구매류"
        return True, ANCHOR
    pos = min([nm.find(k) for k in MAT if k in nm], default=-1)
    if pos < 0:
        return False, "폐기물 아님"
    if not any(k in nm for k in HANDLE):
        return False, "처리 동작 없음"
    if any(k in nm for k in GOODS):
        return False, "설비·구매류"
    if NOT_SERVICE.search(nm[pos:]):
        return False, "점검·정비·설계 등"
    return True, "폐기물 성격"


def num(v):
    if v is None:
        return None
    s = str(v).replace(",", "").strip()
    if not s:
        return None
    try:
        return float(s)
    except ValueError:
        return None


def dt(v):
    """날짜 문자열 → KST datetime. 형식이 정확히 맞을 때만 해석한다.
    (strptime은 뒷자리를 무시해 '20261118'을 1월 1일로 읽는 함정이 있어 패턴을 강제한다.)
    """
    s = (v or "").strip()
    if not s:
        return None
    pats = [(r"^\d{12}$", "%Y%m%d%H%M"), (r"^\d{8}$", "%Y%m%d"), (r"^\d{14}$", "%Y%m%d%H%M%S"),
            (r"^\d{4}/\d{2}/\d{2} \d{2}:\d{2}$", "%Y/%m/%d %H:%M"),
            (r"^\d{4}/\d{2}/\d{2}$", "%Y/%m/%d"),
            (r"^\d{4}-\d{2}-\d{2} \d{2}:\d{2}:\d{2}$", "%Y-%m-%d %H:%M:%S"),
            (r"^\d{4}-\d{2}-\d{2} \d{2}:\d{2}$", "%Y-%m-%d %H:%M"),
            (r"^\d{4}-\d{2}-\d{2}$", "%Y-%m-%d")]
    for pat, f in pats:
        if re.match(pat, s):
            try:
                return datetime.strptime(s, f).replace(tzinfo=KST)
            except ValueError:
                return None
    return None


REG_TOKENS = [("전남광주", ("광주전남", "전남광주", "광주", "전남")), ("서울", ("서울",)),
              ("부산", ("부산",)), ("울산", ("울산",)), ("대구", ("대구",)), ("인천", ("인천",)),
              ("대전", ("대전",)), ("세종", ("세종",)), ("경기", ("경기",)), ("강원", ("강원",)),
              ("충북", ("충북",)), ("충남", ("충남",)), ("전북", ("전북",)), ("경북", ("경북",)),
              ("경남", ("경남",)), ("제주", ("제주",))]


def region_of(text):
    """발주 부서·지역본부 이름에서 시·도 추정 — 첫번째로 나오는 지역 이름. 없으면 '전국'."""
    best = None
    for key, toks in REG_TOKENS:
        for t in toks:
            i = (text or "").find(t)
            if i >= 0 and (best is None or i < best[0]):
                best = (i, key)
    return best[1] if best else "전국"


def load(name):
    p = os.path.join(RAW, name)
    if not os.path.exists(p):
        print("[warn] 없음:", name)
        return []
    out = []
    with open(p, encoding="utf-8") as f:
        for line in f:
            line = line.strip()
            if line:
                out.append(json.loads(line))
    return out


def loadj(*path):
    p = os.path.join(HERE, *path)
    if not os.path.exists(p):
        print("[warn] 없음:", os.path.join(*path))
        return []
    out = []
    with open(p, encoding="utf-8") as f:
        for line in f:
            line = line.strip()
            if line:
                out.append(json.loads(line))
    return out


def load_nm(name):
    p = os.path.join(RAW, name)
    if not os.path.exists(p):
        print("[warn] 없음:", name)
        return []
    return json.load(open(p, encoding="utf-8"))


AGL = {"한국토지주택공사": "LH", "한국수자원공사": "수자원공사", "방위사업청": "방위사업청",
       "한국가스공사": "가스공사", "한국도로공사": "도로공사", "한국전력공사": "한전",
       "국가철도공단": "철도공단"}
SRC_PREFIX = {"KWATER": "KWATER", "LH": "LH", "D2B": "D2B", "KOGAS": "KOGAS",
              "EX": "EX", "KEPCO": "KEPCO", "KR": "KR"}


def rec(src, no, ordv, nm, org, dept, *, est=None, base=None, expect=None, amt=None,
        winner=None, rate=None, sajeong=None, open_dt=None, notice_dt=None, close_dt=None,
        status="", n_bid=None, url=None, kind="award", extra=None, reg=None, agl=None):
    par_reg, sgg = geo.parse(org or "")
    ag, agl0 = geo.agency(org or "", par_reg, sgg)
    r = {
        "src": src, "kind": kind, "no": no, "ord": ordv, "nm": nm, "org": org, "dept": dept or "",
        "ag": ag, "agl": agl or AGL.get(ag) or agl0, "reg": reg or par_reg, "sgg": sgg,
        "ind": b4.industry(nm or ""),
        "est": int(round(est)) if est else None, "base": int(round(base)) if base else None,
        "expect": int(round(expect)) if expect else None, "amt": int(round(amt)) if amt else None,
        "winner": winner or "", "rate": None if rate is None else round(rate, 3),
        "sajeong": None if sajeong is None else round(sajeong, 3),
        "open_dt": open_dt.isoformat(sep=" ", timespec="minutes") if open_dt else "",
        "notice_dt": notice_dt.isoformat(sep=" ", timespec="minutes") if notice_dt else "",
        "close_dt": close_dt.isoformat(sep=" ", timespec="minutes") if close_dt else "",
        "status": status, "n_bid": n_bid, "url": url or "",
    }
    if extra:
        r["extra"] = extra
    return r


def rd(v, scale=1.0):
    """화면 수치 → bid-index 값 (낙찰률·사정률은 % 단위, 소수 3자리)."""
    return None if v is None else round(v / scale, 3)


class Sink:
    """수집분을 한 곳에서 받아 제외·포함을 기록한다."""

    def __init__(self, stats):
        self.awards, self.opens, self.detail = [], [], []
        self.stats = stats
        self.excluded = open(os.path.join(OUT, "excluded.jsonl"), "w", encoding="utf-8")

    def drop(self, src, no, nm, why):
        """제외 집계. 폐기물과 무관한 공고까지 파일에 다 쓰면 6만 줄이 되므로,
        폐기물 이름·물질어가 들어간 건만 excluded.jsonl 에 사유와 함께 남긴다."""
        self.stats[src.lower()][why] += 1
        if ANCHOR in (nm or "") or any(k in (nm or "") for k in MAT):
            self.excluded.write(json.dumps({"src": src, "no": no, "nm": nm, "why": why},
                                           ensure_ascii=False) + "\n")

    def add(self, row, tag):
        kind = row["kind"]
        (self.opens if kind == "open" else self.awards).append(row)
        self.stats[row["src"].lower()]["포함 " + tag] += 1
        if kind == "award":
            self.stats[row["src"].lower()]["낙찰금액 있음"] += 1 if row["amt"] else 0
        if kind == "award" and not row["amt"]:
            self.stats[row["src"].lower()]["결과 미확정"] += 1
        if row["status"] == "유찰":
            self.stats[row["src"].lower()]["유찰"] += 1

    def close(self):
        self.excluded.close()


# ── 1. 수자원공사 ─────────────────────────────────────────────
def build_kwater(sink, stats):
    servc = load("kwater/servc.jsonl")
    rst = load("kwater/rst.jsonl")
    S = {}
    for it in servc:
        no = it.get("tndrPbanno")
        if no:
            S[no] = it
    R = {}
    for it in rst:
        no = it.get("tndrPbanno")
        if no:
            R[no] = it  # 같은 번호가 여러 번 오면 마지막(최신 상태)
    stats["kwater"]["서비스공고 원천"] = len(servc)
    stats["kwater"]["결과현황 원천"] = len(rst)
    stats["kwater"]["공고번호(중복제거)"] = len(S | R)
    for no in sorted(set(S) | set(R)):
        s = S.get(no, {})
        r = R.get(no, {})
        nm = (s.get("tndrPblancNm") or r.get("tndrPblancNm") or "").strip()
        div = s.get("cntrctDivNm") or r.get("cntrctDivNm") or ""
        ok, why = waste_kind(nm, div)
        if not ok:
            sink.drop("KWATER", no, nm, why)
            continue
        dept = s.get("cntrctDeptNm") or r.get("dept") or ""
        org = "한국수자원공사" + (" " + dept if dept else "")
        open_dt = dt(r.get("cardPrcsDt"))
        close = dt(s.get("tndrPblancEnddt"))
        stat = r.get("cntrctPrgstsNm") or s.get("tndrStat") or ""
        amt = num(r.get("scsbidAmt"))
        pln = num(s.get("tndrPlnprc"))
        won = (r.get("entrpsNm") or "").strip()
        kind = "award" if (amt or won) else ("open" if (close and close >= NOW) else "closed")
        row = rec("KWATER", no, "000", nm, org, dept, est=pln, amt=amt, winner=won,
                  open_dt=open_dt, notice_dt=dt(s.get("tndrPblancDe")), close_dt=close,
                  status=stat, n_bid=(num(s.get("tndrPrqudoCo")) or None), kind=kind,
                  reg=region_of(dept),
                  extra={"ctrmthd": s.get("ctrmthdCdNm") or r.get("ctrmthdNm"),
                         "has_result": bool(r), "has_notice": bool(s),
                         "amt_over_plan": round(amt / pln * 100, 3) if (amt and pln) else None,
                         "waste_tag": why})
        sink.add(row, why)


# ── 2. LH ───────────────────────────────────────────────────
def build_lh(sink, stats):
    pb = load("lh/pblanc.jsonl")
    op = load("lh/open.jsonl")
    stats["lh"]["입찰공고 원천"] = len(pb)
    stats["lh"]["개찰결과 원천행"] = len(op)
    by_bid = {}
    for it in pb:
        by_bid[it.get("bidNum")] = it  # 같은 번호면 마지막(정정) 우선
    rows = collections.defaultdict(list)
    for it in op:
        rows[it.get("bidNum")].append(it)
    stats["lh"]["개찰결과 공고수"] = len(rows)
    for bn, it in by_bid.items():
        nm = (it.get("bidnmKor") or "").strip()
        div = it.get("cstrtnJobGbNm") or ""
        ok, why = waste_kind(nm, div)
        if not ok:
            sink.drop("LH", bn, nm, why)
            continue
        if it.get("bidKind") == "취소공고":
            sink.drop("LH", bn, nm, "취소공고")
            continue
        rs = rows.get(bn, [])
        base = num(it.get("fdmtlAmt"))
        expect = next((num(x.get("expectPrc")) for x in rs if num(x.get("expectPrc"))), None)
        est = num(it.get("presmtPrc"))
        cand = [x for x in rs if (x.get("vndrSccfBidStatusNm") or "") == "미심사" and num(x.get("decTndrAmt"))]
        cand.sort(key=lambda x: num(x.get("decTndrAmt")))
        # 낙찰자: LH가 '낙찰'로 확정한 건에서만 1순위(미심사 중 최저가)를 잡는다.
        # 유찰·심사중·개찰 건에 최저가를 낙찰자로 넣으면 결과를 앞질러 단정하게 된다.
        w = cand[0] if (cand and it.get("bidProgrsStatus") == "낙찰") else None
        amt = num(w.get("decTndrAmt")) if w else None
        rate = num(w.get("invtgtRate")) if w else None
        saj = (expect / base * 100 - 100) if (expect and base) else None
        dept = it.get("zoneHqCd") or ""
        org = "한국토지주택공사" + (" " + dept if dept else "")
        open_dt = dt(it.get("openDtm"))
        close = dt(it.get("tndrdocAcptEndDtm"))
        stat = it.get("bidProgrsStatus") or ""
        if amt:
            kind = "award"
        elif rs:
            kind = "closed"          # 개찰은 했는데 낙찰자 없음(유찰·심사중)
        elif close and close >= NOW:
            kind = "open"
        else:
            kind = "closed"
        row = rec("LH", bn, it.get("bidDegree") or "00", nm, org, dept, est=est, base=base,
                  expect=expect, amt=amt, winner=(w.get("tndrVndrNm") or "") if w else "",
                  rate=rate, sajeong=saj, open_dt=open_dt, notice_dt=dt(it.get("tndrbidRegDt")),
                  close_dt=close, status=stat, n_bid=len({x.get("taxregno") for x in rs if x.get("taxregno")}),
                  kind=kind, reg=region_of(dept),
                  extra={"sunjung": it.get("sunjungNm"), "tndrCtrctMed": it.get("tndrCtrctMedCd"),
                         "req_lic": [it.get("req%dReqlic1Nm" % i) for i in range(1, 11) if it.get("req%dReqlic1Nm" % i)],
                         "zone": [it.get("zoneRstrct%d" % i) for i in range(1, 5) if it.get("zoneRstrct%d" % i)],
                         "has_result": bool(rs), "waste_tag": why})
        sink.add(row, why)
        # 투찰행(분석판 확장용 원자료)
        if rs:
            ps = []
            for x in sorted(rs, key=lambda y: num(y.get("decTndrAmt")) or 1e18):
                a = num(x.get("decTndrAmt"))
                t = num(x.get("invtgtRate"))
                ps.append({"n": (x.get("tndrVndrNm") or "").strip(), "b": x.get("taxregno") or "",
                           "a": int(round(a)) if a else None, "t": t, "f": x.get("vndrSccfBidStatusNm") or ""})
            sink.detail.append({"no": "LH-" + bn, "ord": it.get("bidDegree") or "00", "nm": nm,
                                "org": org, "base": int(round(base)) if base else None,
                                "pnpr": int(round(expect)) if expect else None,
                                "openg": open_dt.strftime("%Y-%m-%d") if open_dt else "",
                                "cnt": len(ps), "p": ps, "src": "LH"})


# ── 3. 방위사업청(D2B) ───────────────────────────────────────
def build_d2b(sink, stats):
    pb = load("d2b/pblanc.jsonl")
    rs = load("d2b/result.jsonl")
    seen = {}
    for it in rs:
        k = (it.get("pblancNo"), it.get("pblancOdr"), it.get("opengDate"), it.get("bidNm"), it.get("orntCode"))
        seen[k] = it
    rs = list(seen.values())
    stats["d2b"]["입찰공고 원천"] = len(pb)
    stats["d2b"]["입찰결과 원천행"] = len(load("d2b/result.jsonl"))
    stats["d2b"]["입찰결과 중복제거"] = len(rs)
    pbi = {(it.get("pblancNo"), it.get("pblancOdr")): it for it in pb}
    keys = set()
    for it in rs:
        nm = (it.get("bidNm") or "").strip()
        keys.add((it.get("pblancNo"), it.get("pblancOdr"), it.get("opengDate")))
        p = pbi.get((it.get("pblancNo"), it.get("pblancOdr")), {})
        if p and (p.get("opengDt") or "")[:8] != (it.get("opengDate") or ""):
            p = {}
        div = (p.get("busiDivs") or "")
        ok, why = waste_kind(nm, div)
        if not ok:
            sink.drop("D2B", it.get("pblancNo"), nm, why)
            continue
        org = "방위사업청 " + (it.get("ornt") or "")
        res = it.get("bidResult") or ""
        kind = "award" if res == "낙찰" else "closed"
        row = rec("D2B", it.get("pblancNo"), str(it.get("pblancOdr") or ""), nm, org, it.get("ornt"),
                  notice_dt=dt(p.get("pblancDate")), open_dt=dt(it.get("opengDt")),
                  status=res, kind=kind,
                  extra={"busiDivs": p.get("busiDivs"), "cntrctMth": it.get("cntrctMth"),
                         "sucbidrDecsnMth": it.get("sucbidrDecsnMth"), "pblancSe": it.get("pblancSe"),
                         "g2bPblancNo": p.get("g2bPblancNo"), "bsisExpt": p.get("bsicExpt"),
                         "bidMth": it.get("bidMth"), "waste_tag": why})
        sink.add(row, why)
    # 공고만 있고 결과행이 없는 건 — 개찰일이 지났으면 마감, 아직이면 진행 중
    for k, p in pbi.items():
        nm = (p.get("bidNm") or "").strip()
        ok, why = waste_kind(nm, (p.get("busiDivs") or ""))
        if not ok:
            continue                     # 결과행이 없으면 제외 기록은 결과 쪽에서 이미 남는다
        if (p.get("pblancNo"), p.get("pblancOdr"), (p.get("opengDt") or "")[:8]) in keys:
            continue
        od = dt(p.get("opengDt"))
        kind = "open" if (od and od >= NOW) else "closed"
        row = rec("D2B", p.get("pblancNo"), str(p.get("pblancOdr") or ""), nm,
                  "방위사업청 " + (p.get("ornt") or ""), p.get("ornt"),
                  notice_dt=dt(p.get("pblancDate")), open_dt=od,
                  status=p.get("pblancSe") or "", kind=kind,
                  extra={"busiDivs": p.get("busiDivs"), "cntrctMth": p.get("cntrctMth"),
                         "g2bPblancNo": p.get("g2bPblancNo"), "bsisExpt": p.get("bsicExpt"),
                         "pblancNoRaw": p.get("pblancNo"), "waste_tag": why})
        sink.add(row, why)


# ── 4. 한국가스공사 ──────────────────────────────────────────
def build_kogas(sink, stats):
    rows = load("kogas/bid.jsonl")
    stats["kogas"]["원천"] = len(rows)
    for it in rows:
        nm = (it.get("NOTICE_NAME") or "").strip()
        ok, why = waste_kind(nm, it.get("WORK_TYPE_NAME") or "")
        if not ok:
            sink.drop("KOGAS", it.get("NOTICE_CODE"), nm, why)
            continue
        won = (it.get("SUCCESS_CORP_NAME") or "").strip()
        amt = num(it.get("SUCCESS_AMT"))
        rate = num(it.get("SUCCESS_RATE"))
        close = dt(it.get("END_DT"))
        kind = "award" if won else ("open" if (close and close >= NOW) else "closed")
        row = rec("KOGAS", it.get("NOTICE_CODE"), "", nm, "한국가스공사", "",
                  amt=amt, winner=won, rate=(rate * 100 if rate and rate <= 1 else rate),
                  notice_dt=dt(it.get("NOTICE_DT")), open_dt=dt(it.get("OPEN_DT")),
                  close_dt=close, status=("낙찰" if won else (it.get("CANCEL_YN") or "")), kind=kind,
                  extra={"work_type": it.get("WORK_TYPE_NAME"), "cont_method": it.get("CONT_METHOD_NAME"),
                         "bid_type": it.get("BID_TYPE_NAME"), "success_dt": it.get("SUCCESS_DT"),
                         "waste_tag": why})
        sink.add(row, why)


# ── 5. 한국도로공사 (EX, 화면수집) ───────────────────────────
# area 코드 → 시·도 (지사 이름으로 확인한 추정: 03 강원 · 04 충남 · 05 전남 · 06 경북 ·
# 07 경남 · 08 전북 · 0A 충북 · 02·0B 수도권, 01 은 본사(전국))
EX_AREA = {"01": "전국", "02": "경기", "03": "강원", "04": "충남", "05": "전남",
           "06": "경북", "07": "경남", "08": "전북", "0A": "충북", "0B": "경기"}


def build_ex(sink, stats):
    noti = loadj("ex", "notices.jsonl")
    res = loadj("ex", "results.jsonl")
    det = loadj("ex", "details.jsonl")
    stats["ex"]["공고 원천"] = len(noti)
    stats["ex"]["결과 원천"] = len(res)
    stats["ex"]["결과상세"] = len(det)
    R = {}
    for it in res:
        R[(it.get("noti_no"), it.get("bid_rev"))] = it
    D = {}
    for it in det:
        D[(it.get("noti_no"), it.get("bid_no"))] = it
    seen = set()
    for it in noti:
        nm = (it.get("noti_nm") or "").strip()
        div = "용역" if it.get("noti_cls") == "SV" else it.get("noti_cls")
        ok, why = waste_kind(nm, div)
        k = (it.get("noti_no"), it.get("bid_rev"))
        if not ok:
            if k not in seen:
                seen.add(k)
                sink.drop("EX", it.get("noti_no"), nm, why)
            continue
        if k in seen:
            continue
        seen.add(k)
        d = D.get((it.get("noti_no"), it.get("bid_no"))) or {}
        r = R.get(k) or {}
        vendors = d.get("vendors") or []
        win = next((v for v in vendors if v.get("rem") == "낙찰"), None)
        soon = next((v for v in vendors if v.get("rem") in ("낙찰예정", "적격심사대상")), None)
        amt = num((d.get("amt") or {}).get("bidAmt")) or (num(win.get("dec_amt")) if win else None)
        base = num(d.get("dsgng_amt")) or num(it.get("dsgng_amt"))
        expect = num((d.get("estm") or {}).get("last_estct_amt"))
        winner = (win or soon or {}).get("vd_nm") or ""
        if win:
            status = "낙찰"
        elif soon:
            status = soon.get("rem") or ""
        elif vendors:
            status = "개찰(낙찰자 미표기)"
        else:
            status = ""
        close = dt(it.get("bid_end_dt"))
        opn = dt(it.get("open_dt")) or dt(r.get("open_dt"))
        kind = "award" if amt else ("open" if (close and close >= NOW) else "closed")
        row = rec("EX", it.get("noti_no"), "%03d" % max(0, int(it.get("bid_rev") or 1) - 1), nm,
                  "한국도로공사", "", est=None, base=base, expect=expect, amt=amt, winner=winner,
                  rate=(amt / base * 100) if (amt and base) else None,
                  sajeong=(expect / base * 100 - 100) if (expect and base) else None,
                  open_dt=opn, notice_dt=dt(it.get("noti_date")), close_dt=close,
                  status=status, n_bid=len({v.get("vd_cd") for v in vendors if v.get("vd_cd")}) or None,
                  kind=kind, reg=EX_AREA.get(it.get("area"), "전국"),
                  extra={"noti_cls": it.get("noti_cls"), "prog_sts": it.get("prog_sts"),
                         "area": it.get("area"), "has_result": bool(r), "has_detail": bool(d),
                         "bid_shpr": it.get("bid_shpr1"), "waste_tag": why,
                         "detail_url": "https://ebid.ex.co.kr"})
        sink.add(row, why)
        if vendors:
            ps = []
            for v in sorted(vendors, key=lambda y: num(y.get("dec_amt")) or 1e18):
                a = num(v.get("dec_amt"))
                ps.append({"n": (v.get("vd_nm") or "").strip(), "b": v.get("vd_cd") or "",
                           "a": int(round(a)) if a else None,
                           "t": round(a / expect * 100, 3) if (a and expect) else None,
                           "f": v.get("rem") or ""})
            sink.detail.append({"no": "EX-" + (it.get("noti_no") or ""), "ord": "%03d" % max(0, int(it.get("bid_rev") or 1) - 1),
                                "nm": nm, "org": "한국도로공사", "base": int(round(base)) if base else None,
                                "pnpr": int(round(expect)) if expect else None,
                                "openg": opn.strftime("%Y-%m-%d") if opn else "",
                                "cnt": len(ps), "p": ps, "src": "EX"})


# ── 6. 한국전력공사 (KEPCO, 화면수집) ────────────────────────
def build_kepco(sink, stats):
    rows = loadj("kepco", "notices.jsonl")
    stats["kepco"]["원천"] = len(rows)
    for it in rows:
        nm = (it.get("name") or "").strip()
        ok, why = waste_kind(nm, "")          # 한전 통합공고 화면에는 업무구분 열이 없다
        if not ok:
            sink.drop("KEPCO", it.get("announce_no"), nm, why)
            continue
        dept = it.get("dept") or ""
        close = dt(it.get("bid_close"))
        stat = it.get("status_kr") or ""
        est = num(it.get("presumed_price"))
        if close and close > NOW and stat != "취소":
            kind = "open"
        elif stat == "낙찰":
            kind = "award"
        else:
            kind = "closed"
        row = rec("KEPCO", it.get("announce_no"), "000", nm, "한국전력공사" + (" " + dept if dept else ""), dept,
                  est=est, close_dt=close, notice_dt=dt(it.get("announce_date")),
                  status=stat, kind=kind,
                  reg=(it.get("area") or "").split(",")[0] or region_of(dept),
                  extra={"area": it.get("area"), "status_raw": it.get("status"),
                         "collected_from": it.get("collected_from"), "waste_tag": why,
                         "note": "한전 통합공고 화면에는 낙찰자·낙찰금액이 없다(추정가격만)"})
        sink.add(row, why)


# ── 7. 국가철도공단 (KR, 화면수집) ───────────────────────────
def build_kr(sink, stats):
    rows = loadj("kr", "notices.jsonl")
    stats["kr"]["원천"] = len(rows)
    for it in rows:
        nm = (it.get("title") or "").strip()
        ok, why = waste_kind(nm, it.get("gubun") or "")
        if not ok:
            sink.drop("KR", it.get("notice_no"), nm, why)
            continue
        no = it.get("notice_no") or ""
        parts = no.split("-")
        ordv = parts[-1] if len(parts) >= 4 else "000"
        dept = it.get("dept") or ""
        close = dt(it.get("deadline"))
        base = num(it.get("design_amount"))
        lower = re.sub(r"[^0-9.]", "", it.get("lower_rate") or "") or None
        stat = it.get("status") or ""
        kind = "award" if stat == "낙찰" else (
            "open" if (it.get("is_open") or (close and close >= NOW)) else "closed")
        row = rec("KR", no, ordv, nm, "국가철도공단" + (" " + dept if dept else ""), dept,
                  base=base, est=None, notice_dt=dt(it.get("announced")), open_dt=dt(it.get("open_datetime")),
                  close_dt=close, status=stat, kind=kind, url=it.get("detail_url"),
                  extra={"lower_rate": float(lower) if lower else None,
                         "eval_method": it.get("eval_method"), "bid_method": it.get("bid_method"),
                         "keywords": it.get("keywords"), "waste_tag": why,
                         "note": "철도공단 공고 화면에는 낙찰자·낙찰금액이 없다(처리상태만)"})
        sink.add(row, why)


# ── 8. 기존 자료와 대조 ──────────────────────────────────────
def norm_name(s):
    s = re.sub(r"^\s*(\(|\[)?\s*(긴급|재공고|정정|2차|3차)\s*(\)|\])?\s*", "", s or "")
    s = re.sub(r"[\s\-_·.,/()\[\]{}'\"“”‘’]", "", s)
    return s.lower()


def build_existing_index():
    p = os.path.join(DATA, "bid-index.json")
    d = json.load(open(p, encoding="utf-8"))
    # 자체 전자조달 접두어가 붙은 행은 비교 대상에서 뺀다 — 앞선 실행에서 이미 병합된 상태로
    # 다시 돌릴 때 자기 자신을 중복으로 잡지 않게 한다.
    pre = tuple(s + "-" for s in SRC_PREFIX.values())
    base = [x for x in d["bids"] if not (x.get("no") or "").startswith(pre)]
    by_no = {(x["no"], x.get("o") or "000") for x in base}
    by_name = collections.defaultdict(set)
    for x in base:
        by_name[norm_name(x.get("n"))].add(x.get("ag") or "")
    notices = json.load(open(os.path.join(DATA, "customer-notices.json"), encoding="utf-8"))
    open_no = {x.get("no") for x in notices.get("open", [])}
    return by_no, by_name, open_no, d


def main():
    stats = collections.defaultdict(lambda: collections.defaultdict(int))
    sink = Sink(stats)
    build_kwater(sink, stats)
    build_lh(sink, stats)
    build_d2b(sink, stats)
    build_kogas(sink, stats)
    build_ex(sink, stats)
    build_kepco(sink, stats)
    build_kr(sink, stats)
    sink.close()
    awards, opens, detail_rows = sink.awards, sink.opens, sink.detail

    by_no, by_name, open_no, idx = build_existing_index()
    dup = []
    for r in awards + opens:
        hit = None
        g2b = (r.get("extra") or {}).get("g2bPblancNo")
        if g2b and (g2b, "000") in by_no:
            hit = "공고번호"
        elif (r["src"] + "-" + (r["no"] or ""), r["ord"] or "000") in by_no:
            hit = "공고번호"
        else:
            cand = by_name.get(norm_name(r["nm"]))
            if cand and r["ag"] in cand:
                hit = "공고명+기관"
        r["dup"] = hit
        if hit:
            dup.append(r)

    def key(r):
        return (r["open_dt"] or r["close_dt"] or r["notice_dt"] or "", r["no"] or "")
    awards.sort(key=key, reverse=True)
    opens.sort(key=key, reverse=True)

    def summary(rows):
        return {
            "건수": len(rows),
            "기관별": dict(collections.Counter(r["src"] for r in rows)),
            "연도별": dict(sorted(collections.Counter((r["open_dt"] or r["notice_dt"] or "?")[:4] for r in rows).items())),
            "낙찰금액 있음": sum(1 for r in rows if r["amt"]),
            "낙찰자 있음": sum(1 for r in rows if r["winner"]),
            "낙찰률 있음": sum(1 for r in rows if r["rate"] is not None),
            "유찰": sum(1 for r in rows if r["status"] == "유찰"),
            "사정률 있음": sum(1 for r in rows if r["sajeong"] is not None),
            "추정/기초금액 있음": sum(1 for r in rows if r["est"] or r["base"]),
            "중복(기존 자료에 있음)": sum(1 for r in rows if r.get("dup")),
            "금액합계": sum(r["amt"] or 0 for r in rows),
        }

    a_sum, o_sum = summary(awards), summary(opens)
    add_path = os.path.join(OUT, "bid-index-add.jsonl")
    n_add = 0
    extra_path = os.path.join(OUT, "extra-bids.jsonl")
    n_extra = 0
    with open(add_path, "w", encoding="utf-8") as f, open(extra_path, "w", encoding="utf-8") as fx:
        # 개찰·마감이 끝난 건만 색인에 넣는다 — 진행 중 공고는 self-proc-open.json 으로
        # customer-notices/open-notices 의 open 목록에 들어간다(공고함).
        for r in sorted(awards, key=key, reverse=True):
            if r.get("dup"):
                continue
            est = r["est"] or (int(round(r["base"] / 1.1 / 1000) * 1000) if r["base"] else 0)
            if est and est < 1000:
                est = 0          # 단가계약처럼 금액이 1원으로만 잡힌 건은 금액 미상으로 본다
            base = r["base"] or (int(round(est * 1.1 / 1000) * 1000) if est else None)
            band = b4.price_band(est)
            key_no = r["no"] or ""
            if r["src"] == "D2B":
                # 방위사업청 자체 공고번호는 부서별 일련번호를 해마다 다시 쓴다 → 연도를 붙여 유일하게
                key_no = ((r["open_dt"] or r["notice_dt"])[:4] or "0000") + "-" + key_no
            no = r["src"] + "-" + key_no
            r["bidno"] = no
            ord3 = ("%03d" % int(r["ord"])) if str(r["ord"] or "").isdigit() else "000"
            row = {"no": no, "o": ord3, "n": r["nm"], "g": r["org"],
                   "ag": r["ag"], "agl": r["agl"], "i": r["ind"], "rg": r["reg"], "sg": r["sgg"] or "",
                   "bd": band, "b": base, "d": (r["open_dt"] or r["notice_dt"] or r["close_dt"] or "")[:10],
                   "r": None, "l": r["rate"], "s": r["sajeong"],
                   "c": int(r["n_bid"]) if r["n_bid"] is not None else None, "wd": None,
                   "u": 1 if r["status"] == "유찰" else 0, "src": r["src"]}
            f.write(json.dumps(row, ensure_ascii=False) + "\n")
            n_add += 1
            # build_analysis4.py 가 받는 행(투찰내역 없음) — 연도·발주처·가격대 집계에 들어간다
            ag_r = 3
            if not (r["open_dt"] or r["notice_dt"] or r["close_dt"]):
                continue                      # 개찰·공고·마감 날짜가 모두 없으면 월 샤드에 넣을 수 없다
            extra = {"no": no, "ord": ord3, "nm": r["nm"], "org": r["org"],
                     "ag": r["ag"], "agl": r["agl"], "reg": r["reg"], "sgg": r["sgg"] or "",
                     "ind": r["ind"], "base": base or 0, "est": est, "band": band,
                     "openg": (r["open_dt"] or r["notice_dt"] or r["close_dt"] or "")[:10],
                     "cnt": int(r["n_bid"]) if r["n_bid"] is not None else 0,
                     "lwr": (r.get("extra") or {}).get("lower_rate"),
                     "r": ag_r, "s": r["sajeong"], "p": [], "ci": [], "np": 0, "wd": "2",
                     "u": 1 if r["status"] == "유찰" else 0,
                     "src": r["src"], "klass": r["kind"]}
            fx.write(json.dumps(extra, ensure_ascii=False) + "\n")
            n_extra += 1
    with open(os.path.join(OUT, "detail-add.jsonl"), "w", encoding="utf-8") as f:
        for d in detail_rows:
            f.write(json.dumps(d, ensure_ascii=False) + "\n")
    # build_analysis4.py 가 기본 경로에서 집어 가는 사본(같은 내용)
    import shutil
    shutil.copyfile(extra_path, os.path.join(G2B, "extra_bids.jsonl"))

    # 사람이 바로 열어 볼 수 있는 평면 CSV(엑셀 호환)
    import csv
    with open(os.path.join(OUT, "self-proc-awards.csv"), "w", encoding="utf-8-sig", newline="") as f:
        w = csv.writer(f)
        w.writerow(["출처", "공고번호", "차수", "공고명", "발주기관", "기관", "지역", "업종",
                    "추정/기초금액", "예정가격", "낙찰금액", "낙찰자", "낙찰률", "사정률", "참여업체수", "상태", "개찰일", "공고일"])
        for r in awards:
            w.writerow([r["src"], r["no"], r["ord"], r["nm"], r["org"], r["ag"], r["reg"], r["ind"],
                        r["base"] or r["est"] or "", r["expect"] or "", r["amt"] or "", r["winner"],
                        r["rate"] if r["rate"] is not None else "", r["sajeong"] if r["sajeong"] is not None else "",
                        r["n_bid"] if r["n_bid"] is not None else "", r["status"], r["open_dt"][:10], r["notice_dt"][:10]])

    # 발주처 요약
    agencies = collections.OrderedDict()
    for r in awards + opens:
        a = agencies.setdefault(r["ag"] or "(미상)", {"건수": 0, "낙찰금액": 0, "기관": collections.Counter()})
        a["건수"] += 1
        a["낙찰금액"] += r["amt"] or 0
        a["기관"][r["src"]] += 1
    for k, v in agencies.items():
        v["기관"] = dict(v["기관"])
    json.dump(agencies, open(os.path.join(OUT, "agency-add.json"), "w", encoding="utf-8"),
              ensure_ascii=False, indent=1)

    meta = {"v": 2, "builtAt": NOW.isoformat(timespec="seconds"),
            "range": "2023-01-01~2026-12-16",
            "filter": "업무구분 용역 + (공고명에 '폐기물' 또는 폐기물 성격 물질어 + 처리 동작)",
            "source": "수자원공사 15101635 · LH 15159012/15159014 · 방위사업청 15158416/15158417 · 한국가스공사 15157366 "
                      "· 한국도로공사 ebid.ex.co.kr · 한국전력공사 srm.kepco.net · 국가철도공단 ebid.kr.or.kr"}
    json.dump({"meta": dict(meta, summary=a_sum), "rows": awards},
              open(os.path.join(OUT, "self-proc-awards.json"), "w", encoding="utf-8"),
              ensure_ascii=False, separators=(",", ":"))
    json.dump({"meta": dict(meta, summary=o_sum), "rows": opens},
              open(os.path.join(OUT, "self-proc-open.json"), "w", encoding="utf-8"),
              ensure_ascii=False, separators=(",", ":"))

    report = {
        "meta": meta,
        "stats": {k: dict(v) for k, v in stats.items()},
        "awards": a_sum, "open": o_sum,
        "dup_rows": [{"src": r["src"], "no": r["no"], "ord": r["ord"], "nm": r["nm"], "dup": r["dup"]} for r in dup],
        "bid_index_add_rows": n_add,
        "extra_bids_rows": n_extra,
        "detail_rows": len(detail_rows),
        "agencies": agencies,
    }
    json.dump(report, open(os.path.join(OUT, "merge-report.json"), "w", encoding="utf-8"),
              ensure_ascii=False, indent=1)

    L = []
    L.append("# 자체 전자조달 7개 기관 폐기물 건 — 수집·병합 준비 보고")
    L.append("")
    L.append("- 기간: 2023-01-01 ~ 2026-12-16 · 기준: 업무구분 용역 + (공고명 '폐기물' 또는 폐기물 성격 물질어+처리 동작)")
    L.append("- 원천: 수자원공사·LH·방위사업청·가스공사 OpenAPI / 도로공사·한전·철도공단 화면수집")
    L.append("- 라이브 파일(deploy-bid-terminal/data)은 읽기만 함")
    L.append("")
    L.append("## 1. 기관별 결과")
    L.append("")
    L.append("| 기관 | 원천 | 포함(개찰·마감) | 진행 중 | 낙찰금액 확인 | 유찰 | 결과 미확정 |")
    L.append("|---|---|---|---|---|---|---|")
    for src, label in (("KWATER", "한국수자원공사"), ("LH", "LH"), ("D2B", "방위사업청"),
                       ("KOGAS", "한국가스공사"), ("EX", "한국도로공사"), ("KEPCO", "한국전력공사"),
                       ("KR", "국가철도공단")):
        rows = [r for r in awards if r["src"] == src]
        n_win = sum(1 for r in rows if r["amt"])
        n_fail = sum(1 for r in rows if r["status"] == "유찰")
        n_o = sum(1 for r in opens if r["src"] == src)
        s = dict(stats[src.lower()])
        raw_n = s.get("입찰공고 원천") or s.get("원천") or s.get("공고 원천") or s.get("서비스공고 원천") or 0
        L.append("| %s | %s | %d | %d | %d | %d | %d |" % (
            label, format(raw_n, ","), len(rows), n_o, n_win, n_fail, len(rows) - n_win - n_fail))
    L.append("")
    L.append("## 2. 병합 양")
    L.append("")
    L.append("- 개찰·마감 폐기물 건: **%d건** (낙찰금액 확인 %d · 유찰 %d · 결과 미확정 %d) · 기존 자료와 중복 %d건" % (
        a_sum["건수"], a_sum["낙찰금액 있음"], a_sum["유찰"],
        a_sum["건수"] - a_sum["낙찰금액 있음"] - a_sum["유찰"], a_sum["중복(기존 자료에 있음)"]))
    L.append("- 진행 중(미마감): **%d건**" % o_sum["건수"])
    L.append("- 낙찰금액 합계: %s원" % format(int(a_sum["금액합계"]), ","))
    L.append("- bid-index 추가 행: %d (bid-index-add.jsonl) · 분석판 병합 행: %d (extra-bids.jsonl)" % (n_add, n_extra))
    L.append("- 투찰행(분석판 확장용): %d건 (detail-add.jsonl)" % len(detail_rows))
    L.append("")
    L.append("### 제외")
    for src in ("KWATER", "LH", "D2B", "KOGAS", "EX", "KEPCO", "KR"):
        s = dict(stats[src.lower()])
        drops = {k: v for k, v in s.items() if not k.startswith("포함") and
                 k not in ("원천", "입찰공고 원천", "결과현황 원천", "서비스공고 원천", "공고번호(중복제거)",
                           "개찰결과 원천행", "개찰결과 공고수", "입찰결과 원천행", "입찰결과 중복제거",
                           "결과 원천", "결과상세", "낙찰금액 있음", "결과 미확정", "유찰")}
        if drops:
            L.append("- %s: %s" % (src, " · ".join("%s %d" % (k, v) for k, v in sorted(drops.items(), key=lambda x: -x[1]))))
    L.append("")
    L.append("## 3. 데이터 품질")
    for src in ("LH", "KWATER", "D2B", "KOGAS", "EX", "KEPCO", "KR"):
        rows = [r for r in awards if r["src"] == src]
        L.append("- %s: 낙찰자 %d/%d · 낙찰금액 %d/%d · 낙찰률 %d/%d · 사정률 %d/%d · 기초·추정가격 %d/%d" % (
            src, sum(1 for r in rows if r["winner"]), len(rows), sum(1 for r in rows if r["amt"]), len(rows),
            sum(1 for r in rows if r["rate"] is not None), len(rows),
            sum(1 for r in rows if r["sajeong"] is not None), len(rows),
            sum(1 for r in rows if r["base"] or r["est"]), len(rows)))
    L.append("")
    L.append("## 4. 중복 대조")
    L.append("- 기준: bid-index.json(공고번호 61,601건) · customer-notices.json")
    L.append("- 판정: 공고번호(차수 포함) → 공고명+발주기관")
    L.append("- 결과: 중복 %d건" % len(dup))
    for d in dup[:10]:
        L.append("  - %s %s %s (%s)" % (d["src"], d["no"], d["nm"], d["dup"]))
    L.append("")
    L.append("## 5. 한계")
    L.append("- 방위사업청: 입찰결과 API에 낙찰자·낙찰금액이 없다.")
    L.append("- 한국수자원공사: 예정가격·투찰업체 내역이 없다(낙찰금액만).")
    L.append("- 한국전력공사: 통합공고 화면에 낙찰자·낙찰금액이 없어 추정가격과 상태만 담았다(2024~2026년 잔여 473건 미수집).")
    L.append("- 국가철도공단: 공고 화면에 낙찰자·낙찰금액이 없다(처리상태만). 개찰결과 214건은 비로그인 열람 가능하나 이번 수집분에는 넣지 않았다.")
    L.append("- 한국도로공사: 결과상세 605건 중 낙찰 표기 396건만 금액이 있고, 나머지는 낙찰자 미표기다.")
    L.append("- 발주 지역: 도로공사는 area 코드로 추정(01 본사=전국, 02·0B 수도권=경기, 03 강원, 04 충남, 05 전남, 06 경북, 07 경남, 08 전북, 0A 충북).")
    L.append("- '청소'만 있는 용역(수도시설물·배수지 청소 등)은 폐기물 처리 용역이 아니라 제외했다(excluded.jsonl 참고).")
    L.append("")
    L.append("## 6. 발주처")
    for k, v in agencies.items():
        L.append("- %s: %d건 · %s" % (k, v["건수"], format(int(v["낙찰금액"]), ",") + "원"))
    L.append("")
    open(os.path.join(OUT, "merge-report.md"), "w", encoding="utf-8").write("\n".join(L) + "\n")

    print(json.dumps({"awards": a_sum, "open": o_sum, "add": n_add, "extra": n_extra, "detail": len(detail_rows)},
                     ensure_ascii=False, indent=1))
    print("stats", json.dumps({k: dict(v) for k, v in stats.items()}, ensure_ascii=False))


if __name__ == "__main__":
    main()
