import re,glob,os
D="../"
p=D+"roadmap.md"; t=open(p).read()
files=sorted(glob.glob("src/milestones/0*.md"))
tabs=[]
for l in open("src/data-model.md"):
    m=re.match(r"\| ((?:`\w+`(?:, )?)+) \| [GT] \|",l)
    if m: tabs+=re.findall(r"`(\w+)`",m[1])
units={};own={};order=[];err=[]
for f in files:
    x=open(f).read(); parts=re.split(r"^## (\d\.\d+) .*$",x,flags=re.M)
    for u,b in zip(parts[1::2],parts[2::2]): units[u]=b;order.append(u)
    n=len(parts)//2; readme=open(D+"milestones/README.md").read()
    if not re.search(re.escape(os.path.basename(f))+r"\) \| %d \|"%n,readme): err.append(("unit count",f,n))
deps={}
for u in order:
    b=units[u]
    if "**Acceptance**" not in b or "**Scope**" not in b: err.append(("missing part",u))
    dl=re.search(r"\*\*Depends on:\*\* (.*)",b)[1]
    rng=re.search(r"(\d)\.(\d+) to \d\.(\d+)",dl)
    ds=[f"{rng[1]}.{i}" for i in range(int(rng[2]),int(rng[3])+1)] if rng else re.findall(r"\d\.\d+",dl)
    deps[u]=ds
    for d in ds:
        if d not in order or order.index(d)>=order.index(u): err.append(("bad dep",u,d))
    nt=re.search(r"\*\*New tables:\*\* (.*)",b)
    for x in re.findall(r"`(\w+)`",nt[1]) if nt else []:
        if x not in tabs: err.append(("unknown table",u,x))
        if x in own: err.append(("owned twice",x,own[x],u))
        own[x]=u
def anc(u,s=None):
    s=set() if s is None else s
    for d in deps[u]:
        if d not in s: s.add(d); anc(d,s)
    return s
for u in order:
    e=re.search(r"\*\*Extends:\*\* (.*)",units[u])
    for x in re.findall(r"`(\w+)`",e[1]) if e else []:
        if x in tabs and (u,x)!=("6.4","route_stop") and own.get(x)!=u and own.get(x) not in anc(u): err.append(("extends without dependency",u,x,own.get(x)))
err+= [("unowned",x) for x in tabs if x not in own]
ms=open(D+"state-machines.md").read()
allu="".join(units.values())
for a in re.findall(r"^\| \[[^]]+\]\(#([\w-]+)\)",ms,flags=re.M):
    if f"state-machines.md#{a})" not in allu: err.append(("fsm unscheduled",a))
print(len(tabs),"tables",len(order),"units",len(own),"owned"); print(*err or ["ok"],sep="\n")

import sys; sys.exit(1 if err else 0)
