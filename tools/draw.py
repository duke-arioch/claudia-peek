"""Draws Claudia's pixel-art frames and writes hooks/frames.ts.

Usage: python tools/draw.py [--preview DIR]
Claudia is an open character by anabology (https://claudia.gallery/use/).
"""
import argparse
import json
import math
from pathlib import Path

from PIL import Image, ImageDraw

W, H = 48, 44
EDGE = 36  # sprite row where the prompt box's top edge is meant to cut her

C = dict(
    rim='#f6f1e7', ink='#15172a', hair='#1f2340', shade='#171a31', shine='#5a66a8', glint='#a9b4e6',
    clay='#d97757', clayhi='#f0a080', claylo='#b4573a',
    skin='#f3d3c0', skinlo='#d9a993', blush='#e8a893', freckle='#cf9a82', white='#ffffff', iris='#3a3550', lip='#b5544c', mouth='#6b1f2a',
    suit='#ee5a2a', suitlo='#c4421a', suithi='#ff8050', zip='#c9ced8',
    glove='#f2f3f7', glovelo='#bcc3d2', edge='#7d86a0', mic='#33364a',
    lap='#a8afbf', laplo='#7e8699', laphi='#cfd5e0', drop='#6fb7ea', gold='#f5c04a', teal='#58c2b0',
)


# Rhubarb Lip Sync's mouth shapes, each over a patch of skin MOUTH wide and tall, just below her nose.
MOUTH = (6, 4)
MOUTHS = {
    'A': [(1, 2, 4, 1, 'lip')],
    'B': [(1, 1, 4, 1, 'white'), (1, 2, 4, 1, 'lip')],
    'C': [(1, 1, 4, 2, 'mouth'), (1, 1, 4, 1, 'white')],
    'D': [(1, 1, 4, 3, 'mouth'), (1, 1, 4, 1, 'white')],
    'E': [(2, 1, 2, 2, 'mouth')],
    'F': [(2, 1, 2, 1, 'lip'), (2, 2, 2, 1, 'mouth')],
    'X': [(1, 2, 3, 1, 'lip'), (4, 1, 1, 1, 'lip')],
}
FACE = ('skin', 'skinlo', 'lip', 'mouth', 'white')


def rgba(name):
    return tuple(int(C[name][i:i + 2], 16) for i in (1, 3, 5)) + (255,)


class Frame:
    def __init__(self):
        self.im = Image.new('RGBA', (W, H), (0, 0, 0, 0))
        self.d = ImageDraw.Draw(self.im)
        self.loose = []
        self.nose = None
        self.eyes = None
        self.mouth = None

    def poly(self, pts, c):
        self.d.polygon([(round(x), round(y)) for x, y in pts], fill=C[c])

    def line(self, pts, c, w=1):
        self.d.line([(round(x), round(y)) for x, y in pts], fill=C[c], width=w)

    def box(self, x, y, w, h, c):
        self.d.rectangle([round(x), round(y), round(x) + w - 1, round(y) + h - 1], fill=C[c])

    def dots(self, pts, c):
        for x, y in pts:
            self.box(x, y, 1, 1, c)

    def free(self, pts, c):
        """Drawn after the rim, so it floats clear of her outline."""
        self.loose += [(x, y, c) for x, y in pts]

    def finish(self):
        src = self.im.load()
        out = self.im.copy()
        px = out.load()
        for y in range(H):
            for x in range(W):
                if src[x, y][3]:
                    continue
                near = ((x - 1, y), (x + 1, y), (x, y - 1), (x, y + 1))
                touching = [src[a, b] for a, b in near if 0 <= a < W and 0 <= b < H and src[a, b][3]]
                if touching:
                    # A pale rim lifts her dark hair off a dark theme; gloves need a dark one on a light theme.
                    px[x, y] = rgba('edge' if rgba('glove') in touching else 'rim')
        for x, y, c in self.loose:
            x, y = round(x), round(y)
            if 0 <= x < W and 0 <= y < H:
                px[x, y] = rgba(c)
        face = {rgba(c) for c in FACE}
        if self.mouth and any(px[self.mouth[0] + a, self.mouth[1] + b] not in face for a in range(MOUTH[0]) for b in range(MOUTH[1])):
            self.mouth = None
        out.info['nose'] = self.nose
        out.info['eyes'] = self.eyes
        out.info['mouth'] = self.mouth
        return out


def torso(f, dx=0, dy=0):
    x, y = 24 + dx, 28 + dy
    f.box(x - 3, y - 4, 6, 6, 'skinlo')
    f.poly([(x - 5, y), (x + 4, y), (x + 11, y + 3), (x + 13, y + 7), (x + 13, H), (x - 14, H), (x - 14, y + 7), (x - 12, y + 3)], 'suit')
    f.poly([(x - 4, y - 2), (x - 1, y + 1), (x - 1, y + 3), (x - 5, y + 1)], 'suitlo')
    f.poly([(x + 3, y - 2), (x, y + 1), (x, y + 3), (x + 4, y + 1)], 'suitlo')
    f.box(x - 1, y + 1, 2, H, 'zip')
    f.line([(x - 6, y + 1), (x - 12, y + 5)], 'zip')
    f.line([(x + 5, y + 1), (x + 11, y + 5)], 'zip')
    f.line([(x - 10, y + 9), (x - 10, H)], 'suitlo')
    f.line([(x + 9, y + 9), (x + 9, H)], 'suitlo')


def eyes(f, x, y, kind, look=0):
    for side in (-1, 1):
        ex = x - 6 if side < 0 else x + 2
        if kind == 'open':
            f.box(ex, y, 4, 4, 'white')
            f.box(ex, y - 1, 4, 1, 'ink')
            f.dots([(ex - 1 if side < 0 else ex + 4, y - 1)], 'ink')
            f.box(ex + 1 + look, y, 2, 4, 'iris')
            f.dots([(ex + 1 + look, y)], 'glint')
        elif kind == 'down':
            f.box(ex, y + 1, 4, 1, 'ink')
            f.box(ex, y + 2, 4, 2, 'white')
            f.box(ex + 1 + look, y + 2, 2, 2, 'iris')
        elif kind == 'up':
            f.box(ex, y, 4, 4, 'white')
            f.box(ex, y - 1, 4, 1, 'ink')
            f.box(ex + 1 + look, y, 2, 2, 'iris')
        elif kind == 'cross':
            f.box(ex, y - 1, 4, 5, 'white')
            f.box(ex, y - 2, 4, 1, 'ink')
            f.box(ex + 1 - side, y + 1, 2, 3, 'iris')
        elif kind == 'squeeze':
            for k, w in enumerate((0, 1, 2, 1, 0)):
                f.dots([(ex + w if side < 0 else ex + 3 - w, y + k)], 'ink')
        elif kind == 'wide':
            f.box(ex, y - 1, 4, 6, 'white')
            f.box(ex, y - 2, 4, 1, 'ink')
            f.box(ex + 1, y + 1, 2, 2, 'iris')
        elif kind == 'shut':
            f.box(ex, y + 2, 4, 1, 'ink')
            f.dots([(ex - 1 if side < 0 else ex + 4, y + 1)], 'ink')
        elif kind == 'happy':
            f.dots([(ex, y + 2), (ex + 1, y + 1), (ex + 2, y + 1), (ex + 3, y + 2)], 'ink')


def head(f, dx=0, dy=0, eye='open', look=0, mouth='smirk', mic=True):
    x, y = 24 + dx, 3 + dy
    f.nose = [x, y + 18]
    # Where a spoken mouth goes, unless something ends up in front of it.
    f.mouth = [x - 3, y + 19]
    # Where her lids are when she watches the mouse, and the rows open below them.
    f.eyes = [y + 12, 4] if eye in ('open', 'down', 'up') else None
    # back of the bob, cut blunt at the jaw
    f.poly([(x - 5, y), (x + 4, y), (x + 9, y + 3), (x + 11, y + 9), (x + 12, y + 21), (x - 13, y + 21), (x - 12, y + 9), (x - 10, y + 3)], 'hair')
    f.box(x - 9, y + 19, 18, 3, 'shade')
    # face: long, with cheekbones and a narrow chin
    f.poly([(x - 8, y + 9), (x + 7, y + 9), (x + 7, y + 17), (x + 5, y + 21), (x + 2, y + 24), (x - 3, y + 24), (x - 6, y + 21), (x - 8, y + 17)], 'skin')
    f.line([(x + 7, y + 17), (x + 5, y + 21), (x + 2, y + 24)], 'skinlo')
    f.box(x - 8, y + 10, 16, 1, 'skinlo')
    eyes(f, x, y + 13, eye, look)
    f.dots([(x - 6, y + 18), (x - 4, y + 18), (x + 3, y + 18), (x + 5, y + 18)], 'freckle')
    f.dots([(x, y + 18)], 'skinlo')
    if mouth == 'smirk':
        f.box(x - 2, y + 21, 3, 1, 'lip')
        f.dots([(x + 1, y + 20)], 'lip')
    elif mouth == 'flat':
        f.box(x - 2, y + 21, 4, 1, 'lip')
    elif mouth == 'o':
        f.box(x - 1, y + 20, 2, 2, 'mouth')
    elif mouth == 'talk':
        f.box(x - 2, y + 20, 4, 2, 'mouth')
        f.box(x - 2, y + 20, 4, 1, 'white')
    elif mouth == 'grin':
        f.box(x - 3, y + 19, 6, 1, 'white')
        f.box(x - 2, y + 20, 4, 2, 'mouth')
        f.box(x - 1, y + 21, 2, 1, 'lip')
    elif mouth == 'wobble':
        f.dots([(x - 3, y + 21), (x - 2, y + 20), (x - 1, y + 21), (x, y + 20), (x + 1, y + 21), (x + 2, y + 20)], 'lip')
    # bangs: heavy and straight to the brows
    f.poly([(x - 10, y + 3), (x - 5, y), (x + 4, y), (x + 9, y + 3), (x + 10, y + 11), (x - 11, y + 11)], 'hair')
    f.dots([(x - 3, y + 11), (x + 4, y + 11)], 'skinlo')
    # side locks frame the jaw
    f.poly([(x - 12, y + 9), (x - 8, y + 9), (x - 8, y + 18), (x - 9, y + 22), (x - 13, y + 21)], 'hair')
    f.poly([(x + 8, y + 9), (x + 11, y + 9), (x + 12, y + 21), (x + 8, y + 22), (x + 7, y + 18)], 'hair')
    # gloss band
    f.line([(x - 8, y + 5), (x - 6, y + 4)], 'shine')
    f.line([(x - 1, y + 4), (x + 4, y + 4)], 'shine')
    f.line([(x + 5, y + 5), (x + 7, y + 6)], 'shine')
    f.dots([(x + 1, y + 4), (x + 2, y + 4)], 'glint')
    f.line([(x - 12, y + 13), (x - 12, y + 18)], 'shine')
    # the one streak, on her right
    f.poly([(x - 2, y), (x, y), (x - 3, y + 5), (x - 5, y + 11), (x - 8, y + 11), (x - 6, y + 5)], 'clay')
    f.line([(x - 2, y + 1), (x - 5, y + 6)], 'clayhi')
    f.line([(x - 5, y + 9), (x - 5, y + 11)], 'claylo')
    # star clip, on her left above the ear
    f.box(x + 7, y + 10, 3, 3, 'clay')
    f.dots([(x + 8, y + 9), (x + 8, y + 13), (x + 6, y + 11), (x + 10, y + 11)], 'clay')
    f.dots([(x + 8, y + 11)], 'clayhi')
    if mic:
        f.box(x - 11, y + 14, 2, 4, 'mic')
        f.dots([(x - 11, y + 15)], 'glovelo')
        f.line([(x - 10, y + 18), (x - 9, y + 21), (x - 6, y + 23)], 'mic')
        f.box(x - 6, y + 22, 3, 2, 'mic')


def glove(f, x, y, kind='fist'):
    if kind == 'fist':
        f.box(x - 2, y - 2, 5, 5, 'glove')
        f.box(x - 2, y + 2, 5, 1, 'glovelo')
        f.dots([(x - 1, y), (x + 1, y)], 'glovelo')
    elif kind == 'grip':
        f.box(x - 3, y - 2, 7, 4, 'glove')
        f.box(x - 2, y - 3, 5, 1, 'glove')
        f.dots([(x - 1, y - 1), (x - 1, y), (x + 1, y - 1), (x + 1, y)], 'glovelo')
        f.box(x - 3, y + 2, 7, 1, 'glovelo')
    elif kind == 'open':
        f.box(x - 2, y - 1, 5, 4, 'glove')
        f.dots([(x - 2, y - 3), (x - 2, y - 2), (x, y - 4), (x, y - 3), (x, y - 2), (x + 2, y - 3), (x + 2, y - 2), (x + 3, y), (x - 3, y)], 'glove')
        f.box(x - 2, y + 2, 5, 1, 'glovelo')


def arm(f, pts):
    f.line(pts, 'suitlo', 6)
    f.line(pts, 'suit', 5)
    f.line(pts, 'zip', 1)


def peek():
    """Gripping the edge, looking about, blinking."""
    script = [('open', 0, 0)] * 20 + [('shut', 0, 0)] + [('open', 0, 0)] * 16 + [('open', -1, 0)] * 10 + [('shut', 0, 0)] + [('open', 1, 0)] * 10 + [('open', 0, 0)] * 12 + [('open', 0, 1)] * 5
    for eye, look, dip in script:
        f = Frame()
        torso(f, 0, dip)
        head(f, look, dip, eye, look)
        for gx in (8, 40):
            f.box(gx - 2, 35, 5, 9, 'suit')
            glove(f, gx, 34, 'grip')
        yield f.finish()


def typing():
    """Furious typing behind a laptop; keys fly off."""
    for i in range(8):
        f = Frame()
        bob = i % 2
        torso(f, 0, bob)
        head(f, 0, bob, 'shut' if i == 6 else 'down', (0, 0, 1, 1, 0, 0, -1, -1)[i], 'flat' if i < 5 else 'smirk')
        for gx, up in ((9, i % 2), (39, 1 - i % 2)):
            f.line([(gx + (3 if gx < 24 else -3), 36), (gx, 40)], 'suit', 5)
            glove(f, gx, 33 - up * 3, 'fist')
        f.box(12, 31, 25, 13, 'lap')
        f.box(12, 31, 25, 1, 'laphi')
        f.box(12, 31, 1, 13, 'laplo')
        f.box(36, 31, 1, 13, 'laplo')
        f.box(23, 33, 3, 3, 'clay')
        f.dots([(24, 32), (24, 36), (22, 34), (26, 34)], 'clay')
        for k, (kx, vx) in enumerate(((7, -1), (41, 1), (5, -1))):
            t = (i + k * 3) % 8
            if t < 6:
                px, py = kx + vx * t * 0.6, 29 - t * 4 + t * t * 0.45
                f.free([(px, py), (px + 1, py), (px, py + 1), (px + 1, py + 1)], ('gold', 'teal', 'laphi')[k])
        yield f.finish()


def talking():
    """Finger on the headset, barking commands."""
    mouths = ['talk', 'o', 'talk', 'flat', 'o', 'talk', 'talk', 'flat']
    for i, m in enumerate(mouths):
        f = Frame()
        dip = 1 if m == 'talk' else 0
        torso(f)
        head(f, 0, dip, 'shut' if i == 3 else 'open', 1 if i > 3 else 0, m)
        arm(f, [(12, 37), (6, 34), (10, 25)])
        glove(f, 11, 20 + dip, 'fist')
        f.box(13, 17 + dip, 1, 2, 'glove')
        point = (0, -1, -2, -1, 0, -1, -2, -1)[i]
        arm(f, [(36, 38), (42, 35 + point)])
        glove(f, 42, 31 + point, 'open')
        if m != 'flat':
            for k in range(i % 3 + 1):
                x, y = 38 + k * 3, 14
                f.free([(x, y - k), (x + 1, y - k + 1), *((x + 1, y + j) for j in range(1 - k, k + 2)), (x, y + k + 2)], 'gold')
        yield f.finish()


def facepalm():
    """Smack, droop, slow shake, and a sweat drop."""
    for i, (dx, dy, hand) in enumerate([(0, 0, 9), (0, 2, 0), (0, 3, 0), (0, 3, 0), (-1, 3, 0), (-1, 3, 0), (0, 3, 0), (1, 3, 0), (1, 3, 0), (0, 3, 0), (0, 3, 0), (0, 2, 2)]):
        f = Frame()
        torso(f, 0, 1)
        head(f, dx, dy, 'shut', 0, 'wobble' if i else 'o')
        hx, hy = 26 + dx, 19 + dy + hand
        arm(f, [(38, 43), (37, 34), (hx + 3, hy + 4)])
        f.poly([(hx - 4, hy - 4), (hx + 6, hy - 4), (hx + 6, hy + 2), (hx + 3, hy + 4), (hx - 1, hy + 4), (hx - 4, hy + 1)], 'glove')
        for k, reach in enumerate((6, 8, 8, 6)):
            f.box(hx - 4 + k * 3, hy - 4 - reach, 2, reach, 'glove')
            if k:
                f.box(hx - 5 + k * 3, hy - 4, 1, 3, 'glovelo')
        f.line([(hx - 5, hy), (hx - 7, hy - 2)], 'glove', 2)
        f.line([(hx - 1, hy + 4), (hx + 3, hy + 4), (hx + 6, hy + 2)], 'glovelo')
        if i == 1:
            f.free([(hx - 9, hy - 6), (hx - 8, hy - 5), (hx + 7, hy - 7), (hx + 6, hy - 6), (hx - 10, hy + 1), (hx - 9, hy + 1)], 'gold')
        if i > 2:
            sy = 6 + (i - 3) * 2
            f.free([(39, sy), (39, sy + 1), (40, sy + 1), (38, sy + 2), (39, sy + 2), (40, sy + 2), (39, sy + 3)], 'drop')
        yield f.finish()


def dance():
    """Arms pump left and right over a confetti shower."""
    n = 12
    for i in range(n):
        f = Frame()
        a = math.sin(2 * math.pi * i / n)
        b = abs(math.cos(2 * math.pi * i / n))
        sway, hop = a * 3, 2 - b * 2
        torso(f, a * 1.5, hop)
        for side, lift in ((-1, (a + 1) / 2), (1, (1 - a) / 2)):
            sx = 24 + side * 12 + a * 1.5
            ex, ey = 24 + side * 18, 33 - lift * 5
            hx, hy = 24 + side * (19 - lift * 2), 27 - lift * 19
            arm(f, [(sx, 34 + hop), (ex, ey), (hx, hy)])
            glove(f, round(hx), round(hy), 'open' if lift > 0.6 else 'fist')
        head(f, round(sway), round(hop), 'happy', 0, 'grin')
        for k in range(9):
            x = (k * 11 + 3) % W
            y = (k * 17 + i * H / n) % H
            x += math.sin(i / n * 2 * math.pi + k)
            if not f.im.getpixel((min(W - 1, max(0, round(x))), min(H - 1, round(y))))[3]:
                f.free([(x, y), (x + 1, y)] if k % 2 else [(x, y), (x, y + 1)], ('gold', 'teal', 'clay', 'glint')[k % 4])
        yield f.finish()


def thinking():
    """Chin in hand, eyes on the ceiling, a thought building up."""
    for i in range(12):
        f = Frame()
        torso(f)
        head(f, 0, 0, 'shut' if i == 7 else 'up', 1 if i < 6 else 0, 'flat')
        arm(f, [(39, 43), (38, 36), (31, 31)])
        f.box(24, 27, 8, 4, 'glove')
        f.box(30, 22, 2, 6, 'glove')
        f.box(25, 30, 7, 1, 'glovelo')
        f.dots([(26, 28), (28, 28)], 'glovelo')
        for k, (x, y, size) in enumerate(((38, 15, 1), (40, 11, 2), (43, 5, 3))):
            if i % 6 > k:
                f.free([(x + a, y + b) for a in range(size) for b in range(size)], 'gold')
        yield f.finish()


def reading():
    """Glasses on, eyes running along the lines, a page turned now and then."""
    looks = (-1, 0, 1, -1, 0, 1, -1, 0, 1, 1)
    for i, look in enumerate(looks):
        f = Frame()
        torso(f)
        head(f, 0, 1, 'down', look, 'flat')
        # Her glasses leave less room.
        f.eyes = [18, 3]
        for x in (17, 25):
            f.box(x, 17, 6, 1, 'gold')
            f.box(x, 22, 6, 1, 'gold')
            f.box(x, 17, 1, 6, 'gold')
            f.box(x + 5, 17, 1, 6, 'gold')
        f.box(23, 19, 2, 1, 'gold')
        f.poly([(10, 30), (23, 32), (23, H), (10, H)], 'teal')
        f.poly([(24, 32), (37, 30), (37, H), (24, H)], 'teal')
        f.line([(10, 29), (23, 31)], 'white')
        f.line([(24, 31), (37, 29)], 'white')
        f.box(23, 32, 2, H, 'shade')
        f.box(29, 34, 3, 3, 'gold')
        if i >= 8:
            lean = 5 if i == 8 else -4
            f.poly([(23, 31), (24 + lean, 25), (26 + lean, 26), (25, 31)], 'white')
        for x in (9, 38):
            glove(f, x, 35, 'fist')
        yield f.finish()


def sleeping():
    """Face down on folded arms, breathing, Zs drifting off."""
    for i in range(8):
        f = Frame()
        head(f, 0, 10 + (1 if 2 <= i <= 5 else 0), 'shut', 0, 'o')
        f.box(7, 34, 34, 10, 'suit')
        f.box(9, 33, 30, 1, 'suit')
        f.line([(8, 38), (39, 38)], 'zip')
        f.line([(8, 35), (20, 35)], 'suithi')
        f.box(9, 34, 5, 4, 'glove')
        f.box(9, 37, 5, 1, 'glovelo')
        for k in range(2):
            t = (i + k * 4) % 8
            size = 3 + t // 3
            x, y = 36 + t // 2, 15 - t * 2
            f.free([(x + a, y) for a in range(size)] + [(x + size - 1 - a, y + a) for a in range(size)] + [(x + a, y + size - 1) for a in range(size)], 'glint')
        yield f.finish()


def waking():
    """Jolted upright, then looking round as if nothing happened."""
    for i, (look, dy) in enumerate([(0, -1), (0, -2), (0, -2), (0, -1), (-1, 0), (-1, 0), (1, 0), (1, 0)]):
        f = Frame()
        torso(f, 0, min(0, dy + 1))
        head(f, look, dy, 'wide' if i < 4 else 'open', look, 'o' if i < 4 else 'smirk')
        if i < 4:
            for x in (8, 40):
                f.box(x - 2, 33, 5, 11, 'suit')
                glove(f, x, 30, 'open')
            f.free([(x, y) for x in (40, 41) for y in (8, 9, 10, 11, 12, 13, 16, 17)], 'gold')
        yield f.finish()


def booped():
    """Cross-eyed at the finger, a scrunch, then a grin she would deny."""
    for i in range(20):
        recoil = (2, 2, 1, 1, 0, 0)[i] if i < 6 else 0
        wiggle = (-1, 1)[i % 2] if 7 <= i < 11 else 0
        f = Frame()
        torso(f, 0, 0)
        head(f, wiggle, recoil, 'cross' if i < 7 else 'squeeze' if i < 11 else 'happy', 0, 'o' if i < 7 else 'wobble' if i < 11 else 'grin')
        x, y = f.nose
        for side in (-7, 4):
            f.box(x + side, y - 1, 3, 2, 'blush')
        f.box(x - 1, y - 1, 2, 2, 'clay' if i < 11 else 'blush')
        for gx in (8, 40):
            f.box(gx - 2, 35, 5, 9, 'suit')
            glove(f, gx, 34, 'grip')
        if i >= 11:
            hx, hy = 39, 14 - (i - 11) // 2
            f.free([(hx + a, hy + b) for b, row in enumerate((' # # ', '#####', ' ### ', '  #  ')) for a, c in enumerate(row) if c == '#'], 'clay')
        yield f.finish()


CLIPS = {'peek': (160, peek), 'type': (80, typing), 'talk': (160, talking), 'facepalm': (160, facepalm), 'dance': (80, dance),
         'think': (240, thinking), 'read': (200, reading), 'sleep': (400, sleeping), 'wake': (160, waking), 'boop': (120, booped)}


def rects(im, palette):
    """Runs of one color, merged downwards where the next row repeats them."""
    px = im.load()
    done, live = [], {}
    for y in range(H):
        now, x = {}, 0
        while x < W:
            end = x + 1
            while end < W and px[end, y] == px[x, y]:
                end += 1
            if px[x, y][3]:
                hexed = '#%02x%02x%02x' % px[x, y][:3]
                color = palette.setdefault(hexed, len(palette))
                rect = live.get((x, end, color))
                if rect is None:
                    rect = [x, y, end - x, 0, color]
                    done.append(rect)
                rect[3] += 1
                now[(x, end, color)] = rect
            x = end
        live = now
    return done


def main():
    args = argparse.ArgumentParser()
    args.add_argument('--preview', type=Path)
    preview = args.parse_args().preview
    palette, clips, most = {}, [], 0
    for name, (ms, draw) in CLIPS.items():
        images = list(draw())
        drawn = [rects(im, palette) for im in images]
        frames = [r for i, r in enumerate(drawn) if r not in drawn[:i]]
        order = [frames.index(r) for r in drawn]
        noses, lids, mouths = ([images[drawn.index(r)].info[part] for r in frames] for part in ('nose', 'eyes', 'mouth'))
        most = max(most, *map(len, frames))
        rows = ',\n'.join('      ' + str(r).replace(' ', '') for r in frames)
        clips.append(f'  {name}: {{\n    frameMs: {ms},\n    order: {order},\n    noses: {noses},\n    eyes: {json.dumps(lids)},\n    mouths: {json.dumps(mouths)},\n    frames: [\n{rows},\n    ],\n  }},')
        if preview:
            save_preview(preview, name, ms, images)
    skin = [0, 0, *MOUTH, palette.setdefault(C['skin'], len(palette))]
    shapes = ', '.join(f"{k}: {json.dumps([skin, *([*r[:4], palette.setdefault(C[r[4]], len(palette))] for r in v)]).replace(' ', '')}" for k, v in MOUTHS.items())
    eye = ', '.join(f'{name}: {palette[C[name]]}' for name in ('ink', 'white', 'iris', 'glint', 'skinlo'))
    colors = ', '.join(f"'{c}'" for c in palette)
    out = f"""// Generated by tools/draw.py. Claudia is an open character by anabology (claudia.gallery).
export type Pose = {' | '.join(f"'{n}'" for n in CLIPS)}
export type Rect = readonly [x: number, y: number, w: number, h: number, color: number]
export type Clip = {{ frameMs: number; order: readonly number[]; noses: readonly (readonly [x: number, y: number])[]; eyes: readonly (readonly [lid: number, rows: number] | null)[]; mouths: readonly (readonly [x: number, y: number] | null)[]; frames: readonly (readonly Rect[])[] }}
export const WIDTH = {W}
export const HEIGHT = {H}
export const PALETTE: readonly string[] = [{colors}]
export const EYE = {{ {eye} }}
export type Shape = {' | '.join(f"'{k}'" for k in MOUTHS)}
export const MOUTHS: Record<Shape, readonly Rect[]> = {{ {shapes} }}
export const CLIPS: Record<Pose, Clip> = {{
""" + '\n'.join(clips) + '\n}\n'
    target = Path(__file__).resolve().parent.parent / 'hooks' / 'frames.ts'
    target.write_text(out, encoding='utf-8', newline='\n')
    print(f'{target.name}: {len(out)} bytes, {len(palette)} colors, at most {most} rects a frame')


def save_preview(folder, name, ms, images, scale=6):
    folder.mkdir(parents=True, exist_ok=True)
    for theme, bg in (('dark', '#262624'), ('light', '#faf9f5')):
        shown = []
        for im in images:
            back = Image.new('RGBA', (W, H), bg)
            back.alpha_composite(im)
            ImageDraw.Draw(back).rectangle([0, EDGE, W, H], fill='#3a3a37' if theme == 'dark' else '#ffffff')
            shown.append(back.convert('RGB').resize((W * scale, H * scale), Image.NEAREST))
        shown[0].save(folder / f'{name}-{theme}.gif', save_all=True, append_images=shown[1:], duration=ms, loop=0)
        sheet = Image.new('RGB', (W * scale * 6, H * scale), bg)
        step = max(1, len(shown) // 6)
        for k in range(6):
            sheet.paste(shown[min(k * step, len(shown) - 1)], (k * W * scale, 0))
        sheet.save(folder / f'{name}-{theme}.png')


if __name__ == '__main__':
    main()
