# 자체 전자조달 7개 기관 폐기물 병합

나라장터로 나오지 않는 기관의 폐기물 용역 공고·낙찰을 모아 `data/bid-index.json`·`data/analysis-summary.json`에 병합한다.

| 기관 | 수집 방식 | 원본 |
|---|---|---|
| 한국수자원공사 · LH · 방위사업청 · 한국가스공사 | 공공데이터포털 OpenAPI | `artifacts/self-proc/raw/` |
| 한국도로공사(ebid.ex.co.kr) · 한국전력공사(srm.kepco.net) · 국가철도공단(ebid.kr.or.kr) | 비로그인 화면 수집 | `artifacts/self-proc/{ex,kepco,kr}/` |

- `collect_selfproc.py` — OpenAPI 4개 기관 수집(재개 가능, 일일 한도에서 스스로 멈춤)
- `build_merge.py` — 7개 기관 정제·중복대조 → `artifacts/self-proc/merged-preview/`
- `apply_open.py` — 진행 중 공고를 `data/customer-notices.json` open 목록에 합침(우리 접두어 행은 매번 교체)
- `build_analysis4.py` — `artifacts/g2b-openg/build_analysis4.py`의 사본. `artifacts/g2b-openg/extra_bids.jsonl`(병합분)이 있으면 색인·요약에 함께 넣는다
- `run_all.sh` — 위 단계를 순서대로 실행

병합 기준(2026-12-16 사용자 지시): 업무구분 용역 + (공고명에 `폐기물` 또는 폐기물 성질 물질어(오니·슬러지·소각·재활용·분뇨·정화조·수거·폐콘크리트·폐아스콘·폐유·폐수·폐합성수지·오염토·폐토사·쓰레기·부유물·침목·폐목재) + 처리 동작). 설비·기기 구매/제작/납품/설치/임차, 점검·정비·감리·설계, `청소`만 있는 용역은 제외하고 `excluded.jsonl`에 사유를 남긴다.

`no`에는 출처 접두어(`LH-`, `KWATER-`, `D2B-`, `KOGAS-`, `EX-`, `KEPCO-`, `KR-`)를 붙여 나라장터 번호와 섞이지 않게 한다. 방위사업청 번호는 부서별 일련번호를 해마다 다시 쓰므로 `D2B-<연도>-<번호>`로 유일하게 만든다.
