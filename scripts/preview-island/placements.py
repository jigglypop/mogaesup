"""Compare locally captured @ydh2244 scene and Hand placement evidence.

Run after capture.mjs has saved both control and candidate initial/idle pairs.
This script makes no network requests. The control defines the reference poses,
including which child transforms are animated between the two observations.
"""
from __future__ import annotations

import argparse
import hashlib
import json
import math
import sys
from collections import Counter
from pathlib import Path


DEFAULT_DIR = Path(__file__).resolve().parents[2] / ".data" / "checks"
BUFFERS = {"blas.allTriWords", "blas.allNodeWords", "meshlets", "shore.samples", "atlas.words"}


def read(directory, name, suffix):
    return json.loads((directory / f"{name}-{suffix}.json").read_text(encoding="utf-8"))


def digest(values):
    data = json.dumps(values, sort_keys=True, separators=(",", ":"), allow_nan=False)
    return hashlib.sha256(data.encode()).hexdigest()


def finite(values, length):
    return len(values) == length and all(type(v) in (float, int) and math.isfinite(v) for v in values)


def actor_path(path, pet_paths):
    return any(path == p or path.startswith(p + "/") for p in pet_paths)


def collider(body):
    """Kinematic centers follow a pet that already started roaming while WASM loaded."""
    center, *shape = body["args"]
    initial = body["initial"]
    if body["method"] == "addKinematicCapsule":
        center = {"y": center["y"]}
        initial = initial[1:2] + initial[3:]
    return [body["id"], body["handle"], body["raw"], body["method"], center, shape, initial]


def verify(directory, control, candidate):
    failures = []
    differences = {}

    def require(condition, message):
        if not condition:
            failures.append(message)

    def compare(label, expected, actual):
        # Preserve ordering and multiplicity. Two identical-looking items may
        # be distinct placed instances and must never collapse into a set.
        count = sum(x != y for x, y in zip(expected, actual)) + abs(len(expected) - len(actual))
        differences[label] = count
        if count:
            first = next((i for i, (x, y) in enumerate(zip(expected, actual)) if x != y),
                         min(len(expected), len(actual)))
            failures.append(f"{label}: {count} differences, first row {first}")

    pairs = [(read(directory, side, "initial"), read(directory, side, "idle"))
             for side in (control, candidate)]
    ref, later = pairs[0]
    pet_paths = [pet["path"] for pet in ref["pets"]]
    live = {a[0] for a, b in zip(ref["roots"], later["roots"])
            if a[4:] != b[4:] or actor_path(a[0], pet_paths)}

    def groups(snapshot):
        inputs = snapshot["inputs"]
        bodies = snapshot["physics"]["bodies"]
        return {
            "world": snapshot["tlas"],
            "decor": snapshot["decor"],
            "guardians": snapshot["guardians"],
            "petSpawn": snapshot["pets"],
            "walkerStart": [snapshot["walker"]] if snapshot["walker"] else [],
            "starts": [snapshot["starts"]],
            "declaredTransforms": snapshot["nodes"],
            "rootIdentity": [r[:4] for r in snapshot["roots"]],
            "fixedRootMatrices": [r for r in snapshot["roots"] if r[0] not in live],
            "sceneCounts": [snapshot[k] for k in ("objects", "mesh", "skinned")] +
                           [snapshot["stats"][k] for k in ("totalTris", "totalInstances")],
            "geometryBuffers": sorted(snapshot["arrays"].items()),
            "colliders": [collider(b) for b in bodies],
            "nonKinematicBounds": [[b[k] for k in ("initial", "pose", "min", "max")]
                                   for b in bodies if b["method"] != "addKinematicCapsule"],
            **{f"input.{k}": v if isinstance(v, list) and k != "tree" else [v]
               for k, v in inputs.items()},
        }

    baseline = groups(ref)
    require(ref["inputs"]["homes"][0][0] == "ydh2244", "unexpected island")
    require(all(ref[k] for k in ("tlas", "decor", "guardians", "pets", "nodes", "starts")),
            "incomplete control capture")
    require(BUFFERS.issubset(ref["arrays"]) and all(n > 0 and len(h) == 64 for n, h in ref["arrays"].values()),
            "missing geometry buffers")
    require(len(ref["tlas"]) == ref["stats"]["totalInstances"] == len({row[15] for row in ref["tlas"]}),
            "duplicate or missing world instance")
    require(all(len(row) == 18 and finite(row[:17], 17) for row in ref["tlas"]), "incomplete world transform")
    require(all(finite(d[1:], 16) for d in ref["decor"]), "invalid decor matrix")
    require(all(finite(g["matrix"], 16) and finite(g["scale"], 3) and math.isfinite(g["facing"])
                for g in ref["guardians"]), "invalid guardian transform")
    for pet in ref["pets"]:
        require(pet["position"] == ref["starts"][f"pet-{pet['index']}"] and finite(pet["position"], 3)
                and finite(pet["scale"], 3) and math.isfinite(pet["facing"]), "invalid original pet spawn")
    counts = Counter(b["method"] for b in ref["physics"]["bodies"])
    require(counts["addStaticBox"] and counts["addDynamicSphere"] and counts["addKinematicCapsule"],
            "missing island colliders")

    runs = {}
    responses = []
    for side, (start, idle) in zip(("control", "candidate"), pairs):
        trace = read(directory, control if side == "control" else candidate, "trace")
        require(not trace["errors"], side + " browser errors")
        require(all(r[0] < 400 for r in trace["requests"]), side + " failed requests")
        hashes = sorted({(r[1], r[2]) for r in trace["requests"] if len(r) == 3})
        require(any(path.endswith("/saju/care") for path, _ in hashes), side + " missing care response")
        responses.append(hashes)
        first, last = start["physics"], idle["physics"]
        require(last["steps"] > first["steps"] >= 60 and idle["actors"] > start["actors"],
                side + " missing idle interval")
        for when, sample in (("initial", start), ("idle", idle)):
            label = f"{side}.{when}"
            obs = groups(sample)
            require(obs.keys() == baseline.keys(), label + " scene data keys")
            if sample is not ref:
                for key in baseline:
                    compare(f"{label}.{key}", baseline[key], obs.get(key, []))
            require(all(finite(r[4:], 16) for r in sample["roots"]), label + " invalid root pose")
            sim = sample["physics"]
            require(sim["island"] == "ydh2244" and sim["backend"] == "cce" and sim["ready"],
                    label + " missing Thousand-Hand simulation")
            for b in sim["bodies"]:
                prefix = f"{label}.handle{b['handle']}"
                require(all(finite(b[key], 7) for key in ("initial", "pose", "min", "max")),
                        prefix + " invalid pose")
                center = b["args"][0]
                require(all(abs(center[axis] - b["initial"][i]) <= 1 / 65536
                            for i, axis in enumerate("xyz")), prefix + " native center differs from allocation")
                if b["method"] == "addStaticBox":
                    require(b["initial"] == b["pose"] == b["min"] == b["max"] and b["changed"] == 0,
                            prefix + " moved static collider")
                elif b["method"] == "addKinematicCapsule":
                    # Horizontal motion is intentionally driven by the live roaming controller.
                    require(all(b["initial"][i] == b["min"][i] == b["max"][i] == b["pose"][i]
                                for i in (1, 3, 4, 5, 6)), prefix + " kinematic height or rotation changed")
                else:
                    require(b["lastChange"] <= 60, prefix + " did not settle within first second")
        for a, b in zip(first["bodies"], last["bodies"]):
            if b["method"] != "addKinematicCapsule":
                require(a == b, f"{side} body {b['handle']} moved after settling")
        ball = next(b for b in last["bodies"] if b["id"] == "ball")
        runs[side] = {
            "steps": [first["steps"], last["steps"]],
            "visibleIncludingAnimatedEffects": [start["visible"], idle["visible"]],
            "staticBodiesMoved": sum(b["changed"] != 0 for b in last["bodies"] if b["method"] == "addStaticBox"),
            "ball": {"atCreation": ball["initial"][:3], "atRest": ball["pose"][:3], "lastChange": ball["lastChange"]},
            "movingCapsulesAtAllocation": [b["initial"][:3] for b in first["bodies"] if b["method"] == "addKinematicCapsule"],
        }
    compare("responseHashes", *responses)
    return {
        "passed": not failures,
        "checksWithDifferences": {k: v for k, v in differences.items() if v},
        "failures": failures,
        "referenceRows": {k: len(v) for k, v in baseline.items()},
        "geometryBytes": sum(row[0] for row in ref["arrays"].values()),
        "referenceSHA256": digest(baseline),
        "candidateSHA256": digest(groups(pairs[1][0])),
        "candidateIdleSHA256": digest(groups(pairs[1][1])),
        "initialChangedRows": {k: differences[f"candidate.initial.{k}"] for k in baseline},
        "checkedResponseHashes": len(responses[0]),
        "colliderTypes": dict(counts),
        "runs": runs,
        "sourceOfSpawn": "Mounted holder before first animation. Kinematic XZ follows live AI after loading.",
        "animatedRootMatricesExcluded": sorted(live),
    }


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--directory", type=Path, default=DEFAULT_DIR)
    parser.add_argument("--control", default="control")
    parser.add_argument("--candidate", default="candidate")
    parser.add_argument("--report", type=Path)
    args = parser.parse_args()
    if args.control == args.candidate:
        parser.error("control and candidate must be distinct captures")
    try:
        result = verify(args.directory, args.control, args.candidate)
    except (OSError, ValueError, TypeError, IndexError, KeyError, StopIteration) as exc:
        print(f"Invalid capture data: {type(exc).__name__} {exc}", file=sys.stderr)
        return 2
    output = json.dumps(result, indent=2, ensure_ascii=False)
    if args.report:
        args.report.write_text(output + "\n", encoding="utf-8")
    print(output)
    return 0 if result["passed"] else 1


if __name__ == "__main__":
    raise SystemExit(main())
