// Writes fixtures/m14/table-of-answers-slides.pdf: the five slides of the lecture the stand-in
// model "hears" in every recording. M14's acceptance script attaches it to a recording and
// checks which slide Scribe says was up when.
//
//   node scripts/make-m14-fixtures.mjs
//
// The PDF is written by hand, as M8's is, so the bytes are the same on every machine. The words
// come from packages/shared/src/fake-deck.ts (FAKE_TABLE_SLIDES), which the tests read too.
import { mkdirSync, writeFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';

import { FAKE_TABLE_SLIDES } from '../packages/shared/src/fake-deck.ts';

const W = 960;
const H = 540;
const INK = '0.11 0.12 0.16';
const SOFT = '0.36 0.38 0.44';
const ACCENT = '0.36 0.42 0.86';
const PAPER = '0.97 0.96 0.94';
const RULE = '0.80 0.80 0.78';

function pdfString(text) {
  let out = '(';
  for (const char of text) {
    const code = char.codePointAt(0);
    if (code < 32 || code > 126) throw new Error(`"${char}" is not plain ASCII: keep the fixture's words plain`);
    out += char === '(' || char === ')' || char === '\\' ? `\\${char}` : char;
  }
  return `${out})`;
}
const text = (font, size, color, x, y, value) => `BT /${font} ${size} Tf ${color} rg ${x} ${y} Td ${pdfString(value)} Tj ET\n`;

function slide([title, body], index) {
  let out = `${PAPER} rg 0 0 ${W} ${H} re f\n`;
  // The title first, on one line, so it is the first line read from the page.
  out += text('F2', 40, INK, 72, 400, title);
  out += text('F1', 23, SOFT, 72, 340, body);
  out += `${ACCENT} rg 72 452 56 6 re f\n`;
  // A table with one more row filled on every slide: shapes only, the words stay the slide's own.
  const x = 560;
  const y = 120;
  out += `${RULE} RG 1.5 w `;
  for (let row = 0; row <= 5; row++) out += `${x} ${y + row * 48} m ${x + 320} ${y + row * 48} l `;
  for (let column = 0; column <= 4; column++) out += `${x + column * 80} ${y} m ${x + column * 80} ${y + 240} l `;
  out += 'S\n';
  for (let row = 0; row <= index; row++) for (let column = 0; column < 4; column++) out += `${row === index ? ACCENT : INK} rg ${x + column * 80 + 14} ${y + 240 - (row + 1) * 48 + 18} ${30 + ((row * 31 + column * 17) % 30)} 12 re f\n`;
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
  body += `trailer\n<< /Size ${objects.length + 1} /Root ${catalog} 0 R /Info << /Title ${pdfString('A table of answers')} >> >>\nstartxref\n${start}\n%%EOF\n`;
  return Buffer.from(body, 'latin1');
}

const folder = fileURLToPath(new URL('../fixtures/m14/', import.meta.url));
mkdirSync(folder, { recursive: true });
const pdf = buildPdf(FAKE_TABLE_SLIDES);
writeFileSync(`${folder}table-of-answers-slides.pdf`, pdf);
console.log(`fixtures/m14/table-of-answers-slides.pdf: ${FAKE_TABLE_SLIDES.length} slides, ${(pdf.length / 1024).toFixed(1)} KB`);
