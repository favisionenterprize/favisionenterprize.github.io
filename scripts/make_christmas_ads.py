#!/usr/bin/env python3
"""Create festive Christmas editions of every rendered ad without changing originals.

Run: python scripts/make_christmas_ads.py
Output: assets/images/ads/christmas/ (mirrors the rendered ad folders).
"""
from pathlib import Path

from PIL import Image, ImageDraw, ImageFilter, ImageOps, ImageFont


ROOT = Path(__file__).resolve().parent.parent
ADS = ROOT / "assets" / "images" / "ads"
OUTPUT = ADS / "christmas"
IMAGE_TYPES = {".jpg", ".jpeg", ".png", ".webp"}
GREEN = (17, 91, 61)
RED = (196, 39, 51)
GOLD = (245, 194, 79)
LIGHTS = ((255, 67, 68), (255, 205, 72), (64, 190, 119), (76, 158, 255))
WISH = "Merry Christmas & Happy New Year"
MESSAGE = "Wishing you joy, warmth & comfort — F.A Vision Enterprise"


def load_font(size, bold=False):
    names = ["Poppins-Bold.ttf", "arialbd.ttf"] if bold else ["Poppins-Regular.ttf", "arial.ttf"]
    for folder in (ROOT / "assets" / "fonts", Path("C:/Windows/Fonts")):
        for name in names:
            path = folder / name
            if path.is_file():
                return ImageFont.truetype(str(path), size)
    return ImageFont.load_default()


def fit_font(draw, text, size, max_width, bold=False):
    while size > 12:
        font = load_font(size, bold)
        if draw.textbbox((0, 0), text, font=font)[2] <= max_width:
            return font
        size -= 2
    return load_font(size, bold)


def iter_source_assets(folder=ADS):
    for path in sorted(folder.rglob("*")):
        relative = path.relative_to(folder)
        if path.is_file() and path.suffix.lower() in IMAGE_TYPES and not ({"src", "christmas"} & set(relative.parts)):
            yield path


def draw_tree(draw, x, y, scale):
    width = max(14, round(28 * scale))
    for level in range(3):
        top = y + round(level * 15 * scale)
        half = round((10 + level * 4) * scale)
        draw.polygon(
            [(x, top), (x - half, top + round(18 * scale)), (x + half, top + round(18 * scale))],
            fill=(42, 133, 87) if level % 2 == 0 else (31, 108, 72),
        )
    trunk_top = y + round(43 * scale)
    draw.rectangle((x - width // 8, trunk_top, x + width // 8, trunk_top + round(9 * scale)), fill=GOLD)
    for offset, color in ((12, RED), (22, GOLD), (33, (255, 255, 255))):
        radius = max(2, round(3 * scale))
        draw.ellipse((x - radius, y + round(offset * scale) - radius,
                      x + radius, y + round(offset * scale) + radius), fill=color)


def draw_edge_lights(draw, width, content_height, scale):
    margin = round(width * 0.02)
    if margin < 14:
        return
    radius = max(4, round(8 * scale))
    for side in (margin, width - margin):
        points = list(range(round(90 * scale), content_height - round(70 * scale), round(150 * scale)))
        if len(points) > 1:
            draw.line((side, points[0], side, points[-1]), fill=GOLD, width=max(1, round(2 * scale)))
        for index, y in enumerate(points):
            color = LIGHTS[index % len(LIGHTS)]
            draw.ellipse((side - radius, y - radius, side + radius, y + radius), fill=color)
            shine = max(1, radius // 3)
            draw.ellipse((side - shine, y - shine, side, y), fill=(255, 250, 220))


def christmas_version(source):
    original = ImageOps.exif_transpose(source).convert("RGB")
    width, height = original.size
    band_height = max(124, round(height * 0.095))
    content_height = height - band_height

    background = ImageOps.fit(original, (width, height), Image.LANCZOS)
    background = background.filter(ImageFilter.GaussianBlur(max(8, round(width * 0.012))))
    background = Image.blend(background, Image.new("RGB", (width, height), (246, 245, 239)), 0.62)
    scale = min(width / original.width, content_height / original.height)
    foreground = original.resize(
        (max(1, round(original.width * scale)), max(1, round(original.height * scale))),
        Image.LANCZOS,
    )
    background.paste(foreground, ((width - foreground.width) // 2, 0))

    draw = ImageDraw.Draw(background)
    top = content_height
    draw.rectangle((0, top, width, height), fill=GREEN)
    stripe = max(4, round(5 * width / 1080))
    draw.rectangle((0, top, width, top + stripe), fill=RED)
    draw.rectangle((0, top + stripe, width, top + stripe * 2), fill=GOLD)

    scale = width / 1080
    draw_edge_lights(draw, width, content_height, scale)
    panel_margin = round(112 * scale)
    panel_top = top + round(11 * scale)
    panel_bottom = height - round(11 * scale)
    draw.rounded_rectangle(
        (panel_margin, panel_top, width - panel_margin, panel_bottom),
        radius=round(18 * scale),
        fill=RED,
        outline=GOLD,
        width=max(1, round(2 * scale)),
    )
    draw_tree(draw, round(58 * scale), top + round(17 * scale), scale)
    draw_tree(draw, width - round(58 * scale), top + round(17 * scale), scale)
    max_text_width = width - round(260 * scale)
    main_font = fit_font(draw, WISH, round(34 * scale), max_text_width, bold=True)
    message_font = fit_font(draw, MESSAGE, round(20 * scale), max_text_width)
    draw.text((width // 2, top + round(38 * scale)), WISH, font=main_font, fill=(255, 255, 255), anchor="mm")
    draw.text((width // 2, top + round(84 * scale)), MESSAGE, font=message_font, fill=(255, 239, 190), anchor="mm")
    return background


def main():
    assets = list(iter_source_assets())
    if not assets:
        raise SystemExit(f"No rendered ad images found under {ADS}")
    for source_path in assets:
        destination = OUTPUT / source_path.relative_to(ADS)
        destination.parent.mkdir(parents=True, exist_ok=True)
        with Image.open(source_path) as source:
            image = christmas_version(source)
        suffix = destination.suffix.lower()
        if suffix in {".jpg", ".jpeg"}:
            image.save(destination, quality=90, optimize=True, progressive=True)
        elif suffix == ".webp":
            image.save(destination, quality=90, method=6)
        else:
            image.save(destination, optimize=True)
    print(f"Created {len(assets)} Christmas ad editions in {OUTPUT.relative_to(ROOT)}.")


if __name__ == "__main__":
    main()
