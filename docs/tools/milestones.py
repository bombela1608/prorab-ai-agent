import re,json,glob,os
D="../"
U={}
UI=json.load(open(".build/ui.json"))
ST=json.load(open(".build/structs.json"))
for b in re.split(r"^@",open("src/units.txt").read(),flags=re.M)[1:]:
    ls=b.strip().split("\n");U[ls[0]]=dict(stack=ls[1][7:],design=[l for l in ls[2:] if l.startswith("- ")],jobs=next((l[6:] for l in ls if l.startswith("jobs: ")),None))
ops=json.load(open(".build/ops.json"));rest=json.load(open(".build/rest.json"));wf=json.load(open(".build/wf.json"))
names={"portal":"Portal","account":"Account","operator":"Operator"}
seen=set()
for f in sorted(glob.glob("src/milestones/0*.md")):
    t=open(f).read();n=os.path.basename(f)[:-3]
    t=re.sub(r"^\*\*Not included:\*\*(.*)$",lambda m:m[0]+f"\n**References:** [tech stack](../tech-stack.md), [API conventions](../api/README.md), [staff schema](../api/graphql/staff/{n}.graphql), [portal schema](../api/graphql/portal.graphql), [REST](../api/openapi.yaml), [UI guide](../ui/README.md), [wireframes](../wireframes/README.md)",t,count=1,flags=re.M)
    t=re.sub(r"^(\*\*(?:Outcome|Depends on|Not included):\*\*.*)\n(?=\*\*)",r"\1\n\n",t[:t.index("\n## ")],flags=re.M)+t[t.index("\n## "):]
    def one(m):
        u=m[1];s=m[0]
        if u not in U: return s
        seen.add(u);x=U[u];o=[f"**Stack:** {x['stack']}","**Design**\n"+"\n".join(x["design"])]
        w=[q for q in wf if q[0]==u]
        if u in UI: o.append(UI[u])
        if w: o.append("**Wireframes**\n\n"+"\n\n".join(f"![{q[2]}](../wireframes/{q[1]})" for q in w))
        a=[]
        for sc,ki,la in [("staff","Query","Staff queries"),("staff","Mutation","Staff mutations"),("staff","Subscription","Staff subscriptions")]:
            q=[o2["name"] for o2 in ops if o2["unit"]==u and o2["schema"]==sc and o2["kind"]==ki]
            if q:a.append(f"- {la}: "+", ".join(f"`{z}`" for z in q))
        for sc,la in names.items():
            q=[o2["name"] for o2 in ops if o2["unit"]==u and o2["schema"]==sc]
            if q:a.append(f"- {la} schema: "+", ".join(f"`{z}`" for z in q))
        r=[f"`{q['m']} {q['path']}`" for q in rest if q["unit"]==u]
        if r:a.append("- REST: "+", ".join(r))
        if a:o.append("**API**\n"+"\n".join(a))
        if x["jobs"]:o.append("**Background jobs:** "+x["jobs"])
        s=re.sub(r"^\*\*(New tables|Extends):\*\* .*\n\n","",s,flags=re.M)
        if ST.get(u): o.insert(next((k for k,v in enumerate(o) if v.startswith('**API**')),len(o)),ST[u].replace('**Data**\n\n','**Data**\n'))
        i=s.index("**Acceptance**");return s[:i]+"\n\n".join(o)+"\n\n"+s[i:]
    t=re.sub(r"^## (\d\.\d+) .*?(?=^## |\Z)",one,t,flags=re.M|re.S)
    open(D+"milestones/"+os.path.basename(f),"w").write(t)
assert seen==set(U),(set(U)-seen)
units=set(U); assert {o["unit"] for o in ops}<=units and {q[0] for q in wf}<=units and {r["unit"] for r in rest}<=units
# wireframe gallery
ms={os.path.basename(f)[0:2].lstrip("0"):(re.search(r"# (Milestone.*)",open(f).read())[1],os.path.basename(f)) for f in glob.glob("src/milestones/0*.md")}
g=["# Wireframes","Low-fidelity screens. They fix content, states and actions, not the final visual design. Names and numbers are sample data.","Web screens are 960 wide. Phone screens are 320 wide and show the customer portal, the mobile browser or the app. The staff menu shows all modules; a company sees only those its plan, industry and role allow."]
for k in sorted(ms):
    g.append(f"## [{ms[k][0]}](../milestones/{ms[k][1]})")
    g.append("| Unit | Screen |\n|---|---|\n"+"\n".join(f"| {q[0]} | [{q[2]}]({q[1]}) |" for q in wf if q[0][0]==k))
open(D+"wireframes/README.md","w").write("\n\n".join(g)+"\n")
# permissions
O,A,P,F,H,S="Owner","Admin","Operations","Finance","HR","Specialist"
OA=[O,A];ALL=[O,A,P,F,H,S];OP=[O,A,P];FI=[O,A,F]
own=lambda l:l+[S+" (own)"]
R={"self":ALL,"tenant.read":ALL,"tenant":OA,"tenant.close":[O],"billing":[O],"location.read":ALL,"location":OA,"history.read":[O,A,P,F,H,S+" (own)"],"member":OA,"employee.read":own([O,A,P,H]),"employee":[O,A,H],"audit":OA,"support":OA,"sso":OA,"api":OA,"integration":OA,"file":[O,A,P,F,H,S+" (own)"],
"customer.read":own([O,A,P,F]),"lead.read":own([O,A,P,F]),"quote.read":own([O,A,P,F]),"order.read":own([O,A,P,F]),"customer":own(OP),"lead":own(OP),"quote.manage":own(OP),"order.manage":own(OP),"customer.privacy":OA,"order.cancel":OP,"quote.approve":OP,"approval":[O,A,P,F],"task":own([O,A,P,F,H]),"note":own([O,A,P,F,H]),
"catalog.read":ALL,"catalog":OP,"schedule.read":own([O,A,P,H]),"schedule":OP,"shift.read":own([O,A,P,H]),"shift":[O,A,H],"invoice.read":own([O,A,P,F]),"invoice":FI,"payment.read":own([O,A,P,F]),"payment.collect":own(FI),"payment":FI,"work.perform":own(OP),"report":[O,A,P,F,H],"conversation":OP,"channel.read":OP,"channel":OP,"knowledge":OP,"ai":OP,"assistant":[O,A,P,F,H],"workflow":OP,"route":OP,
"analytics":[O,A,P,F,H],"analytics.export":OA,"analytics.manage":[O,A,P,F],"anomaly":[O,A,P,F],"stock.read":own([O,A,P,F]),"stock.move":own(OP),"stock":OP,"purchase.read":[O,A,P,F],"purchase":OP,"production.read":own([O,A,P,F]),"production.perform":own(OP),"production":OP,"delivery.read":own([O,A,P]),"delivery":OP,"finance":FI,"marketing":OP,"hiring":[O,A,H]}
perms={}
for o in ops:
    if o["schema"]=="staff": perms.setdefault(o["perm"],[]).append(o["name"])
for p in re.findall(r"x-permission: (\S+)",open(D+"api/openapi.yaml").read()): perms.setdefault(p,[])
rows=[]
for p in sorted(perms):
    r=R.get(p) or R[p.split(".")[0]]
    rows.append(f"| `{p}` | {', '.join(r) if r!=ALL else 'All'} | {', '.join('`'+x+'`' for x in perms[p]) or '—'} |")
open(D+"api/permissions.md","w").write("# Permissions\n\nPermissions of the staff schema and REST API, with the system roles that have them by default. \"Own\" means only records the person is assigned to. Analytics and reports show each role only its own area, as in [multi-tenancy](../multi-tenancy.md#access-inside-a-tenant).\n\nThe portal, account and operator schemas do not use these roles. Their access values are `public` (no sign-in), `customer`, `account` (any signed-in staff login), `operator`, and `operator.*` for restricted operator actions.\n\n| Permission | Default roles | GraphQL operations |\n|---|---|---|\n"+"\n".join(rows)+"\n")
print(len(perms),"permissions")
