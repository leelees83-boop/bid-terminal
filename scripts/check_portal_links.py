#!/usr/bin/env python3
"""로컬 HTTP 서버로 낙찰판·업체 허브·업체 페이지를 검수 (서버는 이 스크립트가 띄우고 끝낼 때 종료)."""
import functools
import http.server
import os
import socket
import subprocess
import sys
import threading
import time

from playwright.sync_api import sync_playwright

ROOT = "/workspace/deploy-bid-terminal"
OUT = "/workspace/artifacts/company-pages"
os.makedirs(OUT, exist_ok=True)
PORT = 8099


def serve():
    handler = functools.partial(http.server.SimpleHTTPRequestHandler, directory=ROOT)
    httpd = http.server.ThreadingHTTPServer(("127.0.0.1", PORT), handler)
    threading.Thread(target=httpd.serve_forever, daemon=True).start()
    return httpd


httpd = serve()
errors = []
try:
    with sync_playwright() as p:
        b = p.chromium.launch()
        for w, h, tag in [(1440, 900, "1440"), (390, 844, "390")]:
            page = b.new_page(viewport={"width": w, "height": h})
            page.on("console", lambda m: errors.append(f"index-{tag} console.{m.type}: {m.text}") if m.type == "error" else None)
            page.on("pageerror", lambda e: errors.append(f"index-{tag} pageerror: {e}"))
            page.goto(f"http://127.0.0.1:{PORT}/index.html", wait_until="networkidle")
            page.wait_for_function("document.querySelectorAll('#rows tr[data-id], #cards .ccard').length > 0", timeout=25000)
            page.wait_for_timeout(600)
            n = page.evaluate("() => document.querySelectorAll('[data-copage]').length")
            over = page.evaluate("() => ({sw: document.documentElement.scrollWidth, cw: document.documentElement.clientWidth})")
            print("index", tag, "copage links:", n, over)
            page.screenshot(path=f"{OUT}/portal-index-{tag}.png", full_page=False)
            # 업체 페이지 링크 클릭 → 이동 확인
            if tag == "1440":
                href = page.get_attribute("[data-copage]", "href")
                print("  first company link:", href)
                page.click("[data-copage]")
                page.wait_for_load_state("load")
                page.wait_for_timeout(700)
                print("  navigated:", page.url, "| h1:", page.text_content("h1"))
                page.screenshot(path=f"{OUT}/portal-company-{tag}.png", full_page=False)
            # 업체 상세 열기 → 업체 페이지 링크 있는지
            else:
                page.fill("#q", "가남환경")
                page.wait_for_timeout(600)
                page.click("#cards .ccard")
                page.wait_for_selector("#drawer.on", timeout=8000)
                has = page.evaluate("() => !!document.querySelector('#drawer .copage-wide')")
                print("  drawer copage-wide:", has)
                page.screenshot(path=f"{OUT}/portal-drawer-{tag}.png", full_page=False)
            page.close()

        # 허브 + 표본 업체 페이지(HTTP)
        for path, tag in [("company/", "hub"), ("company/1328113529/", "co1"), ("company/1148714920/", "co2")]:
            page = b.new_page(viewport={"width": 1440, "height": 900})
            page.on("console", lambda m: errors.append(f"{tag} console.{m.type}: {m.text}") if m.type == "error" else None)
            page.on("pageerror", lambda e: errors.append(f"{tag} pageerror: {e}"))
            page.goto(f"http://127.0.0.1:{PORT}/{path}", wait_until="networkidle")
            page.wait_for_timeout(500)
            print(tag, page.title())
            page.close()

        # scope.html 업체 분석에서 업체 페이지 링크
        page = b.new_page(viewport={"width": 1440, "height": 900})
        page.on("console", lambda m: errors.append(f"scope console.{m.type}: {m.text}") if m.type == "error" else None)
        page.on("pageerror", lambda e: errors.append(f"scope pageerror: {e}"))
        page.goto(f"http://127.0.0.1:{PORT}/scope.html?nat=1218132604&n=%28%EC%A3%BC%29%EA%B8%80%EB%A1%9C%EB%B2%8C%ED%99%98%EA%B2%BD", wait_until="networkidle")
        page.wait_for_timeout(1800)
        has = page.evaluate("() => { const a=document.querySelector('#permitline a[href^=\"company/\"]'); return a? a.getAttribute('href'):null; }")
        print("scope permitline company link:", has)
        page.screenshot(path=f"{OUT}/portal-scope-1440.png", full_page=False)
        page.close()
        b.close()
finally:
    httpd.shutdown()

print("ERRORS:", len(errors))
for e in errors[:20]:
    print(" ", e)
