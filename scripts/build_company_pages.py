#!/usr/bin/env python3
# -*- coding: utf-8 -*-
"""업체별 정적 페이지(중간처리 허가 업체) 생성기.

입력
  data/permits.json            업체명 정규화 키 → [업종, 영업상태, 허가일, 관리기관, 전화, 주소, 근거법, 시도]
  data/national/bids.json      낙찰판 데이터(업체·낙찰 배열)
  artifacts/bid-api/낙찰-전국-폐기물-용역-2026-병합.csv
                               업체 소재지(시·군) 표시용 — 낙찰업체명+사업자번호별 최빈 주소

출력
  company/{사업자번호}/index.html   업체별 페이지
  company/index.html                지역별 허브(전체 링크)
  data/company-pages.json           사업자번호 → 페이지 경로 (낙찰판 업체명 링크용)
  sitemap.xml, robots.txt

원칙
  · 대표자 이름·전화번호는 넣지 않는다. 주소는 시·도 + 시·군·구까지만.
  · 허가 정보는 업체명 기준 공개 인허가 자료(사업자번호 대조 없음) — 페이지에 그대로 밝힌다.
  · 허가시설이 낙찰 소재지와 다른 시·도면 '타지역' 표시와 주의 문구를 붙인다.

사용: python3 scripts/build_company_pages.py
"""
import collections
import csv
import datetime
import html
import json
import math
import pathlib
import re

ROOT = pathlib.Path(__file__).resolve().parent.parent
PERMITS = ROOT / "data" / "permits.json"
BIDS = ROOT / "data" / "national" / "bids.json"
ADDR_CSV = pathlib.Path("/workspace/artifacts/bid-api/낙찰-전국-폐기물-용역-2026-병합.csv")
OUT_DIR = ROOT / "company"
MAP_OUT = ROOT / "data" / "company-pages.json"
SITEMAP = ROOT / "sitemap.xml"
ROBOTS = ROOT / "robots.txt"

BASE = "https://leelees83-boop.github.io/bid-terminal/"
SHORT_REGION = {
    "서울": "서울", "부산": "부산", "대구": "대구", "인천": "인천",
    "광주": "전남광주", "전남": "전남광주", "대전": "대전", "울산": "울산",
    "세종": "세종", "경기": "경기", "강원": "강원", "충북": "충북",
    "충남": "충남", "전북": "전북", "경북": "경북", "경남": "경남", "제주": "제주",
}
REGION_ORDER = ["서울", "부산", "대구", "인천", "광주", "대전", "울산", "세종",
                "경기", "강원", "충북", "충남", "전북", "경북", "경남", "제주",
                "전남광주"]
REGION_SLUG = {
    "서울": "seoul", "부산": "busan", "대구": "daegu", "인천": "incheon",
    "대전": "daejeon", "울산": "ulsan", "세종": "sejong", "경기": "gyeonggi",
    "강원": "gangwon", "충북": "chungbuk", "충남": "chungnam", "전북": "jeonbuk",
    "경북": "gyeongbuk", "경남": "gyeongnam", "제주": "jeju", "전남광주": "jeonnam-gwangju",
    "기타": "etc",
}
MAX_TABLE = 30
RATE_MIN, RATE_MAX = 70.0, 130.0


# ─────────────────────────── 이름·주소 정규화 ───────────────────────────
def norm_name(s):
    s = (s or "").strip().replace("\u3000", " ")
    s = re.sub(r"\(주\)|\(유\)|\(합\)|\(사\)|\(자\)|주식회사|유한회사|합자회사|유한책임회사|사단법인|㈜|\uff08주\uff09", "", s)
    s = re.sub(r"[\(\)\[\]\{\}\s\.,\-\u00b7·&]", "", s)
    return s.lower()


def split_addr(a):
    """주소 → (시·도, 시·군·구). 없으면 ('','')."""
    a = re.sub(r"\s+", " ", (a or "")).strip()
    if not a:
        return "", ""
    m = re.match(r"^(\S+?(?:특별시|광역시|특별자치시|특별자치도|도))\s*(.*)$", a)
    if not m:
        return "", ""
    sido, rest = m.group(1), m.group(2)
    m2 = re.match(r"^(\S+?(?:시|군|구))(\s|$)", rest)
    return sido, (m2.group(1) if m2 else "")


def write_page(path, text):
    """같은 내용이면 다시 쓰지 않는다(내용이 그대로면 sitemap lastmod 도 그대로 두려고).
    바뀌었으면 True."""
    path = pathlib.Path(path)
    if path.exists():
        try:
            if path.read_text(encoding="utf-8") == text:
                return False
        except OSError:
            pass
    path.write_text(text, encoding="utf-8")
    return True


def old_lastmods():
    """기존 sitemap.xml 의 URL → lastmod. 수정하지 않은 페이지의 날짜를 그대로 쓰려고."""
    out = {}
    if SITEMAP.exists():
        for loc, lm in re.findall(r"<loc>([^<]+)</loc><lastmod>([^<]+)</lastmod>",
                                  SITEMAP.read_text(encoding="utf-8")):
            out[html.unescape(loc)] = lm
    return out


def short_region(sido):
    for k in ("서울", "부산", "대구", "인천", "광주", "전남", "대전", "울산", "세종",
              "경기", "강원", "충북", "충남", "전북", "경북", "경남", "제주"):
        if sido.startswith(k):
            return SHORT_REGION[k]
    return ""


def esc(s):
    return html.escape(str(s if s is not None else ""), quote=True)


# ─────────────────────────── 숫자·날짜 ───────────────────────────
def won(v):
    v = int(round(v or 0))
    if v >= 100000000:
        eok = v / 100000000
        return (f"{eok:.1f}억" if eok < 100 else f"{eok:.0f}억")
    if v >= 10000:
        return f"{v / 10000:,.0f}만"
    return f"{v:,}"


def won_full(v):
    return f"{int(round(v or 0)):,}"


def fmt_big(amount):
    """큰 숫자 판에 쓰는 금액 표기 — (숫자, 단위)."""
    amount = int(round(amount or 0))
    if amount >= 100000000:
        return f"{amount / 100000000:.1f}", "억"
    if amount >= 10000:
        return f"{amount / 10000:,.0f}", "만"
    return f"{amount:,.0f}", "원"


def fmt_date(d):
    return (d or "")[:10]


# ─────────────────────────── 데이터 적재 ───────────────────────────
def load():
    permits = json.loads(PERMITS.read_text(encoding="utf-8"))["p"]
    bids = json.loads(BIDS.read_text(encoding="utf-8"))
    comps = bids["companies"]
    org_names = bids["orgNames"]

    addr = collections.defaultdict(collections.Counter)
    with open(ADDR_CSV, encoding="utf-8-sig", newline="") as fh:
        for r in csv.DictReader(fh):
            key = (norm_name(r["낙찰업체명"]), (r["사업자번호"] or "").strip())
            addr[key][re.sub(r"\s+", " ", (r["주소"] or "")).strip()] += 1

    by_name = collections.defaultdict(list)
    for i, c in enumerate(comps):
        by_name[norm_name(c["n"])].append(i)

    # 대상 = 업체명이 '중간' 허가 기록과 맞는 업체 (사업자번호 기준으로 한 페이지)
    targets = {}
    for pname, rec in permits.items():
        if "중간" not in rec[0]:
            continue
        for i in by_name.get(pname, []):
            c = comps[i]
            biz = (c["b"] or "").strip()
            if not biz:
                continue
            t = targets.get(biz)
            if t is None:
                targets[biz] = {"biz": biz, "names": [c["n"]], "bids": list(c["bids"]), "permit": rec}
            else:
                if c["n"] not in t["names"]:
                    t["names"].append(c["n"])
                t["bids"].extend(c["bids"])
    for t in targets.values():
        # 사업자번호가 같은 두 표기 중 낙찰이 많은 표기를 대표 이름으로
        per = collections.Counter()
        for c in comps:
            if (c["b"] or "").strip() == t["biz"] and c["n"] in t["names"]:
                per[c["n"]] = len(c["bids"])
        t["name"] = max(t["names"], key=lambda n: (per.get(n, 0), -len(n)))
        t["addr"] = addr.get((norm_name(t["name"]), t["biz"]))
        if not t["addr"] or not t["addr"].most_common(1):
            for n in t["names"]:
                if addr.get((norm_name(n), t["biz"])):
                    t["addr"] = addr[(norm_name(n), t["biz"])]
                    break
    return targets, org_names, bids


def stats_of(bids_rows):
    rows = sorted(bids_rows, key=lambda b: (b[2] or ""), reverse=True)
    unit = sum(1 for b in rows if b[9])
    paid = [b for b in rows if not b[9]]
    amount = sum(int(b[3] or 0) for b in paid)
    rates = [float(b[5]) for b in rows if b[5] is not None and RATE_MIN <= float(b[5]) <= RATE_MAX]
    avg = sum(rates) / len(rates) if rates else None
    years = sorted({(b[2] or "")[:4] for b in rows if b[2]})
    return {"rows": rows, "count": len(rows), "unit": unit, "amount": amount,
            "avg": avg, "years": years, "latest": rows[0][2] if rows else ""}


# ─────────────────────────── HTML 조각 ───────────────────────────
STYLE = """
:root{--paper:#f4f6f4;--paper2:#ecefec;--card:#fff;--ink:#0b1420;--ink2:#25313c;
--muted:#5d6b76;--line:#dde4e1;--mint:#0e8c78;--mint-deep:#0a6b5b;--mint-soft:#e4f4f0;
--violet:#6f5fd0;--violet-soft:#eeebfa;--amber:#8a6207;--amber-soft:#fdf4dd;--hot:#b8442a;
--bar:#08131b;--bar-ink:#eaf3f1;--bar-muted:#93aaa6;
--font:"Pretendard Variable",Pretendard,-apple-system,BlinkMacSystemFont,"Apple SD Gothic Neo","Malgun Gothic",system-ui,sans-serif;
--disp:"Black Han Sans","Pretendard Variable",sans-serif;--mono:ui-monospace,SFMono-Regular,Menlo,monospace}
*,*::before,*::after{box-sizing:border-box}
html{-webkit-text-size-adjust:100%}
body{margin:0;background:var(--paper);color:var(--ink);font-family:var(--font);font-size:16px;line-height:1.65;
-webkit-font-smoothing:antialiased;word-break:keep-all;overflow-wrap:anywhere}
a{color:var(--mint-deep);text-decoration:none}
a:hover{text-decoration:underline}
.bar{background:var(--bar);color:var(--bar-ink)}
.bar-in{max-width:1040px;margin:0 auto;padding:0 20px;height:60px;display:flex;align-items:center;gap:14px}
.brand{display:flex;align-items:center;gap:10px;color:var(--bar-ink);text-decoration:none;font-weight:700;font-size:16px}
.brand:hover{text-decoration:none}
.brand svg{width:26px;height:20px;flex:none}
.bar-nav{margin-left:auto;display:flex;gap:6px;font-size:14px;flex-wrap:wrap}
.bar-nav a{color:var(--bar-muted);padding:6px 10px;border-radius:8px}
.bar-nav a:hover,.bar-nav a.on{color:var(--bar-ink);background:rgba(46,230,197,.14);text-decoration:none}
.wrap{max-width:1040px;margin:0 auto;padding:0 20px}
.crumb{font-size:13.5px;color:var(--muted);padding:16px 0 6px;display:flex;flex-wrap:wrap;gap:6px;align-items:center}
.crumb a{color:var(--muted)}
.crumb b{color:var(--ink2);font-weight:600}
.hero{padding:6px 0 4px}
.eyebrow{font-size:13px;letter-spacing:.08em;color:var(--mint-deep);font-weight:700;margin:0 0 6px}
.kicker{font-family:var(--mono);font-size:12.5px;letter-spacing:.16em;color:var(--mint-deep);font-weight:700;margin:0 0 8px}
h1{font-family:var(--disp);font-weight:400;font-size:clamp(32px,8.4vw,40px);line-height:1.16;margin:0 0 8px;
  letter-spacing:-.015em;word-break:break-word;overflow-wrap:anywhere;max-width:22ch}
.where{color:var(--ink2);margin:0 0 16px;font-size:16.5px}
.where b{font-weight:700}
.badges{display:flex;flex-wrap:wrap;gap:8px;margin:16px 0 0;padding:0;list-style:none}
.badge{display:inline-block;font-size:19px;font-weight:800;padding:10px 17px;border-radius:999px;background:var(--card);color:var(--ink2);border:1px solid var(--line)}
.badge.mid{background:var(--mint-soft);color:var(--mint-deep);border-color:#a9dccf}
.badge.haul{background:var(--violet-soft);color:#4b3f9e;border-color:#d6cff5}
.badge.recy{background:var(--amber-soft);color:var(--amber);border-color:#eddfb8}
.badge.on{background:#e8f6ee;color:#14663c;border-color:#c3e6d2}
.board{background:linear-gradient(168deg,#0b2231 0%,#08131b 62%,#061018 100%);color:#e9f4f1;
  border-radius:20px;padding:20px 22px 18px;margin:4px 0 0;box-shadow:0 10px 34px rgba(8,19,27,.22);
  border:1px solid #0f2b39}
.board-top{display:flex;align-items:baseline;justify-content:space-between;gap:12px;
  font-family:var(--mono);font-size:11.5px;letter-spacing:.14em;color:#7fb3a9}
.board-top .live{color:#2ee6c5}
.b-num{font-family:var(--mono);font-weight:800;font-size:clamp(58px,15vw,76px);line-height:1;letter-spacing:-.04em;
  color:#2ee6c5;margin:12px 0 2px;font-variant-numeric:tabular-nums;word-break:break-all}
.b-num .u{font-family:var(--font);font-size:.36em;font-weight:800;color:#8ff0df;margin-left:6px;letter-spacing:0}
.b-cap{font-size:16px;color:#cfe4df;font-weight:600}
.b-cap b{color:#fff;font-weight:800}
.b-cap .nw{white-space:nowrap}
.b-rank{margin:14px 0 0;padding-top:12px;border-top:1px solid rgba(46,230,197,.22);font-size:16px;color:#dbeae6;line-height:1.55}
.b-rank b{color:#2ee6c5;font-weight:800;font-size:2em;line-height:1.15;letter-spacing:-.01em;font-variant-numeric:tabular-nums}
.b-rank .sep{color:#4d6b67;margin:0 6px}
.b-rank .nw{white-space:nowrap}
.b-basis{font-size:12px;color:#7d9691;margin:7px 0 0;line-height:1.5}
.sec{margin:26px 0 0}
.sec-h{display:flex;align-items:baseline;gap:10px;flex-wrap:wrap;margin:0 0 10px}
h2{font-family:var(--disp);font-weight:400;font-size:23px;margin:0;letter-spacing:-.01em}
.sec-h span{font-size:13.5px;color:var(--muted)}
.card{background:var(--card);border:1px solid var(--line);border-radius:16px;padding:18px 20px;box-shadow:0 1px 2px rgba(11,20,32,.04)}
.dl{display:grid;grid-template-columns:repeat(2,minmax(0,1fr));gap:10px 22px;margin:0}
.dl div{display:flex;gap:10px;font-size:15px;min-width:0}
.dl dt{color:var(--muted);flex:none;min-width:82px;font-weight:600}
.dl dd{margin:0;color:var(--ink2);min-width:0}
.note{font-size:13.5px;color:var(--muted);margin:12px 0 0;line-height:1.6}
.warn{font-size:14px;color:#8a3c22;background:#fdf1ec;border:1px solid #f2d6c9;border-radius:10px;padding:9px 12px;margin:12px 0 0}
.tw{overflow-x:auto;-webkit-overflow-scrolling:touch;border:1px solid var(--line);border-radius:14px;background:var(--card)}
table{border-collapse:collapse;width:100%;min-width:640px;font-size:15px}
th,td{text-align:left;padding:11px 14px;border-bottom:1px solid #eef2f0;vertical-align:top}
th{background:#f7f9f7;color:var(--muted);font-size:13.5px;font-weight:700;white-space:nowrap}
td.n,th.n{text-align:right;white-space:nowrap;font-variant-numeric:tabular-nums}
tbody tr:last-child td{border-bottom:0}
tbody tr:hover td{background:#fbfcfb}
.unit{font-size:12px;color:var(--amber);background:var(--amber-soft);border-radius:5px;padding:1px 6px;margin-left:6px;white-space:nowrap}
.grid-t th{background:#eef1ef}
.grid-t th,.grid-t td{border-right:1px solid #e9eeec}
.grid-t th:last-child,.grid-t td:last-child{border-right:0}
.who{font-weight:700;color:var(--ink)}
.missed-line{font-size:16px;color:var(--ink2);margin:12px 0 0;padding:12px 14px;background:var(--paper2);border-radius:12px}
.missed-line b{color:var(--ink)}
.rank-box{display:grid;grid-template-columns:auto 1fr;gap:18px;align-items:center}
.rank-big{font-family:var(--mono);font-weight:800;font-size:44px;line-height:1;color:var(--ink);letter-spacing:-.03em}
.rank-big small{font-family:var(--font);font-size:14px;font-weight:700;color:var(--muted);margin-left:4px}
.rank-txt{font-size:16px;color:var(--ink2)}
.rank-txt b{color:var(--ink)}
.top5{list-style:none;margin:14px 0 0;padding:0;border-top:1px solid var(--line)}
.top5 li{display:flex;gap:12px;align-items:baseline;padding:9px 0;border-bottom:1px solid var(--line-soft);font-size:15.5px}
.top5 .r{font-family:var(--mono);font-weight:800;color:var(--muted);width:2.2em;flex:none}
.top5 .nm{flex:1 1 auto;min-width:0;font-weight:700;color:var(--ink)}
.top5 .am{font-variant-numeric:tabular-nums;font-weight:800;color:var(--mint-deep);white-space:nowrap}
.top5 .me{background:var(--mint-soft);border-radius:8px}
.top5 .dots{border:0;color:var(--muted-2);font-size:15px;line-height:1;padding:4px 0 4px 4px}
.top5 .me .nm::after{content:" · 이 업체";font-size:12.5px;color:var(--mint-deep);font-weight:700}
.steps{display:grid;grid-template-columns:repeat(2,minmax(0,1fr));gap:12px;margin:14px 0 0;counter-reset:s}
.step{background:var(--card);border:1px solid var(--line);border-radius:14px;padding:16px 18px}
.step .no{font-family:var(--mono);font-size:12px;font-weight:800;letter-spacing:.12em;color:var(--mint-deep)}
.step h3{font-family:var(--disp);font-weight:400;font-size:19px;margin:4px 0 6px}
.step p{margin:0;font-size:15.5px;color:var(--ink2)}
.step .fact{display:block;margin-top:8px;font-size:13px;color:var(--muted)}
.trust{background:linear-gradient(170deg,#0e2534,#08131b);color:#e9f4f1;border-radius:20px;padding:26px 24px;margin:28px 0 0}
.trust h2{color:#fff}
.trust p{color:#c4d8d3;font-size:16px;margin:10px 0 0;max-width:66ch}
.trust b{color:#fff;font-weight:800}
.trust .fn{font-size:12.5px;color:#8ba5a0;margin-top:10px}
.final{background:linear-gradient(160deg,#12313f,#08131b 70%);color:#fff;border-radius:20px;padding:30px 24px;margin:16px 0 0;text-align:center}
.final h2{color:#fff;font-size:clamp(24px,5.4vw,30px)}
.final p{color:#bcd2cd;margin:10px 0 20px;font-size:16px}
.btn-big{display:inline-flex;align-items:center;justify-content:center;min-height:56px;padding:0 30px;border-radius:14px;
  background:#2ee6c5;color:#06231d;font-size:18px;font-weight:800;text-decoration:none;box-shadow:0 8px 24px rgba(46,230,197,.24)}
.btn-big:hover{background:#57f0d6;text-decoration:none}
.btn-big+.sub{display:block;margin-top:12px;font-size:13px;color:#8ba5a0}
.cta{background:linear-gradient(160deg,#0b2b26,#08131b);color:#e9f4f1;border-radius:18px;padding:26px 24px;margin:26px 0 0}
.cta h2{color:#fff;font-size:24px}
.cta p{color:#b9cdc8;margin:8px 0 18px;font-size:15.5px;max-width:62ch}
.btns{display:flex;gap:10px;flex-wrap:wrap}
.btn{display:inline-flex;align-items:center;justify-content:center;min-height:46px;padding:0 20px;border-radius:12px;font-weight:700;font-size:15.5px;background:var(--mint);color:#08131b;text-decoration:none}
.btn:hover{background:#2ee6c5;text-decoration:none}
.btn.ghost{background:transparent;border:1px solid #3b5b55;color:#dbeae6}
.btn.ghost:hover{background:rgba(255,255,255,.06);text-decoration:none}
.rel-sec{margin-top:26px}
.rel{display:grid;grid-template-columns:repeat(2,minmax(0,1fr));gap:10px;list-style:none;padding:0;margin:14px 0 0}
.rel li{min-width:0}
.rel a{display:block;height:100%;background:var(--card);border:1px solid var(--line);border-radius:14px;padding:13px 15px;font-size:14px;line-height:1.5;color:var(--muted);text-decoration:none;word-break:keep-all;overflow-wrap:break-word}
.rel a:hover{border-color:var(--mint);text-decoration:none}
.rel a b{display:block;font-weight:800;font-size:16px;color:var(--ink);margin:0 0 3px}
.rel a:focus-visible{outline:2px solid var(--mint);outline-offset:2px}
.foot{background:var(--bar);color:var(--bar-muted);margin-top:34px;font-size:13.5px}
.foot-in{max-width:1040px;margin:0 auto;padding:26px 20px 34px;display:grid;grid-template-columns:1.1fr 1.4fr .8fr;gap:20px}
.foot b{color:#dfeeea}
.foot a{color:#a8c6c0}
.foot ul{margin:6px 0 0;padding-left:16px}
.foot li{margin:3px 0;line-height:1.5}
.foot .r{text-align:right}
.foot-pol{max-width:1040px;margin:0 auto;padding:0 20px 30px}
.foot .pol{border-top:1px solid rgba(255,255,255,.13);margin-top:0;padding-top:16px;max-width:860px;font-size:12.5px;line-height:1.75;color:var(--bar-muted);word-break:keep-all;overflow-wrap:break-word}
.foot .pol p{margin:0 0 6px}
.foot .pol p:last-child{margin-bottom:0}
.foot .pol .pol-lead{color:#dfeeea;font-weight:700}
.foot .pol .pol-en{font-size:12px;opacity:.85}
.foot .pol .pol-lbl{margin-top:10px;font-family:ui-monospace,Menlo,monospace;font-size:11px;letter-spacing:.06em;opacity:.72}
.rkt .rk{color:var(--muted);font-weight:800;width:3.2em}
.rkt td{vertical-align:middle}
.rkt .nm{font-weight:700;color:var(--ink);border-bottom:1px solid rgba(14,140,120,.3)}
.rkt .nm:hover{color:var(--mint-deep);text-decoration:none;border-bottom-color:var(--mint-deep)}
.rkt .sg{display:block;font-size:13px;color:var(--muted);margin-top:1px}
.rkt .am{font-weight:800;color:var(--mint-deep)}
.rkt .am span{font-weight:700;color:var(--muted);margin-left:2px}
.sgs{display:grid;grid-template-columns:repeat(3,minmax(0,1fr));gap:18px 20px}
.sgg h3{font-size:15.5px;font-weight:800;margin:0 0 6px;color:var(--ink2)}
.sgg h3 span{font-size:13px;font-weight:600;color:var(--muted);margin-left:4px}
.sgg ul{list-style:none;margin:0;padding:0}
.sgg li{padding:4px 0;font-size:15px;border-bottom:1px solid var(--line-soft);line-height:1.45}
.sgg li a{color:var(--ink2)}
.hub-hero{padding:10px 0 0}
.hub-lead{max-width:70ch;color:var(--ink2)}
.finder{position:sticky;top:0;z-index:20;background:var(--paper);padding:12px 0 10px;margin-top:6px}
.finder input{width:100%;font:inherit;font-size:16px;padding:12px 14px;border:1px solid var(--line);border-radius:12px;background:var(--card);color:var(--ink)}
.finder input:focus{outline:2px solid #9ed8ca;outline-offset:1px}
.rg{margin:22px 0 0}
.rg-h{font-family:var(--disp);font-size:21px;margin:0 0 4px;display:flex;gap:8px;align-items:baseline}
.rg-h a{color:inherit}
.rg-h span{font-family:var(--font);font-size:13.5px;color:var(--muted);font-weight:600}
.sg{margin:12px 0 0;border-top:1px solid var(--line);padding-top:10px}
.sg-h{font-size:15px;font-weight:700;color:var(--ink2);margin:0 0 6px}
.sg ul{list-style:none;margin:0;padding:0;display:flex;flex-wrap:wrap;gap:6px}
.sg li a{display:inline-flex;gap:6px;align-items:baseline;background:var(--card);border:1px solid var(--line);border-radius:10px;padding:7px 11px;font-size:14.5px;color:var(--ink)}
.sg li a em{font-style:normal;font-size:12.5px;color:var(--muted);font-variant-numeric:tabular-nums}
.sg li.hide{display:none}
.empty{color:var(--muted);padding:20px 0}
@media (max-width:860px){
.steps{grid-template-columns:1fr}
.sgs{grid-template-columns:1fr 1fr}
.foot-in{grid-template-columns:1fr 1fr}
.foot .r{text-align:left}
}
@media (max-width:600px){
body{font-size:16px}
.wrap,.bar-in,.foot-in,.foot-pol{padding-left:16px;padding-right:16px}
.bar-in{height:auto;min-height:56px;padding-top:8px;padding-bottom:8px;flex-wrap:wrap}
.bar-nav{margin-left:0;width:100%;gap:2px}
.bar-nav a{padding:6px 8px;font-size:13.5px}
.dl{grid-template-columns:1fr}
.board{padding:16px 16px 14px;border-radius:16px}
.rank-box{grid-template-columns:1fr;gap:6px}
.rank-big{font-size:38px}
.trust,.final{padding:22px 18px;border-radius:16px}
.foot-in{grid-template-columns:1fr}
.cta{padding:22px 18px}
.rel{grid-template-columns:1fr}
h2{font-size:20px}
}
@media (max-width:600px){
.tw{overflow:visible;border:0;background:transparent;border-radius:0}
.tw table{min-width:0;display:block;font-size:15.5px}
.tw thead{display:none}
.tw tbody{display:block}
.tw tr{display:block;background:var(--card);border:1px solid var(--line);border-radius:12px;margin:0 0 8px;padding:10px 14px}
.tw tbody tr:hover td{background:transparent}
.tw td{display:flex;gap:12px;justify-content:space-between;align-items:baseline;border:0;padding:3px 0;text-align:left}
.tw td::before{content:attr(data-l);color:var(--muted);font-size:13px;font-weight:700;flex:none;min-width:4.6em}
.tw td.n{text-align:right;justify-content:space-between}
.tw td:first-child{display:block;font-weight:700;padding-bottom:6px}
.tw td:first-child::before{display:block;margin-bottom:2px;font-weight:700}
.rkt td.rk::before,.rkt td[data-l="업체"]::before{content:attr(data-l)}
}
@media (prefers-reduced-motion:reduce){*{animation:none!important;transition:none!important}}
"""

BRAND_SVG = ('<svg viewBox="0 0 564 416" role="img" aria-hidden="true"><g fill="none" '
             'stroke="#2EE6C5" stroke-linecap="round" stroke-linejoin="round">'
             '<rect x="17.5" y="17.5" width="529" height="381" rx="98.5" stroke-width="35"/>'
             '<line x1="205" y1="187.5" x2="359" y2="187.5" stroke-width="40"/>'
             '<line x1="282.5" y1="192" x2="282.5" y2="327" stroke-width="48"/></g></svg>')


def head(title, desc, canonical, prefix, og_title=None, og_desc=None):
    return f"""<!DOCTYPE html>
<html lang="ko">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<title>{esc(title)}</title>
<meta name="description" content="{esc(desc)}">
<link rel="canonical" href="{esc(canonical)}">
<meta name="robots" content="index,follow,max-image-preview:large">
<meta property="og:type" content="website">
<meta property="og:site_name" content="입찰터미널">
<meta property="og:title" content="{esc(og_title or title)}">
<meta property="og:description" content="{esc(og_desc or desc)}">
<meta property="og:url" content="{esc(canonical)}">
<meta property="og:locale" content="ko_KR">
<meta property="og:image" content="{BASE}assets/hero-bg.jpg">
<meta name="theme-color" content="#08131b">
<meta name="twitter:card" content="summary">
<link rel="icon" type="image/svg+xml" href="{prefix}assets/brand.svg">
<link rel="preconnect" href="https://fonts.googleapis.com">
<link rel="preconnect" href="https://fonts.gstatic.com" crossorigin>
<link rel="stylesheet" href="https://cdn.jsdelivr.net/gh/orioncactus/pretendard@v1.3.9/dist/web/variable/pretendardvariable-dynamic-subset.min.css">
<link href="https://fonts.googleapis.com/css2?family=Black+Han+Sans&display=swap" rel="stylesheet">
<link rel="stylesheet" href="{prefix}company/company.css?v=20261213-2">
</head>"""


def header(prefix, active=""):
    return f"""<body>
<header class="bar"><div class="bar-in">
<a class="brand" href="{prefix}" aria-label="입찰터미널 홈">{BRAND_SVG}<span>입찰 터미널</span></a>
<nav class="bar-nav" aria-label="주요 메뉴">
<a href="{prefix}">낙찰판</a>
<a href="{prefix}about.html">소개</a>
<a href="{prefix}company/" class="{'on' if active == 'company' else ''}">업체 낙찰 이력</a>
</nav></div></header>"""


FOOT = """<footer class="foot"><div class="foot-in">
<div><b>입찰 터미널</b><br>건설 · 폐기물 용역 입찰 대행<br><span>BID TERMINAL · AWARD DATA</span></div>
<div><b>자료 출처</b><ul>
<li>낙찰: 나라장터 오픈API 낙찰정보 (2026-01-01 ~ 12-10 등록분)</li>
<li>허가: 전국폐기물처리업소 표준데이터 · 건설폐기물처리업 인허가 자료</li>
<li>허가 정보는 업체명 기준이며 사업자번호 대조는 하지 않았습니다.</li>
</ul></div>
<div class="r"><a href="{p}about.html#contact">상담 문의</a><br><a href="{p}./">낙찰판</a><br><span>업데이트 2026-12-11</span></div>
</div>
<div class="foot-pol"><div class="pol">
<p class="pol-lead">이 페이지는 입찰 터미널이 나라장터 공공데이터를 가공·편집해 제공합니다.</p>
<p>출처를 밝힌 인용과 검색엔진·AI 검색 서비스의 수집은 허용하며, 사전 허락 없는 자동화 대량 수집, 접근 차단의 우회, 재배포·재판매, AI 학습용 이용은 허용하지 않습니다.</p>
<p class="pol-en" lang="en">Automated bulk collection, circumvention of access controls, redistribution, resale, or use for AI training without prior written permission is prohibited.</p>
<p class="pol-lbl"><b>콘텐츠 이용 정책</b> · Content Policy</p>
</div></div>
</footer>
<script src="{p}js/quick-nav.js" defer></script>
<script src="{p}js/counter.js" defer></script>
</body></html>"""


def related_links(prefix, biz=None):
    """하단 관련 링크 — 사정률 분석·발주처별 편차·입찰 가이드·무료 진단으로 이어 준다."""
    dg = f"{prefix}diagnose.html" + (f"?biz={biz}" if biz else "")
    return f"""<section class="sec rel-sec" aria-labelledby="rel-h">
<div class="sec-h"><h2 id="rel-h">같이 보면 좋은 자료</h2><span>입찰터미널 무료 분석·가이드</span></div>
<ul class="rel">
<li><a href="{prefix}analysis.html"><b>사정률 분석</b>낙찰 사정률이 어느 구간에 몰렸는지 분포로 확인</a></li>
<li><a href="{prefix}agency.html"><b>발주처별 투찰 편차</b>지자체·교육청·공기업까지, 기관마다 다른 투찰률</a></li>
<li><a href="{prefix}guide/"><b>입찰 가이드</b>적격심사·기초금액·하한율 실무 글 모음</a></li>
<li><a href="{dg}"><b>무료 진단</b>우리 회사 낙찰 기록을 그대로 분석</a></li>
</ul>
</section>"""


# ─────────────────────────── 업체 페이지 ───────────────────────────
def kind_label(k):
    k = re.sub(r"\s+", " ", k).strip()
    return k


def kind_class(k):
    if "중간" in k:
        return "mid"
    if "수집" in k or "운반" in k:
        return "haul"
    if "재활용" in k:
        return "recy"
    return ""


def build_company(t, org_names, siblings, title_name=None, info=None):
    biz = t["biz"]
    name = t["name"]
    label = title_name or name
    rec = t["permit"]
    st = stats_of(t["bids"])
    prefix = "../../"
    canonical = f"{BASE}company/{biz}/"

    # 소재지
    addr_raw = ""
    if t["addr"]:
        addr_raw = t["addr"].most_common(1)[0][0]
    sido, sigungu = split_addr(addr_raw)
    region = short_region(sido) or (rec[7].split("|")[0] if rec[7] else "")
    place = " ".join(x for x in (sido, sigungu) if x) or (region or "소재지 미상")
    place_short = " ".join(x for x in (sigungu,)) or place

    # 허가
    kinds = []
    for k in re.split(r"[|+]", rec[0] or ""):
        k = kind_label(k)
        if k and k not in kinds:
            kinds.append(k)
    kinds = kinds[:8]
    statuses = [s for s in (rec[1] or "").split("|") if s]
    active = "영업/정상" in statuses
    closed = "폐업" in statuses
    permit_addr = rec[5] or ""
    p_sido, p_sigungu = split_addr(permit_addr)
    p_place = " ".join(x for x in (p_sido, p_sigungu) if x) or "확인 불가"
    same_region = bool(region) and bool(short_region(p_sido)) and short_region(p_sido) == region
    orgs = [x for x in (rec[3] or "").split("|") if x]
    permit_date = rec and rec[2] or ""

    mid_kinds = [k for k in kinds if "중간" in k]
    badge_html = ""
    if mid_kinds:
        badge_html += '<li><span class="badge mid">중간처리 허가</span></li>'
    badge_html += "".join(
        f'<li><span class="badge {kind_class(k)}">{esc(k)}</span></li>' for k in kinds)
    badge_html += f'<li><span class="badge on">{"영업 정상" if active else "영업 상태 확인 필요"}</span></li>'

    # 허가 블록
    dl = []
    dl.append(("허가 업종", esc(" · ".join(mid_kinds) if mid_kinds else (kinds[0] if kinds else "—"))))
    dl.append(("영업 상태", esc(" · ".join(statuses) if statuses else "—")))
    dl.append(("최초 허가일", esc(permit_date or "—")))
    dl.append(("허가시설 소재지", esc(p_place)))
    if orgs:
        org_txt = orgs[0] + (f" 외 {len(orgs) - 1}곳" if len(orgs) > 1 else "")
        dl.append(("관리기관", esc(org_txt)))
    dl_text = "".join(f"<div><dt>{k}</dt><dd>{v}</dd></div>" for k, v in dl)
    permit_note = ("<p class=\"note\">허가 정보는 공개 인허가 자료를 <b>업체명으로 대조</b>한 것입니다. "
                   "같은 이름의 다른 업체가 함께 잡혀 있을 수 있어, 영업 상태·허가시설 소재지를 함께 보시길 권합니다.</p>")
    if not same_region:
        permit_warn = (f'<p class="warn">허가시설 소재지가 <b>{esc(p_place)}</b>로, 이 페이지의 낙찰 소재지'
                       f'(<b>{esc(place)}</b>)와 다릅니다. 같은 상호의 다른 업체가 포함됐을 수 있습니다.</p>')
    else:
        permit_warn = ""
    if closed:
        permit_warn += ('<p class="warn">같은 상호의 허가 기록에 <b>폐업</b>이 포함돼 있습니다. '
                        '지금 영업 중인 허가만 보려면 영업 상태를 확인하세요.</p>')

    unit_note = (f"단가계약 {st['unit']}건은 금액 합계에서 제외했습니다. " if st["unit"] else "")

    # ── 히어로: 큰 숫자 판 ──────────────────────────────────────────
    big, big_u = fmt_big(st["amount"])
    rate_txt = "—" if st["avg"] is None else f"{st['avg']:.1f}%"
    rank_txt = ""
    if info:
        pct = max(1, math.ceil(info["rank_nat"] / max(1, info["nat_n"]) * 100))
        rank_txt = (f'전국 중간처리 <b>{info["nat_n"]:,}곳</b> 중 낙찰액 <b>{info["rank_nat"]}위</b> <span class="nw">(상위 {pct}%)</span>'
                    f'<span class="sep">|</span>{esc(info["region"])} <b>{info["reg_n"]}곳</b> 중 <b>{info["rank_reg"]}위</b>')
    board = f"""<div class="board">
<div class="board-top"><span>2026 AWARD RECORD</span><span class="live">● 나라장터 실적</span></div>
<div class="b-num">{big}<span class="u">{big_u}</span></div>
<div class="b-cap"><b>{st['count']}건</b> 낙찰 · 평균 낙찰률 <b>{rate_txt}</b> · <span class="nw">최근 {esc(fmt_date(st['latest']))}</span></div>
<div class="b-rank">{rank_txt}</div>
<div class="b-basis">순위는 2026년 낙찰액 합계 기준(단가계약 제외) · 나라장터 낙찰정보 2026-01-01 ~ 12-10</div>
</div>"""

    # ── 이 업체 낙찰 표 ─────────────────────────────────────────────
    rows_html = []
    for b in st["rows"][:MAX_TABLE]:
        notice = b[0] or "(공고명 없음)"
        org = org_names[b[1]] if 0 <= b[1] < len(org_names) else ""
        amt = b[3] or 0
        rate = b[5]
        unit = bool(b[9])
        rows_html.append(
            "<tr>"
            f'<td data-l="공고명">{esc(notice)}{"<span class=\"unit\">단가</span>" if unit else ""}</td>'
            f'<td data-l="발주기관">{esc(org)}</td>'
            f'<td class="n" data-l="낙찰금액">{"—" if unit else "<span class=\"amtv\">" + won_full(amt) + "<span style=\"color:#8b969f\">원</span></span>"}</td>'
            f'<td class="n" data-l="낙찰률">{"—" if rate is None else f"{float(rate):.1f}%"}</td>'
            f'<td class="n" data-l="낙찰일">{esc(fmt_date(b[2]))}</td>'
            "</tr>")
    table_html = ("<div class=\"tw\"><table><thead><tr>"
                  "<th scope=\"col\">공고명</th><th scope=\"col\">발주기관</th>"
                  "<th scope=\"col\" class=\"n\">낙찰금액</th><th scope=\"col\" class=\"n\">낙찰률</th>"
                  "<th scope=\"col\" class=\"n\">낙찰일</th></tr></thead><tbody>"
                  + "".join(rows_html) + "</tbody></table></div>")
    more = ""
    if st["count"] > MAX_TABLE:
        more = (f'<p class="note">최근 {MAX_TABLE}건만 표시했습니다. 전체 {st["count"]}건은 '
                f'<a href="{prefix}scope.html?nat={esc(biz)}&amp;n={esc(name)}">낙찰 기록 자세히 보기</a>에서 확인할 수 있습니다.</p>')

    # ── 놓친 공고 ──────────────────────────────────────────────────
    missed_html = ""
    if info and info["missed"]:
        mrows = []
        for b, wname in info["missed"]:
            org = org_names[b[1]] if 0 <= b[1] < len(org_names) else ""
            mrows.append(
                "<tr>"
                f'<td data-l="공고명">{esc(b[0] or "(공고명 없음)")}</td>'
                f'<td data-l="발주기관">{esc(org)}</td>'
                f'<td class="n" data-l="낙찰금액"><span class="amtv">{won_full(b[3])}<span style="color:#8b969f">원</span></span></td>'
                f'<td data-l="낙찰업체"><span class="who">{esc(wname)}</span></td>'
                "</tr>")
        msum = sum(int(b[3] or 0) for b, _ in info["missed"])
        n_m = len(info["missed"])
        combo = st["amount"] + msum
        if st["amount"] and msum <= st["amount"] * 1.5:
            share_txt = f'지금 낙찰액의 <b>{round(msum / st["amount"] * 100)}%</b>가 이 {n_m}건에서 갈렸습니다.'
        else:
            mult = (msum / st["amount"]) if st["amount"] else 0
            share_txt = f'이 {n_m}건 합계가 이 업체 2026년 낙찰액의 <b>{mult:.0f}배</b>입니다.'
        missed_html = f"""<section class="sec">
<div class="sec-h"><h2>지금 이 공고는 누가 가져갔나</h2><span>{esc(info["region"])}에서 최근 낙찰된 폐기물 용역 · 이 업체가 아닌 곳이 가져간 {n_m}건</span></div>
<div class="tw"><table class="grid-t"><thead><tr><th scope="col">공고명</th><th scope="col">발주기관</th>
<th scope="col" class="n">낙찰금액</th><th scope="col">낙찰업체</th></tr></thead><tbody>
{''.join(mrows)}</tbody></table></div>
<p class="missed-line">이 {n_m}건의 낙찰금액 합계는 <b>{won(msum)}원</b>입니다. 이 업체 2026년 낙찰액 <b>{won(st['amount'])}원</b>에
더하면 <b>{won(combo)}원</b>이 됩니다. {share_txt}</p>
<p class="note">최근 낙찰일 순 · 단가계약 제외 · 낙찰업체는 나라장터 공개 낙찰정보 기준입니다. 발주처별 차이는 <a href="{prefix}agency.html">발주처별 투찰 편차</a>에서 볼 수 있습니다.</p>
</section>"""

    # ── 지역 순위 ──────────────────────────────────────────────────
    rank_html = ""
    if info and info["top5"]:
        rows5 = []
        for x in info["top5"]:
            me = ' class="me"' if x["biz"] == biz else ""
            rows5.append(f'<li{me}><span class="r">{x["rank"]}</span>'
                         f'<span class="nm">{esc(x["name"])}</span>'
                         f'<span class="am">{won(x["amount"])}원</span></li>')
        top1 = info["top5"][0]
        if info["rank_reg"] == 1:
            lead_rank = (f'<b>{esc(info["region"])} {info["reg_n"]}곳 중 1위</b>입니다. '
                         f'이 지역에서 2026년 낙찰액이 가장 큰 중간처리 업체입니다.')
            gap_line = ""
        else:
            gap = top1["amount"] - st["amount"]
            lead_rank = (f'<b>{esc(info["region"])} {info["reg_n"]}곳 중 {info["rank_reg"]}위</b>입니다.')
            gap_line = (f'<span class="gap">1위 <b>{esc(top1["name"])}</b> · {won(top1["amount"])}원, '
                        f'이 업체보다 <b>{won(gap)}원</b> 앞섬</span>')
        me_row = ""
        if info["rank_reg"] > len(info["top5"]):
            me_row = ('<li class="dots" aria-hidden="true">⋮</li>'
                      f'<li class="me"><span class="r">{info["rank_reg"]}</span>'
                      f'<span class="nm">{esc(name)}</span><span class="am">{won(st["amount"])}원</span></li>')
        rank_html = f"""<section class="sec">
<div class="sec-h"><h2>같은 지역에서 앞선 업체들</h2><span>{esc(info["region"])} 중간처리 허가 업체 {info["reg_n"]}곳 · 2026년 낙찰액 순</span></div>
<div class="card">
<div class="rank-box"><div class="rank-big">{info["rank_reg"]}<small>위</small></div>
<div class="rank-txt">{lead_rank}<br>{gap_line}</div></div>
<ol class="top5">{''.join(rows5)}{me_row}</ol>
<p class="note">낙찰액 합계 기준(단가계약 제외) · 공개 낙찰정보에 이름이 오른 업체만 비교합니다.</p>
</div>
</section>"""

    # ── 서비스 4단계 ───────────────────────────────────────────────
    reg_bids = info["reg_bids"] if info else 0
    reg_rate = info["reg_rate"] if info and info.get("reg_rate") else None
    reg_med = info["reg_med"] if info and info.get("reg_med") else None
    cmp_rate = ""
    if reg_rate and st["avg"]:
        d = st["avg"] - reg_rate
        if abs(d) >= 0.3:
            cmp_rate = f' · 지역 평균 {reg_rate:.1f}%보다 {abs(d):.1f}%p {"높음" if d > 0 else "낮음"}'
    steps_html = f"""<section class="sec">
<div class="sec-h"><h2>그래서 입찰터미널이 하는 일</h2><span>공고를 찾는 데서 끝나지 않고, 제출까지</span></div>
<div class="steps">
<div class="step"><span class="no">STEP 01</span><h3>공고 탐색</h3>
<p>지역·업종·금액으로 걸러, 이 업체가 응찰할 만한 공고만 골라 알립니다.</p>
<span class="fact">2026년 전국 폐기물 용역 낙찰 {info["nat_bids"]:,}건 · {esc(info["region"])} {reg_bids:,}건</span></div>
<div class="step"><span class="no">STEP 02</span><h3>적격심사 점수 설계</h3>
<p>실적·신용·기술 점수를 미리 계산해, 점수가 모자란 공고는 처음부터 빼고 봅니다.</p>
<span class="fact">{esc(info["region"])} 2026년 평균 낙찰률 {f"{reg_rate:.1f}%" if reg_rate else "—"} — 점수와 가격이 함께 맞아야 낙찰됩니다.</span></div>
<div class="step"><span class="no">STEP 03</span><h3>투찰가 산정</h3>
<p>기초금액·낙찰하한율·최근 낙찰률 분포로 투찰가를 잡습니다.</p>
<span class="fact">{esc(info["region"])} 낙찰률 중앙값 {f"{reg_med:.1f}%" if reg_med else "—"} · 이 업체 평균 {rate_txt}{cmp_rate}</span></div>
<div class="step"><span class="no">STEP 04</span><h3>서류·제출 대행</h3>
<p>공고별 제출 서류와 마감을 챙기고, 개찰 결과까지 확인해 알립니다.</p>
<span class="fact">서류 누락은 그 자리에서 실격입니다. 마감 역산으로 준비합니다.</span></div>
</div>
</section>"""

    trust_html = """<section class="trust">
<div class="sec-h"><h2>맡는 사람이 곧 실무자입니다</h2></div>
<p>입찰 터미널 대표는 건설·폐기물 입찰 실무를 처음부터 끝까지 직접 해 온 사람입니다.
그 실무로 <b>재직 중 연간 수주 금액을 300%, 이듬해 600%까지</b> 키운 경험이 있습니다.</p>
<p class="fn">*본인 경력 기준. 업체의 실적·지역·공고 조건에 따라 결과는 다릅니다.</p>
</section>"""

    final_html = f"""<section class="final">
<h2>우리 회사 낙찰, 어디서 새는지</h2>
<p>이 페이지의 낙찰 기록을 그대로 진단해, 다음 공고부터 어떻게 바꿀지 보여 드립니다.</p>
<a class="btn-big" href="{prefix}diagnose.html?biz={biz}">무료로 진단하기 — 우리 회사 낙찰 분석</a>
<span class="sub">가입 없이 사업자번호만 · 전화·메일 상담은 진단 결과에서 바로</span>
</section>"""

    desc = (f"{name} · {place} · 2026년 나라장터 폐기물 용역 낙찰 {st['count']}건, "
            f"총 {won_full(st['amount'])}원. 중간처리 허가 정보와 최근 낙찰 목록을 입찰터미널에서 확인하세요.")

    ld = {
        "@context": "https://schema.org",
        "@graph": [
            {
                "@type": "Organization",
                "@id": canonical + "#org",
                "name": name,
                "url": canonical,
                "address": {
                    "@type": "PostalAddress",
                    "addressCountry": "KR",
                    "addressRegion": sido or region,
                    **({"addressLocality": sigungu} if sigungu else {}),
                },
                "description": f"폐기물 처리업 허가 기록이 있는 업체. 2026년 나라장터 폐기물 용역 낙찰 {st['count']}건.",
            },
            {
                "@type": "BreadcrumbList",
                "itemListElement": [
                    {"@type": "ListItem", "position": 1, "name": "입찰터미널", "item": BASE},
                    {"@type": "ListItem", "position": 2, "name": "업체 낙찰 이력", "item": BASE + "company/"},
                    {"@type": "ListItem", "position": 3, "name": name, "item": canonical},
                ],
            },
            {
                "@type": "Dataset",
                "name": f"{name} 낙찰 이력",
                "description": f"2026년 나라장터 폐기물 용역 낙찰 {st['count']}건 목록",
                "creator": {"@type": "Organization", "name": "입찰터미널", "url": BASE},
                "temporalCoverage": "2026-01-01/2026-12-10",
                "isAccessibleForFree": True,
            },
        ],
    }

    nat_n = info["nat_n"] if info else 0
    reg_n = info["reg_n"] if info else 0
    body = f"""{header(prefix)}<main class="wrap">
<nav class="crumb" aria-label="현재 위치"><a href="{prefix}">입찰터미널</a><span aria-hidden="true">›</span><a href="{prefix}company/">업체 낙찰 이력</a><span aria-hidden="true">›</span><a href="{prefix}company/region/{REGION_SLUG.get(region, "etc")}/">{esc(region)}</a><span aria-hidden="true">›</span><b>{esc(name)}</b></nav>
<section class="hero">
<p class="kicker">BID RECORD // 2026</p>
<h1>{esc(name)}</h1>
<p class="where">{esc(place)} · 폐기물 처리업</p>
{board}
<ul class="badges">{badge_html}</ul>
</section>
<section class="sec">
<div class="sec-h"><h2>이 업체가 참여한 공고 {st['count']}건</h2><span>2026-01-01 ~ 12-10 · 최근 {min(MAX_TABLE, st['count'])}건</span></div>
{table_html}
{more}
<p class="note">낙찰률은 나라장터가 준 값입니다. {unit_note}평균 낙찰률은 70~130% 밖의 값을 뺀 평균입니다. 낙찰률 분포는 <a href="{prefix}analysis.html">사정률 분석</a>에서 볼 수 있습니다.</p>
</section>
<section class="sec">
<div class="sec-h"><h2>중간처리 허가 정보</h2><span>공개 인허가 자료 · 업체명 기준</span></div>
<div class="card"><dl class="dl">{dl_text}</dl>
{permit_warn}
{permit_note}</div>
</section>
{missed_html}
{rank_html}
{steps_html}
{trust_html}
{final_html}
<p class="note">순위와 상위 %는 이 사이트에 실린 중간처리 허가 업체 {nat_n:,}곳의 2026년 낙찰액 합계(단가계약 제외) 기준입니다.
지역 순위는 같은 시·도 업체 {reg_n}곳 안에서 매깁니다. 허가 정보가 실제와 다르거나 고치실 부분이 있으면 <a href="{prefix}about.html#contact">알려 주세요</a>. 확인 후 반영하겠습니다.</p>
{related_links(prefix, biz)}
</main>
<script type="application/ld+json">{json.dumps(ld, ensure_ascii=False)}</script>
""" + FOOT.replace("{p}", prefix)

    return head(f"{label} 낙찰 이력 | 입찰터미널", desc, canonical, prefix) + body


# ─────────────────────────── 허브 ───────────────────────────
def build_hub(items):
    prefix = "../"
    canonical = BASE + "company/"
    groups = collections.defaultdict(lambda: collections.defaultdict(list))
    for it in items:
        groups[it["region"] or "기타"][it["sigungu"] or it["place"]].append(it)

    def rkey(r):
        return (REGION_ORDER.index(r) if r in REGION_ORDER else 99, r)

    out = []
    total = len(items)
    for region in sorted(groups, key=rkey):
        subs = groups[region]
        n_r = sum(len(v) for v in subs.values())
        rslug = REGION_SLUG.get(region, "etc")
        out.append(f'<section class="rg"><h2 class="rg-h"><a href="./region/{rslug}/">{esc(region)}</a> <span>{n_r}곳</span></h2>')
        for sg in sorted(subs, key=lambda s: (-len(subs[s]), s)):
            lst = sorted(subs[sg], key=lambda x: (-x["count"], x["name"]))
            out.append(f'<div class="sg"><h3 class="sg-h">{esc(sg)} <span style="font-weight:600;color:#8b969f">{len(lst)}곳</span></h3><ul>')
            for x in lst:
                out.append(f'<li class="item" data-q="{esc((x["name"] + " " + x["place"]).lower())}">'
                           f'<a href="./{esc(x["biz"])}/">{esc(x["name"])}<em>{x["count"]}건</em></a></li>')
            out.append("</ul></div>")
        out.append("</section>")

    ld = {
        "@context": "https://schema.org",
        "@type": "CollectionPage",
        "name": "업체별 낙찰 이력 · 입찰터미널",
        "url": canonical,
        "isPartOf": {"@type": "WebSite", "name": "입찰터미널", "url": BASE},
        "about": "전국 폐기물 중간처리 허가 업체의 나라장터 낙찰 이력",
    }
    desc = (f"전국 폐기물 중간처리(중간처분·중간재활용) 허가 기록이 있는 업체 {total}곳의 "
            "2026년 나라장터 폐기물 용역 낙찰 이력과 허가 정보를 지역별로 모았습니다.")
    body = f"""{header(prefix, 'company')}<main class="wrap">
<nav class="crumb" aria-label="현재 위치"><a href="{prefix}">입찰터미널</a><span aria-hidden="true">›</span><b>업체 낙찰 이력</b></nav>
<section class="hub-hero">
<p class="eyebrow">업체별 낙찰 이력 · 중간처리 허가</p>
<h1>업체 {total}곳 낙찰 이력</h1>
<p class="hub-lead">전국 폐기물 <b>중간처리</b>(중간처분·중간재활용) 허가 기록이 있는 업체를 지역별로 모았습니다. 회사 이름을 누르면 그 업체의 2026년 낙찰 건수·총액·최근 낙찰 목록과 허가 정보를 볼 수 있습니다.</p>
<p class="note">허가 정보는 공개 인허가 자료를 업체명으로 대조한 것입니다(사업자번호 대조 없음). 같은 상호의 다른 업체가 함께 잡혀 있을 수 있습니다.</p>
</section>
<div class="finder"><label class="sr" for="q" style="position:absolute;width:1px;height:1px;overflow:hidden;clip:rect(0 0 0 0)">업체명 검색</label>
<input id="q" type="search" placeholder="업체명·지역으로 찾기 (예: 군산, 그린환경)" autocomplete="off"></div>
<p class="empty" id="none" hidden>찾는 업체가 없습니다. 낙찰판에서 전체 업체를 검색해 보세요.</p>
{''.join(out)}
{related_links(prefix)}
</main>
<script>
(function(){{
var q=document.getElementById('q'), items=[].slice.call(document.querySelectorAll('.item')),
    secs=[].slice.call(document.querySelectorAll('.rg')), none=document.getElementById('none');
function run(){{
  var v=(q.value||'').replace(/\\s+/g,'').toLowerCase(), shown=0;
  items.forEach(function(li){{
    var hit=!v||li.getAttribute('data-q').replace(/\\s+/g,'').indexOf(v)>=0;
    li.classList.toggle('hide',!hit); if(hit) shown++;
  }});
  secs.forEach(function(s){{
    s.hidden = !s.querySelector('.item:not(.hide)');
    [].slice.call(s.querySelectorAll('.sg')).forEach(function(g){{
      g.hidden = !g.querySelector('.item:not(.hide)');
    }});
  }});
  none.hidden = shown>0;
}}
q.addEventListener('input',run);
}})();
</script>
<script type="application/ld+json">{json.dumps(ld, ensure_ascii=False)}</script>
""" + FOOT.replace("{p}", prefix)
    return head("업체별 낙찰 이력 · 중간처리 허가 업체 목록 | 입찰터미널", desc, canonical, prefix) + body


# ─────────────────────────── 지역 허브 ───────────────────────────
def build_region(region, rows):
    """한 시·도의 업체 목록 + 낙찰액 순위 페이지."""
    slug = REGION_SLUG.get(region, "etc")
    prefix = "../../../"
    canonical = f"{BASE}company/region/{slug}/"
    rows = sorted(rows, key=lambda x: (-x["amount"], x["name"]))
    total_amt = sum(x["amount"] for x in rows)
    total_cnt = sum(x["count"] for x in rows)
    n = len(rows)

    trs = []
    for i, x in enumerate(rows, 1):
        trs.append(
            "<tr>"
            f'<td class="n rk" data-l="순위">{i}</td>'
            f'<td data-l="업체"><a class="nm" href="../../{esc(x["biz"])}/">{esc(x["name"])}</a>'
            f'<span class="sg">{esc(x["sigungu"] or "")}</span></td>'
            f'<td class="n" data-l="낙찰 건수">{x["count"]}건</td>'
            f'<td class="n am" data-l="2026년 낙찰액"><span class="amtv">{won(x["amount"])}<span>원</span></span></td>'
            "</tr>")
    table = ('<div class="tw"><table class="rkt"><thead><tr>'
             '<th class="n" scope="col">순위</th><th scope="col">업체</th>'
             '<th class="n" scope="col">낙찰 건수</th><th class="n" scope="col">2026년 낙찰액</th>'
             '</tr></thead><tbody>' + "".join(trs) + "</tbody></table></div>")

    # 시·군 그룹
    subs = collections.defaultdict(list)
    for x in rows:
        subs[x["sigungu"] or region].append(x)
    sg_html = []
    for sg in sorted(subs, key=lambda k: (-len(subs[k]), k)):
        items_ = sorted(subs[sg], key=lambda x: (-x["amount"], x["name"]))
        lis = "".join(f'<li><a href="../../{esc(x["biz"])}/">{esc(x["name"])}</a></li>' for x in items_)
        sg_html.append(f'<div class="sgg"><h3>{esc(sg)} <span>{len(items_)}곳</span></h3><ul>{lis}</ul></div>')

    ld = {
        "@context": "https://schema.org",
        "@graph": [
            {
                "@type": "CollectionPage",
                "name": f"{region} 폐기물 처리업체 낙찰 이력",
                "url": canonical,
                "isPartOf": {"@type": "WebSite", "name": "입찰터미널", "url": BASE},
                "about": f"{region} 소재 폐기물 중간처리 허가 업체 {n}곳의 2026년 나라장터 낙찰 기록",
            },
            {
                "@type": "ItemList",
                "name": f"{region} 중간처리 업체 낙찰액 순위",
                "numberOfItems": n,
                "itemListElement": [
                    {"@type": "ListItem", "position": i, "name": x["name"],
                     "url": f"{BASE}company/{x['biz']}/"}
                    for i, x in enumerate(rows[:50], 1)
                ],
            },
            {
                "@type": "BreadcrumbList",
                "itemListElement": [
                    {"@type": "ListItem", "position": 1, "name": "입찰터미널", "item": BASE},
                    {"@type": "ListItem", "position": 2, "name": "업체 낙찰 이력", "item": BASE + "company/"},
                    {"@type": "ListItem", "position": 3, "name": region, "item": canonical},
                ],
            },
        ],
    }
    desc = (f"{region} 폐기물 중간처리(중간처분·중간재활용) 허가 업체 {n}곳의 "
            f"2026년 나라장터 낙찰 {total_cnt}건, 낙찰액 합계 {won_full(total_amt)}원. 낙찰액 순위와 업체별 기록.")

    body = f"""{header(prefix, 'company')}<main class="wrap">
<nav class="crumb" aria-label="현재 위치"><a href="{prefix}">입찰터미널</a><span aria-hidden="true">›</span><a href="{prefix}company/">업체 낙찰 이력</a><span aria-hidden="true">›</span><b>{esc(region)}</b></nav>
<section class="hub-hero">
<p class="kicker">REGION // {esc(region)}</p>
<h1>{esc(region)} 폐기물 처리업체 {n}곳</h1>
<p class="hub-lead">2026년 나라장터 폐기물 용역에서 <b>{esc(region)}</b> 업체가 낙찰받은 금액은
<b>{won(total_amt)}원</b>({total_cnt:,}건)입니다. 아래는 중간처리 허가 기록이 있는 {n}곳을 낙찰액 순으로 세운 표입니다.</p>
</section>
<section class="sec">
<div class="sec-h"><h2>낙찰액 순위</h2><span>2026-01-01 ~ 12-10 · 단가계약 제외</span></div>
{table}
<p class="note">순위는 2026년 낙찰금액 합계 기준입니다(단가계약은 건수에만 포함). 낙찰액이 같으면 이름 순입니다.
업체를 누르면 그 업체의 낙찰 목록과 허가 정보, {esc(region)} 안에서의 순위·격차가 나옵니다.</p>
</section>
<section class="sec">
<div class="sec-h"><h2>시·군별 업체</h2><span>{esc(region)} {n}곳</span></div>
<div class="sgs">{''.join(sg_html)}</div>
</section>
<section class="final">
<h2>{esc(region)} 업체, 우리 회사는 어디쯤인가</h2>
<p>이 지역 업체들의 낙찰 기록과 나란히 세워 우리 회사 위치를 보여 드립니다.</p>
<a class="btn-big" href="{prefix}diagnose.html">무료로 진단하기 — 우리 회사 낙찰 분석</a>
<span class="sub">가입 없이 사업자번호만 · 전화·메일 상담은 진단 결과에서 바로</span>
</section>
<p class="note">자료: 나라장터 낙찰정보 2026-01-01 ~ 12-10 등록분 · 허가 정보는 공개 인허가 자료를 업체명으로 대조한 것입니다.
<a href="{prefix}company/">전국 업체 목록</a>으로 돌아가기</p>
{related_links(prefix)}
</main>
<script type="application/ld+json">{json.dumps(ld, ensure_ascii=False)}</script>
""" + FOOT.replace("{p}", prefix)

    return head(f"{region} 폐기물 처리업체 낙찰 이력 {n}곳 | 입찰터미널", desc, canonical, prefix) + body


# ─────────────────────────── main ───────────────────────────
def main():
    targets, org_names, bids = load()
    items = []
    for biz, t in targets.items():
        st = stats_of(t["bids"])
        addr_raw = t["addr"].most_common(1)[0][0] if t["addr"] else ""
        sido, sigungu = split_addr(addr_raw)
        region = short_region(sido) or (t["permit"][7].split("|")[0] if t["permit"][7] else "")
        items.append({
            "biz": biz, "name": t["name"], "count": st["count"], "amount": st["amount"],
            "region": region, "sigungu": sigungu,
            "place": " ".join(x for x in (sido, sigungu) if x) or region,
            "_t": t,
        })

    by_place = collections.defaultdict(list)
    for it in items:
        by_place[(it["region"], it["sigungu"])].append(it)

    name_count = collections.Counter(it["name"] for it in items)

    # ── 비교·놓친 공고 계산용 전국 자료 ───────────────────────────
    org_region_names = bids.get("orgRegionNames") or []
    all_bids = []            # (bid, 사업자번호, 업체명) — 전국 전체 업체 기준
    for c in bids["companies"]:
        for b in c["bids"]:
            all_bids.append((b, (c["b"] or "").strip(), c["n"]))

    def org_reg(b):
        raw = org_region_names[b[8]] if 0 <= b[8] < len(org_region_names) else ""
        return short_region(raw)

    reg_bids = collections.defaultdict(list)
    for b, biz, nm in all_bids:
        r = org_reg(b)
        if r:
            reg_bids[r].append((b, biz, nm))

    def rate_stats(rows):
        rr = [float(b[5]) for b, _, _ in rows if b[5] is not None and RATE_MIN <= float(b[5]) <= RATE_MAX and not b[9]]
        if not rr:
            return None, None
        rr.sort()
        return sum(rr) / len(rr), rr[len(rr) // 2]

    reg_rate, reg_med = rate_stats(reg_bids.get("", []))
    by_region_items = collections.defaultdict(list)
    for it in items:
        by_region_items[it["region"]].append(it)

    nat_ranked = sorted(items, key=lambda x: -x["amount"])
    for k, it in enumerate(nat_ranked, 1):
        it["rank_nat"] = 1 + sum(1 for y in nat_ranked if y["amount"] > it["amount"])

    nat_bids_total = (bids.get("meta") or {}).get("n") or len(all_bids)

    def info_for(it):
        region = it["region"]
        reg_items = sorted(by_region_items[region], key=lambda x: -x["amount"])
        rank_reg = 1 + sum(1 for y in reg_items if y["amount"] > it["amount"])
        top5 = [{"rank": i + 1, "name": x["name"], "amount": x["amount"], "biz": x["biz"]}
                for i, x in enumerate(reg_items[:5])]
        cands = [(b, nm) for b, biz, nm in reg_bids.get(region, [])
                 if biz != it["biz"] and not b[9] and int(b[3] or 0) > 0]
        cands.sort(key=lambda x: (x[0][2] or ""), reverse=True)
        rrate, rmed = rate_stats(reg_bids.get(region, []))
        return {
            "region": region, "reg_n": len(reg_items), "rank_reg": rank_reg,
            "nat_n": len(items), "rank_nat": it["rank_nat"], "top5": top5,
            "missed": cands[:5], "reg_bids": len(reg_bids.get(region, [])),
            "reg_rate": rrate, "reg_med": rmed, "nat_bids": nat_bids_total,
        }

    OUT_DIR.mkdir(exist_ok=True)
    (OUT_DIR / "company.css").write_text(STYLE.strip(), encoding="utf-8")
    changed = set()  # 이번에 내용이 바뀐 페이지 URL — sitemap lastmod 를 오늘로 올린다
    n = 0
    for it in items:
        sibs = sorted(by_place[(it["region"], it["sigungu"])], key=lambda x: (-x["count"], x["name"]))
        label = it["name"]
        if name_count[it["name"]] > 1:
            # 같은 상호가 여럿이면 검색 결과에서 구분되게 지역을 붙인다
            label = f"{it['name']} ({it['sigungu'] or it['region']})"
        page = build_company(it["_t"], org_names, sibs, label, info_for(it))
        d = OUT_DIR / it["biz"]
        d.mkdir(exist_ok=True)
        if write_page(d / "index.html", page):
            changed.add(f"{BASE}company/{it['biz']}/")
        n += 1

    if write_page(OUT_DIR / "index.html", build_hub(items)):
        changed.add(BASE + "company/")

    # 시·도 허브
    reg_dir = OUT_DIR / "region"
    reg_dir.mkdir(exist_ok=True)
    region_pages = []
    for region, rows in sorted(by_region_items.items(), key=lambda kv: (REGION_ORDER.index(kv[0]) if kv[0] in REGION_ORDER else 99, kv[0])):
        region = region or "기타"
        slug = REGION_SLUG.get(region, "etc")
        d = reg_dir / slug
        d.mkdir(parents=True, exist_ok=True)
        if write_page(d / "index.html", build_region(region, rows)):
            changed.add(f"{BASE}company/region/{slug}/")
        region_pages.append((region, slug, len(rows), sum(x["amount"] for x in rows)))

    today = datetime.date.today().isoformat()
    prev_lastmod = old_lastmods()
    pages = sorted(items, key=lambda x: x["biz"])
    # (URL, priority) — lastmod 는 내용이 실제로 바뀐 날만 올린다
    urls = [(BASE, "1.0"),
            (BASE + "about.html", "0.8"),
            (BASE + "scope.html", "0.7"),
            (BASE + "waste.html", "0.6"),
            (BASE + "analysis.html", "0.6"),
            (BASE + "agency.html", "0.6"),
            (BASE + "yeoga.html", "0.5"),
            (BASE + "company/", "0.9")]
    urls += [(f"{BASE}company/{x['biz']}/", "0.8") for x in pages]
    urls += [(f"{BASE}company/region/{slug}/", "0.85") for _r, slug, _n, _a in region_pages]
    sm = ['<?xml version="1.0" encoding="UTF-8"?>',
          '<urlset xmlns="http://www.sitemaps.org/schemas/sitemap/0.9">']
    for u, pr in urls:
        if u in changed:
            lm = today
        else:
            lm = prev_lastmod.get(u, today)
        sm.append(f"<url><loc>{html.escape(u)}</loc><lastmod>{lm}</lastmod><priority>{pr}</priority></url>")
    sm.append("</urlset>")
    SITEMAP.write_text("\n".join(sm), encoding="utf-8")

    # 개인·관리자 화면은 검색에 올리지 않는다
    ROBOTS.write_text("User-agent: *\nAllow: /\nDisallow: /admin.html\nDisallow: /my.html\n\nSitemap: " + BASE + "sitemap.xml\n", encoding="utf-8")

    mp = {
        "v": 1,
        "meta": {"builtAt": datetime.datetime.now().astimezone().isoformat(timespec="seconds"),
                 "n": len(pages), "note": "사업자번호 → 업체 페이지 경로 (중간처리 허가 업체)"},
        "p": {x["biz"]: x["biz"] + "/" for x in pages},
    }
    MAP_OUT.write_text(json.dumps(mp, ensure_ascii=False, separators=(",", ":")), encoding="utf-8")

    print(f"pages={n} hub=1 urls={len(urls)} -> {OUT_DIR}")
    print(f"map={MAP_OUT} {MAP_OUT.stat().st_size/1024:.0f}KB")


if __name__ == "__main__":
    main()
