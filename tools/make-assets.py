"""Turn the supplied artwork into the app's logo, icon and favicon.

usage: python tools/make-assets.py <logo-wide.webp> <icon.webp>

Writes media/logo-wide.png, media/icon.png, media/icon-round.png and favicon.ico
next to the app. Requires Pillow (`python -m pip install pillow`).
"""
import os
import sys

from PIL import Image, ImageDraw

root = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
out = os.path.join(root, 'media')
os.makedirs(out, exist_ok=True)

if len(sys.argv) < 3:
    raise SystemExit('usage: python tools/make-assets.py <logo-wide.webp> <icon.webp>')

logo = Image.open(sys.argv[1]).convert('RGBA')
logo.save(os.path.join(out, 'logo-wide.png'), optimize=True)

icon = Image.open(sys.argv[2]).convert('RGBA')
side = min(icon.size)
icon = icon.crop(
    ((icon.width - side) // 2, (icon.height - side) // 2,
     (icon.width + side) // 2, (icon.height + side) // 2)
)

icon.resize((128, 128), Image.LANCZOS).save(os.path.join(out, 'icon.png'), optimize=True)

# round badge for the splash and the top bar (shown at 92 px, so 256 covers 2x screens)
big = icon.resize((256, 256), Image.LANCZOS)
mask = Image.new('L', (256, 256), 0)
ImageDraw.Draw(mask).ellipse((1, 1, 254, 254), fill=255)
badge = Image.new('RGBA', (256, 256), (0, 0, 0, 0))
badge.paste(big, (0, 0), mask)
badge.save(os.path.join(out, 'icon-round.png'), optimize=True)

icon.resize((64, 64), Image.LANCZOS).save(
    os.path.join(root, 'favicon.ico'), sizes=[(16, 16), (32, 32), (48, 48), (64, 64)]
)

print('logo %dx%d' % logo.size)
print('icon source %dx%d' % (side, side))
print('wrote media/logo-wide.png, media/icon.png, media/icon-round.png, favicon.ico')
