#!/usr/bin/env python3
# -*- coding: utf-8 -*-
"""diagnose.html 로컬 검증 + 스크린샷 (headless chromium).

사용:
  python3 scripts/shot_diagnose.py [OUTDIR]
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
PORT = 8912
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
CASES = [
    ("mobile-390", 390, 844, True),
    ("desktop-1280", 1280, 900, False),
]
BIZ = "4078109778"   # 유한회사 옥천환경 (전북)


def check(page, tag, errors):
    m = page.evaluate("""() => ({
        sw: document.documentElement.scrollWidth,
        iw: window.innerWidth,
        bodyW: document.body.scrollWidth,
        wide: [...document.querySelectorAll('body *')].filter(el => {
            const r = el.getBoundingClientRect();
            return r.width > 0 && (r.right > window.innerWidth + 1.5 || r.left < -1.5);
        }).slice(0, 8).map(el => el.tagName + '.' + (el.className || '').toString().slice(0, 40) + ' [' + Math.round(el.getBoundingClientRect().left) + ',' + Math.round(el.getBoundingClientRect().right) + ']'),
        font: getComputedStyle(document.body).fontSize,
        charts: [...document.querySelectorAll('svg.dg-chart')].map(s => s.getBBox ? Math.round(s.getBoundingClientRect().width) : 0)
    })""")
    ok = m["sw"] <= m["iw"] + 1
    print("[%s] scrollWidth=%s innerWidth=%s font=%s %s" % (tag, m["sw"], m["iw"], m["font"], "OK" if ok else "OVERFLOW"))
    if m["wide"]:
        print("   넘친 요소:", m["wide"])
    if errors:
        print("   콘솔 오류:", errors)
    return ok, m


with sync_playwright() as pw:
    browser = pw.chromium.launch(args=["--no-sandbox", "--font-render-hinting=none"])
    report = {}
    for tag, w, h, mobile in CASES:
        ctx = browser.new_context(viewport={"width": w, "height": h}, device_scale_factor=2,
                                  is_mobile=mobile, has_touch=mobile,
                                  locale="ko-KR")
        page = ctx.new_page()
        errs = []
        page.on("console", lambda m: errs.append(m.type + ": " + m.text) if m.type in ("error", "warning") else None)
        page.on("pageerror", lambda e: errs.append("pageerror: " + str(e)))

        # 1) 첫 화면
        page.goto(BASE + "/diagnose.html", wait_until="networkidle")
        page.wait_for_timeout(600)
        page.screenshot(path=os.path.join(OUT, "01-entry-%s.png" % tag), full_page=False)
        ok0, m0 = check(page, tag + " entry", errs)

        # 2) 사업자번호 자동 진입
        page.goto(BASE + "/diagnose.html?biz=" + BIZ, wait_until="networkidle")
        page.wait_for_selector("#dg-body:not([hidden])", timeout=25000)
        page.wait_for_timeout(1200)
        page.screenshot(path=os.path.join(OUT, "02-result-top-%s.png" % tag), full_page=False)
        page.screenshot(path=os.path.join(OUT, "03-result-full-%s.png" % tag), full_page=True)
        ok1, m1 = check(page, tag + " result", errs)
        info = page.evaluate("""() => ({
            co: document.querySelector('#dg-co-name').textContent,
            kpis: [...document.querySelectorAll('.dg-kpi')].map(k => k.innerText.replace(/\\n/g, ' ')),
            steps: [...document.querySelectorAll('.dg-steps li')].map(l => l.innerText.replace(/\\n/g, ' | ').slice(0, 160)),
            notices: [...document.querySelectorAll('.dg-nt')].map(n => n.innerText.replace(/\\n/g, ' | ').slice(0, 120)),
            draft: document.querySelector('#dg-draft').textContent,
            sms: (document.querySelector('#dg-sms').getAttribute('href') || '').slice(0, 90),
            chart3: document.querySelector('#dg-chart3').getBoundingClientRect().width,
            docH: document.documentElement.scrollHeight
        })""")
        report[tag] = {"overflow_entry": ok0, "overflow_result": ok1, "errors": errs, "info": info}
        print("   업체:", info["co"])
        for k in info["kpis"]:
            print("   KPI:", k)
        print("   초안:\n" + "\n".join("      " + l for l in info["draft"].splitlines()))

        # 3) 업체명 검색
        page.goto(BASE + "/diagnose.html", wait_until="networkidle")
        page.click('.dg-tabs button[data-mode="name"]')
        page.fill("#dg-q", "옥천환경")
        page.click("#dg-go")
        page.wait_for_timeout(2500)
        pick = page.evaluate("() => Array.from(document.querySelectorAll('#dg-pick-list button')).map(function(b){return b.innerText.replace(/\\n/g,' | ')})")
        print("   이름검색 후보:", pick)
        page.screenshot(path=os.path.join(OUT, "04-pick-%s.png" % tag), full_page=False)

        # 4) 콘솔 오류 확인
        if errs:
            print("   !! 콘솔:", errs[:6])
        ctx.close()
    browser.close()

with open(os.path.join(OUT, "report.json"), "w", encoding="utf-8") as f:
    json.dump(report, f, ensure_ascii=False, indent=1)
print("→", OUT)
