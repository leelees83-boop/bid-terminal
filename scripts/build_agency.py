import json, collections, statistics as st, html
A=json.load(open('../artifacts/g2b-openg/build/analysis-full.json',encoding='utf-8'))
bids=A['bids']
det={}
import os as _os
for _fn in ('detail.jsonl','detail_2025.jsonl','detail_2024.jsonl','detail_2023.jsonl','detail_2022.jsonl'):
    _p='../artifacts/g2b-openg/'+_fn
    if not _os.path.exists(_p): continue
    for line in open(_p,encoding='utf-8'):
        d=json.loads(line); det[(d['no'],d['ord'])]=d
C=88.0
agg=collections.defaultdict(lambda:{'bids':0,'p':0,'dev':[],'win':[],'fav':collections.Counter()})
for b in bids:
    a=agg[b['ag']]
    a['bids']+=1
    d0=det.get((b['no'],b['ord']))
    # 투찰률(bdrt)은 analysis.json v3 p[]에 없다(경량화). 원본 detail에서 읽는다.
    for p in (d0['p'] if d0 else []):
        t=p.get('t')
        if t is None or not (40<=t<=130): continue
        d=round(t-C,2); a['p']+=1; a['dev'].append(d); a['fav'][round(d*100)]+=1
    d0=det.get((b['no'],b['ord']))
    if d0:
        w=[p for p in d0['p'] if p.get('r')==1]
        if w and w[0].get('t') is not None: a['win'].append(round(w[0]['t']-C,2))
rows=[]
for k,a in agg.items():
    if a['p']<30: continue
    fav=max(a['fav'].items(), key=lambda kv:(kv[0] and kv[1], kv[1]))[0]/100
    rows.append({'ag':k,'bids':a['bids'],'p':a['p'],
                 'mean':round(sum(a['dev'])/len(a['dev']),2),
                 'sd':round(st.pstdev(a['dev']),2),
                 'fav':fav,'favN':max(a['fav'].values()),
                 'win':round(sum(a['win'])/len(a['win']),2) if a['win'] else None,'winN':len(a['win'])})
def kind(ag):
    if ag.endswith('교육청'): return '교육청'
    if ag.endswith(('광역시','특별시','특별자치시','특별자치도','도')) and not ag.startswith(('한국','대한')): return '지자체'
    if ag.startswith(('주식회사','재단법인')) or ag.endswith(('대학교','과학기술원','테크노파크')): return '기타'
    if ag.endswith(('공사','공단','공공기관','관리원','테크')): return '공기업'
    if ag.endswith(('부','청','처','위원회')): return '중앙부처'
    return '공기업'
rows.sort(key=lambda r:(-r['bids'],-r['p']))
for r in rows:
    r['kind']=kind(r['ag'])
    # 그 발주처 안에서 + 쪽과 − 쪽 비중
    a=agg[r['ag']]; pos=sum(v for k,v in a['fav'].items() if k>0); neg=sum(v for k,v in a['fav'].items() if k<0); tot=pos+neg or 1
    r['posPct']=round(pos/tot*100); r['negPct']=round(neg/tot*100)
groups={}
for r in rows:
    g=groups.setdefault(r['kind'],{'bids':0,'p':0,'pos':0,'neg':0,'fav':collections.Counter()})
    g['bids']+=r['bids'] if 'bids_orig' in r else r['bids']; g['p']+=r['p']
    a=agg[r['ag']]
    g['pos']+=sum(v for k,v in a['fav'].items() if k>0); g['neg']+=sum(v for k,v in a['fav'].items() if k<0)
    g['fav'].update(a['fav'])
for k,g in groups.items():
    t=g['pos']+g['neg'] or 1
    g['posPct']=round(g['pos']/t*100); g['negPct']=round(g['neg']/t*100)
    g['fav']=max(g['fav'].items(), key=lambda kv:(kv[0] and kv[1], kv[1]))[0]/100
json.dump({'v':2,'builtAt':'2026-12-12','center':C,'rows':rows,'groups':groups},open('data/agency.json','w',encoding='utf-8'),ensure_ascii=False,separators=(',',':'))
print(len(rows))
for r in rows[:12]: print(r['ag'], r['bids'], r['p'], r['mean'], r['sd'], r['fav'], r['win'])
