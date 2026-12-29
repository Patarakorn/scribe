// The page pictures of the fixture lecture, drawn by the worker's own PDF reader (PDFium), for the
// seeds: a seeded deck then shows the same pictures a captured one would. Drawing sixty slides
// takes about two seconds, so the pictures are kept under workers/.local and drawn once per fixture.
import { createHash } from 'node:crypto';
import { existsSync, mkdirSync, readFileSync, renameSync, rmSync, writeFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';

import { DECK_PAGE_EDGE as PAGE_EDGE, DECK_THUMB_EDGE as THUMB_EDGE } from '../supabase/functions/_shared/shared/deck.ts';
import { bundleWorker } from './bundle-worker.mjs';

const root = fileURLToPath(new URL('..', import.meta.url));
export const DECK_FIXTURE = 'fixtures/m8/lecture-14-island-biogeography.pdf';
const pad = (n) => String(n).padStart(3, '0');

/** Every page of the fixture: `{ n, width, height, image, thumb }`, the two pictures as JPEG bytes. */
export async function deckPages() {
  const pdf = readFileSync(`${root}${DECK_FIXTURE}`);
  const key = createHash('sha256').update(pdf).update(`${PAGE_EDGE}:${THUMB_EDGE}`).digest('hex').slice(0, 16);
  const folder = `${root}workers/.local/deck-pages/${key}`;
  if (!existsSync(`${folder}/pages.json`)) {
    // Drawn beside the folder and moved into place whole, so two seeds running at once never read half of it.
    const draft = `${folder}.${process.pid}`;
    mkdirSync(draft, { recursive: true });
    const { bundledPdfReader } = await bundleWorker('pdf/bundled.ts');
    const doc = await bundledPdfReader.open(new Uint8Array(pdf));
    const pages = [];
    try {
      for (let n = 1; n <= doc.pageCount; n++) {
        const image = await doc.render(n, PAGE_EDGE);
        const thumb = await doc.render(n, THUMB_EDGE);
        writeFileSync(`${draft}/page-${pad(n)}.jpg`, image.bytes);
        writeFileSync(`${draft}/page-${pad(n)}-s.jpg`, thumb.bytes);
        pages.push({ n, width: image.width, height: image.height });
      }
    } finally {
      doc.close();
    }
    writeFileSync(`${draft}/pages.json`, JSON.stringify(pages));
    try {
      renameSync(draft, folder);
    } catch {
      rmSync(draft, { recursive: true, force: true }); // another seed got there first
    }
  }
  return JSON.parse(readFileSync(`${folder}/pages.json`, 'utf8')).map((page) => ({
    ...page,
    image: readFileSync(`${folder}/page-${pad(page.n)}.jpg`),
    thumb: readFileSync(`${folder}/page-${pad(page.n)}-s.jpg`),
  }));
}
