#!/usr/bin/env python3
# -*- coding: utf-8 -*-
"""diagnose.html 섹션별 스크린샷 + 시나리오 검증 (headless chromium).

사용:
  python3 scripts/shot_diagnose_sections.py [OUTDIR]
"""
import functools
import http.server
import json
import os
import socketserver
import sys
import threading

ROOT = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
OUT = sys.argv[1] if len(sys.argv) > 1 else "/workspace/screenshots/diagnose"
PORT = 8914
os.makedirs(OUT, exist_ok=True)


class Quiet(http.server.SimpleHTTPRequestHandler):
    def log_message(self, *a):
        pass


Handler = functools.partial(Quiet, directory=ROOT)


class Q(socketserver.TCPServer):
    allow_reuse_address = True


srv = Q(("127.0.0.1", PORT), Handler)
threading.Thread(target=srv.serve_forever, daemon=True).start()

from playwright.sync_api import sync_playwright

BASE = "http://127.0.0.1:%d" % PORT
BIZ = "4078109778"      # 유한회사 옥천환경 (전북)
BIZ2 = "1248125854"     # (주)오성개발 (경기, 참여 최다)


def overflow(page):
    return page.evaluate("""() => ({
        sw: document.documentElement.scrollWidth, iw: window.innerWidth,
        wide: Array.from(document.querySelectorAll('body *')).filter(el => {
            const r = el.getBoundingClientRect();
            return r.width > 0 && (r.right > window.innerWidth + 1.5 || r.left < -1.5);
        }).slice(0, 6).map(el => el.tagName + '.' + String(el.className).slice(0, 30))
    })""")


def shot_section(page, sel, path):
    box = page.evaluate("""(s) => {
        const el = document.querySelector(s);
        if (!el) return null;
        const r = el.getBoundingClientRect();
        return { x: r.left + window.scrollX, y: r.top + window.scrollY, width: r.width, height: r.height };
    }""", sel)
    if not box:
        print("  ! 섹션 없음", sel)
        return
    page.screenshot(path=path, clip=box, full_page=True)


report = {}
with sync_playwright() as pw:
    browser = pw.chromium.launch(args=["--no-sandbox", "--font-render-hinting=none"])
    for tag, w, h, mobile in [("mobile", 390, 844, True), ("desktop", 1280, 900, False)]:
        ctx = browser.new_context(viewport={"width": w, "height": h}, device_scale_factor=2,
                                  is_mobile=mobile, has_touch=mobile, locale="ko-KR")
        page = ctx.new_page()
        errs = []
        page.on("console", lambda m: errs.append(m.type + ": " + m.text) if m.type in ("error", "warning") else None)
        page.on("pageerror", lambda e: errs.append("pageerror: " + str(e)))

        # ── 시나리오 A: 사업자번호 자동 진입
        page.goto(BASE + "/diagnose.html?biz=" + BIZ, wait_until="networkidle")
        page.wait_for_selector("#dg-body:not([hidden])", timeout=25000)
        page.wait_for_timeout(1500)
        ov = overflow(page)
        print("[%s A] overflow=%s %s" % (tag, ov["sw"] <= ov["iw"] + 1, ov["wide"]))
        page.screenshot(path=os.path.join(OUT, "A-top-%s.png" % tag))
        for sel, name in [("#dg-kpis", "kpi"), ("#dg-sec1", "sec1"), ("#dg-sec2", "sec2"),
                          ("#dg-sec3", "sec3"), ("#dg-sec4", "sec4"), ("#dg-cta", "cta")]:
            shot_section(page, sel, os.path.join(OUT, "A-%s-%s.png" % (name, tag)))

        # ── 시나리오 B: 업체명 검색 (새 페이지)
        p2 = ctx.new_page()
        p2.on("pageerror", lambda e: errs.append("b2 pageerror: " + str(e)))
        p2.goto(BASE + "/diagnose.html", wait_until="networkidle")
        p2.click('.dg-tabs button[data-mode="name"]')
        p2.fill("#dg-q", "옥천")
        p2.click("#dg-go")
        p2.wait_for_timeout(2500)
        pick = p2.evaluate("() => Array.from(document.querySelectorAll('#dg-pick-list button')).map(b => b.innerText.replace(/\\n/g, ' | '))")
        pickShown = p2.evaluate("() => !document.querySelector('#dg-pick').hidden")
        print("[%s B] 후보 %d개 %s" % (tag, len(pick), pick[:3]))
        p2.screenshot(path=os.path.join(OUT, "B-pick-%s.png" % tag))
        if pick:
            p2.click("#dg-pick-list button")
            p2.wait_for_selector("#dg-body:not([hidden])", timeout=25000)
            p2.wait_for_timeout(1200)
            print("     선택 후:", p2.evaluate("() => document.querySelector('#dg-co-name').textContent"))
            p2.screenshot(path=os.path.join(OUT, "B-result-%s.png" % tag))

        # ── 시나리오 C: 없는 번호
        p3 = ctx.new_page()
        p3.goto(BASE + "/diagnose.html?biz=9999999999", wait_until="networkidle")
        p3.wait_for_timeout(1800)
        print("[%s C] 없는 번호 →", p3.evaluate("() => document.querySelector('#dg-empty').hidden ? '결과나옴(문제)' : document.querySelector('#dg-empty-t').textContent"))
        p3.screenshot(path=os.path.join(OUT, "C-empty-%s.png" % tag))

        # ── 시나리오 D: 두 번째 예시 업체
        p4 = ctx.new_page()
        p4.goto(BASE + "/diagnose.html?biz=" + BIZ2, wait_until="networkidle")
        p4.wait_for_selector("#dg-body:not([hidden])", timeout=25000)
        p4.wait_for_timeout(1200)
        ov2 = overflow(p4)
        print("[%s D] %s / overflow=%s %s" % (tag,
              p4.evaluate("() => document.querySelector('#dg-co-name').textContent"),
              ov2["sw"] <= ov2["iw"] + 1, ov2["wide"]))
        p4.screenshot(path=os.path.join(OUT, "D-top-%s.png" % tag))
        shot_section(p4, "#dg-sec3", os.path.join(OUT, "D-sec3-%s.png" % tag))

        report[tag] = {"errors": errs, "overflowA": ov, "pick": pick}
        if errs:
            print("   !! 콘솔:", errs[:5])
        ctx.close()
    browser.close()

with open(os.path.join(OUT, "report-sections.json"), "w", encoding="utf-8") as f:
    json.dump(report, f, ensure_ascii=False, indent=1)
print("→", OUT)
