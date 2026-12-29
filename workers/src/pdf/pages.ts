// Opens a PDF and turns its pages into pictures (PRD 7.4: page images are rendered in the
// ingest worker). PDFium does the drawing, compiled to WebAssembly, so the same code runs in
// the Lambda, in the local worker and in the tests, with no native binary to build.
//
// Which build of PDFium's wrapper is loaded is the caller's business: the bundled entry points
// carry it inside the bundle (bundled.ts), and the tests read it from node_modules.
import type { PDFiumLibrary } from '@hyzyla/pdfium';
import jpeg from 'jpeg-js';

export type Picture = { bytes: Uint8Array; width: number; height: number };

/** One open PDF. Pages are numbered from 1, as a person counts them. */
export type PdfDoc = {
  pageCount: number;
  /** The page's size in points (1/72 inch). */
  size(page: number): { width: number; height: number };
  /** The words on the page, as the file holds them. Empty for a scanned page. */
  text(page: number): string;
  /** The page as a JPEG whose longer side is `longEdge` pixels. */
  render(page: number, longEdge: number): Promise<Picture>;
  close(): void;
};

export type PdfReader = { open(bytes: Uint8Array): Promise<PdfDoc> };

const JPEG_QUALITY = 82;

/** What this file needs of PDFium's wrapper. */
export type PdfLibrary = Pick<PDFiumLibrary, 'loadDocument'>;

/**
 * `start` starts PDFium. It is asked once, when the first PDF is opened, and the library is
 * kept for the life of the container. A failed start is not kept.
 */
export function createPdfReader(start: () => Promise<PdfLibrary>): PdfReader {
  let library: Promise<PdfLibrary> | undefined;
  const load = () => {
    library ??= Promise.resolve()
      .then(start)
      .catch((error) => {
        library = undefined;
        throw error;
      });
    return library;
  };

  return {
    async open(bytes) {
      const document = await (await load()).loadDocument(bytes);
      const pageCount = document.getPageCount();
      // A page is opened for one question and closed again, so a long deck never holds them all.
      const withPage = <T>(page: number, read: (opened: ReturnType<typeof document.getPage>) => T): T => {
        if (!Number.isInteger(page) || page < 1 || page > pageCount) throw new RangeError(`page ${page} of ${pageCount}`);
        const opened = document.getPage(page - 1);
        try {
          return read(opened);
        } finally {
          opened.close();
        }
      };
      return {
        pageCount,
        size: (page) =>
          withPage(page, (opened) => {
            const { originalWidth, originalHeight } = opened.getOriginalSize();
            return { width: originalWidth, height: originalHeight };
          }),
        text: (page) => withPage(page, (opened) => opened.getText()),
        async render(page, longEdge) {
          if (!Number.isInteger(page) || page < 1 || page > pageCount) throw new RangeError(`page ${page} of ${pageCount}`);
          const opened = document.getPage(page - 1);
          try {
            const { originalWidth, originalHeight } = opened.getOriginalSize();
            const scale = longEdge / Math.max(originalWidth, originalHeight, 1);
            const drawn = await opened.render({ scale, render: 'bitmap', colorSpace: 'RGBA' });
            const encoded = jpeg.encode({ data: drawn.data, width: drawn.width, height: drawn.height }, JPEG_QUALITY);
            return { bytes: new Uint8Array(encoded.data.buffer, encoded.data.byteOffset, encoded.data.byteLength), width: drawn.width, height: drawn.height };
          } finally {
            opened.close();
          }
        },
        close: () => document.destroy(),
      };
    },
  };
}
