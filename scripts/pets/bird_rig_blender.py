"""A skeleton for a static chibi bird GLB: a body, a head, two wings, a tail and two legs, each with the skin that
moves with it. No clips: the app moves the joints itself (frontend/src/pets/flypet/birdRig.ts).

Blender axes after glTF import: +X = the bird's left, -Y = front, +Z = up.
Input: a JSON file with `source` (GLB), `output` (directory) and `attempt` (the caller's nonce), as the studio's dog rig
takes (backend/src/services/animal_standard_rig_blender.py).
Output: motions-standard.glb, then standard.json (the landmarks found and how much skin each joint has) as the
completion seal: it repeats the attempt and the digests of the source and the GLB. A shape the rig cannot read writes
error.json with a fixed code instead.

How the parts are found. A plush bird is a body with a head on it; everything else stands out of those two. Slice by
slice from the belly up, the body's own outline is an ellipse on the midline, fitted to the skin nearest the middle in
every direction: a wing or a tail only ever adds to an outline, so what bulges out of the ellipse counts for little in
its fit. The neck is the slice where that outline is smallest between the body's widest and the head's. Below the neck,
skin outside the outline is a wing at either side and the tail behind; under the belly it is a leg; above the neck all
of it is head, beak and crest included.
"""
import hashlib
import json
import sys
from pathlib import Path

import bpy
import numpy as np
from mathutils import Vector, kdtree

args = json.loads(Path(sys.argv[sys.argv.index('--') + 1]).read_text(encoding='utf8'))
out = Path(args['output'])
out.mkdir(parents=True, exist_ok=True)


def sha256(path):
    return hashlib.sha256(Path(path).read_bytes()).hexdigest()


def fail(code, **detail):
    """Stop with a fixed failure code the caller can report; never a path or a traceback."""
    (out / 'error.json').write_text(json.dumps({'attempt': args.get('attempt'), 'code': code, **detail}), encoding='utf8')
    raise RuntimeError(code)


source_sha256 = sha256(args['source'])
bpy.ops.wm.read_factory_settings(use_empty=True)
bpy.ops.import_scene.gltf(filepath=args['source'])
meshes = [o for o in bpy.context.scene.objects if o.type == 'MESH' and len(o.data.vertices)]
if not meshes:
    fail('mesh_missing')
bpy.ops.object.select_all(action='DESELECT')
for obj in meshes:
    world = obj.matrix_world.copy(); obj.parent = None; obj.matrix_world = world
    obj.select_set(True)
bpy.context.view_layer.objects.active = meshes[0]
bpy.ops.object.transform_apply(location=True, rotation=True, scale=True)
if len(meshes) > 1:
    bpy.ops.object.join()
mesh = bpy.context.view_layer.objects.active
for obj in list(bpy.context.scene.objects):
    if obj is not mesh:
        bpy.data.objects.remove(obj, do_unlink=True)

n = len(mesh.data.vertices)
co = np.empty(n * 3); mesh.data.vertices.foreach_get('co', co); co = co.reshape(n, 3)
lo, hi = co.min(0), co.max(0)
H, W, L = hi[2] - lo[2], hi[0] - lo[0], hi[1] - lo[1]
if min(H, W, L) < 1e-5:
    fail('mesh_degenerate')
cx = (lo[0] + hi[0]) / 2


def skin_points(count=240_000):
    """Points spread evenly over the skin, the same ones every run: its triangles by area. (Its vertices crowd where
    the model has detail and are few on a smooth crown, so they would not show an outline evenly.)"""
    mesh.data.calc_loop_triangles()
    corners = np.empty(len(mesh.data.loop_triangles) * 3, dtype=np.int64)
    mesh.data.loop_triangles.foreach_get('vertices', corners)
    a, b, c = (co[corners.reshape(-1, 3)[:, k]] for k in range(3))
    area = np.linalg.norm(np.cross(b - a, c - a), axis=1)
    if area.sum() <= 0:
        return co
    rng = np.random.default_rng(0)
    picked = rng.choice(len(area), count, p=area / area.sum())
    u, v = np.sqrt(rng.random(count))[:, None], rng.random(count)[:, None]
    return (1 - u) * a[picked] + u * (1 - v) * b[picked] + u * v * c[picked]


pts = skin_points()

# 1. The belly: the lowest skin on the midline. Under it there are only the legs, one at either side.
on_midline = np.abs(pts[:, 0] - cx) < .04 * W
if on_midline.sum() < 50:
    fail('body_not_found')
belly = float(np.percentile(pts[on_midline, 2], 1))
if belly > lo[2] + .45 * H:
    fail('body_not_found')

# 2. The body's own outline, slice by slice.
STEP = .01 * H


def outline(xy):
    """One slice's outline as an ellipse on the midline: (the y of its centre, its half-width, its half-depth), or
    None for a slice with too little skin to read."""
    if len(xy) < 80:
        return None
    x, y = xy[:, 0] - cx, xy[:, 1]
    # A circle through the front of the slice, where nothing stands out of a bird's body: its centre and radius.
    front = y < np.percentile(y, 35)
    design = np.stack([2 * y[front], np.ones(front.sum())], 1)
    solved, *_ = np.linalg.lstsq(design, x[front] ** 2 + y[front] ** 2, rcond=None)
    centre, radius = solved[0], np.sqrt(max(solved[1] + solved[0] ** 2, 1e-12))
    if not np.isfinite(radius) or radius < .02 * H or radius > .8 * max(W, L):
        centre, radius = (y.min() + y.max()) / 2, (np.ptp(y) + np.ptp(x)) / 4
    # The skin nearest that centre in every direction.
    angle = np.arctan2(y - centre, x)
    far = np.hypot(x, y - centre)
    bins = np.floor((angle + np.pi) / (2 * np.pi) * 72).astype(int) % 72
    ex, ey = [], []
    for k in range(72):
        inside = bins == k
        if inside.sum() >= 4:
            near = np.percentile(far[inside], 4)
            middle = -np.pi + (k + .5) * 2 * np.pi / 72
            ex.append(near * np.cos(middle)); ey.append(centre + near * np.sin(middle))
    if len(ex) < 36:
        return None
    ex, ey = np.array(ex), np.array(ey)
    best = (centre, radius, radius)
    for _ in range(10):
        cy, a, b = best
        outside = np.hypot(ex / a, (ey - cy) / b) - 1
        weight = np.where(outside < .04, 1.0, np.exp(-((outside - .04) / .08) ** 2))
        design = np.stack([ex * ex, ey * ey, ey], 1) * weight[:, None]
        solved, *_ = np.linalg.lstsq(design, weight, rcond=None)
        p, q, r = solved
        if p <= 0 or q <= 0:
            break
        cy = -r / (2 * q)
        scale = 1 + q * cy * cy
        a, b = np.sqrt(scale / p), np.sqrt(scale / q)
        if not (.4 * radius < a < 1.8 * radius and .4 * radius < b < 1.8 * radius):
            break
        best = (cy, a, b)
    return best


levels = np.arange(belly + STEP, hi[2] - STEP, STEP)
found = [outline(pts[np.abs(pts[:, 2] - z) < .8 * STEP][:, :2]) for z in levels]
known = [i for i, ring in enumerate(found) if ring is not None]
if len(known) < 20:
    fail('body_not_found')
rings = np.array([found[min(known, key=lambda k: abs(k - i))] for i in range(len(levels))])
# A slice read wrong (a tail filling its back half) is evened out by the slices beside it.
rings = np.array([np.median(rings[max(0, i - 3):i + 4], axis=0) for i in range(len(rings))])
area = rings[:, 1] * rings[:, 2]
height = (levels - lo[2]) / H

# 3. The neck: where the outline is smallest between the body's widest slice and the head's.
low, high = height < .45, height >= .45
if not low.any() or not high.any():
    fail('head_not_found')
body_at = int(np.argmax(np.where(low, area, -1)))
head_at = int(np.argmax(np.where(high, area, -1)))
if head_at - body_at < 6:
    fail('head_not_found')
neck_at = body_at + int(np.argmin(area[body_at:head_at + 1]))
neck = float(levels[neck_at])
# A bird that is one ball has no waist: its head is then the upper part of the ball.
if area[neck_at] > .93 * min(area[body_at], area[head_at]):
    neck_at = int(np.argmin(np.abs(height - .5)))
    neck = float(levels[neck_at])


def ring_at(z):
    return rings[np.clip(np.round((z - levels[0]) / STEP).astype(int), 0, len(rings) - 1)]


def beyond(points):
    """How far outside the body's own outline each point is, in metres (negative inside it)."""
    cy, a, b = ring_at(points[:, 2]).T
    reach = np.hypot((points[:, 0] - cx) / a, (points[:, 1] - cy) / b)
    return (reach - 1) * np.minimum(a, b)


# 4. The legs: what is under the belly. Their middles, left and right.
under = pts[pts[:, 2] < belly]
feet = {}
for side, sign in (('L', 1), ('R', -1)):
    mine = under[(under[:, 0] - cx) * sign > 0]
    if len(mine) < 30:
        fail('legs_not_found')
    feet[side] = mine
leg_x = min(abs(np.median(feet[side][:, 0]) - cx) for side in feet)
body_cy = float(np.median(rings[:max(neck_at, 1), 0]))
body_b = float(np.max(rings[:max(neck_at, 1), 2]))
body_a = float(np.max(rings[:max(neck_at, 1), 1]))


def parts(points):
    """Which part each point belongs to: head, body, wing_L, wing_R, tail, leg_L or leg_R."""
    x, y, z = points[:, 0] - cx, points[:, 1], points[:, 2]
    part = np.full(len(points), 'body', dtype=object)
    out_by = beyond(points)
    stands_out = out_by > max(.012 * H, .06 * min(body_a, body_b))
    cy, a, b = ring_at(z).T
    side = np.abs(x) > .5 * a
    below, above = z < belly + .5 * STEP, z >= neck
    # Under the belly: the legs, but a wing tip or a tail that hangs lower than the belly is still wing or tail.
    wide = np.abs(x) > max(2.2 * leg_x, .8 * body_a)
    behind = y > body_cy + .75 * body_b
    part[below] = np.where(x[below] > 0, 'leg_L', 'leg_R')
    part[below & wide] = np.where(x[below & wide] > 0, 'wing_L', 'wing_R')
    part[below & behind & ~wide] = 'tail'
    # Between the belly and the neck: wings at the sides, the tail behind.
    between = ~below & ~above
    part[between & stands_out & side] = np.where(x[between & stands_out & side] > 0, 'wing_L', 'wing_R')
    part[between & stands_out & ~side & (y > cy)] = 'tail'
    part[above] = 'head'
    return part


part = parts(co)
counts = {name: int((part == name).sum()) for name in ('head', 'body', 'wing_L', 'wing_R', 'tail', 'leg_L', 'leg_R')}
sample = parts(pts)
share = {name: float((sample == name).mean()) for name in counts}
for name in ('wing_L', 'wing_R'):
    if share[name] < .004 or counts[name] < 20:
        fail('wings_not_found', wing=name)
for name in ('leg_L', 'leg_R'):
    if counts[name] < 10:
        fail('legs_not_found', leg=name)
if counts['head'] < 50 or counts['body'] < 50:
    fail('body_not_found')
# A wing much smaller than the other was read wrong on one side.
if min(share['wing_L'], share['wing_R']) < .35 * max(share['wing_L'], share['wing_R']):
    fail('wings_not_found', wing='uneven')

# 5. Joints.
neck_ring = rings[neck_at]
hips = Vector((cx, body_cy, belly + .02 * H))
neck_joint = Vector((cx, float(neck_ring[0]), neck))
crown = Vector((cx, float(rings[head_at][0]), hi[2]))
joints = {'body': (hips, neck_joint), 'head': (neck_joint, neck_joint.lerp(crown, .7))}
for side, sign in (('L', 1), ('R', -1)):
    wing = pts[sample == f'wing_{side}']
    # The shoulder: the top of the wing, on the body's side of it.
    top = wing[wing[:, 2] >= np.percentile(wing[:, 2], 88)]
    inner = top[np.abs(top[:, 0] - cx) <= np.percentile(np.abs(top[:, 0] - cx), 35)]
    shoulder = Vector(inner.mean(0))
    tip = Vector(wing[np.linalg.norm(wing - np.array(shoulder), axis=1).argmax()])
    joints[f'wing_{side}'] = (shoulder, tip)
    foot = feet[side]
    ankle = Vector((float(np.median(foot[:, 0])), float(np.median(foot[foot[:, 2] > np.percentile(foot[:, 2], 60)][:, 1])), belly + .01 * H))
    sole = Vector((ankle.x, ankle.y, lo[2]))
    joints[f'leg_{side}'] = (ankle, sole)
tail_pts = pts[sample == 'tail']
tail = None
if share['tail'] >= .004:
    reach = np.linalg.norm((tail_pts - np.array((cx, body_cy, tail_pts[:, 2].mean()))) * (1, 1, 0), axis=1)
    base = Vector(tail_pts[reach <= np.percentile(reach, 15)].mean(0))
    base.x = cx
    end = Vector(tail_pts[reach >= np.percentile(reach, 92)].mean(0))
    end.x = cx
    if (end - base).length > .03 * H:
        tail = (base, end)
        joints['tail'] = tail

# 6. Skeleton.
arm_data = bpy.data.armatures.new('ChibiBird')
rig = bpy.data.objects.new('ChibiBird', arm_data)
bpy.context.collection.objects.link(rig)
bpy.context.view_layer.objects.active = rig
bpy.ops.object.mode_set(mode='EDIT')


def bone(name, head, tail_point, parent=None, deform=True):
    b = arm_data.edit_bones.new(name)
    b.head, b.tail = Vector(head), Vector(tail_point)
    b.use_deform = deform
    if parent:
        b.parent = arm_data.edit_bones[parent]
    return b


bone('root', (cx, body_cy, lo[2]), (cx, body_cy + .15 * L, lo[2]), deform=False)
bone('body', *joints['body'], 'root')
bone('head', *joints['head'], 'body')
for side in ('L', 'R'):
    bone(f'wing_{side}', *joints[f'wing_{side}'], 'body')
    # The legs hang from the root: a body that tips forward to peck turns about its hips, over feet that stay put.
    bone(f'leg_{side}', *joints[f'leg_{side}'], 'root')
if tail:
    bone('tail', *tail, 'body')
bpy.ops.object.mode_set(mode='OBJECT')
bone_names = [b.name for b in rig.data.bones if b.use_deform]
bone_index = {name: i for i, name in enumerate(bone_names)}

# 7. Weights: each vertex follows its part's joint, and the joins are evened out over the skin near them. A part moves
#    only its own skin and the body's: a wing never pulls the head, nor a leg the tail.
if not tail:
    part[part == 'tail'] = 'body'
Wt = np.zeros((n, len(bone_names)))
for name, index in bone_index.items():
    Wt[part == name, index] = 1
allowed = np.zeros_like(Wt, dtype=bool)
allowed[:, bone_index['body']] = True
for name, index in bone_index.items():
    allowed[part == name, index] = True
# The head and the body share the skin round the neck.
allowed[part == 'body', bone_index['head']] = True


def constrain(weights):
    weights = weights * allowed
    total = weights.sum(1, keepdims=True)
    return weights / np.maximum(total, 1e-9)


# Position-based smoothing (UV seams split vertices, so mesh edges alone would tear at seams).
tree = kdtree.KDTree(n)
for i, p in enumerate(co):
    tree.insert(p, i)
tree.balance()
neighbors = [[j for _, j, _ in tree.find_range(p, .03 * H)] for p in co]
Wt = constrain(Wt)
for _ in range(4):
    Wt = constrain(np.array([Wt[nb].mean(0) for nb in neighbors]))
keep = np.argsort(-Wt, axis=1)[:, :4]
limited = np.zeros_like(Wt)
rows = np.arange(n)[:, None]
limited[rows, keep] = Wt[rows, keep]
Wt = limited / limited.sum(1, keepdims=True)

bpy.ops.object.select_all(action='DESELECT'); mesh.select_set(True); rig.select_set(True); bpy.context.view_layer.objects.active = rig
bpy.ops.object.parent_set(type='ARMATURE_NAME')
for g in list(mesh.vertex_groups):
    mesh.vertex_groups.remove(g)
for name, b in bone_index.items():
    group = mesh.vertex_groups.new(name=name)
    for i in np.nonzero(Wt[:, b] > 1e-3)[0]:
        group.add([int(i)], float(Wt[i, b]), 'REPLACE')

pct = lambda z: round(float(100 * (z - lo[2]) / H), 1)
report = {
    'landmarks': {'belly_pct': pct(belly), 'neck_pct': pct(neck), 'body_widest_pct': pct(levels[body_at]),
                  'head_widest_pct': pct(levels[head_at]), 'tail': bool(tail),
                  'shoulder_pct': {side: pct(joints[f'wing_{side}'][0].z) for side in ('L', 'R')},
                  'wing_span_pct': round(float(100 * abs(joints['wing_L'][1].x - joints['wing_R'][1].x) / W), 1)},
    'bones': len(rig.data.bones), 'vertices': n, 'region_vertices': counts,
    'region_skin_pct': {name: round(100 * value, 1) for name, value in share.items()},
    'clips': [], 'fps': 0,
}

# 8. Export, then seal: standard.json is written last and names the attempt, the source and the GLB.
bpy.ops.object.select_all(action='DESELECT')
rig.select_set(True); mesh.select_set(True); bpy.context.view_layer.objects.active = rig
bpy.ops.export_scene.gltf(filepath=str(out / 'motions-standard.glb'), export_format='GLB', use_selection=True,
                          export_animations=False)
report.update(attempt=args.get('attempt'), source_sha256=source_sha256,
              files={'motions-standard.glb': sha256(out / 'motions-standard.glb')})
(out / 'standard.json').write_text(json.dumps(report, indent=1), encoding='utf8')
