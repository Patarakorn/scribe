// Writes fixtures/m8/lecture-14-island-biogeography.pdf: the sixty-slide lecture the deck view is
// tested with (PRD M8: "a 60-page lecture PDF opens as a deck with notes on every page").
//
//   node scripts/make-m8-fixtures.mjs
//
// The PDF is written by hand, so the repo needs no PDF library to make it and the bytes are the
// same on every machine. Each slide carries real text (its title and one sentence) and a simple
// drawn figure. The words come from packages/shared/src/fake-deck.ts, which is also what the
// stand-in model answers with, so the fixture and the stand-in cannot drift apart.
import { mkdirSync, writeFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';

import { FAKE_LECTURE } from '../packages/shared/src/fake-deck.ts';

const W = 960;
const H = 540;
const INK = '0.11 0.12 0.16';
const SOFT = '0.36 0.38 0.44';
const ACCENT = '0.36 0.42 0.86';
const WARM = '0.87 0.45 0.32';
const PAPER = '0.97 0.96 0.94';
const RULE = '0.80 0.80 0.78';

// Standard PDF fonts are written in WinAnsi: the handful of characters outside Latin-1 the
// lecture uses, by their code there.
const WIN_ANSI = { '–': 0x96, '—': 0x97, '’': 0x92, '‘': 0x91, '“': 0x93, '”': 0x94, '…': 0x85 };
function pdfString(text) {
  let out = '(';
  for (const char of text) {
    const code = WIN_ANSI[char] ?? char.codePointAt(0);
    if (code > 255) throw new Error(`"${char}" has no WinAnsi code: add it to WIN_ANSI`);
    if (char === '(' || char === ')' || char === '\\') out += `\\${char}`;
    else if (code < 32 || code > 126) out += `\\${code.toString(8).padStart(3, '0')}`;
    else out += char;
  }
  return `${out})`;
}

// Helvetica's widths, near enough to wrap by: narrow, ordinary and wide letters.
const NARROW = new Set("iIl.,:;'!|jtf’ ".split(''));
const WIDE = new Set('mwMWOQGCD%–'.split(''));
const widthOf = (text, size) => [...text].reduce((sum, char) => sum + (NARROW.has(char) ? 0.28 : WIDE.has(char) ? 0.8 : 0.56), 0) * size;

function wrap(text, size, max) {
  const lines = [];
  let line = '';
  for (const word of text.split(' ')) {
    const next = line ? `${line} ${word}` : word;
    if (line && widthOf(next, size) > max) {
      lines.push(line);
      line = word;
    } else line = next;
  }
  if (line) lines.push(line);
  return lines;
}

const text = (font, size, color, x, y, value) => `BT /${font} ${size} Tf ${color} rg ${x} ${y} Td ${pdfString(value)} Tj ET\n`;
const circle = (x, y, r, color) => {
  const k = 0.5523 * r;
  return `${color} rg ${x + r} ${y} m ${x + r} ${y + k} ${x + k} ${y + r} ${x} ${y + r} c ${x - k} ${y + r} ${x - r} ${y + k} ${x - r} ${y} c ${x - r} ${y - k} ${x - k} ${y - r} ${x} ${y - r} c ${x + k} ${y - r} ${x + r} ${y - k} ${x + r} ${y} c f\n`;
};
const axes = (x, y, w, h) => `${SOFT} RG 2 w ${x} ${y + h} m ${x} ${y} l ${x + w} ${y} l S\n`;

/** The drawn half of a slide, in the box that starts at (x, y). Shapes only: the words stay the slide's own. */
function figure(kind, page) {
  const x = 560;
  const y = 120;
  const w = 320;
  const h = 260;
  if (kind === 1) {
    // Two curves that cross: arrivals falling, losses rising.
    return (
      axes(x, y, w, h) +
      `${ACCENT} RG 4 w ${x + 10} ${y + h - 20} m ${x + 110} ${y + 90} ${x + 210} ${y + 40} ${x + w - 10} ${y + 22} c S\n` +
      `${WARM} RG 4 w ${x + 10} ${y + 22} m ${x + 110} ${y + 40} ${x + 210} ${y + 90} ${x + w - 10} ${y + h - 20} c S\n` +
      circle(x + w / 2, y + 79, 8, INK)
    );
  }
  if (kind === 2) {
    // Points along a line. Where they sit depends on the page, so no two slides draw the same plot.
    let out = axes(x, y, w, h) + `${RULE} RG 2 w ${x + 14} ${y + 26} m ${x + w - 14} ${y + h - 30} l S\n`;
    for (let index = 0; index < 9; index++) {
      const along = (index + 0.5) / 9;
      const wobble = (((page * 37 + index * 53) % 41) - 20) * 1.1;
      out += circle(x + 14 + along * (w - 28), y + 26 + along * (h - 56) + wobble, 7, index % 3 === 0 ? WARM : ACCENT);
    }
    return out;
  }
  if (kind === 3) {
    // A mainland and islands of different sizes at different distances.
    const sizes = [52, 30, 18, 38, 12];
    let out = `${SOFT} rg ${x} ${y} 26 ${h} re f\n`;
    sizes.forEach((r, index) => {
      const cx = x + 80 + ((index * 67 + page * 13) % 220);
      const cy = y + 40 + ((index * 91 + page * 29) % 190);
      out += circle(cx, cy, r, index % 2 === 0 ? ACCENT : '0.45 0.70 0.62');
    });
    return out;
  }
  if (kind === 4) {
    // A table: rules and bars in place of numbers.
    let out = `${RULE} RG 1.5 w `;
    for (let row = 0; row <= 4; row++) out += `${x} ${y + row * 60} m ${x + w} ${y + row * 60} l `;
    for (let column = 0; column <= 3; column++) out += `${x + (column * w) / 3} ${y} m ${x + (column * w) / 3} ${y + 240} l `;
    out += 'S\n';
    for (let row = 0; row < 4; row++) {
      for (let column = 0; column < 3; column++) {
        const length = 30 + ((row * 31 + column * 47 + page * 11) % 55);
        out += `${row === 3 ? INK : column === 2 ? WARM : ACCENT} rg ${x + (column * w) / 3 + 14} ${y + row * 60 + 24} ${length} 12 re f\n`;
      }
    }
    return out;
  }
  // No figure: a quiet band, so a words-only slide still reads as a slide.
  return `${ACCENT} rg ${x + 120} ${y} 12 ${h} re f\n${RULE} rg ${x + 150} ${y} 12 ${h * 0.6} re f\n`;
}

function slide([title, body], index) {
  const page = index + 1;
  let out = `${PAPER} rg 0 0 ${W} ${H} re f\n`;
  // The title and the sentence come first in the page, so they are the first words read from it.
  // The title stays on one line (it runs above the figure), so it is read back as one line.
  let titleSize = 44;
  while (widthOf(title, titleSize) > 800 && titleSize > 24) titleSize -= 2;
  out += text('F2', titleSize, INK, 72, 400, title);
  let y = 400 - titleSize * 1.15 - 22;
  for (const line of wrap(body, 23, 440)) {
    out += text('F1', 23, SOFT, 72, y, line);
    y -= 32;
  }
  out += `${ACCENT} rg 72 452 56 6 re f\n`;
  out += figure(FAKE_LECTURE.slides[index][2], page);
  // The page number as dots along the bottom: one filled for every ten slides passed.
  for (let dot = 0; dot < 6; dot++) out += circle(72 + dot * 16, 60, 4, dot <= Math.floor(index / 10) ? INK : RULE);
  return out;
}

function buildPdf(slides) {
  const objects = [];
  const add = (body) => objects.push(body) && objects.length;
  const catalog = add('');
  const pages = add('');
  const regular = add('<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica /Encoding /WinAnsiEncoding >>');
  const bold = add('<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica-Bold /Encoding /WinAnsiEncoding >>');
  const kids = [];
  slides.forEach((entry, index) => {
    const stream = slide(entry, index);
    const content = add(`<< /Length ${Buffer.byteLength(stream, 'latin1')} >>\nstream\n${stream}endstream`);
    kids.push(add(`<< /Type /Page /Parent ${pages} 0 R /MediaBox [0 0 ${W} ${H}] /Resources << /Font << /F1 ${regular} 0 R /F2 ${bold} 0 R >> >> /Contents ${content} 0 R >>`));
  });
  objects[catalog - 1] = `<< /Type /Catalog /Pages ${pages} 0 R >>`;
  objects[pages - 1] = `<< /Type /Pages /Count ${kids.length} /Kids [${kids.map((kid) => `${kid} 0 R`).join(' ')}] >>`;

  let body = '%PDF-1.4\n%\xe2\xe3\xcf\xd3\n';
  const offsets = [];
  objects.forEach((object, index) => {
    offsets.push(Buffer.byteLength(body, 'latin1'));
    body += `${index + 1} 0 obj\n${object}\nendobj\n`;
  });
  const start = Buffer.byteLength(body, 'latin1');
  body += `xref\n0 ${objects.length + 1}\n0000000000 65535 f \n${offsets.map((offset) => `${String(offset).padStart(10, '0')} 00000 n \n`).join('')}`;
  body += `trailer\n<< /Size ${objects.length + 1} /Root ${catalog} 0 R /Info << /Title ${pdfString(FAKE_LECTURE.title)} >> >>\nstartxref\n${start}\n%%EOF\n`;
  return Buffer.from(body, 'latin1');
}

const folder = fileURLToPath(new URL('../fixtures/m8/', import.meta.url));
mkdirSync(folder, { recursive: true });
const pdf = buildPdf(FAKE_LECTURE.slides);
writeFileSync(`${folder}lecture-14-island-biogeography.pdf`, pdf);
console.log(`fixtures/m8/lecture-14-island-biogeography.pdf: ${FAKE_LECTURE.slides.length} slides, ${(pdf.length / 1024).toFixed(0)} KB`);
