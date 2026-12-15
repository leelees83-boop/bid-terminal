#!/usr/bin/env python3
# -*- coding: utf-8 -*-
"""최종 검증 — diagnose.html 전체 흐름 + 콘솔/넘침/로딩 크기 + 스크린샷."""
import functools
import http.server
import json
import os
import socketserver
import sys
import threading
import time

ROOT = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
OUT = sys.argv[1] if len(sys.argv) > 1 else "/workspace/screenshots/diagnose"
PORT = 8925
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
BIZ = "4078109778"
report = {}

with sync_playwright() as pw:
    br = pw.chromium.launch(args=["--no-sandbox", "--font-render-hinting=none"])
    for tag, w, h, mobile in [("mobile", 390, 844, True), ("desktop", 1280, 900, False)]:
        ctx = br.new_context(viewport={"width": w, "height": h}, device_scale_factor=2,
                             is_mobile=mobile, has_touch=mobile, locale="ko-KR")
        pg = ctx.new_page()
        errs, reqs = [], []
        pg.on("pageerror", lambda e: errs.append("pageerror: " + str(e)))
        pg.on("console", lambda m: errs.append(m.type + ": " + m.text) if m.type in ("error",) else None)
        pg.on("response", lambda r: reqs.append((r.url.split("/")[-1].split("?")[0], r.request.resource_type)))

        t0 = time.time()
        pg.goto(BASE + "/diagnose.html", wait_until="networkidle")
        pg.wait_for_timeout(700)
        entry_ms = int((time.time() - t0) * 1000)
        pg.screenshot(path=os.path.join(OUT, "F1-entry-%s.png" % tag))

        t1 = time.time()
        pg.goto(BASE + "/diagnose.html?biz=" + BIZ, wait_until="networkidle")
        pg.wait_for_selector("#dg-body:not([hidden])", timeout=25000)
        pg.wait_for_timeout(1600)
        res_ms = int((time.time() - t1) * 1000)
        pg.screenshot(path=os.path.join(OUT, "F2-result-top-%s.png" % tag))
        pg.screenshot(path=os.path.join(OUT, "F3-result-full-%s.png" % tag), full_page=True)

        m = pg.evaluate("""() => {
            const de = document.documentElement;
            const wide = Array.from(document.querySelectorAll('body *')).filter(el => {
                const r = el.getBoundingClientRect();
                return r.width > 0 && (r.right > window.innerWidth + 1.5 || r.left < -1.5);
            }).map(el => el.tagName + '.' + String(el.className).slice(0,30));
            const svgs = Array.from(document.querySelectorAll('svg.dg-chart')).map(s => ({
                vb: s.getAttribute('viewBox'), w: Math.round(s.getBoundingClientRect().width),
                h: Math.round(s.getBoundingClientRect().height) }));
            return { sw: de.scrollWidth, iw: window.innerWidth, wide,
                     font: getComputedStyle(document.body).fontSize,
                     minTap: Math.min(...Array.from(document.querySelectorAll('.dg-btn, .dg-go, .dg-eg-row button'))
                        .map(b => Math.round(b.getBoundingClientRect().height))),
                     docH: de.scrollHeight, svgs,
                     sms: (document.querySelector('#dg-sms').getAttribute('href')||'').length,
                     tel: document.querySelector('#dg-tel').getAttribute('href'),
                     mail: (document.querySelector('#dg-mail').getAttribute('href')||'').slice(0,60),
                     draftLen: document.querySelector('#dg-draft').textContent.length,
                     notices: document.querySelectorAll('.dg-nt').length };
        }""")
        report[tag] = {"errors": errs, "entry_ms": entry_ms, "result_ms": res_ms,
                       "overflow": m["sw"] <= m["iw"] + 1, "wide": m["wide"][:5],
                       "font": m["font"], "minTap": m["minTap"], "docH": m["docH"],
                       "svgs": m["svgs"], "notices": m["notices"], "draftLen": m["draftLen"],
                       "resources": sorted(set(r[0] for r in reqs if r[1] in ("document", "script", "stylesheet", "fetch", "xhr")))}
        print("[%s] overflow=%s font=%s minTap=%s docH=%s entry=%dms result=%dms notices=%d" %
              (tag, report[tag]["overflow"], m["font"], m["minTap"], m["docH"], entry_ms, res_ms, m["notices"]))
        print("   svg:", m["svgs"])
        print("   resources:", report[tag]["resources"])
        ctx.close()
    br.close()

print(json.dumps(report, ensure_ascii=False, indent=1))
