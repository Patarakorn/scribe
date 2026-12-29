// Typed as the ES-module build is, so the two builds of the package share one set of types.
declare const pdfium: typeof import('@hyzyla/pdfium', { with: { 'resolution-mode': 'import' } });
export = pdfium;
