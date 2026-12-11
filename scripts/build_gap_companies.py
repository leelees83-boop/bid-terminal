import json, collections, os
A=json.load(open('data/analysis.json',encoding='utf-8'))
bids=A['bids']
det={}
for line in open('../artifacts/g2b-openg/detail.jsonl',encoding='utf-8'):
    d=json.loads(line)
    det[(d['no'],d['ord'])]=d
idx={}; comps=[]; rows=[]; miss=0; nomatch=0
for b in bids:
    d=det.get((b['no'],b['ord']))
    byamt=collections.defaultdict(list)
    if d:
        for p in d['p']:
            byamt[p.get('a')].append(p)
    row=[]
    for q in b['p']:
        amt,t=q[1],q[2]
        cand=byamt.get(amt) or []
        p=None
        for c in cand:
            if c.get('t') is not None and abs(c['t']-t)<0.05:
                p=c; break
        if p is None and cand: p=cand[0]
        if p is None:
            nomatch+=1; continue
        key=(p.get('n') or '', p.get('b') or '')
        if key not in idx:
            idx[key]=len(comps); comps.append([key[0],key[1]])
        row.append(idx[key]); row.append(int(round(t*100)))
    if not d: miss+=1
    rows.append(row)
print('bids',len(bids),'nobase',miss,'unmatched_rows',nomatch,'companies',len(comps))
json.dump({"v":1,"builtAt":"2026-12-12","note":"업체명·사업자번호와 투찰률×100",
           "companies":comps,"bids":rows},
          open('data/gap-companies.json','w',encoding='utf-8'),ensure_ascii=False,separators=(',',':'))
print('bytes',os.path.getsize('data/gap-companies.json'))
