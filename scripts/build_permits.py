#!/usr/bin/env python3
# -*- coding: utf-8 -*-
"""낙찰판 허가 배지용 경량 파일(data/permits.json) 빌더.

입력
  · 허가 룩업: 업체명 정규화 키 → {kinds, status, permit, org, tel, addr, src}
    (전국 폐기물처리업소 표준데이터 9,738곳 + 건설폐기물처리업 인허가 자료에서 만든 것)
  · 낙찰 데이터: data/national/bids.json (업체명 목록만 사용)

출력
  data/permits.json — 낙찰판에 실제로 나오는 업체명 키만 남긴 경량 파일(≈300KB)
    {"v":1,"meta":{...},"p":{"업체명정규화키":["업종","영업상태","허가일","관리기관","전화","허가시설주소","근거법","시도"]}}

업체명 정규화는 룩업을 만든 함수와 같아야 한다(바꾸면 매칭률이 떨어진다).
  주식회사/(주)/(유)/(합)/(사)/(자)/㈜/유한회사/합자회사/유한책임회사/사단법인 제거,
  괄호·공백·문장부호 제거, 소문자.

사용:  python3 scripts/build_permits.py [--all]
  --all 을 주면 룩업의 9,120개 키를 모두 넣는다(파일 1.6MB — 기본은 낙찰 업체만).
"""
import json, re, sys, argparse, datetime, pathlib

ROOT = pathlib.Path(__file__).resolve().parent.parent
LOOKUP = pathlib.Path("/workspace/artifacts/허가매칭/허가-룩업.json")
BIDS = ROOT / "data" / "national" / "bids.json"
OUT = ROOT / "data" / "permits.json"

SIDO = [("서울", "서울"), ("부산", "부산"), ("대구", "대구"), ("인천", "인천"),
        ("광주", "전남광주"), ("전남", "전남광주"), ("대전", "대전"), ("울산", "울산"),
        ("세종", "세종"), ("경기", "경기"), ("강원", "강원"),
        ("충북", "충북"), ("충청북", "충북"), ("충남", "충남"), ("충청남", "충남"),
        ("전북", "전북"), ("전라북", "전북"), ("경북", "경북"), ("경상북", "경북"),
        ("경남", "경남"), ("경상남", "경남"), ("제주", "제주")]


def norm_name(s):
    """룩업 키와 같은 정규화 (JS 쪽 normPermitName 과 동일해야 한다)."""
    s = (s or "").strip().replace("\u3000", " ")
    s = re.sub(r"\(주\)|\(유\)|\(합\)|\(사\)|\(자\)|주식회사|유한회사|합자회사|유한책임회사|사단법인|㈜|\uff08주\uff09", "", s)
    s = re.sub(r"[\(\)\[\]\{\}\s\.,\-\u00b7·&]", "", s)
    return s.lower()


def sido_of(addr):
    for p, k in SIDO:
        if addr.startswith(p):
            return k
    return ""


def join(vals, sep="|", limit=4):
    out = []
    for v in vals or []:
        v = (v or "").strip()
        if v and v not in out:
            out.append(v)
        if len(out) >= limit:
            break
    return sep.join(out)


def main():
    ap = argparse.ArgumentParser()
    ap.add_argument("--all", action="store_true", help="룩업 9,120키 전부 넣기")
    args = ap.parse_args()

    lookup = json.loads(LOOKUP.read_text(encoding="utf-8"))
    bids = json.loads(BIDS.read_text(encoding="utf-8"))
    companies = bids.get("companies") or []
    names = [c.get("n") or "" for c in companies]
    need = {norm_name(n) for n in names} & set(lookup)
    keys = sorted(lookup.keys()) if args.all else sorted(need)

    p = {}
    for k in keys:
        v = lookup[k]
        regs = []
        for a in v.get("addr") or []:
            s = sido_of(a)
            if s and s not in regs:
                regs.append(s)
        p[k] = [
            join(v.get("kinds")),
            join(v.get("status")),
            (v.get("permit") or [""])[0] if isinstance(v.get("permit"), list) else (v.get("permit") or ""),
            join(v.get("org")),
            join(v.get("tel")),
            (v.get("addr") or [""])[0] if v.get("addr") else "",
            join(v.get("src")),
            "|".join(regs),
        ]

    matched = sum(1 for n in names if norm_name(n) in p)
    out = {
        "v": 1,
        "meta": {
            "builtAt": datetime.datetime.now().astimezone().isoformat(timespec="seconds"),
            "src": "전국폐기물처리업소 표준데이터(공공데이터포털 15114147) · 건설폐기물처리업 인허가(지방행정 인허가 데이터)",
            "match": "업체명 정규화 일치(주식회사·(주)·㈜·유한회사 등 제거, 사업자번호 대조 없음)",
            "keys": len(p),
            "companies": len(companies),
            "matched": matched,
            "fields": ["kinds", "status", "permit", "org", "tel", "addr", "src", "regions"],
        },
        "p": p,
    }
    txt = json.dumps(out, ensure_ascii=False, separators=(",", ":"))
    OUT.write_text(txt, encoding="utf-8")
    size = len(txt.encode("utf-8"))
    print(f"keys={len(p)}  matched companies={matched}/{len(companies)}  size={size/1024:.0f}KB  -> {OUT}")


if __name__ == "__main__":
    main()
