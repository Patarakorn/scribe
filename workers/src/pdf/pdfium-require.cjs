// The Lambda bundle is CommonJS, and esbuild picks a package's build by how it is asked for:
// `import` would bundle the ES-module build, which needs `import.meta.url` and has none in a
// CommonJS bundle. Asking with `require` bundles the CommonJS build.
module.exports = require('@hyzyla/pdfium');
