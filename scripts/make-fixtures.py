"""Draws the test images in fixtures/m1 and fixtures/m2 (run once; the files are committed).

    python3 scripts/make-fixtures.py

The stand-in model (packages/shared/src/fake-ai.ts) recognises these by pixel size, and every
size stays under the 2048 px conversion limit so the app stores them at the size drawn here.
The text on each image matches what the stand-in "reads" from it, so screenshots of the app
tell one consistent story. Needs Pillow.
"""
from pathlib import Path
from PIL import Image, ImageDraw, ImageFont

OUT = Path(__file__).resolve().parent.parent / "fixtures" / "m1"
FONT = "/System/Library/Fonts/SFNS.ttf"


def font(size):
    try:
        return ImageFont.truetype(FONT, size)
    except OSError:
        return ImageFont.load_default(size)


def screen(name, size, background, ink, title, lines, accent):
    width, height = size
    image = Image.new("RGB", size, background)
    draw = ImageDraw.Draw(image)
    draw.rectangle([0, 0, width, 190], fill=accent)
    draw.text((64, 70), title, font=font(64), fill=background)
    y = 280
    for line in lines:
        if line.startswith("- "):
            draw.ellipse([64, y + 14, 104, y + 54], outline=ink, width=4)
            draw.text((136, y), line[2:], font=font(52), fill=ink)
            y += 108
        else:
            draw.text((64, y), line, font=font(46), fill=ink)
            y += 86
    image.save(OUT / name)
    print(name, size)


GROCERIES = ["Napa cabbage", "Enoki mushrooms", "Thin-sliced beef", "Fish balls", "Tofu puffs", "Udon noodles", "Sesame sauce", "Chili oil"]

screen("groceries.png", (900, 1948), "#fffdf7", "#1d1b18", "Hot pot night", ["Saturday at mine, 7 PM", "", "To buy:"] + [f"- {item}" for item in GROCERIES], "#d9502e")
BATCH = [
    ("batch-1-trivia.png", 1500, "Trivia night at The Sinclair", ["Every Tuesday, 8 PM", "Teams of up to six"], "#7c5cff"),
    ("batch-2-board-games.png", 1600, "Board game café", ["Open late on Fridays", "Try: Wingspan, Azul, Cascadia"], "#1f9d7a"),
    ("batch-3-karaoke.png", 1700, "Karaoke playlist", ["- Dancing Queen", "- Mr. Brightside", "- Total Eclipse of the Heart"], "#e0457b"),
    ("batch-4-movies.png", 1800, "Movie night shortlist", ["- Past Lives", "- The Holdovers", "- Perfect Days"], "#2a6fdb"),
    ("batch-5-problem-set.png", 1900, "CS 124 problem set 9", ["Due Friday at 5 PM", "Network flows and linear programming"], "#8a1c1c"),
    ("batch-6-office-hours.png", 2000, "Office hours moved", ["Now Wednesdays 3 to 5 PM", "Science Center 309"], "#8a1c1c"),
]
for name, height, title, lines, accent in BATCH:
    screen(name, (1000, height), "#ffffff", "#111111", title, lines, accent)

# A plain photo: nothing to read, so it opens in the simple media view.
photo = Image.new("RGB", (1200, 1600))
pixels = photo.load()
for y in range(1600):
    for x in range(1200):
        pixels[x, y] = (40 + x * 120 // 1200, 90 + y * 110 // 1600, 160 - y * 60 // 1600)
ImageDraw.Draw(photo).ellipse([760, 220, 1020, 480], fill=(250, 226, 150))
photo.save(OUT / "photo.jpg", quality=85)
print("photo.jpg", photo.size)

# A two-page PDF, for the Files source.
pages = []
for number, (title, body) in enumerate([("Lecture 14: Agent harnesses", "CS 124 · Fall 2026"), ("The loop", "Tools, permissions and the loop that calls them.")], start=1):
    page = Image.new("RGB", (1240, 1754), "#ffffff")
    draw = ImageDraw.Draw(page)
    draw.text((96, 160), title, font=font(72), fill="#111111")
    draw.text((96, 300), body, font=font(44), fill="#333333")
    draw.text((96, 1640), f"Page {number}", font=font(32), fill="#777777")
    pages.append(page)
pages[0].save(OUT / "lecture-14.pdf", save_all=True, append_images=pages[1:])
print("lecture-14.pdf", len(pages), "pages")


# ---------------------------------------------------------------- M2
import math
import random

M2 = OUT.parent / "m2"
(M2 / "covers").mkdir(parents=True, exist_ok=True)

# A concert flyer, as photographed: it opens as an event card.
flyer = Image.new("RGB", (1080, 1620), "#5a1420")
draw = ImageDraw.Draw(flyer)
draw.rectangle([48, 48, 1032, 1572], outline="#e8c98a", width=6)
draw.text((110, 150), "UNIVERSITY SYMPHONY", font=font(44), fill="#e8c98a")
draw.text((110, 250), "Winter", font=font(170), fill="#fff6e6")
draw.text((110, 440), "concert", font=font(170), fill="#fff6e6")
draw.line([110, 700, 970, 700], fill="#e8c98a", width=4)
draw.text((110, 760), "Saturday, January 16 · 8:00 PM", font=font(56), fill="#fff6e6")
draw.text((110, 860), "Sanders Theatre", font=font(56), fill="#fff6e6")
draw.text((110, 940), "45 Quincy St, Cambridge", font=font(44), fill="#e8c98a")
draw.text((110, 1090), "Sibelius · Tchaikovsky", font=font(56), fill="#fff6e6")
draw.line([110, 1240, 970, 1240], fill="#e8c98a", width=4)
draw.text((110, 1290), "Doors open 7:30 PM", font=font(40), fill="#e8c98a")
draw.text((110, 1356), "Students $10 · General $25", font=font(40), fill="#e8c98a")
draw.text((110, 1422), "Bring your student ID", font=font(40), fill="#e8c98a")
flyer.save(M2 / "flyer.jpg", quality=88)
print("m2/flyer.jpg", flyer.size)

# Stand-in cover art for local runs, four per style, so "Regenerate" has four pictures to show
# without calling the paid image model. Hills under a sun: painted, printed, sketched.
PALETTES = {
    "painting": [("#31465c", "#c98b5e", "#e9c58f"), ("#3f5148", "#b9795a", "#ecd3a0"), ("#4a3f5c", "#c46e6a", "#f0c9a2"), ("#2f4f57", "#a8894f", "#e6d6a8")],
    "print": [("#1f3a4d", "#d9623b", "#f2e3c4"), ("#27443a", "#e0a03a", "#f4ead2"), ("#3a2c4f", "#d4506a", "#f3e2cf"), ("#21404f", "#c9843a", "#efe6cf")],
    "sketch": [("#3b352c", "#8c7b62", "#efe5cf"), ("#3a3a36", "#7d8a86", "#ece6d6"), ("#40342c", "#9a7a66", "#f0e4d0"), ("#33383c", "#84807a", "#ebe4d4")],
}


def cover(style, index, colours):
    dark, mid, light = colours
    rng = random.Random(f"{style}-{index}")
    size = (768, 512)
    image = Image.new("RGB", size, light)
    draw = ImageDraw.Draw(image)
    sun = (180 + index * 130, 150 + (index % 2) * 40)
    if style == "sketch":
        draw.ellipse([sun[0] - 60, sun[1] - 60, sun[0] + 60, sun[1] + 60], outline=dark, width=3)
        for layer in range(3):
            base = 300 + layer * 60
            points = [(x, base + 34 * math.sin(x / (70 + layer * 25) + index + layer)) for x in range(0, 769, 8)]
            draw.line(points, fill=dark, width=3)
            for x in range(0, 768, 14 + layer * 4):
                top = base + 34 * math.sin(x / (70 + layer * 25) + index + layer)
                draw.line([x, top + 6, x - 10, top + 30 + rng.randint(0, 20)], fill=mid, width=1)
    else:
        draw.ellipse([sun[0] - 70, sun[1] - 70, sun[0] + 70, sun[1] + 70], fill=mid)
        for layer, colour in enumerate([mid, dark]):
            base = 310 + layer * 80
            points = [(x, base + 40 * math.sin(x / (90 + layer * 40) + index * 1.3 + layer)) for x in range(0, 769, 8)]
            draw.polygon(points + [(768, 512), (0, 512)], fill=colour)
        if style == "painting":
            # Short strokes over the flat shapes, like a loaded brush.
            pixels = image.load()
            for _ in range(5000):
                x, y = rng.randint(0, 760), rng.randint(0, 506)
                r, g, b = pixels[x, y]
                shift = rng.randint(-16, 16)
                draw.line([x, y, x + rng.randint(4, 12), y + rng.randint(-2, 2)], fill=(max(0, min(255, r + shift)), max(0, min(255, g + shift)), max(0, min(255, b + shift))), width=3)
    image.save(M2 / "covers" / f"{style}-{index}.jpg", quality=82)


for style, palettes in PALETTES.items():
    for index, colours in enumerate(palettes):
        cover(style, index, colours)
print("m2/covers", sum(len(p) for p in PALETTES.values()), "pictures")
