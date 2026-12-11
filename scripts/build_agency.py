import json, collections, statistics as st, html
A=json.load(open('data/analysis.json',encoding='utf-8'))
bids=A['bids']
det={}
for line in open('../artifacts/g2b-openg/detail.jsonl'.replace('jsonl','jsonl'),encoding='utf-8'):
    d=json.loads(line); det[(d['no'],d['ord'])]=d
C=88.0
agg=collections.defaultdict(lambda:{'bids':0,'p':0,'dev':[],'win':[],'fav':collections.Counter()})
for b in bids:
    a=agg[b['ag']]
    a['bids']+=1
    for p in b['p']:
        t=p[2]
        if t is None: continue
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
rows.sort(key=lambda r:(-r['bids'],-r['p']))
json.dump({'v':1,'builtAt':'2026-12-12','center':C,'rows':rows},open('data/agency.json','w',encoding='utf-8'),ensure_ascii=False,separators=(',',':'))
print(len(rows))
for r in rows[:12]: print(r['ag'], r['bids'], r['p'], r['mean'], r['sd'], r['fav'], r['win'])
