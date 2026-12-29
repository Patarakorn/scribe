"""Draws the two screenshots in fixtures/m13 (run once; the files are committed).

    python3 scripts/make-fixtures-m13.py

They are what the hosted run of scripts/acceptance-m13.mjs sends: two screens of an app that
show a restaurant, the kind of picture Scribe once filed as a restaurant and gave a reminder to
book a table, though it had been saved as a note about the app. With the note "friction log for
my app Scribe" they belong in App Notes, with no such reminder. The stand-in model does not know
their sizes, so the local run uses the pictures in fixtures/m1. Needs Pillow.
"""
from pathlib import Path
from PIL import Image, ImageDraw, ImageFont

OUT = Path(__file__).resolve().parent.parent / "fixtures" / "m13"
FONT = "/System/Library/Fonts/SFNS.ttf"
BG, CARD, INK, DIM, ACCENT = "#0e0e10", "#1c1c20", "#f4f4f5", "#9a9aa2", "#ff9f0a"


def font(size):
    try:
        return ImageFont.truetype(FONT, size)
    except OSError:
        return ImageFont.load_default(size)


def status_bar(draw, width):
    draw.text((56, 36), "9:41", font=font(38), fill=INK)
    draw.rounded_rectangle([width - 150, 40, width - 60, 78], radius=12, outline=INK, width=3)
    draw.rectangle([width - 144, 46, width - 86, 72], fill=INK)


def card(draw, top, width, title, lines, badge=None):
    height = 150 + 58 * len(lines)
    draw.rounded_rectangle([40, top, width - 40, top + height], radius=36, fill=CARD)
    draw.text((80, top + 36), title, font=font(48), fill=INK)
    y = top + 112
    for line in lines:
        draw.text((80, y), line, font=font(36), fill=DIM)
        y += 58
    if badge:
        box = draw.textbbox((0, 0), badge, font=font(32))
        w = box[2] - box[0] + 48
        draw.rounded_rectangle([width - 80 - w, top + 34, width - 80, top + 94], radius=30, fill=ACCENT)
        draw.text((width - 80 - w + 24, top + 44), badge, font=font(32), fill=BG)
    return top + height + 28


def places_list():
    size = (944, 2044)
    image = Image.new("RGB", size, BG)
    draw = ImageDraw.Draw(image)
    status_bar(draw, size[0])
    draw.text((56, 140), "Places", font=font(84), fill=INK)
    draw.text((56, 250), "Bangkok · 6 places", font=font(38), fill=DIM)
    y = 340
    y = card(draw, y, size[0], "El Toro Steakhouse", ["Sukhumvit Soi 24, Bangkok", "Dry-aged ribeye, open until 11 PM", "Reserve a table · Friday 7:00 PM"], "1")
    y = card(draw, y, size[0], "El Toro Steakhouse", ["Sukhumvit Soi 24, Bangkok", "Dry-aged ribeye, open until 11 PM"], "2")
    y = card(draw, y, size[0], "El Toro Steak House", ["Ratchathewi, Bangkok", "Saved from a screenshot"], "3")
    y = card(draw, y, size[0], "El Toro", ["Bang Na, Bangkok", "Saved from a screenshot"], "4")
    card(draw, y, size[0], "Suggested reminder", ["Book a table at El Toro Steakhouse", "Friday, 7:00 PM · Add"])
    image.save(OUT / "friction-1-same-place-four-times.png")
    print("friction-1-same-place-four-times.png", size)


def map_pins():
    size = (944, 2040)
    image = Image.new("RGB", size, "#15181c")
    draw = ImageDraw.Draw(image)
    for x in range(-200, size[0] + 200, 170):
        draw.line([x, 0, x + 420, size[1]], fill="#23272d", width=10)
    for y in range(160, size[1], 230):
        draw.line([0, y, size[0], y + 90], fill="#23272d", width=10)
    status_bar(draw, size[0])
    draw.text((56, 130), "Map", font=font(84), fill=INK)
    pins = [(300, 620, "1"), (352, 668, "2"), (640, 520, "3"), (540, 1180, "4"), (210, 1320, "5"), (700, 1420, "6")]
    for x, y, label in pins:
        draw.ellipse([x - 44, y - 44, x + 44, y + 44], fill=ACCENT)
        draw.text((x - 12, y - 26), label, font=font(44), fill=BG)
    draw.rounded_rectangle([40, 1560, size[0] - 40, 1980], radius=44, fill=CARD)
    draw.text((84, 1600), "El Toro Steakhouse", font=font(52), fill=INK)
    draw.text((84, 1680), "Sukhumvit Soi 24, Bangkok", font=font(38), fill=DIM)
    draw.text((84, 1740), "Steakhouse · open until 11 PM", font=font(38), fill=DIM)
    draw.text((84, 1800), "Dinner for two, Friday 7:00 PM", font=font(38), fill=DIM)
    draw.rounded_rectangle([84, 1880, 420, 1950], radius=35, fill=INK)
    draw.text((124, 1894), "Reserve a table", font=font(36), fill=BG)
    image.save(OUT / "friction-2-numbered-pins.png")
    print("friction-2-numbered-pins.png", size)


OUT.mkdir(parents=True, exist_ok=True)
places_list()
map_pins()
