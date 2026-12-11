#!/usr/bin/env python3
# -*- coding: utf-8 -*-
"""허가 배지 로컬 검증 — 서버를 임시로 띄우고 크로미움으로 확인 + 캡처."""
import http.server, socketserver, threading, functools, os, sys, json, time
from playwright.sync_api import sync_playwright

ROOT = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
OUT = "/workspace/browser/permits"
os.makedirs(OUT, exist_ok=True)

Handler = functools.partial(http.server.SimpleHTTPRequestHandler, directory=ROOT)
class Server(socketserver.TCPServer):
    allow_reuse_address = True
httpd = Server(("127.0.0.1", 8091), Handler)
threading.Thread(target=httpd.serve_forever, daemon=True).start()
BASE = "http://127.0.0.1:8091"

errors = []

def collect(page, tag):
    page.on("console", lambda m: errors.append(f"[{tag}] console.{m.type}: {m.text}") if m.type == "error" else None)
    page.on("pageerror", lambda e: errors.append(f"[{tag}] pageerror: {e}"))

# 허가 기록이 있는 업체 하나를 분석 화면 표본으로 고른다(낙찰 많은 순)
import re
_b = json.load(open(os.path.join(ROOT, "data/national/bids.json")))
_p = json.load(open(os.path.join(ROOT, "data/permits.json")))["p"]
def _n(s):
    s = (s or "").strip().replace("\u3000", " ")
    s = re.sub(r"\(주\)|\(유\)|\(합\)|\(사\)|\(자\)|주식회사|유한회사|합자회사|유한책임회사|사단법인|㈜|（주）", "", s)
    return re.sub(r"[\(\)\[\]\{\}\s.,\-\u00b7·&]", "", s).lower()
_cands = [c for c in _b["companies"] if _n(c["n"]) in _p and c.get("b")]
_cands.sort(key=lambda c: -len(c["bids"]))
SAMPLE = _cands[0]
print("scope sample:", SAMPLE["n"], SAMPLE["b"], len(SAMPLE["bids"]))

def _state(co):
    rec = _p.get(_n(co["n"]))
    if not rec:
        return None
    sts = [x for x in (rec[1] or "").split("|") if x]
    if sts and "영업/정상" not in sts:
        return "off"
    regs = [x for x in (rec[7] or "").split("|") if x]
    reg = (_b["regions"][co["r"]] or {}).get("k", "")
    if regs and reg not in regs:
        return "near"
    return "ok"
OFF = [c for c in _b["companies"] if _state(c) == "off"]
NEAR = [c for c in _b["companies"] if _state(c) == "near"]
print("off sample:", OFF[0]["n"] if OFF else None, " near sample:", NEAR[0]["n"] if NEAR else None)

report = {}
with sync_playwright() as p:
    b = p.chromium.launch()

    # ── 데스크톱 1440 ──
    pg = b.new_page(viewport={"width": 1440, "height": 900})
    collect(pg, "desk")
    pg.goto(BASE + "/", wait_until="networkidle")
    pg.wait_for_selector("#rows tr[data-id]", timeout=20000)
    pg.wait_for_timeout(400)
    report["badges_desktop"] = pg.eval_on_selector_all(".pbadge[data-pcid]", "els => els.length")
    report["first_badge"] = pg.eval_on_selector(".pbadge[data-pcid]", "el => el.textContent")
    report["resultbar"] = pg.inner_text("#resultbar")
    pg.screenshot(path=f"{OUT}/desk-1440.png")

    # 배지 호버 → 정보 카드
    pg.hover(".pbadge[data-pcid]")
    pg.wait_for_timeout(350)
    report["tip_visible"] = pg.is_visible("#ptip")
    report["tip_text"] = pg.inner_text("#ptip") if pg.is_visible("#ptip") else ""
    pg.screenshot(path=f"{OUT}/desk-1440-tip.png")
    pg.mouse.move(10, 10); pg.wait_for_timeout(300)

    # 허가 필터
    pg.click("#permit-only")
    pg.wait_for_timeout(500)
    report["permit_filter_url"] = pg.url
    report["permit_filter_rows"] = pg.eval_on_selector_all("#rows tr[data-id]", "el=>el.length")
    report["permit_filter_result"] = pg.inner_text("#resultbar")
    bad = pg.eval_on_selector_all("#rows tr[data-id]", """els => els.filter(tr => !tr.querySelector('.pbadge')).length""")
    report["permit_filter_rows_without_badge"] = bad
    pg.screenshot(path=f"{OUT}/desk-1440-filter.png")

    # 지역 + 유형 + 허가 교집합
    pg.click("#rtabs .rtab[data-region='전북']")
    pg.wait_for_timeout(400)
    report["jb_permit"] = pg.inner_text("#resultbar")
    pg.click("#permit-only")  # 끄기
    pg.wait_for_timeout(300)
    report["jb_all"] = pg.inner_text("#resultbar")
    pg.click("#permit-only")

    # 배지 클릭은 상세를 열지 않고 정보 카드만(고정) / Escape로 닫기
    pg.goto(BASE + "/", wait_until="networkidle")
    pg.wait_for_selector(".pbadge[data-pcid]")
    pg.click(".pbadge[data-pcid]")
    pg.wait_for_timeout(300)
    report["badge_click_drawer"] = pg.eval_on_selector("#drawer", "el=>el.classList.contains('on')")
    report["badge_click_tip"] = pg.is_visible("#ptip")
    pg.keyboard.press("Escape")
    pg.wait_for_timeout(200)
    report["tip_after_escape"] = pg.is_visible("#ptip")

    # 영업중지 / 허가·타지역 배지: 검색으로 찾아 표시
    for label, name in (("off", OFF[0]["n"] if OFF else None), ("near", NEAR[0]["n"] if NEAR else None)):
        if not name:
            continue
        pg.goto(BASE + "/?q=" + name, wait_until="networkidle")
        pg.wait_for_timeout(500)
        report[f"found_{label}"] = pg.eval_on_selector_all(f"#rows .pbadge.{label}", "e=>e.length")
        if pg.eval_on_selector_all(f"#rows .pbadge.{label}", "e=>e.length"):
            pg.hover(f"#rows .pbadge.{label}")
            pg.wait_for_timeout(300)
            report[f"tip_{label}"] = pg.inner_text("#ptip")[:120] if pg.is_visible("#ptip") else ""
            pg.screenshot(path=f"{OUT}/badge-{label}.png")
            pg.mouse.move(5, 5)

    # permits.json 실패 시: 배지만 비고 목록은 정상
    pf = b.new_page(viewport={"width": 1440, "height": 900})
    collect(pf, "permits-fail")
    pf.route("**/data/permits.json", lambda route: route.abort())
    pf.goto(BASE + "/", wait_until="networkidle")
    pf.wait_for_selector("#rows tr[data-id]", timeout=20000)
    pf.wait_for_timeout(300)
    report["fail_rows"] = pf.eval_on_selector_all("#rows tr[data-id]", "e=>e.length")
    report["fail_badges"] = pf.eval_on_selector_all(".pbadge[data-pcid]", "e=>e.length")
    report["fail_resultbar"] = pf.inner_text("#resultbar")[:80]
    pf.close()

    # 상세 드로어에 허가 블록 (배지 있는 행)
    pg.click("#permit-only")  # 끄기
    pg.wait_for_timeout(300)
    pg.goto(BASE + "/?region=전북", wait_until="networkidle")
    pg.wait_for_selector("#rows tr[data-id]")
    pg.click("#rows tr[data-id]:has(.pbadge) td:nth-child(2)")
    pg.wait_for_selector("#drawer.on")
    pg.wait_for_timeout(300)
    report["drawer_permit"] = pg.is_visible(".permitbox")
    report["drawer_permit_text"] = pg.inner_text(".permitbox") if pg.is_visible(".permitbox") else ""
    pg.screenshot(path=f"{OUT}/desk-1440-drawer.png")
    pg.close()

    # ── 모바일 390 ──
    pm = b.new_page(viewport={"width": 390, "height": 844}, device_scale_factor=2, is_mobile=True, has_touch=True)
    collect(pm, "mobile")
    pm.goto(BASE + "/", wait_until="networkidle")
    pm.wait_for_selector("#cards .ccard", timeout=20000)
    pm.wait_for_timeout(400)
    report["mobile_overflow"] = pm.evaluate("document.documentElement.scrollWidth - window.innerWidth")
    report["mobile_badges"] = pm.eval_on_selector_all("#cards .pbadge[data-pcid]", "e=>e.length")
    pm.screenshot(path=f"{OUT}/mob-390.png")
    pm.tap("#cards .pbadge[data-pcid]")
    pm.wait_for_timeout(400)
    report["mobile_tip_visible"] = pm.is_visible("#ptip")
    report["mobile_tip_sheet"] = pm.eval_on_selector("#ptip", "el=>el.className")
    pm.screenshot(path=f"{OUT}/mob-390-tip.png")
    pm.tap("#ptip .ptip-x")
    pm.wait_for_timeout(200)
    # 허가 필터 모바일
    pm.tap("#permit-only")
    pm.wait_for_timeout(500)
    report["mobile_filter"] = pm.inner_text("#resultbar")
    report["mobile_overflow_filter"] = pm.evaluate("document.documentElement.scrollWidth - window.innerWidth")
    pm.screenshot(path=f"{OUT}/mob-390-filter.png")
    pm.close()

    # ── 분석 화면(scope) 전국 모드 ──
    for w, h, tag in [(1440, 900, "desk"), (390, 844, "mob")]:
        ps = b.new_page(viewport={"width": w, "height": h}, device_scale_factor=1)
        collect(ps, f"scope-{tag}")
        ps.goto(BASE + "/scope.html?src=nat&nat=" + SAMPLE["b"], wait_until="networkidle")
        ps.wait_for_timeout(900)
        report[f"scope_{tag}_permit_visible"] = ps.is_visible("#permitline")
        report[f"scope_{tag}_permit_text"] = ps.inner_text("#permitline") if ps.is_visible("#permitline") else ""
        report[f"scope_{tag}_overflow"] = ps.evaluate("document.documentElement.scrollWidth - window.innerWidth")
        ps.screenshot(path=f"{OUT}/scope-{tag}.png")
        ps.close()

    # 전북 잠금 유지 확인(로그인 없음)
    pl = b.new_page(viewport={"width": 1440, "height": 900})
    collect(pl, "scope-lock")
    pl.goto(BASE + "/scope.html", wait_until="networkidle")
    pl.wait_for_timeout(800)
    report["scope_lock_html_class"] = pl.eval_on_selector("html", "el=>el.className")
    report["scope_lock_gate"] = pl.is_visible("#authgate")
    pl.screenshot(path=f"{OUT}/scope-lock.png")
    pl.close()

    b.close()

httpd.shutdown()
print(json.dumps(report, ensure_ascii=False, indent=2))
print("ERRORS:", json.dumps(errors, ensure_ascii=False, indent=2))
