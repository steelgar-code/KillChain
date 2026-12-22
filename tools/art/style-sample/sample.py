"""Style sample for the owner's approval; not part of the build or the game.

Renders one game moment (scene.json: the player view and the camera) as a
landscape with pieces on round bases. Needs Python 3.13 and `pip install bpy`:

    python sample.py <scale> <samples> <output.png> [column,row for close.png]
    python sample.py 1.0 24 map.png 5,7

phone.jpg shows the result under today's interface, close.jpg the close-up.
"""
import bpy, bmesh, json, math, os, sys, time
import numpy as np
from mathutils import Matrix, Vector, Euler
D = os.path.dirname(os.path.abspath(__file__)) + '/'
args = sys.argv[1:]
SCALE = float(args[0]) if args else 1.0
SPP = int(args[1]) if len(args) > 1 else 24
OUT = args[2] if len(args) > 2 else 'sample.png'
t0 = time.time()
info = json.load(open(D + 'scene.json')); v = info['view']; cam = info['cam']; rect = info['rect']
W, H = v['width'], v['height']; T = v['terrain']; S3 = math.sqrt(3)
TH = math.radians(36); CT = math.cos(TH); ST = math.sin(TH)
rng = np.random.default_rng(7)
def hexw(i): c, r = i % W, i // W; return S3 * (c + 0.5 * (r & 1)), 1.5 * r
C = np.array([hexw(i) for i in range(W * H)])
def lin(h):
    h = h.lstrip('#'); c = np.array([int(h[i:i + 2], 16) / 255 for i in (0, 2, 4)])
    return np.where(c <= 0.04045, c / 12.92, ((c + 0.055) / 1.055) ** 2.4)

# ---- fields over the ground (map units; y grows downwards) ------------------
STEP = 0.045
xs = np.arange(-1.0, S3 * W + 0.2, STEP); ys = np.arange(-1.1, 1.5 * H + 0.2, STEP)
X, Y = np.meshgrid(xs, ys); shape = X.shape
def noise(freq, seed, octaves=4):
    g = np.random.default_rng(seed); out = np.zeros(shape); amp = 1; tot = 0
    for o in range(octaves):
        f = freq * 2 ** o; n = g.random((int((ys[-1] + 1.2) * f + 4), int((xs[-1] + 1.2) * f + 4)))
        u, w = (X + 1.2) * f, (Y + 1.2) * f; i, j = np.floor(w).astype(int), np.floor(u).astype(int)
        a, b = w - i, u - j; a = a * a * (3 - 2 * a); b = b * b * (3 - 2 * b)
        out += amp * ((n[i, j] * (1 - b) + n[i, j + 1] * b) * (1 - a) + (n[i + 1, j] * (1 - b) + n[i + 1, j + 1] * b) * a)
        tot += amp; amp *= 0.5
    return out / tot
def nearest(px, py):
    best = np.full(px.shape, 1e9); idx = np.zeros(px.shape, int)
    for i, (cx, cy) in enumerate(C):
        d = (px - cx) ** 2 + (py - cy) ** 2; m = d < best; best[m] = d[m]; idx[m] = i
    return idx, np.sqrt(best)
idx, dist = nearest(X, Y)
dx, dy = np.abs(X - C[idx, 0]), np.abs(Y - C[idx, 1])
inside = (dx <= S3 / 2 + 1e-6) & (dx * 0.5 + dy * S3 / 2 <= S3 / 2 + 1e-6)
wx, wy = X + (noise(1.3, 1) - .5) * 0.75, Y + (noise(1.3, 2) - .5) * 0.75
widx, _ = nearest(wx, wy)
def blur(a, n):
    k = np.exp(-np.linspace(-2, 2, 2 * n + 1) ** 2); k /= k.sum()
    p = np.pad(a, n, mode='edge')
    p = np.apply_along_axis(lambda m: np.convolve(m, k, 'valid'), 0, p)
    return np.apply_along_axis(lambda m: np.convolve(m, k, 'valid'), 1, p)

# River: one smooth line through the water hexes.
water = [i for i in range(W * H) if T[i] in ('river', 'ford')]
def nb(i): return [j for j in water if j != i and abs(np.hypot(*(C[i] - C[j])) - S3) < 0.01]
starts = [i for i in water if i % W == 0]; ends = [i for i in water if i % W == W - 1]
path = None
if starts and ends:
    q = [[starts[0]]]; seen = {starts[0]}
    while q:
        p = q.pop(0)
        if p[-1] in ends: path = p; break
        for j in nb(p[-1]):
            if j not in seen: seen.add(j); q.append(p + [j])
segs = []
if path:
    pts = [C[path[0]] - [1.8, 0.3]] + [C[i] for i in path] + [C[path[-1]] + [1.8, -0.2]]
    pts = [pts[0]] + pts + [pts[-1]]; line = []
    for k in range(1, len(pts) - 2):
        a, b, c, d = map(np.array, pts[k - 1:k + 3])
        for t in np.linspace(0, 1, 10, endpoint=False):
            line.append(0.5 * (2 * b + (c - a) * t + (2 * a - 5 * b + 4 * c - d) * t * t + (3 * b - a - 3 * c + d) * t ** 3))
    segs = list(zip(line[:-1], line[1:]))
    on = set(path)
    for i in water:
        if i not in on:
            n = [j for j in nb(i)]
            if n: segs.append((C[i], C[n[0]]))
def seg_dist(px, py, segs):
    out = np.full(px.shape, 9.0)
    for a, b in segs:
        ab = np.array(b) - a; l = max(1e-9, ab @ ab); t = np.clip(((px - a[0]) * ab[0] + (py - a[1]) * ab[1]) / l, 0, 1)
        out = np.minimum(out, np.hypot(px - a[0] - t * ab[0], py - a[1] - t * ab[1]))
    return out
rd = seg_dist(X + (noise(1.6, 5) - .5) * 0.35, Y + (noise(1.6, 6) - .5) * 0.35, segs)
RW = 0.50
def sm(a, b, x): t = np.clip((x - a) / (b - a), 0, 1); return t * t * (3 - 2 * t)

terr = np.array(T); tw = terr[widx]
col = np.zeros(shape + (3,)); n1, n2, n3 = noise(0.35, 11), noise(2.2, 12), noise(9, 13, 2)
grass = lin('#535a38')[None, None] * (0.75 + 0.55 * n1[..., None]) + (lin('#7f7a47') - lin('#535a38')) * sm(.5, .72, n1)[..., None]
col[:] = grass
g2 = np.random.default_rng(21)
patch = np.zeros(shape); fieldhex = [i for i in range(W * H) if T[i] == 'field']
for i in fieldhex:  # farmland: ploughed strips on some hexes
    if g2.random() < 0.27:
        m = widx == i; a = g2.choice([0.35, -0.5, 1.2, 0.1]); s = np.sin((X * math.cos(a) + Y * math.sin(a)) * 21)
        c = lin(g2.choice(['#857a45', '#6c7440', '#7c6c40', '#8f8350'])); f = (0.86 + 0.16 * s)[..., None]
        edge = sm(1.0, 0.72, np.hypot(wx - C[i, 0], wy - C[i, 1]))[..., None] * 0.62
        col = np.where(m[..., None], col * (1 - edge) + c * f * edge, col)
for name, c, k in (('forest', '#3a4a26', .95), ('ruins', '#7b7263', .85), ('village', '#8b7c50', .7)):
    m = blur((tw == name).astype(float), 5)[..., None] * k; col = col * (1 - m) + lin(c) * m
col *= (0.72 + 0.56 * n2)[..., None] * (0.9 + 0.2 * n3)[..., None]
bank = sm(RW + .30, RW + .04, rd)[..., None]; col = col * (1 - bank) + lin('#a8925e') * (0.8 + .4 * n2[..., None]) * bank
bed = sm(RW + .02, RW - .1, rd)[..., None]; col = col * (1 - bed) + lin('#35525a') * bed
hills = sm(.45, .8, noise(0.42, 31, 2)); Z = hills * 0.34 + (n2 - .5) * 0.06 + (n1 - .5) * .1
Z = Z * sm(RW, RW + 0.9, rd) - 0.26 * sm(RW + .1, RW - .28, rd)
units_at = {}
hz = lambda x, y: float(Z[min(shape[0] - 1, max(0, int(round((y - ys[0]) / STEP)))), min(shape[1] - 1, max(0, int(round((x - xs[0]) / STEP))))])

# ---- Blender scene -----------------------------------------------------------
bpy.ops.wm.read_factory_settings(use_empty=True)
sc = bpy.context.scene; root = sc.collection
def mat(name, color, rough=.55, metal=0.0, emit=0.0, bump=0.0, vcol=False, vary=0.0, spec=.4):
    m = bpy.data.materials.new(name); m.use_nodes = True; nt = m.node_tree; b = nt.nodes['Principled BSDF']
    c = (*lin(color), 1); b.inputs['Base Color'].default_value = c; b.inputs['Roughness'].default_value = rough
    b.inputs['Metallic'].default_value = metal; b.inputs['Specular IOR Level'].default_value = spec
    if emit: b.inputs['Emission Color'].default_value = c; b.inputs['Emission Strength'].default_value = emit
    if vcol: a = nt.nodes.new('ShaderNodeVertexColor'); a.layer_name = 'Col'; nt.links.new(a.outputs['Color'], b.inputs['Base Color'])
    if vary:
        o = nt.nodes.new('ShaderNodeObjectInfo'); h = nt.nodes.new('ShaderNodeHueSaturation'); r = nt.nodes.new('ShaderNodeMapRange')
        r.inputs['To Min'].default_value = 1 - vary; r.inputs['To Max'].default_value = 1 + vary
        nt.links.new(o.outputs['Random'], r.inputs['Value']); nt.links.new(r.outputs['Result'], h.inputs['Value'])
        h.inputs['Color'].default_value = c; nt.links.new(h.outputs['Color'], b.inputs['Base Color'])
    if bump:
        n = nt.nodes.new('ShaderNodeTexNoise'); n.inputs['Scale'].default_value = bump; n.inputs['Detail'].default_value = 4
        bp = nt.nodes.new('ShaderNodeBump'); bp.inputs['Strength'].default_value = .35; bp.inputs['Distance'].default_value = .05
        nt.links.new(n.outputs['Fac'], bp.inputs['Height']); nt.links.new(bp.outputs['Normal'], b.inputs['Normal'])
    return m
M = dict(ground=mat('ground', '#ffffff', .95, vcol=True, bump=7, spec=.1), water=mat('water', '#1c4250', .24, bump=3.2, spec=.6),
    leaf=mat('leaf', '#35531f', .9, vary=.38, spec=.15), leaf2=mat('leaf2', '#4b6428', .9, vary=.35, spec=.15), bark=mat('bark', '#4a3524', .9),
    wall=mat('wall', '#b9aa8c', .85, vary=.15), roof=mat('roof', '#8f4a2e', .8, vary=.2), rubble=mat('rubble', '#8b8375', .95, vary=.2), wood=mat('wood', '#7a5b38', .85),
    dark=mat('dark', '#20262b', .5, .3), steel=mat('steel', '#8f9aa3', .35, .7), sand=mat('sand', '#b09a6a', .95, vary=.12), rotor=mat('rotor', '#8fa3b2', .4),
    blue=mat('blue', '#3f7fc4', .42, .1), blueL=mat('blueL', '#a8cbeb', .45), blueD=mat('blueD', '#1d3b5e', .45, .2), blueG=mat('blueG', '#5fb0ff', .4, emit=1.6),
    red=mat('red', '#b23a2c', .45, .05), redL=mat('redL', '#e59a86', .5), redD=mat('redD', '#4a1712', .5, .2), redG=mat('redG', '#ff5a40', .4, emit=1.5),
    blueT=mat('blueT', '#2f5f92', .6), redT=mat('redT', '#7a3227', .6),
    crate=mat('crate', '#c69343', .7), canvas=mat('canvas', '#6f7d58', .9), white=mat('white', '#eef2f4', .4))
def add(mesh, m=None, loc=(0, 0, 0), rot=(0, 0, 0), scale=(1, 1, 1), parent=None):
    o = bpy.data.objects.new(mesh.name, mesh); root.objects.link(o)
    if m and not mesh.materials: mesh.materials.append(m)
    o.location, o.rotation_euler, o.scale = loc, rot, scale
    if parent: o.parent = parent
    return o
def grid_mesh(name, keep, z, colors=None):
    ii = np.arange(shape[0] * shape[1]).reshape(shape); f = keep[:-1, :-1] & keep[1:, :-1] & keep[:-1, 1:] & keep[1:, 1:]
    quads = np.stack([ii[1:, :-1][f], ii[1:, 1:][f], ii[:-1, 1:][f], ii[:-1, :-1][f]], 1)
    used = np.unique(quads); re = np.full(ii.size, -1); re[used] = np.arange(len(used)); quads = re[quads]
    co = np.stack([X.ravel()[used], -Y.ravel()[used] / CT, z.ravel()[used]], 1)
    me = bpy.data.meshes.new(name); me.vertices.add(len(co)); me.vertices.foreach_set('co', co.ravel())
    me.loops.add(quads.size); me.loops.foreach_set('vertex_index', quads.ravel()); me.polygons.add(len(quads))
    me.polygons.foreach_set('loop_start', np.arange(0, quads.size, 4)); me.update(calc_edges=True)
    me.polygons.foreach_set('use_smooth', np.ones(len(quads), bool))
    if colors is not None:
        a = me.color_attributes.new('Col', 'FLOAT_COLOR', 'POINT'); a.data.foreach_set('color', np.concatenate([colors.reshape(-1, 3)[used], np.ones((len(used), 1))], 1).ravel())
    return me
go = add(grid_mesh('ground', inside, Z, np.clip(col, 0, 1)), M['ground'])
sol = go.modifiers.new('edge', 'SOLIDIFY'); sol.thickness = .45; sol.offset = -1
add(grid_mesh('water', inside & (rd < RW + .25), np.full(shape, -0.085)), M['water'])

def bm_mesh(name, fn):
    bm = bmesh.new(); fn(bm); me = bpy.data.meshes.new(name); bm.to_mesh(me); bm.free(); return me
def box(name, sx, sy, sz, bevel=.02):
    def f(bm):
        bmesh.ops.create_cube(bm, size=1, matrix=Matrix.Translation((0, 0, sz / 2)) @ Matrix.Diagonal((sx, sy, sz, 1)))
        if bevel: bmesh.ops.bevel(bm, geom=bm.edges[:], offset=bevel, segments=2, affect='EDGES', profile=.6)
    return bm_mesh(name, f)
def cyl(name, r1, r2, h, n=24, bevel=0, smooth=False):
    def f(bm):
        bmesh.ops.create_cone(bm, cap_ends=True, segments=n, radius1=r1, radius2=r2, depth=h, matrix=Matrix.Translation((0, 0, h / 2)))
        if bevel: bmesh.ops.bevel(bm, geom=[e for e in bm.edges if abs(e.verts[0].co.z - e.verts[1].co.z) < 1e-6 and e.verts[0].co.z > h / 2], offset=bevel, segments=3, affect='EDGES')
        if smooth:
            for p in bm.faces: p.smooth = len(p.verts) == 4
    return bm_mesh(name, f)
def ball(name, r, seg=14):
    def f(bm):
        bmesh.ops.create_uvsphere(bm, u_segments=seg, v_segments=seg // 2 + 2, radius=r)
        for p in bm.faces: p.smooth = True
    return bm_mesh(name, f)
def ring(name, R, r):
    def f(bm):
        n, k = 56, 8; vs = [[bm.verts.new(((R + r * math.cos(b)) * math.cos(a), (R + r * math.cos(b)) * math.sin(a), r * math.sin(b))) for b in np.linspace(0, 2 * math.pi, k, False)] for a in np.linspace(0, 2 * math.pi, n, False)]
        for i in range(n):
            for j in range(k): bm.faces.new((vs[i][j], vs[(i + 1) % n][j], vs[(i + 1) % n][(j + 1) % k], vs[i][(j + 1) % k])).smooth = True
    return bm_mesh(name, f)
def gable(name, sx, sy, h):
    def f(bm):
        a, b = sx / 2, sy / 2; p = [bm.verts.new(c) for c in ((-a, -b, 0), (a, -b, 0), (a, b, 0), (-a, b, 0), (-a, 0, h), (a, 0, h))]
        for q in ((0, 1, 5, 4), (2, 3, 4, 5), (1, 2, 5), (3, 0, 4), (3, 2, 1, 0)): bm.faces.new([p[i] for i in q])
    return bm_mesh(name, f)
class Piece:
    """An empty that parts hang on; coordinates are in hex radii."""
    def __init__(s, x, y, z=None, turn=0, scale=1.0, big=False):
        s.o = bpy.data.objects.new('piece', None); root.objects.link(s.o)
        s.o.location = (x, -y / CT, hz(x, y) if z is None else z); s.o.rotation_euler = (0, 0, turn); s.o.scale = (scale,) * 3
    def put(s, mesh, m, loc=(0, 0, 0), rot=(0, 0, 0), scale=(1, 1, 1)): return add(mesh, M[m], loc, rot, scale, s.o)
def base(p, side, r=.62):
    p.o.scale = (1.2 if r < .7 else 1.08,) * 3
    top = max(hz(p.o.location.x + r * math.cos(a), -(p.o.location.y + r * math.sin(a)) * CT) for a in np.linspace(0, 6.28, 12))
    p.o.location.z = max(p.o.location.z, top - .02)
    p.put(cyl('base', r, r * .97, .11, 48, .02, True), 'dark', (0, 0, -.03)); p.put(cyl('top', r * .86, r * .86, .02, 48), side + 'T', (0, 0, .08)); p.put(ring('rim', r * .93, .026), side + 'G', (0, 0, .085))
Z0 = .10
def flag(p, x, y, m='blue', h=.8):
    p.put(cyl('pole', .014, .012, h, 8), 'steel', (x, y, Z0)); p.put(box('flag', .27, .015, .16, 0), m, (x + .145, y, Z0 + h - .19))
def sandbags(p, r, layers, a0=0, a1=6.283, m='sand'):
    b = box('bag', .15, .09, .062, .026)
    for l in range(layers):
        n = int((a1 - a0) * r / .145)
        for i in range(n):
            a = a0 + (i + .5 * (l & 1)) * (a1 - a0) / n; p.put(b, m, (r * math.cos(a), r * math.sin(a), Z0 + l * .056), (0, 0, a + math.pi / 2 + rng.normal(0, .08)))
def outpost(x, y, hidden):
    p = Piece(x, y); base(p, 'blue'); sandbags(p, .44, 3)
    p.put(box('bunker', .52, .44, .24, .05), 'blue' if not hidden else 'canvas', (0, .02, Z0)); p.put(box('slab', .62, .54, .07, .025), 'blueL' if not hidden else 'canvas', (0, .02, Z0 + .24)); p.put(box('slit', .34, .02, .06, 0), 'dark', (0, -.21, Z0 + .12))
    if hidden:
        for i in range(11):
            a = rng.random() * 6.28; r = rng.random() * .26; p.put(ball('bush', .10 + .05 * rng.random(), 8), 'leaf2', (r * math.cos(a), .02 + r * math.sin(a), Z0 + .32), scale=(1, 1, .7))
    else:
        p.put(box('hatch', .16, .16, .04, .01), 'blueD', (.1, .08, Z0 + .31)); p.put(cyl('rod', .022, .018, .34, 10), 'steel', (0, -.12, Z0 + .34), (math.pi / 2, 0, 0)); flag(p, -.3, .2)
def drone(p, z, s=1.0, body='blue'):
    k = s; p.put(box('body', .2 * k, .28 * k, .08 * k, .025 * k), body, (0, 0, z)); p.put(box('cam', .07 * k, .06 * k, .05 * k, .01), 'dark', (0, -.16 * k, z)); 
    for a in (45, 135, 225, 315):
        a = math.radians(a); c = (math.cos(a) * .27 * k, math.sin(a) * .27 * k); p.put(box('arm', .27 * k, .035 * k, .03 * k, .006), 'dark', (c[0] / 2, c[1] / 2, z + .02 * k), (0, 0, a))
        p.put(cyl('motor', .032 * k, .032 * k, .07 * k, 10), 'steel', (*c, z)); p.put(cyl('rotor', .115 * k, .115 * k, .008, 24), 'rotor', (*c, z + .075 * k))
def fpv(x, y):
    p = Piece(x, y); base(p, 'blue'); p.put(cyl('pad', .36, .33, .05, 8, .01), 'steel', (0, 0, Z0)); p.put(ring('mark', .2, .012), 'blueG', (0, 0, Z0 + .055)); drone(p, Z0 + .3, 1.25)
    for q in ((-.4, -.14), (-.36, .1), (.4, -.12)): p.put(box('crate', .15, .13, .12, .012), 'crate', (*q, Z0), (0, 0, rng.normal(0, .3)))
def plane(p, z, s, m='white'):
    p.put(ball('fus', .1 * s, 16), m, (0, 0, z), scale=(.8, 3.1, .85)); p.put(box('wing', 1.12 * s, .17 * s, .025 * s, .01), m, (0, -.03 * s, z + .03 * s)); 
    for q in (-.2, .2): p.put(box('boom', .03 * s, .5 * s, .03 * s, .008), m, (q * s, .26 * s, z + .02 * s)); p.put(box('fin', .02 * s, .12 * s, .13 * s, .006), 'blue', (q * s, .48 * s, z + .02 * s))
    p.put(box('tail', .44 * s, .09 * s, .02 * s, .006), 'blue', (0, .49 * s, z + .13 * s)); p.put(cyl('prop', .12 * s, .12 * s, .008, 20), 'rotor', (0, .32 * s, z), (math.pi / 2, 0, 0)); 
    for q in (-.5, .5): p.put(box('tip', .1 * s, .172 * s, .03 * s, .008), 'blue', (q * s, -.03 * s, z + .028 * s))
def wing(x, y, home):
    p = Piece(x, y); base(p, 'blue'); p.put(box('strip', .3, .95, .02, .004), 'steel', (0, 0, Z0)); p.put(box('hut', .26, .24, .2, .02), 'blue', (-.38, .16, Z0)); p.put(gable('hutroof', .3, .28, .1), 'blueL', (-.38, .16, Z0 + .2)); p.put(cyl('mast', .012, .01, .5, 6), 'steel', (.38, .22, Z0)); p.put(ball('lamp', .03, 8), 'blueG', (.38, .22, Z0 + .5))
    if home: plane(p, Z0 + .12, .8)
def warehouse(x, y):
    p = Piece(x, y); base(p, 'blue', .78); p.put(box('hall', .8, .56, .36, .02), 'blueL', (0, .08, Z0)); p.put(gable('hallroof', .9, .66, .24), 'blue', (0, .08, Z0 + .36)); p.put(box('door', .3, .02, .25, 0), 'blueD', (0, -.21, Z0))
    p.put(box('annex', .3, .34, .24, .02), 'blueL', (.5, -.06, Z0)); p.put(box('annexroof', .34, .38, .04, .01), 'blue', (.5, -.06, Z0 + .24)); flag(p, -.5, .3, h=1.05)
    for q, s in (((-.42, -.34), 1), ((-.24, -.42), .85), ((-.5, -.16), .8), ((-.40, -.34), .7), ((.3, -.44), .9)): p.put(box('crate', .17 * s, .15 * s, .15 * s, .012), 'crate', (*q, Z0 + (.15 if s == .7 else 0)), (0, 0, rng.normal(0, .25)))
def truck(x, y, turn):
    p = Piece(x, y, turn=turn, scale=1.3); p.put(box('chassis', .3, .78, .07, .01), 'dark', (0, 0, .11)); p.put(box('cab', .32, .22, .27, .035), 'blue', (0, -.29, .15)); p.put(box('glass', .27, .02, .09, 0), 'dark', (0, -.405, .28)); p.put(box('load', .36, .5, .28, .07), 'canvas', (0, .12, .17))
    for sx in (-.16, .16):
        for sy in (-.28, .1, .3): p.put(cyl('wheel', .085, .085, .07, 14), 'dark', (sx - .035, sy, .085), (0, math.pi / 2, 0))
    p.put(box('stripe', .365, .1, .285, .06), 'blueL', (0, .12, .17))
def man(p, x, y, s=1.0, turn=0):
    q = lambda dx, dy: (x + dx * s, y + dy * s)
    for d in (-.035, .035): p.put(cyl('leg', .03 * s, .034 * s, .14 * s, 8), 'redD', (*q(d, 0), Z0))
    p.put(box('torso', .15 * s, .1 * s, .17 * s, .03 * s), 'red', (*q(0, 0), Z0 + .13 * s)); p.put(ball('head', .048 * s, 10), 'redL', (*q(0, -.005), Z0 + .345 * s)); p.put(ball('helm', .058 * s, 10), 'redD', (*q(0, .003), Z0 + .365 * s), scale=(1, 1, .8)); p.put(box('pack', .1 * s, .06 * s, .11 * s, .015 * s), 'redD', (*q(0, .075), Z0 + .16 * s)); p.put(box('gear', .2 * s, .022 * s, .025 * s, 0), 'dark', (*q(.02, -.07), Z0 + .2 * s), (0, .5, 0))
def infantry(x, y):
    p = Piece(x, y); base(p, 'red'); man(p, 0, -.2, 1.55); man(p, -.27, .1, 1.45); man(p, .27, .1, 1.45)
def armor(x, y):
    p = Piece(x, y, turn=.3); base(p, 'red')
    for sx in (-.23, .23): p.put(box('track', .14, .8, .17, .06), 'dark', (sx, 0, Z0))
    p.put(box('hull', .4, .74, .16, .04), 'red', (0, 0, Z0 + .09)); p.put(box('front', .36, .14, .1, .03), 'redL', (0, -.31, Z0 + .13)); p.put(cyl('turret', .2, .15, .15, 8, .02), 'red', (0, .06, Z0 + .25)); p.put(cyl('rod', .032, .026, .56, 12), 'redD', (0, -.06, Z0 + .33), (math.pi / 2, 0, 0)); p.put(cyl('hatch', .06, .06, .03, 12), 'redL', (.05, .1, Z0 + .4))
def aa(x, y):
    p = Piece(x, y); base(p, 'red'); p.put(box('car', .46, .5, .14, .03), 'red', (0, 0, Z0 + .04)); p.put(cyl('turn', .14, .12, .1, 12), 'redD', (0, .02, Z0 + .18))
    for sy in (-.13, -.03, .07, .17): p.put(cyl('tube', .04, .04, .62, 10), 'redL', (-.2, sy, Z0 + .22), (0, math.radians(58), 0))
    p.put(cyl('dish', .13, .03, .05, 16), 'redL', (-.22, .22, Z0 + .3), (math.radians(65), 0, 0))
taken = {}
for u in v['units']:
    if u['deploy'] == 'reserve': continue
    x, y = hexw(u['hex']); taken[u['hex']] = 1
    if u['kind'] == 'outpost': outpost(x, y, u['holdFire'] and not u['revealed'])
    elif u['kind'] == 'fpv': fpv(x, y)
    else:
        wing(x, y, u['uav']['status'] != 'flying')
        if u['uav']['status'] == 'flying':
            cx, cy = hexw(u['uav']['center']); p = Piece(cx + 1.15, cy + .45, z=1.0, turn=-1.0); plane(p, 0, 1.25)
warehouse(*hexw(v['warehouse'])); taken[v['warehouse']] = 1
for t in v['trucks']:
    if t['status'] != 'idle': x, y = hexw(t['hex']); truck(x + .1, y + .1, 2.6); taken[t['hex']] = 1
for e in v['enemies']:
    x, y = hexw(e['hex']); taken[e['hex']] = 1; dict(infantry=infantry, armor=armor, aa=aa).get(e['kind'], infantry)(x, y)

# ---- terrain dressing ----------------------------------------------------------
def tree_mesh(name, seed, n=7):
    g = np.random.default_rng(seed); me = bpy.data.meshes.new(name)
    def f(bm):
        for z, r, h in ((.12, .185, .28), (.27, .145, .26), (.42, .10, .25)):
            r2 = bmesh.ops.create_cone(bm, cap_ends=True, segments=n, radius1=r, radius2=.004, depth=h, matrix=Matrix.Translation((0, 0, z + h / 2)) @ Matrix.Rotation(g.random() * 6, 4, 'Z'))
            for q in r2['verts']: q.co += Vector(g.normal(0, .012, 3))
    return bm_mesh(name, f)
trees = [tree_mesh('fir%d' % i, i) for i in range(4)]
for t in trees: t.materials.append(M['leaf'])
trunk = cyl('trunk', .022, .018, .16, 6); round_ = [ball('oak%d' % i, .15, 9) for i in range(2)]
def tree(x, y, s, fir=True):
    z = hz(x, y) - .02; X_ = (x, -y / CT, z); add(trunk, M['bark'], X_, scale=(s, s, s))
    if fir: add(trees[rng.integers(4)], None, X_, (0, 0, rng.random() * 6.28), (s, s, s * (1 + .25 * rng.random())))
    else: add(round_[rng.integers(2)], M['leaf2'], (x, -y / CT, z + .22 * s), scale=(s, s, s * .95))
def rdist(x, y): return float(seg_dist(np.array([x]), np.array([y]), segs)[0]) if segs else 9
count = 0
for i in range(W * H):
    cx, cy = C[i]
    if not (rect['x'] - 60 < cam['x'] + cx * cam['size'] < rect['w'] + 60): continue
    if T[i] == 'forest':
        placed = []
        for _ in range(260):
            if len(placed) > 21: break
            a, r = rng.random() * 6.283, .95 * math.sqrt(rng.random()); x, y = cx + r * math.cos(a), cy + r * math.sin(a)
            if i in taken and math.hypot(x - cx, (y - cy) / CT) < .92 + (.2 if y > cy else 0): continue
            if rdist(x, y) < RW + .12 or any((x - a) ** 2 + (y - b) ** 2 < .036 for a, b in placed): continue
            placed.append((x, y)); tree(x, y, .82 + .5 * rng.random(), rng.random() < .86); count += 1
    elif i not in taken and T[i] == 'field':
        for _ in range(rng.integers(0, 3) if rng.random() < .45 else 0):
            a, r = rng.random() * 6.283, .5 + .35 * rng.random(); x, y = cx + r * math.cos(a), cy + r * math.sin(a)
            if rdist(x, y) > RW + .15: tree(x, y, .5 + .3 * rng.random(), rng.random() < .3); count += 1
    elif T[i] == 'village' and i not in taken:
        for q, a in (((-.35, -.3), .3), ((.36, -.22), -.4), ((-.1, .32), 1.2), ((.45, .35), .2), ((-.52, .2), -.2)):
            s = .8 + .35 * rng.random(); h = Piece(cx + q[0], cy + q[1], turn=a, scale=s); h.put(box('house', .34, .26, .2, .008), 'wall'); h.put(gable('hroof', .4, .32, .15), 'roof', (0, 0, .2)); h.put(box('chimney', .04, .04, .12, 0), 'rubble', (.09, .05, .26))
    elif T[i] == 'ruins':
        for _ in range(10):
            a, r = rng.random() * 6.283, .25 + .6 * rng.random(); x, y = cx + r * math.cos(a), cy + r * math.sin(a)
            if i in taken and r < .72: continue
            h = Piece(x, y, turn=rng.random() * 3, scale=1); k = rng.random()
            if k < .55: h.put(box('w1', .3 + .15 * rng.random(), .05, .1 + .2 * rng.random(), .006), 'rubble'); h.put(box('w2', .05, .22, .08 + .12 * rng.random(), .006), 'rubble', (.13, .1, 0))
            else:
                for _ in range(4): h.put(box('stone', .09, .07, .06, .012), 'rubble', tuple(rng.normal(0, .08, 2)) + (0,), (0, 0, rng.random() * 3))
    if T[i] == 'ford' and segs:  # a plank crossing, across the current
        d = [(float(np.hypot(*((np.array(a) + b) / 2 - C[i]))), np.array(b) - a) for a, b in segs]; f = min(d, key=lambda q: q[0])[1]; ang = math.atan2(-f[1] / CT, f[0])
        h = Piece(cx, cy, z=.0, turn=ang)
        for k in range(17): h.put(box('plank', .34, .075, .03, .004), 'wood', (rng.normal(0, .012), (k - 8) * .088, .03 + .05 * (1 - ((k - 8) / 8) ** 2)), (0, 0, rng.normal(0, .02)))
        for sx in (-.15, .15): h.put(box('beam', .03, 1.45, .03, .004), 'bark', (sx, 0, .085))

# ---- light, camera, render ------------------------------------------------------
sun = bpy.data.lights.new('sun', 'SUN'); sun.energy = 4.3; sun.angle = math.radians(4); sun.color = (1, .93, .80); so = bpy.data.objects.new('sun', sun); root.objects.link(so)
so.rotation_euler = Vector((1.0, -.28, -1.15)).to_track_quat('-Z', 'Y').to_euler()
w = bpy.data.worlds.new('w'); sc.world = w; w.use_nodes = True; bg = w.node_tree.nodes['Background']; bg.inputs[0].default_value = (.42, .55, .72, 1); bg.inputs[1].default_value = .85
cd = bpy.data.cameras.new('cam'); cd.type = 'ORTHO'; k = cam['size']; cd.ortho_scale = max(rect['w'], rect['h']) / k; cd.clip_end = 200; co = bpy.data.objects.new('cam', cd); root.objects.link(co)
px, py = (rect['w'] / 2 - cam['x']) / k, (rect['h'] / 2 - cam['y']) / k
co.location = Vector((px, -py / CT, 0)) + 60 * Vector((0, -ST, CT)); co.rotation_euler = (TH, 0, 0); sc.camera = co
r = sc.render; r.engine = 'CYCLES'; r.resolution_x = round(rect['w'] * 2 * SCALE); r.resolution_y = round(rect['h'] * 2 * SCALE); r.film_transparent = True
sc.cycles.samples = SPP; sc.cycles.use_denoising = True; sc.cycles.max_bounces = 4; sc.cycles.diffuse_bounces = 2; sc.cycles.use_adaptive_sampling = True
sc.view_settings.view_transform = 'AgX'; sc.view_settings.look = 'AgX - Medium High Contrast'; sc.view_settings.exposure = .18
r.filepath = D + OUT; t1 = time.time(); bpy.ops.render.render(write_still=True)
corner = lambda i, q: (C[i, 0] + math.sin(q * math.pi / 3), C[i, 1] - math.cos(q * math.pi / 3))
json.dump(dict(st=ST, hexes=[[[*corner(i, q), hz(*corner(i, q))] for q in range(6)] for i in range(W * H)], mid=[hz(*C[i]) for i in range(W * H)]), open(D + 'ground.json', 'w'))
if len(args) > 3:  # close-up on one hex at a larger size
    c, q = map(int, args[3].split(',')); x, y = hexw(q * W + c); cd.ortho_scale = 9.8; r.resolution_x, r.resolution_y = 1200, 1200
    co.location = Vector((x, -y / CT, 0)) + 60 * Vector((0, -ST, CT)); r.filepath = D + 'close.png'; bpy.ops.render.render(write_still=True)
print('trees', count, 'objects', len(bpy.data.objects), 'build', round(t1 - t0, 1), 'render', round(time.time() - t1, 1))
