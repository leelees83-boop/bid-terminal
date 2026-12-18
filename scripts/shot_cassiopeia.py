#!/usr/bin/env python3
# -*- coding: utf-8 -*-
"""카시오페아 브랜드 스토리(#cassiopeia) 로컬 캡처·검증 — 2026-12-17 시안.

사용:
  LD_LIBRARY_PATH=/workspace/tmp/debs/root/usr/lib/x86_64-linux-gnu python3 scripts/shot_cassiopeia.py

- 로컬 http.server(127.0.0.1)로 deploy-bid-terminal 을 띄우고 headless chromium 으로 찍는다.
- 1280 데스크톱 / 390 모바일 섹션 전체 + 데스크톱 밤하늘 카드 확대 → artifacts/
- 화면 고정 요소(상단 바·오른쪽 아래 바로가기·하단 PC/모바일 토글)는 캡처할 때만 숨긴다.
- 넘침·콘솔 오류를 함께 출력한다. 라이브 배포·git 은 건드리지 않는다.
"""
import functools, http.server, socketserver, threading, pathlib, json
from playwright.sync_api import sync_playwright

ROOT = pathlib.Path(__file__).resolve().parent.parent
OUT = ROOT / "artifacts"
PORT = 8799
HIDE = """header#top,.gauge,.gauge-tag,.bt-qnav,.bt-view,.bt-view-bar{display:none!important}
html,body{scroll-behavior:auto!important}"""


class Quiet(http.server.SimpleHTTPRequestHandler):
    def log_message(self, *a):
        pass


class Q(socketserver.ThreadingTCPServer):
    allow_reuse_address = True
    daemon_threads = True


httpd = Q(("127.0.0.1", PORT), functools.partial(Quiet, directory=str(ROOT)))
threading.Thread(target=httpd.serve_forever, daemon=True).start()
URL = f"http://127.0.0.1:{PORT}/about.html"

report = {}
with sync_playwright() as p:
    b = p.chromium.launch(args=["--no-sandbox"])
    for w, h, name in [(1280, 900, "desktop"), (390, 1200, "mobile")]:
        pg = b.new_page(viewport={"width": w, "height": h}, device_scale_factor=2)
        msgs = []
        pg.on("console", lambda m: msgs.append(f"console.{m.type}: {m.text}") if m.type == "error" else None)
        pg.on("pageerror", lambda e: msgs.append(f"pageerror: {e}"))
        pg.goto(URL, wait_until="load")
        pg.wait_for_timeout(1400)
        pg.evaluate("document.fonts.ready")
        pg.wait_for_timeout(600)
        over_before = pg.evaluate("document.documentElement.scrollWidth - innerWidth")
        pg.add_style_tag(content=HIDE)
        pg.evaluate("""() => { document.querySelectorAll('body *').forEach(e => {
            const st = getComputedStyle(e);
            if (st.position === 'fixed') e.style.setProperty('display','none','important');
        }); }""")
        pg.wait_for_timeout(400)
        pg.locator("#cassiopeia").screenshot(path=str(OUT / f"cassiopeia-prototype-{name}.png"))
        if name == "desktop":
            pg.locator(".cas-sky").screenshot(path=str(OUT / "cassiopeia-prototype-sky.png"))
        info = pg.evaluate("""() => {
          const de = document.documentElement, sec = document.querySelector('#cassiopeia');
          const r = sec.getBoundingClientRect(), svg = sec.querySelector('.cas-svg').getBoundingClientRect();
          const poem = sec.querySelector('.cas-poem'), pp = poem ? poem.querySelector('p') : null;
          const pcs = pp ? getComputedStyle(pp) : null;
          return {vw: innerWidth, overflow: de.scrollWidth - innerWidth,
                  secW: Math.round(r.width), secH: Math.round(r.height),
                  svg: [Math.round(svg.width), Math.round(svg.height)],
                  title: sec.querySelector('.cas-title')?.innerText,
                  sign: sec.querySelector('.cas-sign p')?.innerText,
                  poemLines: poem ? poem.querySelectorAll(':scope > p').length : 0,
                  poemFont: pcs ? pcs.fontSize : null, poemLH: pcs ? pcs.lineHeight : null,
                  poemText: poem ? poem.innerText : null};
        }""")
        report[name] = {"overflow_before_hide": over_before, **info, "console": msgs[:6]}
        pg.close()
    b.close()
httpd.shutdown()
print(json.dumps(report, ensure_ascii=False, indent=1))
