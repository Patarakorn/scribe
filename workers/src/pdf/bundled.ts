// PDFium for the bundled entry points (the Lambda, the local worker, the seed's renderer):
// the WebAssembly travels inside the bundle through esbuild's binary loader (template.yaml,
// scripts/bundle-worker.mjs), so nothing is read from disk at run time. The bundle has to be
// CommonJS: see pdfium-require.cjs.
// Tests do not import this file: they start PDFium from node_modules (__tests__/helpers/pdf.ts).
import wasm from '@hyzyla/pdfium/pdfium.wasm';

import { createPdfReader, type PdfReader } from './pages';
import pdfium from './pdfium-require.cjs';

export const bundledPdfReader: PdfReader = createPdfReader(() => pdfium.PDFiumLibrary.init({ wasmBinary: wasm }));
