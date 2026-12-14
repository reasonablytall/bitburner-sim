#!/usr/bin/env python3
"""Render a `script -T` recording (classic timing format) to a looping animated SVG.

Usage: see scripts/record-demo.sh
"""
import argparse, html, re

ap = argparse.ArgumentParser()
ap.add_argument("out"); ap.add_argument("timing"); ap.add_argument("svg")
ap.add_argument("--cols", type=int, default=100); ap.add_argument("--rows", type=int, default=36)
ap.add_argument("--cmd", required=True); ap.add_argument("--fps", type=float, default=8)
ap.add_argument("--hold", type=float, default=6)
a = ap.parse_args()

BLOCKS = {**{ch: ((i + 1) / 8 * 0.9, 1) for i, ch in enumerate("▁▂▃▄▅▆▇█")}, "░": (0.9, 0.25)}
COL = {"30": "#000", "31": "#f55", "32": "#0f0", "33": "#ff0", "34": "#69f", "35": "#c6f", "36": "#0ff", "37": "#ccc", "90": "#888"}
FG, DIM = "#0c0", "#5c5"


class Screen:
    def __init__(s, cols, rows):
        s.cols, s.rows = cols, rows
        s.grid = [[(" ", None) for _ in range(cols)] for _ in range(rows)]
        s.r = s.c = 0
        s.fg = None; s.bold = False; s.dim = False
        s.pending = ""

    def style(s):
        return (s.fg, s.bold, s.dim)

    def lf(s):
        if s.r == s.rows - 1:
            s.grid.pop(0); s.grid.append([(" ", None) for _ in range(s.cols)])
        else:
            s.r += 1

    def put(s, ch):
        if s.c >= s.cols:
            s.c = 0; s.lf()
        s.grid[s.r][s.c] = (ch, s.style()); s.c += 1

    def feed(s, data):
        data = s.pending + data; s.pending = ""
        i = 0
        while i < len(data):
            ch = data[i]
            if ch == "\x1b":
                m = re.match(r"\x1b\[([?0-9;]*)([A-Za-z])", data[i:])
                if not m:
                    if len(data) - i < 16: s.pending = data[i:]; return
                    i += 1; continue
                args, cmd = m.group(1), m.group(2); i += len(m.group(0))
                if args.startswith("?"): continue
                n = int(args or 1) if args.isdigit() or not args else 1
                if cmd == "A": s.r = max(0, s.r - n)
                elif cmd == "K":
                    for c in range(min(s.c, s.cols), s.cols): s.grid[s.r][c] = (" ", None)
                elif cmd == "J":
                    for c in range(min(s.c, s.cols), s.cols): s.grid[s.r][c] = (" ", None)
                    for r in range(s.r + 1, s.rows): s.grid[r] = [(" ", None) for _ in range(s.cols)]
                elif cmd == "m":
                    for x in (args or "0").split(";"):
                        if x in ("0", ""): s.fg = None; s.bold = s.dim = False
                        elif x == "1": s.bold = True
                        elif x == "2": s.dim = True
                        elif x == "22": s.bold = s.dim = False
                        elif x == "39": s.fg = None
                        elif x in COL: s.fg = COL[x]
                continue
            if ch == "\r": s.c = 0
            elif ch == "\n": s.lf(); s.c = 0
            elif ch >= " ": s.put(ch)
            i += 1

    def snapshot(s):
        return tuple(tuple(row) for row in s.grid)


raw = open(a.out, "rb").read()
raw = raw.split(b"\n", 1)[1]
chunks = []
pos = 0; t = 0.0
for line in open(a.timing):
    d, n = line.split(); t += float(d); n = int(n)
    chunks.append((t, raw[pos:pos + n])); pos += n

scr = Screen(a.cols, a.rows)
frames = []  # (time, snapshot)
PROMPT = "$ "
# typing intro
scr.fg = "#888"; [scr.put(ch) for ch in PROMPT]; scr.fg = None
frames.append((0.0, scr.snapshot()))
tt = 0.6
for ch in a.cmd:
    scr.put(ch); frames.append((tt, scr.snapshot())); tt += 0.045
tt += 0.5
scr.lf(); scr.c = 0
start = tt
dt = 1 / a.fps
nxt = start
dec = __import__("codecs").getincrementaldecoder("utf-8")("replace")
for t, b in chunks:
    when = start + t
    while nxt < when:
        frames.append((nxt, scr.snapshot())); nxt += dt
    scr.feed(dec.decode(b))
frames.append((max(nxt, start + chunks[-1][0]), scr.snapshot()))
end = frames[-1][0] + a.hold

# dedupe consecutive identical frames
ded = []
for t, snap in frames:
    if ded and ded[-1][1] == snap: continue
    ded.append((t, snap))
frames = ded

# geometry
CW, LH, PADX, PADY, TOP = 8.4, 18, 16, 14, 28
W = PADX * 2 + CW * a.cols
H = TOP + PADY * 2 + LH * a.rows


def runs(row):
    out = []; c = 0
    while c < len(row):
        ch, st = row[c]
        if ch == " ": c += 1; continue
        j = c; txt = ""
        wide = not ch.isascii()
        while j < len(row) and row[j][1] == st and row[j][0] != " " and (not row[j][0].isascii()) == wide:
            txt += row[j][0]; j += 1
        out.append((c, txt, st)); c = j
    return out


line_ids = {}
defs = []
def line_id(row):
    key = row
    if key in line_ids: return line_ids[key]
    rs = runs(row)
    if not rs: line_ids[key] = None; return None
    lid = f"l{len(line_ids)}"; line_ids[key] = lid
    parts = []; rects = []
    for c, txt, st in rs:
        fg, bold, dim = st if st else (None, False, False)
        col = fg or (DIM if dim else FG)
        if all(ch in BLOCKS for ch in txt):
            i = 0
            while i < len(txt):
                j = i
                while j < len(txt) and txt[j] == txt[i]: j += 1
                h, op = BLOCKS[txt[i]]
                rects.append(f'<rect x="{(c+i)*CW:g}" y="{4 - h*LH:.4g}" width="{(j-i)*CW:.4g}" height="{h*LH:.4g}" fill="{col}"' + (f' opacity="{op}"' if op < 1 else '') + '/>')
                i = j
            continue
        fg, bold, dim = st if st else (None, False, False)
        col = fg or (DIM if dim else FG)
        attrs = f'x="{c*CW:.1f}"'
        if col != FG: attrs += f' fill="{col}"'
        if bold: attrs += ' font-weight="bold"'
        if dim and fg: attrs += ' opacity="0.7"'
        if False: attrs += f' textLength="{len(txt)*CW:.1f}" lengthAdjust="spacingAndGlyphs"'
        parts.append(f"<tspan {attrs}>{html.escape(txt)}</tspan>")
    defs.append(f'<g id="{lid}">' + "".join(rects) + (f'<text>{"".join(parts)}</text>' if parts else "") + '</g>')
    return lid


total = end
frame_svgs = []
for k, (t, snap) in enumerate(frames):
    t2 = frames[k + 1][0] if k + 1 < len(frames) else end
    uses = []
    for r, row in enumerate(snap):
        lid = line_id(row)
        if lid: uses.append(f'<use href="#{lid}" y="{r*LH:.0f}"/>')
    p0 = t / total * 100; p1 = t2 / total * 100
    frame_svgs.append((p0, p1, "".join(uses)))

css = [
    "text{font:14px ui-monospace,SFMono-Regular,Menlo,Consolas,'Liberation Mono',monospace;fill:" + FG + ";white-space:pre}",
    ".f{visibility:hidden;animation:" + f"{total:.2f}" + "s step-end infinite}",
]
body = []
for k, (p0, p1, uses) in enumerate(frame_svgs):
    kf = f"@keyframes k{k}{{0%{{visibility:hidden}}{p0:.3f}%{{visibility:visible}}{p1:.3f}%{{visibility:hidden}}}}"
    if p0 == 0: kf = f"@keyframes k{k}{{0%{{visibility:visible}}{p1:.3f}%{{visibility:hidden}}}}"
    css.append(kf)
    css.append(f".f{k}{{animation-name:k{k}}}")
    body.append(f'<g class="f f{k}">{uses}</g>')

svg = f'''<svg xmlns="http://www.w3.org/2000/svg" width="{W:.0f}" height="{H:.0f}" viewBox="0 0 {W:.0f} {H:.0f}">
<style>{"".join(css)}</style>
<rect width="100%" height="100%" rx="8" fill="#0a0a0a"/>
<circle cx="18" cy="15" r="5" fill="#333"/><circle cx="36" cy="15" r="5" fill="#333"/><circle cx="54" cy="15" r="5" fill="#333"/>
<defs>{"".join(defs)}</defs>
<g transform="translate({PADX},{TOP + PADY + 13})">{"".join(body)}</g>
</svg>
'''
open(a.svg, "w").write(svg)
print(f"{len(frames)} frames, {total:.1f}s, {len(defs)} unique lines, {len(svg)/1024:.0f} KB")
