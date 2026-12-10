#!/usr/bin/env python3
"""로컬 서버로 띄운 포털을 1440/768/390 폭에서 캡쳐 — 검수용"""
import sys, time, json
from playwright.sync_api import sync_playwright

BASE = "http://localhost:8080"
OUT = "/workspace/browser/bidportal"

SIZES = [(1440, 900, "1440"), (768, 1024, "768"), (390, 844, "390")]

errors = []

def collect(page, tag):
    def on_console(m):
        if m.type in ("error", "warning"):
            errors.append(f"[{tag}] console.{m.type}: {m.text}")
    page.on("console", on_console)
    page.on("pageerror", lambda e: errors.append(f"[{tag}] pageerror: {e}"))

import os
os.makedirs(OUT, exist_ok=True)

with sync_playwright() as p:
    browser = p.chromium.launch()
    for w, h, tag in SIZES:
        page = browser.new_page(viewport={"width": w, "height": h}, device_scale_factor=1)
        collect(page, f"index-{tag}")
        page.goto(BASE + "/", wait_until="networkidle")
        page.wait_for_function("document.querySelectorAll('#rows tr[data-id], #cards .ccard').length > 0", timeout=20000)
        page.wait_for_timeout(500)
        page.screenshot(path=f"{OUT}/index-{tag}.png", full_page=(w > 800))
        # 검색
        page.fill("#q", "전주")
        page.wait_for_timeout(500)
        page.screenshot(path=f"{OUT}/index-{tag}-search.png", full_page=False)
        page.fill("#q", "")
        page.wait_for_timeout(300)
        # 상세 열기
        page.click("#rows tr[data-id]" if w > 860 else "#cards .ccard")
        page.wait_for_selector("#drawer.on", timeout=8000)
        page.wait_for_timeout(500)
        page.screenshot(path=f"{OUT}/detail-{tag}.png", full_page=False)
        page.close()

    # 관리자: 잠금 화면 + 설정 필요 모달
    for w, h, tag in SIZES:
        page = browser.new_page(viewport={"width": w, "height": h})
        collect(page, f"admin-{tag}")
        page.goto(BASE + "/admin.html", wait_until="networkidle")
        page.wait_for_timeout(600)
        page.screenshot(path=f"{OUT}/admin-{tag}.png", full_page=(w > 800))
        page.click("#gate-login")
        page.wait_for_selector("#modal.on", timeout=5000)
        page.wait_for_timeout(300)
        page.screenshot(path=f"{OUT}/admin-{tag}-setup.png", full_page=False)
        page.close()

    # 기능 확인: 기간 필터 · 정렬 · 상세 딥링크
    page = browser.new_page(viewport={"width": 1440, "height": 900})
    collect(page, "func")
    page.goto(BASE + "/", wait_until="networkidle")
    page.wait_for_function("document.querySelectorAll('#rows tr[data-id]').length > 0", timeout=20000)
    n_all = page.locator("#rows tr[data-id]").count()
    page.click('.chip[data-range="3"]')
    page.wait_for_timeout(400)
    n_3m = page.locator("#rows tr[data-id]").count()
    stat = page.inner_text("#stat-amount")
    page.select_option("#sort", "count")
    page.wait_for_timeout(300)
    first = page.locator("#rows tr[data-id]").first.inner_text()
    page.goto(BASE + "/?c=c001", wait_until="networkidle")
    page.wait_for_selector("#drawer.on", timeout=8000)
    title = page.inner_text("#drawer-title")
    print(json.dumps({
        "companies_all": n_all, "companies_3m": n_3m, "amount_3m": stat,
        "first_by_count": first.replace("\n", " | "),
        "deeplink_title": title,
    }, ensure_ascii=False, indent=1))
    page.close()
    browser.close()

print("\n--- console/page errors ---")
print("\n".join(errors) if errors else "none")
