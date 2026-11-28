"""Generate the redesigned Ginnara logo set as outlined SVGs (no font dependency)."""
import os, sys
from fontTools.ttLib import TTFont
from fontTools.pens.recordingPen import RecordingPen
from fontTools.pens.svgPathPen import SVGPathPen
from fontTools.pens.boundsPen import BoundsPen
from fontTools.varLib import instancer

ROOT = sys.argv[1]
OUT = os.path.join(ROOT, "brand")
os.makedirs(OUT, exist_ok=True)
FONTS = os.path.join(ROOT, "src", "app", "fonts")

NAVY = "#0b2554"
GOLD_STOPS = [("0", "#a8761c"), ("0.45", "#f3d27a"), ("1", "#c08a26")]
BLUE_STOPS = [("0", "#0b2554"), ("1", "#1f5fb0")]

# ---------------------------------------------------------------- fonts
display = TTFont(os.path.join(FONTS, "bricolage-grotesque-latin-800-normal.woff2"))
body = TTFont(os.path.join(FONTS, "work-sans-latin-wght-normal.woff2"))
if "fvar" in body:
    body = instancer.instantiateVariableFont(body, {"wght": 500})


def glyph_contours(font, ch):
    cmap = font.getBestCmap()
    gname = cmap[ord(ch)]
    gs = font.getGlyphSet()
    rec = RecordingPen()
    gs[gname].draw(rec)
    contours, cur = [], []
    for op, args in rec.value:
        cur.append((op, args))
        if op in ("closePath", "endPath"):
            contours.append(cur)
            cur = []
    if cur:
        contours.append(cur)
    out = []
    for c in contours:
        sp = SVGPathPen(gs)
        bp = BoundsPen(gs)
        for op, args in c:
            getattr(sp, op)(*args)
            getattr(bp, op)(*args)
        b = bp.bounds or (0, 0, 0, 0)
        out.append({"d": sp.getCommands(), "area": (b[2] - b[0]) * (b[3] - b[1])})
    adv = font["hmtx"][gname][0]
    return out, adv


def glyph_bounds(font, ch):
    gs = font.getGlyphSet()
    bp = BoundsPen(gs)
    gs[font.getBestCmap()[ord(ch)]].draw(bp)
    return bp.bounds


def custom_a(font):
    """Chevron 'A' (no crossbar) + gold triangle, built from the font's own A and I metrics."""
    x0, _, x1, cap = glyph_bounds(font, "A")
    ix0, _, ix1, _ = glyph_bounds(font, "I")
    stem = ix1 - ix0
    mid = (x0 + x1) / 2
    apex_w = stem * 1.05
    leg_w = stem * 1.22
    slope = cap / ((mid - apex_w / 2) - x0)
    inner_top = slope * (mid - x0 - leg_w)
    outer = f"M{x0:.1f} 0 L{mid - apex_w / 2:.1f} {cap:.1f} L{mid + apex_w / 2:.1f} {cap:.1f} L{x1:.1f} 0 L{x1 - leg_w:.1f} 0 L{mid:.1f} {inner_top:.1f} L{x0 + leg_w:.1f} 0 Z"
    f = 0.66
    lx = mid - f * (mid - (x0 + leg_w))
    rx = mid + f * (mid - (x0 + leg_w))
    tri = f"M{lx:.1f} 0 L{mid:.1f} {f * inner_top:.1f} L{rx:.1f} 0 Z"
    return outer, tri


def text_svg(font, text, x, baseline, size, tracking=0.0, fill=NAVY, counter_fill=None, counter_letters="", anchor="start"):
    """Outlined text. counter_fill paints the inner counter of selected letters (gold 'roof window' in the A)."""
    upm = font["head"].unitsPerEm
    s = size / upm
    glyphs = []
    pen_x = 0.0
    for i, ch in enumerate(text):
        if ch == " ":
            gname = font.getBestCmap()[32]
            pen_x += font["hmtx"][gname][0] + tracking * upm
            continue
        contours, adv = glyph_contours(font, ch)
        glyphs.append((pen_x, ch, contours))
        pen_x += adv + (tracking * upm if i < len(text) - 1 else 0)
    width = pen_x * s
    if anchor == "middle":
        x -= width / 2
    parts = []
    for gx, ch, contours in glyphs:
        tr = f'translate({x + gx * s:.2f},{baseline:.2f}) scale({s:.5f},{-s:.5f})'
        if counter_fill and ch in counter_letters and ch == "A":
            outer, tri = custom_a(font)
            parts.append(f'<path transform="{tr}" fill="{fill}" d="{outer}"/>')
            parts.append(f'<path transform="{tr}" fill="{counter_fill}" d="{tri}"/>')
            continue
        all_d = " ".join(c["d"] for c in contours)
        parts.append(f'<path transform="{tr}" fill="{fill}" d="{all_d}"/>')
    return "\n".join(parts), width


def cap_height(font):
    os2 = font["OS/2"]
    return getattr(os2, "sCapHeight", 0) or font["head"].unitsPerEm * 0.7


# ---------------------------------------------------------------- mark
def defs(uid):
    g = "".join(f'<stop offset="{o}" stop-color="{c}"/>' for o, c in GOLD_STOPS)
    b = "".join(f'<stop offset="{o}" stop-color="{c}"/>' for o, c in BLUE_STOPS)
    return (
        f'<defs><linearGradient id="gold{uid}" x1="0" y1="1" x2="1" y2="0">{g}</linearGradient>'
        f'<linearGradient id="blue{uid}" x1="0" y1="0" x2="1" y2="1">{b}</linearGradient></defs>'
    )


def mark(uid, tx=0, ty=0, scale=1.0, ring=None, gap="#ffffff"):
    """The 'G' monogram: an open ring + crossbar, a gold polishing sweep and a sparkle. 210 x 200 box."""
    ring = ring or f"url(#blue{uid})"
    gold = f"url(#gold{uid})"
    return f'''<g transform="translate({tx},{ty}) scale({scale})">
  <path d="M152.0 63.4 A66 66 0 1 0 166 104" fill="none" stroke="{ring}" stroke-width="24" stroke-linecap="butt"/>
  <rect x="104" y="104" width="74" height="24" fill="{ring}"/>
  <path d="M22 162 Q 94 60 200 46 Q 112 92 22 162 Z" fill="{gold}" stroke="{gap}" stroke-width="6" stroke-linejoin="round" paint-order="stroke"/>
  <path d="M178 14 Q 180 34 198 36 Q 180 38 178 58 Q 176 38 158 36 Q 176 34 178 14 Z" fill="{gold}"/>
  <path d="M200 64 Q 201 71 207 72 Q 201 73 200 80 Q 199 73 193 72 Q 199 71 200 64 Z" fill="{gold}"/>
</g>'''


def svg(w, h, body_, uid, bg=None):
    rect = f'<rect width="100%" height="100%" fill="{bg}"/>' if bg else ""
    return f'<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 {w:.0f} {h:.0f}" width="{w:.0f}" height="{h:.0f}">{defs(uid)}{rect}{body_}</svg>\n'


# ---------------------------------------------------------------- layouts
WORD = "GINNARA"
TAG = "BRIGHTER SPACES, BETTER LIVING"


def stacked(uid, word_fill=NAVY, tag_fill=NAVY, bg=None, gap="#ffffff", ring=None):
    word_size = 150
    wcap = cap_height(display) / display["head"].unitsPerEm * word_size
    _, word_w = text_svg(display, WORD, 0, 0, word_size, tracking=0.04)
    W = max(word_w + 120, 760)
    cx = W / 2
    mark_scale = 1.6
    mark_w, mark_h = 210 * mark_scale, 200 * mark_scale
    top = 40
    y_word = top + mark_h + 30 + wcap
    word, _ = text_svg(display, WORD, cx, y_word, word_size, tracking=0.04, fill=word_fill, counter_fill=f"url(#gold{uid})", counter_letters="A", anchor="middle")
    tag_size = 26
    y_tag = y_word + 62
    tag, tag_w = text_svg(body, TAG, cx, y_tag, tag_size, tracking=0.18, fill=tag_fill, anchor="middle")
    line_y = y_tag - tag_size * 0.36
    gap_px = 22
    line_len = max(40, (word_w - tag_w) / 2 - gap_px)
    lines = (
        f'<rect x="{cx - tag_w / 2 - gap_px - line_len:.1f}" y="{line_y - 1.5:.1f}" width="{line_len:.1f}" height="3" rx="1.5" fill="url(#gold{uid})"/>'
        f'<rect x="{cx + tag_w / 2 + gap_px:.1f}" y="{line_y - 1.5:.1f}" width="{line_len:.1f}" height="3" rx="1.5" fill="url(#gold{uid})"/>'
    )
    H = y_tag + 44
    body_ = mark(uid, cx - mark_w / 2 + 6, top, mark_scale, ring=ring, gap=gap) + word + tag + lines
    return svg(W, H, body_, uid, bg)


def horizontal(uid, word_fill=NAVY, tag_fill=NAVY, bg=None, gap="#ffffff", ring=None):
    mark_scale = 0.9
    mark_w, mark_h = 210 * mark_scale, 200 * mark_scale
    pad = 30
    x_text = pad + mark_w + 26
    word_size = 118
    wcap = cap_height(display) / display["head"].unitsPerEm * word_size
    y_word = pad + mark_h / 2 + wcap / 2 - 14
    word, word_w = text_svg(display, WORD, x_text, y_word, word_size, tracking=0.03, fill=word_fill, counter_fill=f"url(#gold{uid})", counter_letters="A")
    tag_size = 19.5
    y_tag = y_word + 44
    _, tag_w = text_svg(body, TAG, 0, 0, tag_size, tracking=0.16)
    # Stretch tracking so the tagline matches the wordmark width
    track = 0.16 + (word_w - tag_w) / (tag_size * (len(TAG) - 1))
    tag, _ = text_svg(body, TAG, x_text, y_tag, tag_size, tracking=track, fill=tag_fill)
    W = x_text + word_w + pad
    H = pad * 2 + mark_h
    body_ = mark(uid, pad, pad, mark_scale, ring=ring, gap=gap) + word + tag
    return svg(W, H, body_, uid, bg)


def icon(uid, bg=None, ring=None, gap="#ffffff", rounded=False):
    size = 512
    scale = 2.1
    mw, mh = 210 * scale, 200 * scale
    tx, ty = (size - mw) / 2 + 4, (size - mh) / 2 + 6
    back = ""
    if bg:
        back = f'<rect width="{size}" height="{size}" rx="{112 if rounded else 0}" fill="{bg}"/>'
    return f'<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 {size} {size}" width="{size}" height="{size}">{defs(uid)}{back}{mark(uid, tx, ty, scale, ring=ring, gap=gap)}</svg>\n'


files = {
    "ginnara-logo-primary.svg": stacked("a"),
    "ginnara-logo-horizontal.svg": horizontal("b"),
    "ginnara-logo-primary-reverse.svg": stacked("c", word_fill="#ffffff", tag_fill="#e9eef8", bg=NAVY, gap=NAVY, ring="#ffffff"),
    "ginnara-logo-horizontal-reverse.svg": horizontal("d", word_fill="#ffffff", tag_fill="#e9eef8", bg=NAVY, gap=NAVY, ring="#ffffff"),
    "ginnara-icon.svg": icon("e"),
    "ginnara-app-icon.svg": icon("f", bg=NAVY, ring="#ffffff", gap=NAVY, rounded=True),
}
for name, content in files.items():
    with open(os.path.join(OUT, name), "w", encoding="utf-8") as fh:
        fh.write(content)

# ---------------------------------------------------------------- preview sheet
def inline(name):
    return files[name].replace('width="', 'data-w="').replace('height="', 'data-h="', 1)

cards = [
    ("Primary logo (stacked)", "ginnara-logo-primary.svg", "#ffffff", "Main logo: flyers, social posts, documents, shop signage."),
    ("Horizontal logo", "ginnara-logo-horizontal.svg", "#ffffff", "Website header, email signature, invoices — anywhere wide and short."),
    ("Primary — reverse", "ginnara-logo-primary-reverse.svg", NAVY, "On navy or dark photos: uniforms, van livery, dark social banners."),
    ("Horizontal — reverse", "ginnara-logo-horizontal-reverse.svg", NAVY, "Footer of the website and dark backgrounds."),
    ("Icon", "ginnara-icon.svg", "#ffffff", "Favicon, profile pictures, stickers, small spaces."),
    ("App / social icon", "ginnara-app-icon.svg", "#f4f1ea", "WhatsApp Business & Google profile photo, app icon."),
]
card_html = "\n".join(
    f'''<figure class="card{' wide' if 'horizontal' in f else ''}">
  <div class="stage" style="background:{bg}">{files[f]}</div>
  <figcaption><strong>{t}</strong><span>{d}</span><code>brand/{f}</code></figcaption>
</figure>'''
    for t, f, bg, d in cards
)
html = f'''<!doctype html>
<html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1">
<title>Ginnara logo redesign</title>
<style>
:root{{--navy:{NAVY};--ink:#1d2433;--muted:#5d6577;--line:#e6e2d8;--bg:#faf8f3}}
*{{box-sizing:border-box}} body{{margin:0;font-family:system-ui,-apple-system,"Segoe UI",sans-serif;background:var(--bg);color:var(--ink)}}
header{{padding:40px 24px 8px;max-width:1180px;margin:auto}} h1{{margin:0;font-size:30px;color:var(--navy)}} header p{{color:var(--muted);max-width:760px;line-height:1.6}}
main{{max-width:1180px;margin:auto;padding:16px 24px 48px;display:grid;grid-template-columns:repeat(auto-fit,minmax(320px,1fr));gap:20px}}
.card{{margin:0;background:#fff;border:1px solid var(--line);border-radius:20px;overflow:hidden}} .card.wide{{grid-column:1/-1}}
.stage{{display:grid;place-items:center;padding:36px;min-height:240px}} .stage svg{{max-width:100%;height:auto;max-height:340px}}
figcaption{{padding:16px 20px;border-top:1px solid var(--line);display:grid;gap:4px}} figcaption span{{color:var(--muted);font-size:14px}} code{{font-size:12px;color:#8a6a1e}}
.palette{{grid-column:1/-1;display:flex;flex-wrap:wrap;gap:14px}} .sw{{flex:1 1 160px;border-radius:16px;padding:18px;color:#fff;min-height:96px;display:flex;flex-direction:column;justify-content:flex-end;font-size:14px}}
.changes{{grid-column:1/-1;background:#fff;border:1px solid var(--line);border-radius:20px;padding:20px 24px}} .changes li{{margin:6px 0;line-height:1.5}}
@media (max-width:560px){{.stage{{padding:22px}}}}
</style></head><body>
<header><h1>Ginnara — logo redesign</h1>
<p>Same idea as the original — navy &amp; gold, the “G” with a gold polishing sweep and a sparkle — redrawn as clean vector shapes so it stays sharp at any size, works in one colour, and has versions for every use.</p></header>
<main>
{card_html}
<div class="palette">
  <div class="sw" style="background:{NAVY}"><strong>Ginnara Navy</strong>#0B2554</div>
  <div class="sw" style="background:#1f5fb0"><strong>Bright Blue</strong>#1F5FB0</div>
  <div class="sw" style="background:linear-gradient(135deg,#a8761c,#f3d27a,#c08a26);color:#3a2a06"><strong>Gold gradient</strong>#A8761C → #F3D27A → #C08A26</div>
  <div class="sw" style="background:#f4f1ea;color:#1d2433;border:1px solid var(--line)"><strong>Warm White</strong>#F4F1EA</div>
</div>
<section class="changes"><strong>What changed from the original</strong><ul>
<li><b>Cleaner “G” mark</b> — one even stroke weight and a squared crossbar, so it reads as a G even at favicon size.</li>
<li><b>Gold sweep</b> — tapered like a polishing wipe, with a clean gap where it crosses the G (no overlapping blur).</li>
<li><b>Sparkles</b> — one main sparkle plus a small accent, balanced to the top-right.</li>
<li><b>Wordmark</b> — bolder, tighter letters (the same typeface as the website headings) with the gold “roof window” kept inside both A’s.</li>
<li><b>Tagline</b> — spaced capitals with gold rules, sized so it lines up with the wordmark.</li>
<li><b>New versions</b> — horizontal for the website header, white-on-navy versions, and a square icon for WhatsApp, Google and social profiles.</li>
</ul></section>
</main></body></html>
'''
with open(os.path.join(OUT, "logo-preview.html"), "w", encoding="utf-8") as fh:
    fh.write(html)
print("wrote", ", ".join(files), "and logo-preview.html")
