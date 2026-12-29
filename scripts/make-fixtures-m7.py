"""Makes the three sources of the M7 acceptance run in fixtures/m7 (run once; the files are committed).

    python3 scripts/make-fixtures-m7.py

Three things a person collects while getting ready for product-manager interviews, each in the
form the PRD names (section 15, M7): a document, class notes and one handwritten page. They are
about the same thing and say different parts of it, so a combined guide has something to merge:

  pm-interview-guide.pdf    a two-page document of frameworks
  class-notes-week-9.pdf    one page of notes from a class
  frameworks-by-hand.jpg    a page written by hand (a handwriting font on ruled paper)

The PDFs hold real text, written out below with no PDF library. The picture needs Pillow.
"""
from pathlib import Path
from PIL import Image, ImageDraw, ImageFont

OUT = Path(__file__).resolve().parent.parent / "fixtures" / "m7"
OUT.mkdir(parents=True, exist_ok=True)


def pdf(name, pages):
    """Pages of (size, text) lines in Helvetica, as a small valid PDF."""
    objects = []

    def add(body):
        objects.append(body)
        return len(objects)

    font = add(b"<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica /Encoding /WinAnsiEncoding >>")
    bold = add(b"<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica-Bold /Encoding /WinAnsiEncoding >>")
    pages_id = len(objects) + 1 + 2 * len(pages)
    kids = []
    for lines in pages:
        y = 730
        out = []
        for size, text in lines:
            face = "F2" if size >= 14 else "F1"
            safe = text.replace("\\", "\\\\").replace("(", "\\(").replace(")", "\\)")
            out.append(f"BT /{face} {size} Tf 64 {y} Td ({safe}) Tj ET")
            y -= size + (14 if size >= 14 else 8)
        stream = "\n".join(out).encode("cp1252")
        content = add(b"<< /Length " + str(len(stream)).encode() + b" >>\nstream\n" + stream + b"\nendstream")
        kids.append(add(f"<< /Type /Page /Parent {pages_id} 0 R /MediaBox [0 0 612 792] /Resources << /Font << /F1 {font} 0 R /F2 {bold} 0 R >> >> /Contents {content} 0 R >>".encode()))
    assert add(f"<< /Type /Pages /Kids [{' '.join(f'{kid} 0 R' for kid in kids)}] /Count {len(kids)} >>".encode()) == pages_id
    catalog = add(f"<< /Type /Catalog /Pages {pages_id} 0 R >>".encode())

    data = b"%PDF-1.4\n"
    offsets = []
    for number, body in enumerate(objects, start=1):
        offsets.append(len(data))
        data += f"{number} 0 obj\n".encode() + body + b"\nendobj\n"
    xref = len(data)
    data += f"xref\n0 {len(objects) + 1}\n".encode() + b"0000000000 65535 f \n" + b"".join(f"{offset:010d} 00000 n \n".encode() for offset in offsets)
    data += f"trailer\n<< /Size {len(objects) + 1} /Root {catalog} 0 R >>\nstartxref\n{xref}\n%%EOF\n".encode()
    (OUT / name).write_bytes(data)
    print(name, len(pages), "pages", len(data), "bytes")


pdf(
    "pm-interview-guide.pdf",
    [
        [
            (20, "PM Interview Guide"),
            (11, "A working document for product manager interviews. Three kinds of question come up."),
            (14, "1. Product sense"),
            (11, "Start with who the user is and what they are trying to get done."),
            (11, "Do not name a feature until you have named a user and a problem."),
            (11, "Pick one user group and say why you picked it. Then list three problems they have,"),
            (11, "choose one, and only then propose solutions. End with how you would know it worked."),
            (14, "2. Execution"),
            (11, "Pick one north-star metric and two guardrail metrics."),
            (11, "When a number drops, split it before you explain it: by platform, by cohort,"),
            (11, "and by step in the funnel. Rule out a logging change first."),
            (11, "Example: daily active users fell 8 percent. Check the release calendar, then the"),
            (11, "platforms, then new against returning users, then each step of sign-in."),
        ],
        [
            (14, "3. Behavioral"),
            (11, "Prepare five stories and reuse them across questions."),
            (11, "Each story needs a decision you made, what it cost, and what you would change."),
            (11, "Keep each one under two minutes. Lead with the decision, not the background."),
            (11, "The five to prepare: a conflict with an engineer, a launch that slipped, a time you"),
            (11, "changed your mind because of data, a project you killed, and a time you led"),
            (11, "without authority."),
            (14, "Before the interview"),
            (11, "Practice one product-sense question out loud each day for a week."),
            (11, "Book a mock interview with a friend at least three days before the real one."),
        ],
    ],
)

pdf(
    "class-notes-week-9.pdf",
    [
        [
            (20, "Class notes, week 9"),
            (11, "Product management seminar. Topic: PM interview practice, product sense."),
            (14, "The four boxes"),
            (11, "Users, problems, solutions, metrics. Fill them in that order."),
            (11, "Say out loud when you move from one box to the next, so the interviewer can follow."),
            (11, "Professor: \"Clarify, then narrow. Nobody fails a product question for asking"),
            (11, "who it is for.\""),
            (14, "In-class exercise"),
            (11, "Design a better alarm clock for shift workers."),
            (11, "Users: nurses on rotating shifts. Problem: waking a partner. Solution we chose:"),
            (11, "a wrist band that vibrates. Metric: nights the partner was not woken."),
            (14, "Common mistakes"),
            (11, "Jumping to a feature in the first minute. Listing ten ideas and choosing none."),
            (11, "Forgetting to say what you would measure."),
            (14, "For next week"),
            (11, "Bring a metric tree for an app you use every day."),
        ],
    ],
)

# The handwritten page: ruled paper, a margin line, a handwriting font, and one line circled in red.
page = Image.new("RGB", (1200, 1600), "#f6f1e3")
draw = ImageDraw.Draw(page)
for y in range(190, 1600, 78):
    draw.line([0, y, 1200, y], fill="#c9d3e0", width=2)
draw.line([130, 0, 130, 1600], fill="#e3a3a3", width=3)


def hand(size):
    for path in ["/System/Library/Fonts/Supplemental/Bradley Hand Bold.ttf", "/System/Library/Fonts/Noteworthy.ttc", "/System/Library/Fonts/MarkerFelt.ttc"]:
        try:
            return ImageFont.truetype(path, size)
        except OSError:
            continue
    return ImageFont.load_default(size)


LINES = [
    (64, "PM interview frameworks"),
    (46, ""),
    (46, "Metric tree:"),
    (46, "  revenue = users x orders x basket"),
    (46, "When a number drops, split it:"),
    (46, "  1. by platform"),
    (46, "  2. by cohort"),
    (46, "  3. by step in the funnel"),
    (46, ""),
    (46, "Stories: five, under 2 min each"),
    (46, "  decision -> cost -> what I'd change"),
    (46, ""),
    (46, "Ask who it's for FIRST"),
    (46, "Mock interview w/ Ana, Thursday"),
]
y = 106
for size, text in LINES:
    if text:
        draw.text((164, y - (18 if size > 50 else 0)), text, font=hand(size), fill="#1f2a44")
    y += 78 if size <= 50 else 96
# "split it" is the line the guide's writer circled.
draw.ellipse([150, 412, 870, 502], outline="#c23b3b", width=5)
page.save(OUT / "frameworks-by-hand.jpg", quality=86)
print("frameworks-by-hand.jpg", page.size)
