"""Draws the test images in fixtures/m1 (run once; the files are committed).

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
