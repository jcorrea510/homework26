#!/usr/bin/env python3
"""Draws the Homework Hub app icon, favicons and iOS launch screens.

    python3 scripts/make-icons.py            # writes icons/, icons/splash/ and favicon.ico
    python3 scripts/make-icons.py --preview /tmp/icons-preview.png   # also a contact sheet

Then run `npm run assets`: sw.js's VERSION includes the icons' contents, so installed
apps pick up a new icon. Launch-screen <link> tags in index.html come from `--head`.

Needs Python 3 with Pillow and numpy (no browser, no SVG renderer). Everything is drawn
from one set of shapes defined below in a 1024 x 1024 design grid, so icons/icon.svg and
every PNG show the same picture:

  * the tile: an iOS-style rounded square ("continuous" corners) with a blue gradient
    taken from the midnight theme's accent (#5b8def);
  * the glyph: a progress ring, three quarters done, around a check mark ("time" plus
    "done", the same idea as the icon the app used to draw on a canvas).

Strokes are rendered from exact signed distances, so edges are anti-aliased at every size
without supersampling; the tile outline is supersampled 4x. PNGs are written without
metadata and palette-quantised only when that is visually lossless.
"""
import argparse
import io
import math
import os
import sys

import numpy as np
from PIL import Image, ImageDraw, ImageFilter

ROOT = os.path.abspath(os.path.join(os.path.dirname(__file__), '..'))
G = 1024.0  # design grid

# ---------------------------------------------------------------- colours (midnight theme)
PAGE_BG = (0x0a, 0x0d, 0x14)      # --bg: launch screens must match it exactly
ACCENT = (0x5b, 0x8d, 0xef)       # --accent
PANEL_2 = (0x1b, 0x21, 0x30)      # --panel-2
GRAD_STOPS = [                    # tile gradient, top-left -> bottom-right
    (0.00, (0x86, 0xb2, 0xff)),
    (0.48, (0x5b, 0x8d, 0xef)),   # the accent sits in the middle
    (1.00, (0x35, 0x4d, 0xd0)),
]
GRAD_FROM, GRAD_TO = (212.0, 0.0), (812.0, 1024.0)
SHEEN = dict(cx=360.0, cy=110.0, r=820.0, alpha=0.15)  # soft light from the top
GLYPH_SHADOW = dict(dy=14.0, blur=22.0, alpha=0.30, color=(0x14, 0x1f, 0x6e))

# ---------------------------------------------------------------- glyph geometry
CX, CY = 512.0, 512.0
RING_R = 300.0          # centre line of the ring
RING_W = 76.0           # ring stroke width
TRACK_ALPHA = 0.30      # the unfinished quarter
ARC_FROM, ARC_SWEEP = -90.0, 270.0   # degrees, 0 = 3 o'clock, clockwise (y down)
CHECK = [(381.0, 522.0), (474.0, 612.0), (650.0, 424.0)]
CHECK_W = 84.0

# Rounded-square tile with iOS continuous corners (PaintCode's iOS 7 curve).
TILE_RADIUS = 0.2237    # x side length, Apple's icon corner


def tile_path(x, y, w, h, r):
    """The continuous-corner rounded rectangle as SVG path commands (absolute)."""
    r = min(r, w / 2 / 1.52866483, h / 2 / 1.52866483)
    X, Y, W, H = x, y, x + w, y + h
    d = []
    def M(px, py): d.append(('M', (px, py)))
    def L(px, py): d.append(('L', (px, py)))
    def C(a, b, c, e, f, g): d.append(('C', (a, b, c, e, f, g)))
    M(X + r * 1.52866483, Y)
    L(W - r * 1.52866471, Y)
    C(W - r * 1.08849323, Y, W - r * 0.86840689, Y, W - r * 0.66993427, Y + r * 0.06549600)
    L(W - r * 0.63149399, Y + r * 0.07491100)
    C(W - r * 0.37282392, Y + r * 0.16905899, W - r * 0.16906013, Y + r * 0.37282401, W - r * 0.07491176, Y + r * 0.63149399)
    L(W - r * 0.06549569, Y + r * 0.66993493)
    C(W, Y + r * 0.86840701, W, Y + r * 1.08849299, W, Y + r * 1.52866483)
    L(W, H - r * 1.52866471)
    C(W, H - r * 1.08849323, W, H - r * 0.86840689, W - r * 0.06549600, H - r * 0.66993427)
    L(W - r * 0.07491100, H - r * 0.63149399)
    C(W - r * 0.16905899, H - r * 0.37282392, W - r * 0.37282401, H - r * 0.16906013, W - r * 0.63149399, H - r * 0.07491176)
    L(W - r * 0.66993493, H - r * 0.06549569)
    C(W - r * 0.86840701, H, W - r * 1.08849299, H, W - r * 1.52866483, H)
    L(X + r * 1.52866471, H)
    C(X + r * 1.08849323, H, X + r * 0.86840689, H, X + r * 0.66993427, H - r * 0.06549600)
    L(X + r * 0.63149399, H - r * 0.07491100)
    C(X + r * 0.37282392, H - r * 0.16905899, X + r * 0.16906013, H - r * 0.37282401, X + r * 0.07491176, H - r * 0.63149399)
    L(X + r * 0.06549569, H - r * 0.66993493)
    C(X, H - r * 0.86840701, X, H - r * 1.08849299, X, H - r * 1.52866483)
    L(X, Y + r * 1.52866471)
    C(X, Y + r * 1.08849323, X, Y + r * 0.86840689, X + r * 0.06549600, Y + r * 0.66993427)
    L(X + r * 0.07491100, Y + r * 0.63149399)
    C(X + r * 0.16905899, Y + r * 0.37282392, X + r * 0.37282401, Y + r * 0.16906013, X + r * 0.63149399, Y + r * 0.07491176)
    L(X + r * 0.66993493, Y + r * 0.06549569)
    C(X + r * 0.86840701, Y, X + r * 1.08849299, Y, X + r * 1.52866483, Y)
    return d


def path_to_svg(cmds):
    f = lambda v: ('%.2f' % v).rstrip('0').rstrip('.')
    return ''.join(op + ' '.join(f(v) for v in pts) for op, pts in cmds) + 'Z'


def path_to_polygon(cmds, steps=24):
    pts, cur = [], None
    for op, a in cmds:
        if op in 'ML':
            cur = a
            pts.append(cur)
        else:
            p0, p1, p2, p3 = cur, a[0:2], a[2:4], a[4:6]
            for i in range(1, steps + 1):
                t = i / steps
                mt = 1 - t
                pts.append((mt**3 * p0[0] + 3 * mt * mt * t * p1[0] + 3 * mt * t * t * p2[0] + t**3 * p3[0],
                            mt**3 * p0[1] + 3 * mt * mt * t * p1[1] + 3 * mt * t * t * p2[1] + t**3 * p3[1]))
            cur = p3
    return pts


# ---------------------------------------------------------------- signed distances (numpy)
def sd_segment(px, py, a, b):
    ax, ay = a
    bx, by = b
    pax, pay = px - ax, py - ay
    bax, bay = bx - ax, by - ay
    h = np.clip((pax * bax + pay * bay) / (bax * bax + bay * bay), 0.0, 1.0)
    return np.hypot(pax - bax * h, pay - bay * h)


def sd_arc_centerline(px, py, cx, cy, r, a0, sweep):
    """Distance to an arc of a circle (angles in degrees, clockwise with y down)."""
    dx, dy = px - cx, py - cy
    ang = np.degrees(np.arctan2(dy, dx))
    rel = np.mod(ang - a0, 360.0)
    on_arc = rel <= sweep
    d_ring = np.abs(np.hypot(dx, dy) - r)
    e0 = (cx + r * math.cos(math.radians(a0)), cy + r * math.sin(math.radians(a0)))
    a1 = a0 + sweep
    e1 = (cx + r * math.cos(math.radians(a1)), cy + r * math.sin(math.radians(a1)))
    d_end = np.minimum(np.hypot(px - e0[0], py - e0[1]), np.hypot(px - e1[0], py - e1[1]))
    return np.where(on_arc, d_ring, d_end)


def coverage(d_units, half_w, px_per_unit):
    """Anti-aliased coverage of a stroke of half-width half_w around a centre-line distance."""
    d_px = (d_units - half_w) * px_per_unit
    return np.clip(0.5 - d_px, 0.0, 1.0)


def glyph_layers(w, h, ox, oy, k, bold=0.0):
    """Coverage maps (track, arc, check) for a w x h image where design point (u, v)
    lands at pixel (ox + u*k, oy + v*k). `bold` widens strokes, in design units."""
    xs = (np.arange(w) + 0.5 - ox) / k
    ys = (np.arange(h) + 0.5 - oy) / k
    px, py = np.meshgrid(xs, ys)
    ring_half = (RING_W + bold) / 2
    track = coverage(np.abs(np.hypot(px - CX, py - CY) - RING_R), ring_half, k)
    arc = coverage(sd_arc_centerline(px, py, CX, CY, RING_R, ARC_FROM, ARC_SWEEP), ring_half, k)
    d_check = np.minimum(sd_segment(px, py, CHECK[0], CHECK[1]), sd_segment(px, py, CHECK[1], CHECK[2]))
    check = coverage(d_check, (CHECK_W + bold) / 2, k)
    return track, arc, check


# ---------------------------------------------------------------- tile background
def gradient(w, h, ox, oy, k):
    xs = (np.arange(w) + 0.5 - ox) / k
    ys = (np.arange(h) + 0.5 - oy) / k
    px, py = np.meshgrid(xs, ys)
    (x0, y0), (x1, y1) = GRAD_FROM, GRAD_TO
    vx, vy = x1 - x0, y1 - y0
    t = np.clip(((px - x0) * vx + (py - y0) * vy) / (vx * vx + vy * vy), 0, 1)
    out = np.zeros((h, w, 3))
    for (t0, c0), (t1, c1) in zip(GRAD_STOPS, GRAD_STOPS[1:]):
        m = (t >= t0) & (t <= t1)
        f = ((t - t0) / (t1 - t0))[..., None]
        out = np.where(m[..., None], np.array(c0) * (1 - f) + np.array(c1) * f, out)
    # soft sheen (radial white, fading to nothing)
    rr = np.hypot(px - SHEEN['cx'], py - SHEEN['cy']) / SHEEN['r']
    a = (SHEEN['alpha'] * np.clip(1 - rr, 0, 1) ** 1.6)[..., None]
    return out * (1 - a) + 255.0 * a


def tile_mask(w, h, ox, oy, k, inset=0.0, ss=4):
    """Coverage of the rounded tile (design square inset by `inset` units each side)."""
    cmds = tile_path(inset, inset, G - 2 * inset, G - 2 * inset, (G - 2 * inset) * TILE_RADIUS)
    poly = [((ox + u * k) * ss, (oy + v * k) * ss) for u, v in path_to_polygon(cmds)]
    im = Image.new('L', (w * ss, h * ss), 0)
    ImageDraw.Draw(im).polygon(poly, fill=255)
    return np.asarray(im.reduce(ss), dtype=np.float64) / 255.0


def over(dst_rgb, src_rgb, a):
    a = a[..., None]
    return dst_rgb * (1 - a) + np.asarray(src_rgb, dtype=np.float64) * a


def render_icon(size, shape='square', glyph_scale=1.0, bold=0.0, shadow=True, check_only=False):
    """shape: 'square' (full-bleed, opaque), 'tile' (rounded, transparent outside),
    'tile-inset' (rounded with a margin, for desktop app icons)."""
    k = size / G
    inset = 0.0
    if shape == 'tile-inset':
        inset = 64.0
    # glyph transform: design centre stays at the image centre
    gk = k * glyph_scale * (1 - 2 * inset / G)
    gox = size / 2 - CX * gk
    goy = size / 2 - CY * gk
    rgb = gradient(size, size, 0, 0, k)
    track, arc, check = glyph_layers(size, size, gox, goy, gk, bold)
    if check_only:   # tiny favicons: the ring and the check would blur into one
        track = arc = np.zeros_like(track)
    if shadow and size >= 96:
        sh = Image.fromarray((np.maximum(arc, check) * 255).astype(np.uint8))
        sh = sh.filter(ImageFilter.GaussianBlur(GLYPH_SHADOW['blur'] * gk))
        sh = np.asarray(sh, dtype=np.float64) / 255.0
        dy = int(round(GLYPH_SHADOW['dy'] * gk))
        sh = np.roll(sh, dy, axis=0)
        rgb = over(rgb, GLYPH_SHADOW['color'], sh * GLYPH_SHADOW['alpha'])
    rgb = over(rgb, (255, 255, 255), track * TRACK_ALPHA)
    rgb = over(rgb, (255, 255, 255), np.maximum(arc, check))
    if shape == 'square':
        return Image.fromarray(np.clip(rgb + 0.5, 0, 255).astype(np.uint8), 'RGB')
    alpha = tile_mask(size, size, 0, 0, k, inset)
    rgba = np.dstack([rgb, alpha * 255.0])
    return Image.fromarray(np.clip(rgba + 0.5, 0, 255).astype(np.uint8), 'RGBA')


def render_splash(w, h, scale):
    """Launch screen: the page background with the glyph, quiet, in the middle.
    `scale` is the device pixel ratio; the glyph is 92 pt across."""
    glyph_pt = 92.0
    outer = 2 * (RING_R + RING_W / 2)       # design units across the ring
    gk = glyph_pt * scale / outer
    gox, goy = w / 2 - CX * gk, h / 2 - CY * gk
    rgb = np.empty((h, w, 3))
    rgb[:] = PAGE_BG
    # Only the glyph's bounding box needs drawing.
    pad = int(math.ceil((RING_R + RING_W) * gk)) + 2
    x0, y0 = int(w / 2) - pad, int(h / 2) - pad
    bw = bh = 2 * pad
    track, arc, check = glyph_layers(bw, bh, gox - x0, goy - y0, gk)
    box = rgb[y0:y0 + bh, x0:x0 + bw]
    box = over(box, PANEL_2, track)
    box = over(box, ACCENT, np.maximum(arc, check))
    rgb[y0:y0 + bh, x0:x0 + bw] = box
    return Image.fromarray(np.clip(rgb + 0.5, 0, 255).astype(np.uint8), 'RGB')


# ---------------------------------------------------------------- SVG master
def svg_icon():
    f = lambda v: ('%.2f' % v).rstrip('0').rstrip('.')
    a0, a1 = math.radians(ARC_FROM), math.radians(ARC_FROM + ARC_SWEEP)
    sx, sy = CX + RING_R * math.cos(a0), CY + RING_R * math.sin(a0)
    ex, ey = CX + RING_R * math.cos(a1), CY + RING_R * math.sin(a1)
    large = 1 if ARC_SWEEP > 180 else 0
    stops = ''.join('<stop offset="%s" stop-color="#%02x%02x%02x"/>' % ((f(t),) + c) for t, c in GRAD_STOPS)
    # the sheen fades as (1 - r)^1.6, as in gradient()
    sheen = ''.join('<stop offset="%s" stop-color="#fff" stop-opacity="%s"/>'
                    % (f(t), f(round(SHEEN['alpha'] * (1 - t) ** 1.6, 4))) for t in (0, .2, .4, .6, .8, 1))
    tile = path_to_svg(tile_path(0, 0, G, G, G * TILE_RADIUS))
    sh = GLYPH_SHADOW
    arc = 'M%s %sA%s %s 0 %d 1 %s %s' % (f(sx), f(sy), f(RING_R), f(RING_R), large, f(ex), f(ey))
    check = 'M%s %sL%s %sL%s %s' % tuple(f(v) for p in CHECK for v in p)
    return (
        '<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 1024 1024">\n'
        '<defs>\n'
        '<linearGradient id="g" x1="%s" y1="%s" x2="%s" y2="%s" gradientUnits="userSpaceOnUse">%s</linearGradient>\n'
        '<radialGradient id="s" cx="%s" cy="%s" r="%s" gradientUnits="userSpaceOnUse">%s</radialGradient>\n'
        '<filter id="d" x="-25%%" y="-25%%" width="150%%" height="150%%">'
        '<feDropShadow dx="0" dy="%s" stdDeviation="%s" flood-color="#%02x%02x%02x" flood-opacity="%s"/></filter>\n'
        '<path id="t" d="%s"/>\n'
        '</defs>\n'
        '<use href="#t" fill="url(#g)"/><use href="#t" fill="url(#s)"/>\n'
        '<g fill="none" stroke="#fff" stroke-linecap="round" stroke-linejoin="round">\n'
        '<g filter="url(#d)"><path d="%s" stroke-width="%s"/><path d="%s" stroke-width="%s"/></g>\n'
        '<circle cx="%s" cy="%s" r="%s" stroke-width="%s" stroke-opacity="%s"/>\n'
        '</g>\n</svg>\n'
    ) % (
        f(GRAD_FROM[0]), f(GRAD_FROM[1]), f(GRAD_TO[0]), f(GRAD_TO[1]), stops,
        f(SHEEN['cx']), f(SHEEN['cy']), f(SHEEN['r']), sheen,
        f(sh['dy']), f(sh['blur']), *sh['color'], f(sh['alpha']),
        tile,
        arc, f(RING_W), check, f(CHECK_W),
        f(CX), f(CY), f(RING_R), f(RING_W), f(TRACK_ALPHA),
    )


# ---------------------------------------------------------------- saving
def png_bytes(img, **kw):
    b = io.BytesIO()
    img.save(b, 'PNG', optimize=True, **kw)
    return b.getvalue()


def save_png(img, path, max_err=3.0):
    """Smallest of: full colour, or a palette version whose worst pixel is within max_err."""
    best = png_bytes(img)
    src = np.asarray(img.convert('RGBA'), dtype=np.int16)
    for colors in (32, 64, 128, 256):
        method = Image.Quantize.FASTOCTREE if img.mode == 'RGBA' else Image.Quantize.MEDIANCUT
        q = img.quantize(colors, method=method, kmeans=2 if img.mode == 'RGB' else 0, dither=Image.Dither.NONE)
        err = np.abs(np.asarray(q.convert('RGBA'), dtype=np.int16) - src)
        # ignore colour error where fully transparent
        if img.mode == 'RGBA':
            err[..., :3] = err[..., :3] * (src[..., 3:4] > 0)
        if err.max() <= max_err:
            data = png_bytes(q)
            if len(data) < len(best):
                best = data
            break
    os.makedirs(os.path.dirname(path), exist_ok=True)
    with open(path, 'wb') as fh:
        fh.write(best)
    return len(best)


# Launch screens: (name, CSS width, CSS height, pixel ratio) in portrait.
SPLASH_DEVICES = [
    ('iphone-se', 375, 667, 2),          # iPhone SE 2nd/3rd gen, 6/7/8
    ('iphone-15', 393, 852, 3),          # iPhone 15, 15 Pro, 14 Pro, 16
    ('iphone-15-plus', 430, 932, 3),     # iPhone 15 Plus / Pro Max, 14 Pro Max, 16 Plus
    ('ipad-air-11', 820, 1180, 2),       # iPad Air 11" (4th gen to M4), iPad 10th gen
]


def splash_files():
    for name, cw, ch, dpr in SPLASH_DEVICES:
        yield (name, 'portrait', cw * dpr, ch * dpr, cw, ch, dpr)
        yield (name, 'landscape', ch * dpr, cw * dpr, cw, ch, dpr)


def head_tags():
    lines = []
    for name, orient, w, h, cw, ch, dpr in splash_files():
        lines.append(
            '<link rel="apple-touch-startup-image" media="(device-width: %dpx) and (device-height: %dpx) and '
            '(-webkit-device-pixel-ratio: %d) and (orientation: %s)" href="icons/splash/%s-%s.png">'
            % (cw, ch, dpr, orient, name, orient))
    return '\n'.join(lines)


def build(out_root, quiet=False):
    sizes = {}
    def put(rel, img, **kw):
        sizes[rel] = save_png(img, os.path.join(out_root, rel), **kw)

    os.makedirs(os.path.join(out_root, 'icons'), exist_ok=True)
    with open(os.path.join(out_root, 'icons/icon.svg'), 'w') as fh:
        fh.write(svg_icon())
    sizes['icons/icon.svg'] = os.path.getsize(os.path.join(out_root, 'icons/icon.svg'))

    put('icons/apple-touch-icon.png', render_icon(180, 'square'))
    put('icons/icon-192.png', render_icon(192, 'tile'))
    put('icons/icon-512.png', render_icon(512, 'tile'))
    put('icons/icon-maskable-512.png', render_icon(512, 'square', glyph_scale=0.84))
    fav32 = render_icon(32, 'tile', glyph_scale=1.06, bold=12.0, shadow=False)
    fav16 = render_icon(16, 'tile', glyph_scale=1.6, bold=20.0, shadow=False, check_only=True)
    put('icons/favicon-32.png', fav32)

    ico = os.path.join(out_root, 'favicon.ico')
    fav32.save(ico, format='ICO', sizes=[(16, 16), (32, 32)], append_images=[fav16])
    sizes['favicon.ico'] = os.path.getsize(ico)

    for name, orient, w, h, cw, ch, dpr in splash_files():
        put('icons/splash/%s-%s.png' % (name, orient), render_splash(w, h, dpr), max_err=4.0)

    for name, orient, *_ in splash_files():   # the hand-off to the page must be seamless
        im = Image.open(os.path.join(out_root, 'icons/splash/%s-%s.png' % (name, orient))).convert('RGB')
        assert im.getpixel((0, 0)) == PAGE_BG and im.getpixel((im.width // 2, 8)) == PAGE_BG, name

    if not quiet:
        for rel, n in sizes.items():
            print('%-44s %7.1f KB' % (rel, n / 1024))
    return sizes


# ---------------------------------------------------------------- contact sheet
def preview(out_root, path):
    W, H = 1720, 1180
    sheet = Image.new('RGB', (W, H), (128, 128, 128))
    d = ImageDraw.Draw(sheet)
    halves = [((0, 0, W // 2, 760), (246, 246, 248)), ((W // 2, 0, W, 760), PAGE_BG)]
    big = render_icon(1024, 'square')
    # iOS applies its own mask; preview it with the continuous-corner mask
    def ios(img, s):
        im = img.resize((s, s), Image.LANCZOS).convert('RGBA')
        m = Image.fromarray((tile_mask(s, s, 0, 0, s / G) * 255).astype(np.uint8))
        im.putalpha(m)
        return im
    for (x0, y0, x1, y1), bg in halves:
        d.rectangle((x0, y0, x1, y1), fill=bg)
        sheet.paste(ios(big, 512), (x0 + 30, 30), ios(big, 512))
        x = x0 + 570
        y = 30
        for s in (180, 120, 87, 60, 40, 29):
            src = Image.open(os.path.join(out_root, 'icons/apple-touch-icon.png'))
            im = ios(src, s)
            sheet.paste(im, (x, y), im)
            y += s + 14
            if y > 560:
                break
        # any / maskable / favicons
        x = x0 + 30
        y = 580
        for rel, s in (('icons/icon-192.png', 128), ('icons/icon-maskable-512.png', 128),
                       ('icons/favicon-32.png', 32), ('icons/favicon-32.png', 16)):
            im = Image.open(os.path.join(out_root, rel)).convert('RGBA')
            if rel.endswith('maskable-512.png'):
                im = im.resize((s, s), Image.LANCZOS)
                circ = Image.new('L', (s * 4, s * 4), 0)
                ImageDraw.Draw(circ).ellipse((0, 0, s * 4 - 1, s * 4 - 1), fill=255)
                im.putalpha(circ.resize((s, s), Image.LANCZOS))
            elif s == 16:   # the .ico's own 16 px frame
                ico = Image.open(os.path.join(out_root, 'favicon.ico'))
                ico.size = (16, 16)
                im = ico.convert('RGBA')
            elif im.size[0] != s:
                im = im.resize((s, s), Image.LANCZOS)
            sheet.paste(im, (x, y + (128 - s) // 2), im)
            x += s + 30
    # a phone splash and an iPad splash, scaled down
    sp = Image.open(os.path.join(out_root, 'icons/splash/iphone-15-portrait.png')).convert('RGB')
    sp = sp.resize((int(sp.width * 400 / sp.height), 400), Image.LANCZOS)
    sheet.paste(sp, (30, 770))
    sp2 = Image.open(os.path.join(out_root, 'icons/splash/ipad-air-11-landscape.png')).convert('RGB')
    sp2 = sp2.resize((int(sp2.width * 400 / sp2.height), 400), Image.LANCZOS)
    sheet.paste(sp2, (240, 770))
    # 1:1 crop of the splash centre
    sp3 = Image.open(os.path.join(out_root, 'icons/splash/iphone-15-portrait.png')).convert('RGB')
    cx, cy = sp3.width // 2, sp3.height // 2
    sheet.paste(sp3.crop((cx - 200, cy - 200, cx + 200, cy + 200)), (860, 770))
    sheet.save(path)
    print('preview:', path)


if __name__ == '__main__':
    ap = argparse.ArgumentParser()
    ap.add_argument('--out', default=ROOT)
    ap.add_argument('--preview')
    ap.add_argument('--head', action='store_true', help='print the launch-screen <link> tags')
    args = ap.parse_args()
    if args.head:
        print(head_tags())
        sys.exit(0)
    build(args.out)
    print('next: npm run assets (stamps the new icons into sw.js VERSION)')
    if args.preview:
        preview(args.out, args.preview)
