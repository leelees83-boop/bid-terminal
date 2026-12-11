# -*- coding: utf-8 -*-
"""analysis.json + detail.jsonl -> data/yeoga.json, data/yeoga-groups.json
발주처별 예가범위 분류 결과를 만든다."""
import json, collections, importlib.util, datetime, os, sys, pathlib

BASE = str(pathlib.Path(__file__).resolve().parents[2])  # 저장소 루트
spec = importlib.util.spec_from_file_location("cl", os.path.join(os.path.dirname(os.path.abspath(__file__)), "classify.py"))
cl = importlib.util.module_from_spec(spec); spec.loader.exec_module(cl)

j = json.load(open(f"{BASE}/data/analysis.json"))

cnt_org = collections.Counter(b["org"] for b in j["bids"])
ag_of = {}
for b in j["bids"]:
    ag_of.setdefault(b["org"], b["ag"])
cnt_ag = collections.Counter(b["ag"] for b in j["bids"])

LABEL = {"2": "±2%", "2.5": "±2.5%", "3": "±3%", "need": "확인필요", "unknown": "미분류"}

# --- 발주처(상세 기관명) 단위
rows = []
for name, n in cnt_org.items():
    scope, kind, basis, note = cl.classify(name)
    rows.append({"name": name, "ag": ag_of[name], "bids": n, "scope": scope,
                 "kind": kind, "basis": basis, "note": note})
rows.sort(key=lambda r: (-{"3": 0, "2": 1, "2.5": 2, "need": 3, "unknown": 4}[r["scope"]], -r["bids"], r["name"]))

# --- 발주처(짧은 이름, agency.json/agency.html 단위) 단위
ag_rows = []
for name, n in cnt_ag.items():
    scope, kind, basis, note = cl.classify(name)
    ag_rows.append({"name": name, "bids": n, "scope": scope, "kind": kind,
                    "basis": basis, "note": note})
ag_rows.sort(key=lambda r: (-r["bids"], r["name"]))

def summary(items):
    out = []
    for s in ["3", "2", "2.5", "need", "unknown"]:
        sel = [r for r in items if r["scope"] == s]
        if not sel and s in ("2.5", "unknown"):
            out.append({"scope": s, "label": LABEL[s], "orgs": 0, "bids": 0, "kinds": {}})
            continue
        kinds = collections.Counter(r["kind"] for r in sel)
        kb = collections.Counter()
        for r in sel:
            kb[r["kind"]] += r["bids"]
        out.append({"scope": s, "label": LABEL[s], "orgs": len(sel),
                    "bids": sum(r["bids"] for r in sel),
                    "kinds": {k: {"orgs": kinds[k], "bids": kb[k]} for k in kinds}})
    return out

sample = {
    "bids": len(j["bids"]), "orgs": len(cnt_org), "agencies": len(cnt_ag),
    "dateFrom": j["meta"]["dateFrom"], "dateTo": j["meta"]["dateTo"],
    "builtAt": j["meta"]["builtAt"],
    "src": "나라장터 개찰결과 상세 공개화면(data/analysis.json, artifacts/g2b-openg/detail.jsonl)",
}

groups = {
    "v": 1,
    "builtAt": datetime.datetime.now().strftime("%Y-%m-%dT%H:%M:%S+09:00"),
    "sample": sample,
    "summary": summary(rows),
    "summaryAg": summary(ag_rows),
    "orgs": rows,
    "agencies": ag_rows,
}

os.makedirs(f"{BASE}/data", exist_ok=True)
json.dump(groups, open(f"{BASE}/data/yeoga-groups.json", "w"), ensure_ascii=False, indent=1)

# --- 규정 표 데이터
regs = [
 {"id": "national", "owner": "국가기관·조달청·방위사업청(국가계약)",
  "who": "중앙부처, 지방국토관리청·유역환경청 등 소속기관, 조달청, 방위사업청, 국립대학",
  "scope": "±2%", "count": "15개", "split": "±2% 안에서 15개",
  "unit": "1원 미만 절상 — 나라장터 전자입찰은 소수점 첫째자리에서 올림",
  "basis": "「예정가격 작성기준」(재정경제부계약예규 제171호, 2026.8.25. 시행) 제44조의3 제2항",
  "quote": "계약담당공무원은 제1항 따라 작성된 기초금액의 ±2% 금액 범위 내에서 서로 다른 15개의 가격(이하 \"복수예비가격\"이라 한다)을 작성하고 밀봉하여 보관하여야 한다.",
  "link": "https://www.law.go.kr/LSW/admRulLsInfoP.do?admRulSeq=2100000284228",
  "linkText": "법령 원문"},
 {"id": "military", "owner": "군부대(부대조달)",
  "who": "국방부, 육·해·공군 부대, 사단·군단",
  "scope": "±2%", "count": "15개", "split": "±2% 안에서 15개",
  "unit": "1원 미만 절사(단가계약은 소수점 둘째자리 미만 절사)",
  "basis": "국방부 「계약업무처리훈령」(발령 제2981호, 2024.10.24. 시행) 제7조 제2항·제4항",
  "quote": "② 결정된 기초예비가격을 기준으로 ±2% 범위로 15개의 복수예비가격을 산정하고 … ④ … 산술평균한 가격의 1원 미만은 절사하고 단가계약은 소수점 두자리 미만은 절사한다.",
  "link": "https://www.law.go.kr/LSW/admRulLsInfoP.do?admRulSeq=2100000253324",
  "linkText": "법령 원문"},
 {"id": "local", "owner": "지방자치단체·교육청(지방계약)",
  "who": "시·도 본청과 소속기관(도로관리사업소·상수도사업본부 등), 시·군·구, 교육청·교육지원청·산하 학교",
  "scope": "±3%", "count": "15개", "split": "0~+3%에서 7개, 0~-3%에서 8개",
  "unit": "1원 미만 절상(단가계약은 소수점 셋째자리에서 절상)",
  "basis": "행정안전부 예규 「지방자치단체 입찰 및 계약집행기준」(제395호, 2026.11.2. 개정, 2026.11.6. 시행) 제2장 제3절 4·6 (위임: 지방계약법 시행령 제10조 제4항)",
  "quote": "계약담당자는 기초금액에 ±3% 상당금액의 범위 안에서 서로 다른 15개의 가격을 작성하되, 이 경우 특별한 사유가 없는 한 0%～+3% 범위 안에서 7개, 0%～-3% 범위 안에서 8개의 복수예비가격을 작성해야 한다.",
  "link": "https://www.mois.go.kr/frt/bbs/type001/commonSelectBoardArticle.do?bbsId=BBSMSTR_000000000016&nttId=130722",
  "linkText": "부처 원문"},
 {"id": "kwater", "owner": "한국수자원공사",
  "who": "한국수자원공사(본사·지역본부·지사)",
  "scope": "±2.5%", "count": "15개", "split": "97.5~102.5",
  "unit": "1원 미만 절사",
  "basis": "기관 자체 기준(실무 값). 국가계약 예규 제44조의4 제2항이 전자입찰 시 '해당 기관이 정하는 기준'을 허용",
  "quote": "제44조의3의 규정에도 불구하고 국가종합전자조달시스템 또는 자체전자조달시스템을 통해 전자입찰을 실시하는 경우에는 … 해당 기관이 정하는 기준에 따라 예정가격을 결정할 수 있다.",
  "link": "https://www.law.go.kr/LSW/admRulLsInfoP.do?admRulSeq=2100000284228",
  "linkText": "위임 조문"},
 {"id": "krail", "owner": "국가철도공단(구 철도시설공단)",
  "who": "국가철도공단",
  "scope": "±2.5%", "count": "15개", "split": "97.5~102.5",
  "unit": "1원 미만 절사",
  "basis": "기관 자체 기준(실무 값). 위임 근거는 국가계약 예규 제44조의4 제2항",
  "quote": "위임 조문은 한국수자원공사와 같다(예정가격 작성기준 제44조의4 제2항).",
  "link": "https://www.law.go.kr/LSW/admRulLsInfoP.do?admRulSeq=2100000284228",
  "linkText": "위임 조문"},
 {"id": "public", "owner": "공기업·준정부기관",
  "who": "한국전력공사, 한국도로공사, LH, 한국농어촌공사, 발전 5사, 한국지역난방공사, 한국마사회, 한국석유공사, 한국조폐공사, 한국광해광업공단, KBS, 한국환경공단, 국립공원공단, 한국어촌어항공단, 한국수산자원공단, 한국자산관리공사, 인천항만공사, 해양환경공단, 근로복지공단, 한국철도공사(선로·신호·궤도)",
  "scope": "±2%", "count": "15개", "split": "98~102",
  "unit": "1원 미만 절상(기관에 따라 다름)",
  "basis": "기관 자체 기준(실무 값). 위임 근거는 국가계약 예규 제44조의4 제2항",
  "quote": "공공기관은 자체 전자조달시스템 기준을 쓰므로, 개별 공고문의 예가범위가 최종이다.",
  "link": "https://www.law.go.kr/LSW/admRulLsInfoP.do?admRulSeq=2100000284228",
  "linkText": "위임 조문"},
 {"id": "check", "owner": "확인 필요 기관",
  "who": "지방공사·지방공단 등 지방공기업, 지자체 출자·출연기관(지방의료원·재단·진흥원), 한국가스공사·한국수력원자력·인천국제공항공사·한국공항공사, 민간·특수법인",
  "scope": "확인필요", "count": "-", "split": "-",
  "unit": "-",
  "basis": "자체 계약규정을 따를 수 있어 한 값으로 단정하지 않음",
  "quote": "출처에 따라 ±2와 ±2.5가 갈리는 기관이 있고(가스공사·수력원자력), 지방공기업·출자출연기관은 자체 계약규정을 둘 수 있다. 공고문의 예가범위를 확인한다.",
  "link": "yeoga.html#check",
  "linkText": "목록"},
]
reg = {
    "v": 1, "builtAt": groups["builtAt"],
    "title": "발주처별 예가범위·근거",
    "warning": "개별 공고문의 예가범위가 항상 최종이다. 이 표는 발주처 유형별 기본값이며, 같은 발주처도 공고에 따라 ±2·±2.5·±3이 다르게 적힐 수 있다.",
    "rows": regs,
    "rules": [
        {"order": 1, "match": "이름에 '수자원공사'", "scope": "2.5"},
        {"order": 2, "match": "이름에 '국가철도공단' 또는 '철도시설공단'", "scope": "2.5"},
        {"order": 3, "match": "이름에 '교육청'('교육지원청'·산하 학교 포함)", "scope": "3"},
        {"order": 4, "match": "국방부·육군·해군·공군·사단·군단·부대·방위사업청으로 시작/포함", "scope": "2"},
        {"order": 5, "match": "중앙부처·청(국토교통부·해양수산부·법무부·경찰청·산림청 등)으로 시작", "scope": "2"},
        {"order": 6, "match": "국가 공기업·준정부기관(한국농어촌공사·한국전력공사·한국도로공사·LH·발전5사·한국환경공단·국립공원공단 등)", "scope": "2"},
        {"order": 7, "match": "시·도명으로 시작하고 공사·공단·재단·진흥원·테크노파크·의료원이 들어간 기관(지방공기업·출자출연)", "scope": "need"},
        {"order": 8, "match": "시·도명으로 시작하는 그 밖의 기관(본청·직속기관·시·군·구)", "scope": "3"},
        {"order": 9, "match": "지자체명 없이 '공사'·'공단'만 있는 곳(포천도시공사·서울시설공단 등)", "scope": "need"},
        {"order": 10, "match": "국립대학(제주대·춘천교대·대구교대 등) 또는 국립…기관", "scope": "2"},
        {"order": 11, "match": "주식회사·(주)·(재)·재단법인·의료법인·수협·대학교·과학기술원·연구원 등 민간·특수법인", "scope": "need"},
        {"order": 12, "match": "위 어디에도 걸리지 않음", "scope": "unknown"},
    ],
    "scopeLabels": {"2": "±2%", "2.5": "±2.5%", "3": "±3%", "need": "확인필요", "unknown": "미분류"},
    "sources": [
        {"name": "(계약예규) 예정가격 작성기준", "ver": "재정경제부계약예규 제171호, 2026.8.25. 시행",
         "url": "https://www.law.go.kr/LSW/admRulLsInfoP.do?admRulSeq=2100000284228"},
        {"name": "국방부 계약업무처리훈령", "ver": "발령 제2981호, 2024.10.24. 시행",
         "url": "https://www.law.go.kr/LSW/admRulLsInfoP.do?admRulSeq=2100000253324"},
        {"name": "지방자치단체 입찰 및 계약집행기준", "ver": "행정안전부 예규 제395호, 2026.11.6. 시행",
         "url": "https://www.mois.go.kr/frt/bbs/type001/commonSelectBoardArticle.do?bbsId=BBSMSTR_000000000016&nttId=130722"},
        {"name": "지방자치단체를 당사자로 하는 계약에 관한 법률 시행령", "ver": "대통령령 제36853호, 2026.11.24. 시행",
         "url": "https://www.law.go.kr/법령/지방자치단체를당사자로하는계약에관한법률시행령"},
    ],
}
json.dump(reg, open(f"{BASE}/data/yeoga.json", "w"), ensure_ascii=False, indent=1)

print("sample", sample)
for s in groups["summary"]:
    print(s["label"], s["orgs"], "곳", s["bids"], "건", s["kinds"])
print("unknown:", [r["name"] for r in rows if r["scope"] == "unknown"])
print("ag unknown:", [r["name"] for r in ag_rows if r["scope"] == "unknown"])
