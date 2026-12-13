"""Cross-format scene contract. Keep the legacy full graph diff as a separate artifact."""
import argparse
import json
from collections import Counter
from placements import DEFAULT_DIR, verify, read, digest

def check(name):
    report = verify(DEFAULT_DIR, "control", name)
    (DEFAULT_DIR / (name+"-graph.json")).write_text(json.dumps(report,indent=2),encoding="utf8")
    diagnostics = ["declaredTransforms","rootIdentity","fixedRootMatrices","sceneCounts"]
    failures = [f for f in report["failures"] if not any(f.startswith("candidate."+phase+"."+key+":") for phase in ("initial","idle") for key in diagnostics)]
    ref=read(DEFAULT_DIR,"control","initial")
    def rows(s):
        # Internal skin units and split attachment groups have no authored transform.
        # The complete list of authored transforms (including the charm anchors)
        # remains ordered and must match exactly, even for two identical models.
        return {
          "tlas":s["tlas"],"geometry":s["arrays"],"decor":s["decor"],"guardians":s["guardians"],
          "pets":s["pets"],"starts":s["starts"],"walker":[s["walker"]],
          "declared":[n[2:] for n in s["nodes"] if any(i is not None for i in n[2:])],
          "content":[s["mesh"],s["skinned"],s["stats"]["totalTris"],s["stats"]["totalInstances"]],
        }
    baseline=rows(ref)
    assert [len(baseline[k]) for k in ["tlas","decor","guardians","pets"]]==[5406,16,9,1]
    assert len({r[0] for r in ref["decor"]})==16
    assert len({r[15] for r in ref["tlas"]})==5406
    checks={}
    for phase in ["initial","idle"]:
        measured=read(DEFAULT_DIR,name,phase)
        assert measured["seams"] and measured["skinned"]==10
        actual=rows(measured)
        counts={}
        for k,a in baseline.items():
            b=actual[k]
            if isinstance(a,dict):
                mismatch=int(a!=b)
            else:
                mismatch=sum(x!=y for x,y in zip(a,b))+abs(len(a)-len(b))
            counts[k]=mismatch
            if mismatch: failures.append(phase+" "+k+" "+str(mismatch))
        checks[phase]={"placementDifferences":counts,"sha256":digest(actual),
                       "objects":measured["objects"],"nodes":len(measured["nodes"])}
    return {"passed":not failures,"failures":failures,"referenceSHA256":digest(baseline),
            "legacyGraph":name+"-graph.json","graphIdentical":report["passed"],
            "internalDifferences":report["checksWithDifferences"],"controlObjects":ref["objects"],
            "counts":{k:len(v) for k,v in baseline.items()},"checks":checks}

if __name__=="__main__":
    parser=argparse.ArgumentParser()
    parser.add_argument("candidate")
    args=parser.parse_args()
    result=check(args.candidate)
    body=json.dumps(result,indent=2)
    print(body)
    (DEFAULT_DIR/(args.candidate+"-placements.json")).write_text(body,encoding="utf8")
    raise SystemExit(0 if result["passed"] else 1)
