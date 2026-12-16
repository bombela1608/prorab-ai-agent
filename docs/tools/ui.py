import re,json,sys
from collections import OrderedDict
R="../";ERR=[]
comp=OrderedDict();g=None
for l in open("src/components.txt"):
    l=l.strip()
    if l.startswith("# "): g=l[2:]
    elif l: n,p,pr,st=[x.strip() for x in l.split("|")];comp[n]=(g,p,pr,st)
ops=json.load(open(".build/ops.json"));rest=json.load(open(".build/rest.json"));wf=json.load(open(".build/wf.json"))
by={};[by.setdefault(o["schema"],{}).setdefault(o["name"],o["unit"]) for o in ops]
paths={f"{r['m']} {r['path']}" for r in rest}
W={(u,n[len(u)+1:-4]):(n,t) for u,n,t in wf};seen=set();U=OrderedDict();nav=[];used=set();opsused=set()
SUR={"":["staff"],"account":["account"],"portal":["portal"],"ops":["operator"],"app":["staff","portal","account"],"widget":[]}
key=lambda u:tuple(map(int,u.split(".")))
for l in open("src/ui.txt"):
    l=l.rstrip("\n")
    if l.startswith("@"): u=l[1:];U[u]=[];continue
    if not l: continue
    w,route,title,cs,os_,beh=[x.strip() for x in l.split("|")]
    if w!="-":
        if (u,w) not in W: ERR.append((u,"wireframe",w));continue
        seen.add((u,w));f,title=W[u,w];t=f"[{title}](../wireframes/{f})"
    else: t=title
    for c in cs.split(", "):
        if c not in comp: ERR.append((u,w,"component",c))
        used.add(c)
    s=route.split(":")[0] if ":" in route else ""
    out=[]
    if os_.startswith("REST "):
        if os_[5:] not in paths: ERR.append((u,w,"rest",os_))
        out=[f"`{os_[5:]}`"]
    else:
        for o in os_.split(", "):
            hit=next((x for x in SUR[s] if o in by[x]),None)
            if not hit: ERR.append((u,w or title,"operation",o));continue
            if key(by[hit][o])>key(u): ERR.append((u,w or title,"operation from later unit",o,by[hit][o]))
            opsused.add((hit,o));out.append(f"`{o}`")
    U[u].append(f"| {t} | `{route}` | {', '.join(f'[`{c}`](../ui/components.md#{c.lower()})' for c in cs.split(', '))} | {', '.join(out)} | {beh} |")
    nav.append((s or "staff",route,title,u))
for k in W:
    if k not in seen: ERR.append(("wireframe without UI row",k))
for c in comp:
    if c not in used and comp[c][0] not in("Structure","Action and feedback","Input","Data display"): ERR.append(("component unused",c))
json.dump({u:"**UI**\n\n| Screen | Route | Components | Data | Behaviour |\n|---|---|---|---|---|\n"+"\n".join(r) for u,r in U.items()},open(".build/ui.json","w"))
o=["# Components","The component library in `src/ui`. Props are the important ones, not all. States are in addition to the ones every component has: default, hover, focus, disabled.","Each component has a Storybook page with all states in light theme, in English and Spanish, and at 320 px and 1280 px."]
g=None
for n,(gr,p,pr,st) in comp.items():
    if gr!=g: o.append(f"## {gr}");g=gr
    o.append(f"### {n}\n\n{p}.\n\n- Props: {pr}\n- States: {st}")
open(R+"ui/components.md","w").write("\n\n".join(o)+"\n")
names=[("staff","Staff app",f"`https://app.<platform>/t/{{slug}}` followed by the route"),("account","Login and companies","`https://app.<platform>/account`"),("portal","Customer portal","`https://{tenant host}`"),("app","Mobile app","Screens of the Flutter app"),("widget","Website chat","Iframe on the company's website"),("ops","Operator console","`https://ops.<platform>`")]
import glob,os
ms={os.path.basename(f)[1]:os.path.basename(f) for f in glob.glob("src/milestones/0*.md")}
o=["# Screens and routes","Every screen, its route and the unit that builds it. Components, data and behaviour are in the UI table of the unit."]
for k,t,h in names:
    rows=[(r.split(":",1)[1] if ":" in r else r,ti,u) for s,r,ti,u in nav if s==k]
    o.append(f"## {t}\n\nAddress: {h}.\n\n| Route | Screen | Unit |\n|---|---|---|\n"+"\n".join(f"| `{r}` | {ti} | [{u}](../milestones/{ms[u[0]]}) |" for r,ti,u in rows))
open(R+"ui/screens.md","w").write("\n\n".join(o)+"\n")
print("screens",len(nav),"components",len(comp),"operations without a screen",len([1 for o in ops if o["kind"]!="Subscription" and (o["schema"],o["name"]) not in opsused]))
print(*ERR or ["ok"],sep="\n");sys.exit(1 if ERR else 0)
