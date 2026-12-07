#!/usr/bin/env python3
"""Generate the original, clearly labeled concept visual for FAV-044."""
from pathlib import Path

from PIL import Image, ImageDraw, ImageFont, ImageFilter

ROOT = Path(__file__).resolve().parent.parent
OUT = ROOT / "assets/images/products/fav-044-concept.png"
SCALE = 2
WIDTH, HEIGHT = 1600, 1000


def box(coords):
    return tuple(int(value * SCALE) for value in coords)


def main():
    image = Image.new("RGB", (WIDTH * SCALE, HEIGHT * SCALE), (247, 248, 251))
    draw = ImageDraw.Draw(image)
    draw.ellipse(box((170, 735, 1430, 890)), fill=(226, 230, 238))
    shadow = Image.new("RGBA", image.size, (0, 0, 0, 0))
    ImageDraw.Draw(shadow).ellipse(box((210, 735, 1390, 865)), fill=(35, 44, 60, 55))
    shadow = shadow.filter(ImageFilter.GaussianBlur(34 * SCALE))
    image = Image.alpha_composite(image.convert("RGBA"), shadow).convert("RGB")
    draw = ImageDraw.Draw(image)

    # Generic laptop silhouette; no manufacturer marks or copied product photography.
    draw.rounded_rectangle(box((285, 105, 1315, 720)), radius=36 * SCALE,
                           fill=(22, 27, 35), outline=(74, 84, 98), width=4 * SCALE)
    draw.rounded_rectangle(box((313, 133, 1287, 681)), radius=22 * SCALE, fill=(10, 20, 35))
    for y in range(140, 676):
        t = (y - 140) / 536
        color = (int(13 + 19 * t), int(46 + 79 * t), int(94 + 80 * t))
        draw.line(box((320, y, 1280, y)), fill=color, width=SCALE)

    art = Image.new("RGBA", image.size, (0, 0, 0, 0))
    art_draw = ImageDraw.Draw(art)
    art_draw.ellipse(box((810, 190, 1330, 700)), fill=(22, 190, 174, 85))
    art_draw.ellipse(box((210, 430, 920, 930)), fill=(45, 114, 198, 95))
    points = [(320, 560), (665, 375), (1010, 600), (1280, 455), (1280, 680), (320, 680)]
    art_draw.polygon([(int(x * SCALE), int(y * SCALE)) for x, y in points], fill=(18, 38, 72, 140))
    art = art.filter(ImageFilter.GaussianBlur(5 * SCALE))
    image = Image.alpha_composite(image.convert("RGBA"), art).convert("RGB")
    draw = ImageDraw.Draw(image)
    draw.ellipse(box((790, 115, 810, 135)), fill=(120, 132, 148))

    draw.polygon([(int(x * SCALE), int(y * SCALE)) for x, y in
                  [(285, 710), (1315, 710), (1450, 820), (150, 820)]], fill=(58, 65, 75))
    draw.line([(int(x * SCALE), int(y * SCALE)) for x, y in
               [(300, 720), (1300, 720), (1420, 805), (180, 805)]],
              fill=(124, 132, 144), width=4 * SCALE)
    for row in range(3):
        y = 737 + row * 18
        left, right = 365 + row * 16, 1235 - row * 16
        for column in range(18):
            x = left + column * (right - left) / 18
            draw.rounded_rectangle(box((x, y, x + 34, y + 10)), radius=3 * SCALE, fill=(104, 112, 123))
    draw.rounded_rectangle(box((685, 788, 915, 806)), radius=5 * SCALE,
                           outline=(145, 151, 160), width=2 * SCALE)
    draw.polygon([(int(x * SCALE), int(y * SCALE)) for x, y in
                  [(150, 820), (1450, 820), (1398, 842), (202, 842)]], fill=(38, 44, 53))

    try:
        font = ImageFont.truetype(r"C:\Windows\Fonts\arialbd.ttf", 22 * SCALE)
    except OSError:
        font = ImageFont.load_default()
    draw.rounded_rectangle(box((340, 890, 1260, 950)), radius=18 * SCALE, fill=(17, 47, 86))
    draw.text((800 * SCALE, 920 * SCALE), "CONCEPT ILLUSTRATION - NOT A PHOTO OF THE UNIT",
              font=font, fill=(255, 255, 255), anchor="mm")

    image = image.resize((WIDTH, HEIGHT), Image.Resampling.LANCZOS)
    OUT.parent.mkdir(parents=True, exist_ok=True)
    image.save(OUT, format="PNG", optimize=True)
    print(f"Wrote {OUT.relative_to(ROOT)} ({OUT.stat().st_size} bytes)")


if __name__ == "__main__":
    main()
