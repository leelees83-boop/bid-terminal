#!/usr/bin/env python3
# -*- coding: utf-8 -*-
"""버튼 교체 검증 — index / about / company 페이지 → diagnose 흐름."""
import functools
import http.server
import json
import os
import socketserver
import sys
import threading

ROOT = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
OUT = sys.argv[1] if len(sys.argv) > 1 else "/workspace/screenshots/diagnose"
PORT = 8921
os.makedirs(OUT, exist_ok=True)


class Quiet(http.server.SimpleHTTPRequestHandler):
    def log_message(self, *a):
        pass


class Q(socketserver.TCPServer):
    allow_reuse_address = True


srv = Q(("127.0.0.1", PORT), functools.partial(Quiet, directory=ROOT))
threading.Thread(target=srv.serve_forever, daemon=True).start()

from playwright.sync_api import sync_playwright

BASE = "http://127.0.0.1:%d" % PORT
res = {}

with sync_playwright() as pw:
    b = pw.chromium.launch(args=["--no-sandbox", "--font-render-hinting=none"])
    ctx = b.new_context(viewport={"width": 390, "height": 844}, is_mobile=True, has_touch=True,
                        device_scale_factor=2, locale="ko-KR")
    pg = ctx.new_page()
    errs = []
    pg.on("pageerror", lambda e: errs.append("pageerror: " + str(e)))
    pg.on("console", lambda m: errs.append(m.type + ": " + m.text) if m.type == "error" else None)

    # 1) index.html 히어로 버튼 + 상단 내비
    pg.goto(BASE + "/index.html", wait_until="domcontentloaded")
    pg.wait_for_timeout(1500)
    res["index"] = pg.evaluate("""() => ({
        hero: (document.querySelector('.hero-cta a') || {}).textContent,
        href: (document.querySelector('.hero-cta a') || {}).getAttribute ? document.querySelector('.hero-cta a').getAttribute('href') : null,
        nav: Array.from(document.querySelectorAll('.topnav a')).map(a => a.textContent.trim() + '→' + a.getAttribute('href')),
        qnav: Array.from(document.querySelectorAll('#bt-qnav-card .bt-qnav-item')).map(a => a.textContent.trim())
    })""")
    pg.screenshot(path=os.path.join(OUT, "L1-index-hero-mobile.png"))

    # 2) about.html
    pg.goto(BASE + "/about.html", wait_until="domcontentloaded")
    pg.wait_for_timeout(1200)
    res["about"] = pg.evaluate("""() => ({
        cta: Array.from(document.querySelectorAll('.hero-inner .cta a')).map(a => a.textContent.trim() + '→' + a.getAttribute('href')),
        side: Array.from(document.querySelectorAll('.brand-side a')).map(a => a.textContent.trim() + '→' + a.getAttribute('href')),
        contact: Array.from(document.querySelectorAll('#contact .cta.row3 a')).map(a => a.textContent.trim() + '→' + (a.getAttribute('href') || '').slice(0, 30))
    })""")
    pg.screenshot(path=os.path.join(OUT, "L2-about-hero-mobile.png"))

    # 3) company 페이지 CTA 클릭 → diagnose 로 이동 + 그 업체 자동 진입
    pg.goto(BASE + "/company/1078660069/", wait_until="domcontentloaded")
    pg.wait_for_timeout(800)
    res["company"] = pg.evaluate("""() => ({
        btn: (document.querySelector('section.final .btn-big') || {}).textContent,
        href: (document.querySelector('section.final .btn-big') || {}).getAttribute ? document.querySelector('section.final .btn-big').getAttribute('href') : null,
        h2: (document.querySelector('section.final h2') || {}).textContent
    })""")
    pg.screenshot(path=os.path.join(OUT, "L3-company-cta-mobile.png"))
    pg.click("section.final .btn-big")
    pg.wait_for_selector("#dg-body:not([hidden])", timeout=25000)
    pg.wait_for_timeout(1200)
    res["company_to_diagnose"] = pg.evaluate("""() => ({
        url: location.pathname + location.search,
        co: document.querySelector('#dg-co-name').textContent,
        meta: document.querySelector('#dg-co-meta').innerText.replace(/\\n/g, ' ')
    })""")
    pg.screenshot(path=os.path.join(OUT, "L4-company-click-result-mobile.png"))

    # 4) 확인: 진단 페이지에서 "다른 업체 진단" → 첫 화면 복귀
    pg.click("#dg-again")
    pg.wait_for_timeout(700)
    res["again"] = pg.evaluate("""() => ({
        heroShown: !document.querySelector('#dg-hero').hidden,
        resultHidden: document.querySelector('#dg-result').hidden,
        url: location.pathname + location.search
    })""")

    res["errors"] = errs
    b.close()

print(json.dumps(res, ensure_ascii=False, indent=1))
