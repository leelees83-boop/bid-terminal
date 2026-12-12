#!/usr/bin/env python3
"""푸터(콘텐츠 이용 정책) 검수용 캡처 — 로컬 서버 8080 기준, 1440/390 폭.
사용: python3 scripts/shot_footer.py [outdir]
"""
import os, sys, subprocess, time, threading, http.server, functools, socket

from playwright.sync_api import sync_playwright

ROOT = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
OUT = sys.argv[1] if len(sys.argv) > 1 else os.path.join(ROOT, "artifacts", "footer-policy")
BASE = os.environ.get("BASE_URL")  # 없으면 로컬 서버 띄움
PAGES = ["index.html", "about.html", "analysis.html", "agency.html", "yeoga.html",
         "scope.html", "my.html", "waste.html"]

errors = []


def serve(port=8080):
    handler = functools.partial(http.server.SimpleHTTPRequestHandler, directory=ROOT)
    httpd = http.server.ThreadingHTTPServer(("127.0.0.1", port), handler)
    httpd.log_message = lambda *a, **k: None
    t = threading.Thread(target=httpd.serve_forever, daemon=True)
    t.start()
    return httpd


def main():
    os.makedirs(OUT, exist_ok=True)
    base = BASE
    srv = None
    if not base:
        # 빈 포트 찾기
        s = socket.socket()
        s.bind(("127.0.0.1", 0))
        port = s.getsockname()[1]
        s.close()
        srv = serve(port)
        base = f"http://127.0.0.1:{port}"
        time.sleep(0.4)

    report = []
    with sync_playwright() as p:
        browser = p.chromium.launch()
        for page_name in PAGES:
            for w, h in ((1440, 900), (390, 844)):
                page = browser.new_page(viewport={"width": w, "height": h})
                tag = f"{page_name.replace('.html', '')}-{w}"
                page.on("console", lambda m, tag=tag: errors.append(f"[{tag}] console.{m.type}: {m.text}")
                        if m.type == "error" else None)
                page.on("pageerror", lambda e, tag=tag: errors.append(f"[{tag}] pageerror: {e}"))
                url = base + "/" + page_name
                page.goto(url, wait_until="load", timeout=30000)
                page.wait_for_timeout(1200)
                # 정책 블록
                box = page.query_selector(".pol, footer")
                present = page.query_selector(".pol") is not None
                box_h = None
                overflow = None
                if box:
                    bb = box.bounding_box()
                    box_h = round(bb["height"], 1) if bb else None
                # 가로 넘침 검사
                overflow = page.evaluate(
                    "() => { const d=document.documentElement; return { sw: d.scrollWidth, cw: d.clientWidth }; }")
                # 푸터 캡처: 스크롤 끝으로 내려 푸터가 보이게
                page.evaluate("() => window.scrollTo(0, document.body.scrollHeight)")
                page.wait_for_timeout(400)
                el = page.query_selector(".pol") or page.query_selector("footer")
                path = os.path.join(OUT, f"{tag}.png")
                try:
                    if el:
                        el.screenshot(path=path, timeout=8000)
                    else:
                        page.screenshot(path=path, full_page=False)
                except Exception as exc:
                    page.screenshot(path=path, full_page=True)
                    print(f"[{tag}] element shot failed ({type(exc).__name__}) -> full page")
                report.append({"page": page_name, "w": w, "policy": present,
                               "policy_h": box_h, "scroll": overflow, "shot": path})
                page.close()
        browser.close()
    if srv:
        srv.shutdown()

    for r in report:
        print(r)
    print("--- console errors:", len(errors))
    for e in errors:
        print(e)


if __name__ == "__main__":
    main()
