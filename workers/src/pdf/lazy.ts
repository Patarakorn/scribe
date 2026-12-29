// The PDF reader the deployed function and the local worker hand to the pipeline. PDFium is
// 4 MB of WebAssembly, so it is loaded when the first PDF is opened and not when a container
// starts; a save that is not a PDF never pays for it.
import type { PdfReader } from './pages';

export const pdfReader: PdfReader = {
  open: async (bytes) => (await import('./bundled')).bundledPdfReader.open(bytes),
};
