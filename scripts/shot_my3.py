#!/usr/bin/env python3
"""my.html 3칸 렌더 점검 + 스크린샷 (로컬, headless chromium).

사용:
  LD_LIBRARY_PATH=/workspace/.cache/chromelibs/root/usr/lib/x86_64-linux-gnu \
  python3 scripts/shot_my3.py [OUTDIR]
"""
import sys, os, json, threading, functools, http.server, socketserver

ROOT = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
OUT = sys.argv[1] if len(sys.argv) > 1 else "/workspace/artifacts/g2b-openg/shots-my3"
PORT = 8911
os.makedirs(OUT, exist_ok=True)

Handler = functools.partial(http.server.SimpleHTTPRequestHandler, directory=ROOT)
class Q(socketserver.TCPServer):
    allow_reuse_address = True
srv = Q(("127.0.0.1", PORT), Handler)
threading.Thread(target=srv.serve_forever, daemon=True).start()

from playwright.sync_api import sync_playwright

CASES = [
    ("mobile", 390, 844, "approved", "light"),
    ("mobile-dark", 390, 844, "approved", "dark"),
    ("desktop", 1440, 900, "approved", "light"),
    ("desktop-dark", 1440, 900, "approved", "dark"),
    ("auth", 390, 844, "auth", "light"),
    ("settings", 390, 844, "approved", "light"),
]

report = {}
with sync_playwright() as p:
    b = p.chromium.launch(args=["--no-sandbox"])
    for name, w, h, demo, scheme in CASES:
        ctx = b.new_context(viewport={"width": w, "height": h},
                            device_scale_factor=2 if w < 500 else 1,
                            color_scheme=scheme, locale="ko-KR")
        pg = ctx.new_page()
        errs, warns = [], []
        pg.on("console", lambda m: (errs if m.type == "error" else warns).append(m.text))
        pg.on("pageerror", lambda e: errs.append("pageerror: " + str(e)))
        url = f"http://127.0.0.1:{PORT}/my.html?demo={demo}"
        pg.goto(url, wait_until="load")
        try:
            pg.wait_for_selector("#view-app .mcol", timeout=15000)
        except Exception as e:
            pass
        if name == "settings":
            pg.click('[data-tab="set"]')
            pg.wait_for_timeout(600)
        pg.wait_in_text_placeholder = None
        pg.wait_for_timeout(1200)
        ov = pg.evaluate("""() => {
          const d = document.documentElement;
          const wide = [...document.querySelectorAll('body *')].filter(e => {
            const r = e.getBoundingClientRect();
            return r.width > 0 && r.right > innerWidth + 1;
          }).slice(0, 6).map(e => e.tagName + '.' + (e.className || '') + ' right=' + Math.round(e.getBoundingClientRect().right));
          return {sw: d.scrollWidth, cw: d.clientWidth, wide};
        }""")
        info = pg.evaluate("""() => {
          const t = s => (document.querySelector(s)?.textContent || '').trim().replace(/\\s+/g, ' ');
          const rows = c => [...document.querySelectorAll('#c' + c + ' .mr')].map(a => ({
            no: a.dataset.no,
            cls: a.className,
            name: (a.querySelector('h4')?.textContent || '').trim().slice(0, 40),
            stage: a.querySelector('.mst')?.textContent || '',
            an: a.querySelector('[data-act=analysis]')?.textContent || '',
            bid: a.querySelector('[data-act=bid]')?.textContent || '',
          }));
          return {
            lic: t('.mlic'), title: t('.mtitle'), sum: t('.msum'),
            c1: t('#c1 .mcol-h'), c2: t('#c2 .mcol-h'), c3: t('#c3 .mcol-h'),
            rows1: rows(1), rows2: rows(2), rows3: rows(3),
          };
        }""")
        pg.screenshot(path=f"{OUT}/{name}-top.png")
        if name in ("mobile", "desktop"):
            pg.screenshot(path=f"{OUT}/{name}-full.png", full_page=True)
        report[name] = {"errors": errs, "overflow": ov, "info": info}
        ctx.close()
    b.close()

json.dump(report, open(f"{OUT}/report.json", "w"), ensure_ascii=False, indent=1)
for k, v in report.items():
    print("==", k, "errors:", v["errors"][:4], "scrollW", v["overflow"]["sw"], "clientW", v["overflow"]["cw"])
    if v["overflow"]["wide"]:
        print("   wide:", v["overflow"]["wide"])
    print("   lic:", v["info"]["lic"][:160])
    print("   head:", v["info"]["c1"], "/", v["info"]["c2"], "/", v["info"]["c3"])
    for key in ("rows1", "rows2", "rows3"):
        print("  ", key, len(v["info"][key]))
        for r in v["info"][key][:4]:
            print("     ", r["cls"], r["name"][:26], "|", r["stage"], "|", r["an"], r["bid"])
