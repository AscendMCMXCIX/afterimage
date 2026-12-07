"""
Builds every AFTERIMAGE logo asset from the approved master (design/brand/afterimage-logo-master.png).

The artwork is never redrawn: each asset is the master, cropped, resized and, where transparent,
with its pure-black background turned into transparency ("colour to alpha" against black, which
keeps the crimson glow as a soft translucent halo). Resizing happens on the black-background image
first, so edges and glow never pick up dark fringes.

Usage (Python 3 with Pillow and numpy):  python3 design/brand/build-assets.py
Replace the master and run it again to rebrand; docs/DESIGN.md, "Brand", lists where each file is used.
"""
from pathlib import Path

import numpy as np
from PIL import Image

ROOT = Path(__file__).resolve().parents[2]
MASTER = ROOT / "design/brand/afterimage-logo-master.png"
PUBLIC = ROOT / "public/brand"
APP = ROOT / "src/app"

PAGE_BG = (11, 11, 13)  # --color-bg (#0b0b0d): the background of opaque icons, so they sit on the site's own black
FAVICON_CROP = (427, 145, 1147, 865)  # x0, y0, x1, y1 in the master: the A and its main ring
THRESHOLD = 3  # a channel above this is part of the logo (the master's background is 0-1)


def load_master() -> Image.Image:
    return Image.open(MASTER).convert("RGB")


def content_box(img: Image.Image) -> tuple[int, int, int, int]:
    a = np.asarray(img).max(axis=2)
    ys, xs = np.where(a > THRESHOLD)
    return int(xs.min()), int(ys.min()), int(xs.max()) + 1, int(ys.max()) + 1


def pad_box(box, pad_ratio: float, square: bool, size):
    x0, y0, x1, y1 = box
    w, h = x1 - x0, y1 - y0
    if square:
        side = max(w, h)
        w = h = side
    cx, cy = (x0 + x1) / 2, (y0 + y1) / 2
    w, h = w * (1 + 2 * pad_ratio), h * (1 + 2 * pad_ratio)
    return (round(cx - w / 2), round(cy - h / 2), round(cx + w / 2), round(cy + h / 2))


def crop_on_black(img: Image.Image, box) -> Image.Image:
    """Crop, extending with black where the box goes past the master's edges."""
    out = Image.new("RGB", (box[2] - box[0], box[3] - box[1]), (0, 0, 0))
    out.paste(img, (-box[0], -box[1]))
    return out


def black_to_alpha(img: Image.Image) -> Image.Image:
    a = np.asarray(img).astype(np.float64) / 255.0
    alpha = a.max(axis=2)
    alpha = np.where(alpha <= THRESHOLD / 255.0, 0.0, alpha)  # the master's near-black noise becomes fully clear
    safe = np.where(alpha > 0, alpha, 1.0)
    rgb = np.clip(a / safe[..., None], 0, 1)
    rgba = np.dstack([rgb, alpha])
    return Image.fromarray((rgba * 255 + 0.5).astype(np.uint8), "RGBA")


def on_page_bg(img: Image.Image) -> Image.Image:
    """The black-background artwork composited onto the page colour (screen-like: the logo is light on dark)."""
    rgba = black_to_alpha(img)
    bg = Image.new("RGBA", img.size, PAGE_BG + (255,))
    bg.alpha_composite(rgba)
    return bg.convert("RGB")


def resized(img: Image.Image, size) -> Image.Image:
    return img.resize(size, Image.Resampling.LANCZOS)


def main() -> None:
    PUBLIC.mkdir(parents=True, exist_ok=True)
    master = load_master()
    box = content_box(master)

    # 1. The full logo, transparent, tightly cropped (with room for the glow): for designers and large uses.
    full = crop_on_black(master, pad_box(box, 0.02, False, master.size))
    black_to_alpha(full).save(PUBLIC / "afterimage-logo.png", optimize=True)
    black_to_alpha(full).save(PUBLIC / "afterimage-logo.webp", quality=90, method=6)

    # 2. The mark beside the wordmark: the same crop at fixed heights for 1x-4x screens.
    for h in (24, 48, 72, 96):
        w = round(full.width * h / full.height)
        black_to_alpha(resized(full, (w, h))).save(PUBLIC / f"afterimage-mark-{h}.png", optimize=True)

    # 3. Square icons: the whole logo centred, on the page black.
    square = crop_on_black(master, pad_box(box, 0.06, True, master.size))
    for px, path in ((180, APP / "apple-icon.png"), (192, APP / "icon.png"), (192, PUBLIC / "icon-192.png"), (512, PUBLIC / "icon-512.png")):
        on_page_bg(resized(square, (px, px))).save(path, optimize=True)

    # Maskable (Android): the logo inside the central 80% safe zone.
    maskable = crop_on_black(master, pad_box(box, 0.18, True, master.size))
    on_page_bg(resized(maskable, (512, 512))).save(PUBLIC / "icon-maskable-512.png", optimize=True)

    # favicon.ico at 16, 32 and 48 px. At 16 and 32 px the outer arcs shrink below a pixel and leave the
    # A tiny, so those two are framed closer: a square around the A and the main ring (FAVICON_CROP, in
    # master pixels; the outer arcs fall outside it). Still the master's own pixels, nothing redrawn.
    tight = crop_on_black(master, FAVICON_CROP)
    # ICO frames must be RGBA (browsers and Next.js reject RGB PNG frames in an ICO); they stay opaque.
    small = [on_page_bg(resized(tight, (s, s))).convert("RGBA") for s in (16, 32)]
    large = on_page_bg(resized(square, (48, 48))).convert("RGBA")
    large.save(APP / "favicon.ico", sizes=[(16, 16), (32, 32), (48, 48)], append_images=small)

    print("logo box in master:", box, "| full crop:", full.size, "| square crop:", square.size)


if __name__ == "__main__":
    main()
