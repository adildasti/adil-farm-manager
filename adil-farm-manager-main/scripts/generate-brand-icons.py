"""Regenerate every brand raster (PWA icons, favicon, Android launcher icons, splash screens)
from the vector sources in icons/.

Requires:  pip install cairosvg pillow
Sources:   icons/villicus-mark.svg  (colour mark only)
           icons/villicus-logo.svg  (mark + wordmark + tagline)
"""
import io
from pathlib import Path

import cairosvg
from PIL import Image, ImageDraw

ROOT = Path(__file__).resolve().parents[1]
RES = ROOT / 'android/app/src/main/res'
PAPER = (247, 248, 244, 255)  # logo paper colour #F7F8F4
MARK = (ROOT / 'icons/villicus-mark.svg').read_bytes()
LOGO = (ROOT / 'icons/villicus-logo.svg').read_bytes()


def render(svg, width):
    png = cairosvg.svg2png(bytestring=svg, output_width=max(1, int(width)))
    return Image.open(io.BytesIO(png)).convert('RGBA')


def fit(svg, box_w, box_h):
    probe = render(svg, 400)
    aspect = probe.height / probe.width
    return render(svg, min(box_w, box_h / aspect))


def centred(canvas, layer):
    canvas.alpha_composite(layer, ((canvas.width - layer.width) // 2, (canvas.height - layer.height) // 2))
    return canvas


def icon(size, fill, bg=PAPER):
    return centred(Image.new('RGBA', (size, size), bg), fit(MARK, size * fill, size * fill))


def save(img, path, rgb=True):
    path.parent.mkdir(parents=True, exist_ok=True)
    (img.convert('RGB') if rgb else img).save(path, optimize=True)


# --- PWA / web icons --------------------------------------------------------
for s in (72, 96, 128, 144, 152, 192, 384, 512):
    save(icon(s, 0.70), ROOT / f'icons/icon-{s}.png')
for s in (192, 512):  # maskable: keep the mark inside the 80% safe zone
    save(icon(s, 0.52), ROOT / f'icons/icon-maskable-{s}.png')
save(icon(96, 0.74), ROOT / 'icons/favicon.png')

# Full lockup on paper (share screens, docs)
save(centred(Image.new('RGBA', (1000, 1000), PAPER), fit(LOGO, 760, 760)), ROOT / 'icons/villicus-logo.png')

# --- Android launcher icons -------------------------------------------------
for d, px in (('mdpi', 48), ('hdpi', 72), ('xhdpi', 96), ('xxhdpi', 144), ('xxxhdpi', 192)):
    save(icon(px, 0.70), RES / f'mipmap-{d}/ic_launcher.png')
    round_icon = icon(px, 0.62)
    mask = Image.new('L', (px, px), 0)
    ImageDraw.Draw(mask).ellipse((0, 0, px - 1, px - 1), fill=255)
    round_icon.putalpha(mask)
    save(round_icon, RES / f'mipmap-{d}/ic_launcher_round.png', rgb=False)

# Adaptive-icon foreground: transparent, mark within the central safe zone
for d, px in (('mdpi', 108), ('hdpi', 162), ('xhdpi', 216), ('xxhdpi', 324), ('xxxhdpi', 432)):
    fg = centred(Image.new('RGBA', (px, px), (0, 0, 0, 0)), fit(MARK, px * 0.50, px * 0.50))
    save(fg, RES / f'mipmap-{d}/ic_launcher_foreground.png', rgb=False)

# --- Splash screens: centred full logo on paper -----------------------------
for p in RES.glob('drawable*/splash.png'):
    w, h = Image.open(p).size
    save(centred(Image.new('RGBA', (w, h), PAPER), fit(LOGO, w * 0.52, h * 0.52)), p)

print('brand assets regenerated')
