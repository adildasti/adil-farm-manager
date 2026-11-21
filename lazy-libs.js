/* Villicus - on-demand loader for the heavy export libraries (about 1.4 MB combined).
 *
 * Excel (SheetJS), PDF (jsPDF) and screenshot (html2canvas) used to load on every launch even though
 * most sessions never export anything. They now load the first time an export button is used.
 * The service worker still pre-caches them, so this works offline and loads in a few milliseconds.
 *
 * Must be loaded AFTER app.js and khata.js: it wraps their global export functions.
 */
(function () {
  'use strict';

  var LIBS = {
    xlsx:   { src: 'vendor/exports/xlsx.full.min.js',  ready: function () { return typeof window.XLSX !== 'undefined'; } },
    pdf:    { src: 'vendor/exports/jspdf.umd.min.js',  ready: function () { return !!window.jspdf; } },
    canvas: { src: 'vendor/exports/html2canvas.min.js', ready: function () { return typeof window.html2canvas !== 'undefined'; } }
  };
  var pending = {};

  function load(name) {
    var lib = LIBS[name];
    if (!lib) return Promise.reject(new Error('Unknown library: ' + name));
    if (lib.ready()) return Promise.resolve();
    if (pending[name]) return pending[name];
    pending[name] = new Promise(function (resolve, reject) {
      var s = document.createElement('script');
      s.src = lib.src;
      s.async = true;
      s.onload = function () { lib.ready() ? resolve() : reject(new Error(name + ' library loaded but is unavailable')); };
      s.onerror = function () { reject(new Error('Could not load the ' + name + ' library')); };
      document.head.appendChild(s);
    }).catch(function (err) {
      delete pending[name];           // allow a retry after a failure
      throw err;
    });
    return pending[name];
  }

  // afmLoadLib('xlsx' | 'pdf' | 'canvas' | [..names]) -> Promise
  window.afmLoadLib = function (names) {
    return Promise.all([].concat(names).map(load));
  };

  // Existing export entry points -> libraries they need.
  var WRAP = {
    exportLedgerExcel:         'xlsx',
    exportLedgerPDF:           'pdf',
    exportLedgerJPEG:          'canvas',
    exportSettlementExcel:     'xlsx',
    exportSettlementPDF:       'pdf',
    exportSettlementJPEG:      'canvas',
    exportHarvestRegisterPDF:  'pdf',
    exportHarvestRegisterJPEG: 'canvas'
  };

  Object.keys(WRAP).forEach(function (fn) {
    var original = window[fn];
    if (typeof original !== 'function') return;
    window[fn] = function () {
      var self = this, args = arguments;
      // If the library cannot load (e.g. offline and never cached) the original function still runs:
      // it has its own "library not loaded" warning or print fallback.
      var run = function () { return original.apply(self, args); };
      return load(WRAP[fn]).then(run, run);
    };
  });
})();
