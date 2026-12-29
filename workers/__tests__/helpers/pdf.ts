// The real page renderer for tests: PDFium started from node_modules, once for the whole run.
import { PDFiumLibrary } from '@hyzyla/pdfium';

import { createPdfReader } from '../../src/pdf/pages';

export const testPdfReader = createPdfReader(() => PDFiumLibrary.init());
