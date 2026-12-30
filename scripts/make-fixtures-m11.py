"""Makes the three pictures of the M11 acceptance run in fixtures/m11 (run once; the files are committed).

    python3 scripts/make-fixtures-m11.py

Each picture comes with the two smaller ones the app sends beside it (.thumb.jpg, 256 px, and
.triage.jpg, 640 px), so the acceptance script needs no image tool:

  steak-1.jpg            1200 x 1500  a post about a restaurant: the save is about the place
  steak-2.jpg            1200 x 1700  the same restaurant, written another way, some weeks later
  scribe-screenshot.jpg  1200 x 2600  a screenshot of Scribe that shows the restaurant's name: a
                                      friction log, so the place is only mentioned

The stand-in model knows each by its size (packages/shared/src/fake-ai.ts); a real model reads
what is written on it. 1200 x 1600 is not used: it is the size of fixtures/m1/photo.jpg.
Needs Pillow and the DejaVu fonts (on Linux, /usr/share/fonts/truetype/dejavu).
"""
from pathlib import Path
from PIL import Image, ImageDraw, ImageFont

OUT = Path(__file__).resolve().parent.parent / "fixtures" / "m11"
OUT.mkdir(parents=True, exist_ok=True)
SANS = '/usr/share/fonts/truetype/dejavu/DejaVuSans.ttf'
BOLD = '/usr/share/fonts/truetype/dejavu/DejaVuSans-Bold.ttf'
SERIF = '/usr/share/fonts/truetype/dejavu/DejaVuSerif-Bold.ttf'
f = lambda path, size: ImageFont.truetype(path, size)

def save(im, name):
    im = im.convert('RGB')
    im.save(f'{OUT}/{name}.jpg', quality=82)
    thumb = im.copy(); thumb.thumbnail((256, 256)); thumb.save(f'{OUT}/{name}.thumb.jpg', quality=80)
    triage = im.copy(); triage.thumbnail((640, 640)); triage.save(f'{OUT}/{name}.triage.jpg', quality=60)

# 1. A post about the restaurant.
im = Image.new('RGB', (1200, 1500), (24, 18, 14)); d = ImageDraw.Draw(im)
d.ellipse((60, 50, 150, 140), fill=(196, 120, 60)); d.text((180, 62), 'bkk.eats', font=f(BOLD, 40), fill=(245, 240, 232)); d.text((180, 112), 'Thonglor, Bangkok', font=f(SANS, 28), fill=(170, 160, 150))
d.rounded_rectangle((60, 190, 1140, 880), 36, fill=(92, 44, 28))
d.ellipse((330, 300, 870, 760), fill=(150, 70, 44)); d.ellipse((400, 360, 800, 700), fill=(110, 48, 30))
for x in range(440, 780, 60): d.line((x, 400, x + 40, 660), fill=(70, 30, 20), width=10)
d.text((60, 930), 'Ember & Oak Steakhouse', font=f(SERIF, 72), fill=(250, 244, 234))
d.text((60, 1040), 'Thonglor, Bangkok', font=f(SANS, 44), fill=(214, 170, 120))
d.text((60, 1130), 'Dry-aged ribeye for two', font=f(SANS, 46), fill=(236, 230, 220))
d.text((60, 1210), 'Book a week ahead', font=f(SANS, 46), fill=(236, 230, 220))
d.text((60, 1320), 'Open 5 pm to 11 pm, closed Mondays', font=f(SANS, 34), fill=(170, 160, 150))
d.text((60, 1380), '#bangkokeats #steak #thonglor', font=f(SANS, 32), fill=(130, 150, 200))
save(im, 'steak-1')

# 2. The same restaurant, written another way, some weeks later.
im = Image.new('RGB', (1200, 1700), (246, 242, 234)); d = ImageDraw.Draw(im)
d.text((70, 80), 'Notes', font=f(BOLD, 40), fill=(200, 140, 40)); d.text((70, 150), 'Saturday dinner', font=f(SANS, 34), fill=(130, 124, 116))
d.text((70, 260), 'Back at Ember and Oak', font=f(SERIF, 80), fill=(30, 26, 22))
d.text((70, 390), 'Sukhumvit 55, Thonglor', font=f(SANS, 48), fill=(90, 84, 76))
d.line((70, 480, 1130, 480), fill=(214, 206, 194), width=3)
for i, line in enumerate(['The ribeye again, and the creamed spinach.', 'Sat at the counter this time.', 'Ask for the corner table by the grill.', 'Still the best steak in Bangkok.']):
    d.text((70, 540 + i * 90), line, font=f(SANS, 46), fill=(40, 36, 32))
d.rounded_rectangle((70, 980, 1130, 1560), 30, fill=(226, 214, 196))
d.ellipse((380, 1060, 820, 1500), fill=(170, 96, 60)); d.ellipse((450, 1130, 750, 1430), fill=(120, 60, 36))
save(im, 'steak-2')

# 3. A screenshot of Scribe itself: a friction log. The restaurant is on it, but the picture is about the app.
im = Image.new('RGB', (1200, 2600), (14, 12, 10)); d = ImageDraw.Draw(im)
d.text((60, 70), '9:41', font=f(BOLD, 40), fill=(245, 240, 232))
d.text((60, 170), 'Scribe', font=f(BOLD, 64), fill=(157, 168, 245))
d.text((60, 270), 'App Notes', font=f(BOLD, 84), fill=(245, 240, 232))
d.text((60, 390), 'Areas  ›  App Notes  ›  Map', font=f(SANS, 36), fill=(150, 144, 136))
d.rounded_rectangle((40, 480, 1160, 1500), 40, fill=(30, 36, 34))
for y in range(560, 1500, 150): d.line((40, y, 1160, y - 60), fill=(44, 52, 50), width=6)
for x in range(160, 1160, 230): d.line((x, 480, x + 80, 1500), fill=(44, 52, 50), width=6)
for n, (x, y) in enumerate([(430, 860), (700, 1040)], 1):
    d.ellipse((x - 46, y - 46, x + 46, y + 46), fill=(157, 168, 245), outline=(14, 12, 10), width=8)
    d.text((x - 14, y - 28), str(n), font=f(BOLD, 48), fill=(17, 20, 40))
    d.text((x + 60, y - 24), 'Ember & Oak Steakhouse', font=f(SANS, 30), fill=(230, 226, 218))
d.rounded_rectangle((40, 1560, 1160, 2200), 40, fill=(36, 33, 30))
d.text((90, 1610), 'App Notes places', font=f(BOLD, 48), fill=(245, 240, 232)); d.text((900, 1622), '2 places', font=f(SANS, 34), fill=(150, 144, 136))
for n, y in enumerate([1740, 1940], 1):
    d.ellipse((90, y, 170, y + 80), fill=(157, 168, 245)); d.text((116, y + 14), str(n), font=f(BOLD, 44), fill=(17, 20, 40))
    d.text((210, y - 4), 'Ember & Oak Steakhouse', font=f(BOLD, 44), fill=(245, 240, 232))
    d.text((210, y + 56), 'Thonglor', font=f(SANS, 34), fill=(150, 144, 136))
d.rounded_rectangle((40, 2260, 1160, 2520), 40, fill=(50, 46, 42))
d.text((90, 2300), 'My note', font=f(BOLD, 36), fill=(157, 168, 245))
d.text((90, 2364), 'The pin for this place shows twice on the map.', font=f(SANS, 40), fill=(245, 240, 232))
d.text((90, 2430), 'It should be one pin. Fix in Scribe.', font=f(SANS, 40), fill=(245, 240, 232))
save(im, 'scribe-screenshot')
