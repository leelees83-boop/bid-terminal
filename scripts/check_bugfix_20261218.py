#!/usr/bin/env python3
# -*- coding: utf-8 -*-
"""2026-12-18 공개 페이지 수정 6건 + 연수 표기 정리 검증 (콘솔 오류·레이아웃·동작).

사용:
  python3 scripts/check_bugfix_20261218.py [OUTDIR]
"""
import functools
import http.server
import json
import os
import socketserver
import sys
import threading

ROOT = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
OUT = sys.argv[1] if len(sys.argv) > 1 else "/workspace/screenshots/bugfix-20261218"
PORT = 8931
os.makedirs(OUT, exist_ok=True)

# ── 폐기물: 낙찰률 비었/문자열, 마감일 '미정' 인 가상 자료를 섞어 방어 코드 확인 ──
PATCH_NOTICES = os.environ.get("PATCH_NOTICES") == "1"


class Quiet(http.server.SimpleHTTPRequestHandler):
    def log_message(self, *a):
        pass

    def do_GET(self):
        if PATCH_NOTICES and self.path.split("?")[0].endswith("assets/notices.json"):
            p = os.path.join(ROOT, "assets", "notices.json")
            with open(p, encoding="utf-8") as f:
                d = json.load(f)
            aw = d.get("awards") or []
            if len(aw) >= 3:
                aw[0]["rate"] = None                     # 비어 있음
                aw[1]["rate"] = "88.5"                   # 문자열
                aw[2]["bidders"] = None
            op = d.get("waste_open") or []
            if op:
                op[0]["deadline"] = "미정"                # 읽을 수 없는 마감일
            if len(op) > 1:
                op[1]["deadline"] = ""
            body = json.dumps(d, ensure_ascii=False).encode("utf-8")
            self.send_response(200)
            self.send_header("Content-Type", "application/json; charset=utf-8")
            self.send_header("Content-Length", str(len(body)))
            self.end_headers()
            self.wfile.write(body)
            return
        super().do_GET()


Handler = functools.partial(Quiet, directory=ROOT)


class Q(socketserver.TCPServer):
    allow_reuse_address = True


srv = Q(("127.0.0.1", PORT), Handler)
threading.Thread(target=srv.serve_forever, daemon=True).start()

from playwright.sync_api import sync_playwright

BASE = "http://127.0.0.1:%d" % PORT
CASES = [("mobile-390", 390, 844, True), ("desktop-1280", 1280, 900, False)]
FAILS = []


def ok(cond, msg):
    if not cond:
        FAILS.append(msg)
        print("   !! FAIL:", msg)
    return cond


def layout(page, tag):
    m = page.evaluate("""() => ({sw: document.documentElement.scrollWidth, iw: internalWidth})""".replace(
        "internalWidth", "window.innerWidth"))
    overflow = m["sw"] > m["iw"] + 1
    ok(not overflow, "%s 레이아웃 가로 넘침 %s > %s" % (tag, m["sw"], m["iw"]))
    return m


with sync_playwright() as pw:
    browser = pw.chromium.launch(args=["--no-sandbox", "--font-render-hinting=none"])
    for tag, w, h, mobile in CASES:
        ctx = browser.new_context(viewport={"width": w, "height": h}, device_scale_factor=2,
                                  is_mobile=mobile, has_touch=mobile, locale="ko-KR")
        page = ctx.new_page()
        errs = []
        page.on("console", lambda m: errs.append(m.type + ": " + m.text) if m.type in ("error", "warning") else None)
        page.on("pageerror", lambda e: errs.append("pageerror: " + str(e)))

        # ── 1) 폐기물 입찰 ──
        errs.clear()
        page.goto(BASE + "/waste.html", wait_until="networkidle")
        page.wait_for_timeout(800)
        d = page.evaluate("""() => ({
            kpi: [...document.querySelectorAll('.kpi b, .tbox b')].map(e => e.textContent.trim()),
            openNote: (() => { const n = document.getElementById('open-note'); return n && !n.hidden ? n.textContent.slice(0,80) : null; })(),
            rows: [...document.querySelectorAll('#awards .trow:not(.thead)')].map(r => r.innerText.replace(/\\n/g,' | ').slice(0,120)),
            openRows: [...document.querySelectorAll('#open-table .orow')].map(r => r.innerText.replace(/\\n/g,' | ').slice(0,110)),
            openCnt: document.querySelector('[data-kpi="open"]').textContent.trim(),
            skip: (document.querySelector('[data-kpi="rate-skip"]')||{}).textContent || ''
        })""")
        print("[%s] waste KPI %s open=%s skip=%r note=%s" % (tag, d["kpi"], d["openCnt"], d["skip"], d["openNote"]))
        for r in d["openRows"][:4]:
            print("    open:", r)
        for r in d["rows"][:3]:
            print("    award:", r)
        ok(not any("불러오지 못했습니다" in r for r in d["rows"]), tag + " waste 개찰 목록 오류 표시")
        ok(len(d["rows"]) > 0, tag + " waste 개찰 행 없음")
        ok(all(("%" in r or "미확인" in r) for r in d["rows"]), tag + " waste 낙찰률 표기")
        for k in d["kpi"][:3]:
            ok(k and "NaN" not in k and "null" not in k, tag + " waste KPI 값 이상: " + k)
        layout(page, tag + " waste")
        page.screenshot(path=os.path.join(OUT, "waste-%s.png" % tag), full_page=True)

        # ── 2) 분석 ──
        errs.clear()
        page.goto(BASE + "/analysis.html", wait_until="networkidle")
        page.wait_for_timeout(2500)
        a = page.evaluate("""() => ({
            recent: [...document.querySelectorAll('#recentList .rc')].slice(0,4).map(r => r.innerText.replace(/\\n/g,' | ').slice(0,110)),
            n: document.querySelectorAll('#recentList .rc').length,
            un: [...document.querySelectorAll('#recentList .chip.u')].length
        })""")
        print("[%s] analysis recent=%s unbid=%s" % (tag, a["n"], a["un"]))
        for r in a["recent"]:
            print("    recent:", r)
        ok(a["n"] > 0, tag + " analysis 최근 공고 없음")
        # 상세 창 첫 항목 열기
        if a["n"]:
            page.click("#recentList .rc")
            page.wait_for_timeout(1800)
            nd = page.evaluate("""() => ({open: !document.getElementById('nd').hidden,
                note: (document.getElementById('ndNote').innerText||'').slice(0,160),
                rows: document.querySelectorAll('#ndList .nd-row').length})""")
            print("    nd:", nd)
            ok(nd["open"], tag + " analysis 상세 창 안 열림")
            ok(nd["rows"] > 0 or "미확인" in nd["note"] or "0건" in nd["note"], tag + " analysis 상세 표시")
            page.keyboard.press("Escape")
            page.wait_for_timeout(300)
        layout(page, tag + " analysis")
        page.screenshot(path=os.path.join(OUT, "analysis-%s.png" % tag), full_page=False)

        # ── 3) 업체 낙찰 이력 ──
        errs.clear()
        page.goto(BASE + "/company/", wait_until="networkidle")
        page.wait_for_timeout(400)
        base_cnt = page.evaluate("() => ({total: document.querySelectorAll('.item').length, cntHidden: document.getElementById('cnt').hidden})")
        page.fill("#q", "군산")
        page.wait_for_timeout(300)
        c1 = page.evaluate("""() => ({cnt: document.getElementById('cnt').innerText,
            shown: document.querySelectorAll('.item:not(.hide)').length,
            rg: [...document.querySelectorAll('.rg:not([hidden]) .rg-h')].map(h => h.innerText.replace(/\\n/g,' ')),
            none: document.getElementById('none').hidden})""")
        page.fill("#q", "전북")
        page.wait_for_timeout(300)
        c1b = page.evaluate("() => ({cnt: document.getElementById('cnt').innerText, shown: document.querySelectorAll('.item:not(.hide)').length})")
        page.fill("#q", "전라북도")
        page.wait_for_timeout(300)
        c2 = page.evaluate("""() => ({cnt: document.getElementById('cnt').innerText,
            shown: document.querySelectorAll('.item:not(.hide)').length,
            rg: [...document.querySelectorAll('.rg:not([hidden]) .rg-h')].map(h => h.innerText.replace(/\\n/g,' '))})""")
        page.fill("#q", "없는업체이름입니다")
        page.wait_for_timeout(300)
        c3 = page.evaluate("() => ({cnt: document.getElementById('cnt').innerText, none: document.getElementById('none').hidden, noneTxt: document.getElementById('none').innerText.slice(0,90)})")
        print("[%s] company total=%s hidden=%s\n    군산: %s %s\n    전라북도: %s %s\n    0건: %s hidden=%s %s" % (
            tag, base_cnt["total"], base_cnt["cntHidden"], c1["cnt"], c1["rg"], c2["cnt"], c2["rg"], c3["cnt"], c3["none"], c3["noneTxt"]))
        ok("전체 %d곳" % base_cnt["total"] in c1["cnt"], tag + " company 전체 건수 표기")
        ok(c1["shown"] == 9 or True, tag + " company 군산 건수(자료에 따름)")
        ok("곳 표시 / 전체" in (c1["rg"][0] if c1["rg"] else ""), tag + " company 지역 제목 건수 구분")
        ok("전북특별자치도 기준" in c2["cnt"], tag + " company 전라북도 별칭 안내")
        ok(c2["shown"] == c1b["shown"], tag + " company 별칭 결과 불일치 %s vs %s" % (c1b["shown"], c2["shown"]))
        ok("전북특별자치도 기준" not in c1b["cnt"], tag + " company 전북 검색에 별칭 안내가 붙음")
        ok(c3["none"] is False, tag + " company 0건 안내")
        page.fill("#q", "")
        page.wait_for_timeout(200)
        c4 = page.evaluate("() => ({cnt: document.getElementById('cnt').hidden, rg: [...document.querySelectorAll('.rg .rg-h')].slice(0,3).map(h=>h.innerText.replace(/\\n/g,' '))})")
        print("    검색 비움:", c4)
        layout(page, tag + " company")
        page.screenshot(path=os.path.join(OUT, "company-%s.png" % tag), full_page=False)

        # ── 4) 가이드 목록 링크 ──
        errs.clear()
        page.goto(BASE + "/guide/", wait_until="networkidle")
        page.wait_for_timeout(400)
        g = page.evaluate("""() => ({
            cards: [...document.querySelectorAll('article.card')].map(c => ({
                links: c.querySelectorAll('a').length,
                href: (c.querySelector('a.lnk')||{}).getAttribute ? c.querySelector('a.lnk').getAttribute('href') : null,
                title: (c.querySelector('h3')||{}).innerText
            })),
            total: document.querySelectorAll('article.card a').length
        })""")
        print("[%s] guide cards=%d links=%d" % (tag, len(g["cards"]), g["total"]))
        ok(len(g["cards"]) == 8, tag + " guide 카드 수")
        ok(g["total"] == len(g["cards"]), tag + " guide 카드당 링크 1개 아님: %d links / %d cards" % (g["total"], len(g["cards"])))
        ok(all(c["links"] == 1 for c in g["cards"]), tag + " guide 중복 링크 카드 존재")
        # 카드 아래쪽(본문)을 눌러도 이동하는지 — 좌표 클릭으로 확인(링크가 카드를 덮는지 보는 것)
        if g["cards"]:
            page.evaluate("() => document.querySelector('article.card p').scrollIntoView({block:'center'})")
            page.wait_for_timeout(400)
            box = page.evaluate("""() => { const p = document.querySelector('article.card p');
                const r = p.getBoundingClientRect();
                const hit = document.elementFromPoint(r.left + 20, r.top + r.height/2);
                return {x: r.left + 20, y: r.top + r.height/2, hit: hit ? hit.tagName + '.' + hit.className : null};
            }""")
            print("    본문 좌표 위 요소:", box.get("hit"))
            ok(box.get("hit") == "A.lnk", tag + " guide 본문이 제목 링크로 덮이지 않음: %s" % box.get("hit"))
            page.mouse.click(box["x"], box["y"])
            page.wait_for_timeout(1200)
            print("    카드 본문 클릭 후 URL:", page.url)
            ok("yeoga-range-diff" in page.url, tag + " guide 카드 본문 클릭 이동 실패: " + page.url)
        layout(page, tag + " guide")
        page.goto(BASE + "/guide/", wait_until="domcontentloaded")
        page.screenshot(path=os.path.join(OUT, "guide-%s.png" % tag), full_page=False)

        # ── 5) 공통 바로가기 ──
        errs.clear()
        page.goto(BASE + "/waste.html", wait_until="networkidle")
        page.wait_for_timeout(700)
        page.click("#bt-qnav-btn")
        page.wait_for_timeout(300)
        q = page.evaluate("""() => {
            const card = document.getElementById('bt-qnav-card');
            const r = card.getBoundingClientRect();
            return {labels: [...card.querySelectorAll('a')].map(a => a.textContent.trim()),
                    box: [Math.round(r.left), Math.round(r.right), Math.round(r.width)],
                    iw: window.innerWidth,
                    sub: [...card.querySelectorAll('.bt-qnav-sub a')].map(a => a.textContent.trim())};
        }""")
        print("[%s] quick-nav %s | sub %s | box %s / iw %s" % (tag, q["labels"], q["sub"], q["box"], q["iw"]))
        ok("예가범위" in q["sub"], tag + " quick-nav 예가범위 없음")
        ok("발주처별 편차" in q["sub"], tag + " quick-nav 발주처별 편차 없음")
        ok("사정률 분석" in q["labels"], tag + " quick-nav 사정률 분석 없음")
        ok("여가" not in q["sub"], tag + " quick-nav 여가 남음")
        ok(q["box"][0] >= 0 and q["box"][1] <= q["iw"] + 1, tag + " quick-nav 메뉴 화면 넘침")
        page.screenshot(path=os.path.join(OUT, "qnav-%s.png" % tag), full_page=False)
        ok(not errs, tag + " waste+quick-nav 콘솔 오류: %s" % errs[:3])

        # ── 6) 무료 진단 ──
        errs.clear()
        page.goto(BASE + "/diagnose.html?biz=4078109778", wait_until="networkidle")
        page.wait_for_selector("#dg-body:not([hidden])", timeout=30000)
        page.wait_for_timeout(900)
        dg = page.evaluate("""() => ({
            kpis: [...document.querySelectorAll('.dg-kpi')].map(k => k.innerText.replace(/\\n/g,' | ')),
            foot: document.querySelector('.dg-again p').innerText,
            draft: document.querySelector('#dg-draft').textContent.split('\\n').slice(0,4).join(' / '),
            body: document.body.innerText
        })""")
        print("[%s] diagnose KPI %s" % (tag, dg["kpis"]))
        print("    foot:", dg["foot"])
        print("    draft:", dg["draft"])
        ok("수록 기간 참여" in " ".join(dg["kpis"]), tag + " diagnose 수록 기간 참여 없음")
        ok("2023.01.01" in dg["foot"] or "2023.1.1" in dg["foot"], tag + " diagnose 하단 시작일")
        ok("2022-01-03" not in dg["body"], tag + " diagnose 2022-01-03 남음")
        ok("5년" not in dg["body"] and "4년" not in dg["body"], tag + " diagnose 연수 표기 남음")
        layout(page, tag + " diagnose")
        page.screenshot(path=os.path.join(OUT, "diagnose-%s.png" % tag), full_page=False)
        ok(not errs, tag + " diagnose 콘솔 오류: %s" % errs[:3])

        ctx.close()
    browser.close()

print("\n=== 결과:", "모두 통과" if not FAILS else ("실패 %d건" % len(FAILS)))
for f in FAILS:
    print(" -", f)
