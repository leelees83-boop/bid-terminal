#!/usr/bin/env python3
# -*- coding: utf-8 -*-
"""about.html 입찰정보 박스 검수 — 로컬 서버 + Chromium(Playwright)

확인하는 것
  · 콘솔 오류 / pageerror 0건 (1440·390)
  · 가로 넘침 0px
  · data/open-notices.json 연동: 공고 행 수, D-DAY, 발주처·추정가격
  · data/bid-info.json 연동: 카드 4장, 상세 팝업 열림/닫힘(ESC)
  · 50대 가독성 기준: 본문 폰트 16.5px 이상

사용: python3 scripts/check_bidinfo.py [출력폴더]
"""
import functools
import http.server
import json
import os
import sys
import threading
import time

from playwright.sync_api import sync_playwright

ROOT = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
OUT = sys.argv[1] if len(sys.argv) > 1 else "/workspace/downloads"
PAGE = "about.html"
BASE = os.environ.get("BASE_URL")   # 라이브 검수 시 https://leelees83-boop.github.io/bid-terminal

HIDE_FIXED = """() => {
  const hidden = [];
  document.querySelectorAll('body *').forEach(el => {
    if (el.id === 'bi-modal') return;
    if (getComputedStyle(el).position === 'fixed') { el.style.display = 'none'; hidden.push(el.id || el.className); }
  });
  return hidden;
}"""

INFO = """() => {
  const d = document.documentElement;
  const rows = [...document.querySelectorAll('#bi-open .bi-row')];
  const cards = [...document.querySelectorAll('#bi-cards .bi-card')];
  const px = el => el ? parseFloat(getComputedStyle(el).fontSize) : null;
  return {
    scrollW: d.scrollWidth, clientW: d.clientWidth,
    chipOpen: (document.getElementById('bi-chip-open')||{}).textContent,
    chipStamp: (document.getElementById('bi-chip-stamp')||{}).textContent,
    stamp: (document.getElementById('bi-stamp')||{}).textContent,
    rows: rows.map(r => ({
      dday: r.querySelector('.dday').textContent,
      nm: r.querySelector('.nm').textContent.slice(0, 45),
      mt: r.querySelector('.mt').textContent.slice(0, 80),
      due: r.querySelector('.due').textContent,
      href: (r.querySelector('.nm').getAttribute('href')||'').slice(0, 60),
      nmSize: px(r.querySelector('.nm'))
    })),
    cards: cards.map(c => ({
      badge: (c.querySelector('.bi-badge')||{}).textContent,
      title: (c.querySelector('.bi-title')||{}).textContent.slice(0, 34),
      sumSize: px(c.querySelector('.bi-sum'))
    })),
    leadSize: px(document.querySelector('.binfo .bi-lead')),
    rowW: rows.length ? Math.round(rows[0].getBoundingClientRect().width) : null
  };
}"""


def serve():
    handler = functools.partial(http.server.SimpleHTTPRequestHandler, directory=ROOT)
    httpd = http.server.ThreadingHTTPServer(("127.0.0.1", 0), handler)
    httpd.log_message = lambda *a, **k: None
    threading.Thread(target=httpd.serve_forever, daemon=True).start()
    return httpd, "http://127.0.0.1:%d" % httpd.server_address[1]


def main():
    os.makedirs(OUT, exist_ok=True)
    if BASE:
        srv, base = None, BASE.rstrip("/")
    else:
        srv, base = serve()
        time.sleep(0.3)
    errors, widths = [], []

    with sync_playwright() as p:
        browser = p.chromium.launch()
        for w, h, tag, out in ((1440, 900, "desk", "about-bid-info-desk.png"),
                               (390, 844, "mob", "about-bid-info-mob.png")):
            page = browser.new_page(viewport={"width": w, "height": h})
            page.on("console", lambda m, tag=tag: errors.append("[%s] console.%s: %s" % (tag, m.type, m.text))
                    if m.type == "error" else None)
            page.on("pageerror", lambda e, tag=tag: errors.append("[%s] pageerror: %s" % (tag, e)))
            page.goto(base + "/" + PAGE, wait_until="load", timeout=45000)
            page.wait_for_timeout(1500)
            page.evaluate("() => document.querySelector('#bidinfo').scrollIntoView()")
            page.wait_for_timeout(700)

            info = page.evaluate(INFO)
            print("== %dpx ==" % w)
            print(json.dumps(info, ensure_ascii=False, indent=1))
            widths.append((tag, info["scrollW"], info["clientW"]))

            # 상세 팝업 동작 확인
            page.query_selector("#bi-cards .bi-card").click()
            page.wait_for_timeout(400)
            opened = page.evaluate("""() => {
              const m = document.getElementById('bi-modal');
              const panel = document.querySelector('.bi-modal-panel');
              return { hidden: m.hidden,
                       title: document.getElementById('bi-modal-title').textContent,
                       h4: [...document.querySelectorAll('#bi-modal-body h4')].map(h=>h.textContent),
                       li: document.querySelectorAll('#bi-modal-body li').length,
                       p: document.querySelectorAll('#bi-modal-body p').length,
                       go: document.getElementById('bi-modal-go').getAttribute('href'),
                       goText: document.getElementById('bi-modal-go').textContent,
                       panelW: Math.round(panel.getBoundingClientRect().width),
                       bodyFont: parseFloat(getComputedStyle(document.querySelector('#bi-modal-body p')).fontSize) };
            }""")
            print("modal:", json.dumps(opened, ensure_ascii=False))
            if w == 1440:
                page.screenshot(path=os.path.join(OUT, "about-bid-info-modal.png"))
            page.keyboard.press("Escape")
            page.wait_for_timeout(300)
            print("ESC 닫힘:", page.evaluate("() => document.getElementById('bi-modal').hidden"))

            # 섹션 전체가 한 화면에 들어오게 뷰포트를 늘리고, 고정 헤더·플로팅 메뉴는 잠시 감춘다
            page.reload(wait_until="load")
            page.wait_for_timeout(1200)
            sec_h = page.evaluate("() => Math.ceil(document.querySelector('#bidinfo').getBoundingClientRect().height)")
            page.set_viewport_size({"width": w, "height": max(600, min(sec_h + 30, 2600))})
            page.wait_for_timeout(400)
            hidden = page.evaluate(HIDE_FIXED)
            top = page.evaluate("() => window.scrollY + document.querySelector('#bidinfo').getBoundingClientRect().top")
            page.evaluate("(y) => window.scrollTo({top: Math.max(0, y), behavior: 'instant'})", top)
            page.wait_for_timeout(700)
            path = os.path.join(OUT, out)
            page.screenshot(path=path)
            print("shot ->", path, "| sec h=%d | fixed hidden=%s" % (sec_h, hidden))
            page.close()
        browser.close()
    if srv:
        srv.shutdown()

    print("--- console errors:", len(errors))
    for e in errors:
        print(e)
    bad = [(t, sw, cw) for t, sw, cw in widths if sw > cw]
    print("--- 가로 넘침:", "없음 (390·1440 모두 scrollWidth == clientWidth)" if not bad else bad)


if __name__ == "__main__":
    main()
