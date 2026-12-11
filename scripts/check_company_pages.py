#!/usr/bin/env python3
"""company 페이지 로컬 검수 — 콘솔 오류 0, 가로 넘침 0, 스크린샷 저장."""
import os
import sys
from playwright.sync_api import sync_playwright

ROOT = "/workspace/deploy-bid-terminal"
OUT = "/workspace/artifacts/company-pages"
os.makedirs(OUT, exist_ok=True)
SAMPLES = sys.argv[1:] or [
    "1328113529", "1098144279", "1148714920", "1248125854", "1218132604",
]
SIZES = [(1440, 900, "1440"), (390, 844, "390")]
errors = []
results = []

with sync_playwright() as p:
    b = p.chromium.launch()
    for biz in SAMPLES:
        url = f"file://{ROOT}/company/{biz}/index.html"
        for w, h, tag in SIZES:
            page = b.new_page(viewport={"width": w, "height": h})
            page.on("console", lambda m: errors.append(f"{biz}-{tag} console.{m.type}: {m.text}") if m.type == "error" else None)
            page.on("pageerror", lambda e: errors.append(f"{biz}-{tag} pageerror: {e}"))
            page.goto(url, wait_until="load")
            page.wait_for_timeout(700)
            over = page.evaluate(
                "() => ({sw: document.documentElement.scrollWidth, cw: document.documentElement.clientWidth,"
                " h1: (document.querySelector('h1')||{}).textContent,"
                " ws: [...document.querySelectorAll('body *')].filter(e=>e.getBoundingClientRect().right > document.documentElement.clientWidth+1).slice(0,5).map(e=>e.tagName+'.'+e.className)})")
            results.append((biz, tag, over))
            page.screenshot(path=f"{OUT}/local-{biz}-{tag}.png", full_page=(tag == "1440"))
            page.close()
    for name in ("",):
        url = f"file://{ROOT}/company/index.html"
        for w, h, tag in SIZES:
            page = b.new_page(viewport={"width": w, "height": h})
            page.on("console", lambda m: errors.append(f"hub-{tag} console.{m.type}: {m.text}") if m.type == "error" else None)
            page.on("pageerror", lambda e: errors.append(f"hub-{tag} pageerror: {e}"))
            page.goto(url, wait_until="load")
            page.wait_for_timeout(500)
            # 필터 동작: '군산' 입력 시 보이는 항목 수
            n0 = page.evaluate("() => document.querySelectorAll('.item:not(.hide)').length")
            page.fill("#q", "군산")
            page.wait_for_timeout(300)
            n1 = page.evaluate("() => document.querySelectorAll('.item:not(.hide)').length")
            over = page.evaluate("() => ({sw: document.documentElement.scrollWidth, cw: document.documentElement.clientWidth})")
            results.append(("hub", tag, over, n0, n1))
            page.screenshot(path=f"{OUT}/local-hub-{tag}.png", full_page=(tag == "1440"))
            page.close()
    b.close()

for r in results:
    print(r)
print("ERRORS:", len(errors))
for e in errors[:20]:
    print(" ", e)
