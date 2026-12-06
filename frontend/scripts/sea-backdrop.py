"""Draws the sea behind 모개숲's way in and its pages (tokens.css `--mg-sea`): wooded islands on a calm sea at dawn, and
the same sea at night for the dark theme. The pictures are drawn from this file, not by hand.

Usage: python frontend/scripts/sea-backdrop.py [outDir]   (writes sea-dawn.svg and sea-night.svg; public/backdrop unless told)"""
import pathlib
import sys

W, H, HOR = 1600, 900, 500

DAWN = {
    'sky': [(0, '#a3a4f4'), (0.32, '#c7b8f6'), (0.6, '#f1c9e2'), (0.84, '#ffdfcc'), (1, '#fff2dc')],
    'sea': [(0, '#ffeedd'), (0.08, '#f6dbe6'), (0.3, '#cbc3f3'), (0.66, '#9fb2ef'), (1, '#7f9fe6')],
    'sun': '#fffaf0', 'glow': '#fff3d6', 'glow_strength': 0.95, 'cloud': '#ffffff', 'cloud_alpha': 0.62,
    'far': ('#c9b8ec', '#d6c8f2'), 'mid': ('#9a92dc', '#b1a8e8', '#8d84d2'), 'near': ('#3f8f8a', '#63b3a0', '#2f7773'),
    'trunk_mid': '#8076c4', 'trunk_near': '#3d5f6a', 'foam': '#ffffff', 'foam_alpha': 0.7, 'glitter': '#fffdf5', 'ripple_alpha': 0.36,
    'roof': '#4d5488', 'wall': '#fbefd9', 'post': '#b98a5e', 'window': '#ffd98a', 'window_alpha': 0, 'stars': 0, 'mist': 0.5,
    'boat': '#f7efe4', 'boat_dark': '#7a6bb8', 'reflect': 0.42,
    'mid_ground': ('#c3baf0', '#a69ee3'), 'near_ground': ('#9bdcb4', '#62b99b'), 'flower': ('#ffffff', '#ffc2d4', '#ffe9a6'), 'door': '#8a5f3c', 'birds': 0.55,
}
NIGHT = {
    'sky': [(0, '#0d0f2e'), (0.4, '#171a48'), (0.75, '#2b2a6a'), (1, '#4a3f8a')],
    'sea': [(0, '#3d3780'), (0.1, '#2a2a68'), (0.45, '#181b4a'), (1, '#0e1133')],
    'sun': '#fdf6e0', 'glow': '#c9c4ff', 'glow_strength': 0.5, 'cloud': '#8f8ad6', 'cloud_alpha': 0.22,
    'far': ('#3a3880', '#444290'), 'mid': ('#262760', '#30327a', '#1f2054'), 'near': ('#141a42', '#1e2a5a', '#0f1436'),
    'trunk_mid': '#1c1d4e', 'trunk_near': '#0d1130', 'foam': '#b8b6f5', 'foam_alpha': 0.35, 'glitter': '#f4f0ff', 'ripple_alpha': 0.22,
    'roof': '#0c1030', 'wall': '#2a2c62', 'post': '#191b46', 'window': '#ffd98a', 'window_alpha': 1, 'stars': 1, 'mist': 0.16,
    'boat': '#3c3d84', 'boat_dark': '#12143a', 'reflect': 0.4,
    'mid_ground': ('#34367f', '#25265f'), 'near_ground': ('#22306a', '#151c47'), 'flower': None, 'door': '#ffd98a', 'birds': 0,
}


def n(value):
    return f'{value:.1f}'.rstrip('0').rstrip('.')


class Island:
    """A low rise on the horizon: its outline, and the height of its ground under any x."""

    def __init__(self, left, right, height, lean=0.0):
        self.left, self.right, self.height = left, right, height
        width = right - left
        self.c1 = (left + width * (0.2 + lean), HOR - height * 1.32)
        self.c2 = (right - width * (0.2 - lean), HOR - height * 1.32)
        self.samples = []
        for step in range(201):
            t = step / 200
            x = (1 - t) ** 3 * left + 3 * (1 - t) ** 2 * t * self.c1[0] + 3 * (1 - t) * t * t * self.c2[0] + t ** 3 * right
            y = (1 - t) ** 3 * HOR + 3 * (1 - t) ** 2 * t * self.c1[1] + 3 * (1 - t) * t * t * self.c2[1] + t ** 3 * HOR
            self.samples.append((x, y))

    def ground(self, x):
        for (x0, y0), (x1, y1) in zip(self.samples, self.samples[1:]):
            if x0 <= x <= x1:
                return y0 + (y1 - y0) * (x - x0) / max(x1 - x0, 1e-6)
        return HOR

    def path(self, fill):
        return (f'<path d="M{n(self.left)} {HOR}C{n(self.c1[0])} {n(self.c1[1])} {n(self.c2[0])} {n(self.c2[1])} {n(self.right)} {HOR}z" fill="{fill}"/>')


def fluffy(x, ground, size, tones, trunk, lit=1):
    """A round tree: a trunk and a canopy of lobes, lighter on the side the sun is on."""
    body, light, _ = tones
    r = 20 * size
    cy = ground - 26 * size - r * 0.85
    out = [f'<path d="M{n(x - 2.8 * size)} {n(ground + 6)}l{n(1 * size)} {n(-34 * size)}h{n(3.6 * size)}l{n(1 * size)} {n(34 * size)}z" fill="{trunk}"/>']
    for dx, dy, k in [(0, -0.5, 1.0), (-0.86, 0.18, 0.76), (0.82, 0.22, 0.82), (0, 0.42, 0.86)]:
        out.append(f'<circle cx="{n(x + dx * r)}" cy="{n(cy + dy * r)}" r="{n(k * r)}" fill="{body}"/>')
    for dx, dy, k in [(0.2 * lit, -0.66, 0.66), (0.86 * lit, 0.12, 0.5)]:
        out.append(f'<circle cx="{n(x + dx * r)}" cy="{n(cy + dy * r)}" r="{n(k * r)}" fill="{light}"/>')
    return ''.join(out)


def pine(x, ground, height, tones, trunk, lit=1):
    """A pine of three tiers, each lighter on the sun's side."""
    body, light, _ = tones
    width = height * 0.3
    top = ground - height
    out = [f'<rect x="{n(x - height * 0.022)}" y="{n(ground - height * 0.14)}" width="{n(height * 0.044)}" height="{n(height * 0.14 + 6)}" fill="{trunk}"/>']
    for tier in range(3):
        apex = top + tier * height * 0.2
        base = top + height * (0.4 + tier * 0.24)
        half = width * (0.56 + tier * 0.22)
        out.append(f'<path d="M{n(x)} {n(apex)}L{n(x + half)} {n(base)}H{n(x - half)}z" fill="{body}" stroke="{body}" stroke-width="{n(height * 0.03)}" stroke-linejoin="round"/>')
        out.append(f'<path d="M{n(x)} {n(apex)}L{n(x + half * lit)} {n(base)}H{n(x + half * 0.12 * lit)}z" fill="{light}" stroke="{light}" stroke-width="{n(height * 0.03)}" stroke-linejoin="round"/>')
    return ''.join(out)


def bush(x, ground, size, tones, lit=1):
    body, light, _ = tones
    r = 13 * size
    return (f'<circle cx="{n(x)}" cy="{n(ground - r * 0.3)}" r="{n(r)}" fill="{body}"/><circle cx="{n(x + r * 0.9)}" cy="{n(ground)}" r="{n(r * 0.74)}" fill="{body}"/>'
            f'<circle cx="{n(x + r * 0.3 * lit)}" cy="{n(ground - r * 0.5)}" r="{n(r * 0.6)}" fill="{light}"/>')


def hanok(x, ground, size, look):
    """A tiled-roof house: a wall of posts under a roof whose eaves turn up."""
    s = size
    wall_w, wall_h = 62 * s, 22 * s
    top = ground - wall_h
    out = [f'<rect x="{n(x - wall_w / 2)}" y="{n(top)}" width="{n(wall_w)}" height="{n(wall_h + 6)}" fill="{look["wall"]}"/>']
    for post in (-0.5, -0.17, 0.17, 0.5):
        out.append(f'<rect x="{n(x + post * wall_w - 1.6 * s)}" y="{n(top)}" width="{n(3.2 * s)}" height="{n(wall_h + 6)}" fill="{look["post"]}"/>')
    out.append(f'<rect x="{n(x - 5 * s)}" y="{n(top + 7 * s)}" width="{n(10 * s)}" height="{n(wall_h)}" fill="{look["door"]}"/>')
    if look['window_alpha']:
        for pane in (-0.335, 0.335):
            out.append(f'<rect x="{n(x + pane * wall_w - 6 * s)}" y="{n(top + 5 * s)}" width="{n(12 * s)}" height="{n(11 * s)}" rx="{n(1.5 * s)}" fill="{look["window"]}"/>')
    eave, ridge, rise = 46 * s, 26 * s, 21 * s
    out.append(f'<path d="M{n(x - eave)} {n(top - 1 * s)}Q{n(x - eave + 9 * s)} {n(top + 1 * s)} {n(x - ridge)} {n(top - rise)}H{n(x + ridge)}Q{n(x + eave - 9 * s)} {n(top + 1 * s)} {n(x + eave)} {n(top - 1 * s)}'
               f'Q{n(x + eave - 6 * s)} {n(top + 5 * s)} {n(x + eave - 14 * s)} {n(top + 5 * s)}H{n(x - eave + 14 * s)}Q{n(x - eave + 6 * s)} {n(top + 5 * s)} {n(x - eave)} {n(top - 1 * s)}z" fill="{look["roof"]}"/>')
    out.append(f'<rect x="{n(x - ridge - 2 * s)}" y="{n(top - rise - 3 * s)}" width="{n(ridge * 2 + 4 * s)}" height="{n(4.5 * s)}" rx="{n(2.2 * s)}" fill="{look["roof"]}"/>')
    return ''.join(out)


def cloud(x, y, size, look, alpha=1.0):
    r = 26 * size
    lobes = [(0, -0.3, 1.0), (-1.25, 0.25, 0.7), (1.2, 0.2, 0.78), (2.25, 0.5, 0.5), (-2.1, 0.55, 0.42)]
    shapes = ''.join(f'<circle cx="{n(x + dx * r)}" cy="{n(y + dy * r)}" r="{n(k * r)}"/>' for dx, dy, k in lobes)
    base = f'<rect x="{n(x - 2.5 * r)}" y="{n(y + 0.3 * r)}" width="{n(5.25 * r)}" height="{n(0.7 * r)}" rx="{n(0.35 * r)}"/>'
    return f'<g fill="{look["cloud"]}" opacity="{round(look["cloud_alpha"] * alpha, 2)}">{shapes}{base}</g>'


def boat(x, y, size, look):
    s = size
    return (f'<path d="M{n(x - 20 * s)} {n(y)}h{n(40 * s)}l{n(-7 * s)} {n(9 * s)}h{n(-26 * s)}z" fill="{look["boat_dark"]}"/>'
            f'<path d="M{n(x + 1 * s)} {n(y - 3 * s)}V{n(y - 44 * s)}l{n(19 * s)} {n(38 * s)}z" fill="{look["boat"]}"/>'
            f'<path d="M{n(x - 3 * s)} {n(y - 3 * s)}V{n(y - 34 * s)}l{n(-14 * s)} {n(31 * s)}z" fill="{look["boat"]}" opacity="0.82"/>')


def wooded(isle, trees, tones, trunk, lit, rim, ground_tones, look=None):
    """An island and what grows on it: the trees first, so the ground hides where they are planted."""
    parts = []
    for kind, x, v in trees:
        g = isle.ground(x) + 4
        if kind == 'p':
            parts.append(pine(x, g, v, tones, trunk, lit))
        elif kind == 'f':
            parts.append(fluffy(x, g, v, tones, trunk, lit))
        elif kind == 'b':
            parts.append(bush(x, g, v, tones, lit))
        else:
            parts.append(hanok(x, g - 5, v, look))
    return ''.join(parts) + isle.path(ground_tones[0]) + f'<g transform="translate(0 {rim})">{isle.path(ground_tones[1])}</g>'


def scene(look):
    def grad(name, stops, y0, y1):
        return (f'<linearGradient id="{name}" gradientUnits="userSpaceOnUse" x1="0" y1="{y0}" x2="0" y2="{y1}">'
                + ''.join(f'<stop offset="{o}" stop-color="{c}"/>' for o, c in stops) + '</linearGradient>')

    sun_x, sun_y = 1010, 384
    out = [f'<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 {W} {H}" preserveAspectRatio="xMidYMid slice">', '<defs>',
           grad('sky', look['sky'], 0, HOR), grad('sea', look['sea'], HOR, H),
           f'<radialGradient id="glow" gradientUnits="userSpaceOnUse" cx="{sun_x}" cy="{sun_y}" r="440"><stop offset="0" stop-color="{look["glow"]}" stop-opacity="{look["glow_strength"]}"/>'
           f'<stop offset="0.35" stop-color="{look["glow"]}" stop-opacity="{round(look["glow_strength"] * 0.42, 2)}"/><stop offset="1" stop-color="{look["glow"]}" stop-opacity="0"/></radialGradient>',
           f'<linearGradient id="mist" gradientUnits="userSpaceOnUse" x1="0" y1="{HOR - 56}" x2="0" y2="{HOR + 4}"><stop offset="0" stop-color="#fff" stop-opacity="0"/>'
           f'<stop offset="1" stop-color="#fff" stop-opacity="{look["mist"]}"/></linearGradient>',
           f'<linearGradient id="fade" gradientUnits="userSpaceOnUse" x1="0" y1="{HOR}" x2="0" y2="{HOR + 140}"><stop offset="0" stop-color="#fff" stop-opacity="1"/><stop offset="1" stop-color="#fff" stop-opacity="0"/></linearGradient>',
           f'<mask id="sink" maskUnits="userSpaceOnUse" x="0" y="{HOR}" width="{W}" height="{H - HOR}"><rect x="0" y="{HOR}" width="{W}" height="150" fill="url(#fade)"/></mask>',
           f'<clipPath id="above"><rect x="-300" y="0" width="{W + 600}" height="{HOR}"/></clipPath>',
           '<filter id="soft" x="-20%" y="-20%" width="140%" height="140%"><feGaussianBlur stdDeviation="2.4"/></filter>',
           '</defs>']
    out.append(f'<rect width="{W}" height="{HOR + 1}" fill="url(#sky)"/>')
    if look['stars']:
        stars = [(90, 60, 1.6), (210, 150, 1.1), (330, 70, 1.3), (470, 190, 1), (560, 90, 1.7), (700, 40, 1.1), (790, 160, 1.4), (880, 80, 1), (1130, 60, 1.5), (1250, 170, 1.1),
                 (1340, 90, 1.6), (1460, 40, 1.2), (1530, 200, 1.4), (140, 260, 1), (400, 300, 1.2), (640, 250, 1), (1210, 300, 1.1), (1500, 320, 1), (60, 360, 1.1), (1400, 260, 1.3),
                 (980, 150, 1), (300, 220, 1), (520, 340, 0.9), (760, 330, 1), (1570, 110, 1)]
        out.append('<g fill="#fff">' + ''.join(f'<circle cx="{x}" cy="{y}" r="{r}" opacity="{0.55 + (index % 4) * 0.12:.2f}"/>' for index, (x, y, r) in enumerate(stars)) + '</g>')
    out.append(f'<rect width="{W}" height="{H}" fill="url(#glow)"/>')
    if look['stars']:
        # A waxing moon: the disc less the circle that shades it.
        out.append(f'<path d="M{sun_x + 8} {sun_y - 51}a52 52 0 1 0 43 73a44 44 0 0 1 -43 -73z" fill="{look["sun"]}"/>')
    else:
        out.append(f'<circle cx="{sun_x}" cy="{sun_y}" r="56" fill="{look["sun"]}"/>')
    for x, y, size, alpha in [(250, 150, 1.25, 1), (640, 96, 0.7, 0.8), (1370, 196, 0.95, 1), (1130, 250, 0.5, 0.75), (120, 300, 0.5, 0.7)]:
        out.append(cloud(x, y, size, look, alpha))

    far, mid, near = look['far'], look['mid'], look['near']
    out.append(f'<rect x="0" y="{HOR - 1}" width="{W}" height="{H - HOR + 1}" fill="url(#sea)"/>')
    out.append(f'<rect width="{W}" height="{H}" fill="url(#glow)" opacity="0.55"/>')
    # Far away, in the haze.
    isles = []
    for left, right, height, trees in [(650, 800, 15, [(690, 20), (718, 27), (742, 19), (764, 14)]), (820, 880, 7, [(848, 13)]), (1110, 1210, 11, [(1146, 18), (1168, 24), (1186, 15)]), (540, 600, 6, [])]:
        isle = Island(left, right, height)
        isles.append(''.join(pine(x, isle.ground(x) + 2, h, (far[0], far[1], far[0]), far[0]) for x, h in trees) + isle.path(far[0]))
    out.append(f'<g id="far" clip-path="url(#above)">{"".join(isles)}</g>')
    out.append(f'<rect x="0" y="{HOR - 56}" width="{W}" height="60" fill="url(#mist)"/>')
    # The middle distance: two wooded rises.
    left_mid = wooded(Island(300, 640, 44, 0.04), [('p', 350, 60), ('f', 392, 1.05), ('p', 436, 88), ('f', 482, 1.35), ('p', 528, 70), ('f', 566, 0.95), ('p', 600, 46)], mid, look['trunk_mid'], 1, 5, look['mid_ground'])
    right_mid = wooded(Island(1000, 1290, 40, -0.03), [('f', 1046, 0.9), ('p', 1084, 64), ('f', 1128, 1.25), ('p', 1172, 80), ('p', 1206, 54), ('f', 1244, 0.85)], mid, look['trunk_mid'], -1, 5, look['mid_ground'])
    out.append(f'<g id="mid" clip-path="url(#above)">{left_mid}{right_mid}</g>')
    # Near: a wooded point on the left, the island with the house on the right.
    left_shore, right_shore = Island(-180, 420, 70, 0.05), Island(1190, 1800, 74, -0.05)
    left_near = wooded(left_shore, [('p', 60, 150), ('f', 112, 2.2), ('p', 178, 196), ('f', 246, 2.6), ('p', 318, 128), ('b', 364, 1.5), ('b', 150, 1.3), ('f', 20, 1.7), ('p', -30, 120)],
                       near, look['trunk_near'], 1, 7, look['near_ground'])
    right_near = wooded(right_shore, [('p', 1256, 126), ('f', 1306, 2.1), ('p', 1516, 196), ('f', 1574, 2.5), ('p', 1630, 150), ('h', 1420, 1.55), ('b', 1348, 1.2), ('b', 1494, 1.3), ('b', 1232, 1.0)],
                        near, look['trunk_near'], -1, 7, look['near_ground'], look)
    out.append(f'<g id="near" clip-path="url(#above)">{left_near}{right_near}</g>')
    if look['flower']:
        dots = [(left_shore, x, d) for x, d in [(96, 9), (128, 16), (206, 11), (232, 22), (286, 14), (340, 9), (382, 15), (66, 20), (300, 26)]] +                [(right_shore, x, d) for x, d in [(1224, 12), (1270, 9), (1330, 15), (1368, 24), (1392, 12), (1456, 18), (1476, 10), (1540, 14), (1600, 22), (1290, 22)]]
        out.append('<g clip-path="url(#above)">' + ''.join(
            f'<circle cx="{x}" cy="{n(isle.ground(x) + depth)}" r="{2.6 if index % 3 else 3.2}" fill="{look["flower"][index % 3]}"/>' for index, (isle, x, depth) in enumerate(dots)) + '</g>')
    if look['birds']:
        birds = [(1180, 150, 1.0), (1228, 128, 0.75), (1150, 112, 0.6)]
        out.append(f'<g fill="none" stroke="#6f67b8" stroke-width="2.4" stroke-linecap="round" stroke-linejoin="round" opacity="{look["birds"]}">' + ''.join(
            f'<path d="M{n(x - 13 * k)} {n(y - 3 * k)}q{n(7 * k)} {n(-6 * k)} {n(13 * k)} {n(3 * k)}q{n(6 * k)} {n(-9 * k)} {n(13 * k)} {n(-3 * k)}"/>' for x, y, k in birds) + '</g>')
    out.append(f'<g mask="url(#sink)" opacity="{look["reflect"]}" filter="url(#soft)"><g transform="matrix(1 0 0 -1 0 {HOR * 2})"><use href="#far"/><use href="#mid"/><use href="#near"/></g></g>')
    # Where land meets water.
    out.append(f'<g fill="{look["foam"]}" opacity="{look["foam_alpha"]}">' + ''.join(
        f'<ellipse cx="{n((isle.left + isle.right) / 2)}" cy="{HOR + 1}" rx="{n((isle.right - isle.left) / 2 * 0.985)}" ry="1.8"/>' for isle in (left_shore, right_shore)) + '</g>')
    # The sun on the water, wider and fainter toward the shore one stands on.
    glitter = [(507, 150, 2.4, 0.9, 0), (517, 96, 2.6, 0.85, 14), (529, 176, 3, 0.8, -10), (543, 80, 3.2, 0.72, 22), (559, 210, 3.6, 0.66, 6), (578, 110, 4, 0.6, -26), (601, 250, 4.6, 0.52, 12),
               (628, 140, 5, 0.46, 34), (661, 290, 5.6, 0.4, -14), (700, 160, 6.2, 0.34, -40), (745, 330, 6.8, 0.28, 18), (797, 190, 7.4, 0.22, 44), (855, 360, 8.2, 0.16, -8)]
    out.append(f'<g stroke="{look["glitter"]}" stroke-linecap="round" fill="none">' + ''.join(
        f'<path d="M{n(sun_x + shift - width / 2)} {y}h{n(width)}" stroke-width="{thick}" opacity="{alpha}"/>' for y, width, thick, alpha, shift in glitter) + '</g>')
    ripples = [(150, 560, 70), (330, 590, 46), (90, 640, 110), (430, 668, 60), (250, 734, 130), (540, 742, 80), (70, 806, 150), (390, 840, 96), (690, 820, 120), (1330, 566, 64), (1480, 606, 90),
               (1250, 650, 54), (1410, 704, 120), (1500, 764, 100), (1290, 816, 150), (1440, 856, 110), (640, 616, 50), (760, 690, 70)]
    out.append(f'<g stroke="#fff" stroke-linecap="round" fill="none" opacity="{look["ripple_alpha"]}">' + ''.join(
        f'<path d="M{x} {y}h{width}" stroke-width="{n(1.6 + (y - HOR) / 150)}"/>' for x, y, width in ripples) + '</g>')
    out.append(boat(250, 672, 1.15, look))
    out.append(f'<path d="M218 690h64M232 701h38" stroke="{look["boat"]}" stroke-width="3" stroke-linecap="round" opacity="0.4"/>')
    out.append('</svg>')
    return ''.join(out)


out_dir = pathlib.Path(sys.argv[1]) if len(sys.argv) > 1 else pathlib.Path(__file__).resolve().parent.parent / 'public' / 'backdrop'
out_dir.mkdir(parents=True, exist_ok=True)
for name, look in (('sea-dawn.svg', DAWN), ('sea-night.svg', NIGHT)):
    (out_dir / name).write_text(scene(look), encoding='utf-8', newline='\n')
    print(name, (out_dir / name).stat().st_size, 'bytes')
