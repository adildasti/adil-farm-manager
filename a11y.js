/* Villicus - accessible names for icon-only buttons.
 *
 * Most of the UI is generated from JavaScript templates, so instead of hand-editing every button this
 * file watches the page and gives any button that has NO readable text (just an icon such as "x", a plus
 * sign, an arrow or an emoji) an aria-label. Screen readers (TalkBack) then announce "Delete" instead of
 * "button". Buttons that already have text, a title, or an aria-label are never touched.
 *
 * To control a specific button's name, add aria-label="..." to it yourself - that always wins.
 */
(function () {
  'use strict';

  // Glyph -> spoken label. Checked against the button's trimmed text.
  var GLYPHS = [
    [/^[\u00D7\u2715\u2716\u2717\u2718xX]$/, 'Close'],
    [/^[\uFF0B+]$/, 'Add'],
    [/^[\u2190\u2039\u2B05<]\uFE0F?$/, 'Back'],
    [/^[\u2192\u203A\u27A1>]\uFE0F?$/, 'Next'],
    [/^(\uD83D\uDDD1\uFE0F?)$/, 'Delete'],
    [/^(\u270F\uFE0F?|\u270E|\uD83D\uDCDD)$/, 'Edit'],
    [/^[\u22EE\u22EF\u2026]$|^\u2630$/, 'More options'],
    [/^\uD83D\uDCF7$/, 'Take photo'],
    [/^\uD83D\uDD0D$/, 'Search'],
    [/^\u2699\uFE0F?$/, 'Settings'],
    [/^[\u2713\u2714]\uFE0F?$/, 'Done'],
    [/^(\uD83D\uDD04|\u21BB|\uD83D\uDD03)$/, 'Refresh'],
    [/^\uD83D\uDCE4$/, 'Share'],
    [/^\uD83D\uDCCB$/, 'Copy'],
    [/^[\u25B2\u25BC\u25B6\u25C0]\uFE0F?$/, 'Toggle']
  ];

  var SKIP_FN = /^(document|window|event|this|console|setTimeout|toast|if|return)$/;

  function words(name) {
    var s = name.replace(/([a-z0-9])([A-Z])/g, '$1 $2').replace(/[_\-]+/g, ' ').trim().toLowerCase();
    return s ? s.charAt(0).toUpperCase() + s.slice(1) : '';
  }

  // First meaningful function name in an inline handler, e.g. onclick="deleteSettlement('x')" -> "Delete settlement"
  function fromHandler(el) {
    var code = el.getAttribute('onclick') || '';
    var re = /([A-Za-z_$][\w$]*(?:\.[A-Za-z_$][\w$]*)*)\s*\(/g, m;
    while ((m = re.exec(code))) {
      var parts = m[1].split('.');
      var last = parts[parts.length - 1];
      if (SKIP_FN.test(parts[0]) && parts.length > 1) continue;
      if (SKIP_FN.test(last)) continue;
      if (/^(getElementById|querySelector|preventDefault|stopPropagation|add|remove|toggle)$/.test(last)) continue;
      var label = words(last);
      if (label) return label;
    }
    return '';
  }

  function visibleText(el) {
    return (el.textContent || '').replace(/\s+/g, ' ').trim();
  }

  function needsLabel(el) {
    if (el.hasAttribute('aria-label') || el.hasAttribute('aria-labelledby') || el.hasAttribute('title')) return false;
    if (el.querySelector('img[alt]:not([alt=""]), svg title')) return false;
    var raw = visibleText(el);
    var alnum = raw.replace(/[^A-Za-z0-9\u0600-\u06FF]/g, '');
    // no letters/digits at all, or a lone "x" used as a close icon
    return alnum === '' || /^[xX]$/.test(raw);
  }

  function labelFor(el) {
    var raw = visibleText(el);
    var base = '';
    for (var i = 0; i < GLYPHS.length; i++) {
      if (GLYPHS[i][0].test(raw)) { base = GLYPHS[i][1]; break; }
    }
    var fromFn = fromHandler(el);
    var hint = (el.className && typeof el.className === 'string' ? el.className : '') + ' ' + fromFn.toLowerCase();
    // "x" next to a delete/remove handler means remove, not close
    if (base === 'Close' && /remove|delete|\bdel\b/.test(hint)) return fromFn || 'Remove';
    if (base === 'Close' && /attachment-remove/.test(hint)) return 'Remove attachment';
    if (fromFn && (!base || base === 'Add' || base === 'Delete' || base === 'Edit')) {
      // handler name is more specific ("Delete settlement" beats "Delete")
      if (base && fromFn.toLowerCase().indexOf(base.toLowerCase()) !== 0) return base;
      return fromFn;
    }
    return base || fromFn;
  }

  function enhanceElement(el) {
    if (!needsLabel(el)) return;
    var label = labelFor(el);
    if (label) el.setAttribute('aria-label', label);
  }

  function enhance(root) {
    if (!root || root.nodeType !== 1) return;
    if (root.matches && root.matches('button, [role="button"]')) enhanceElement(root);
    var list = root.querySelectorAll ? root.querySelectorAll('button, [role="button"]') : [];
    for (var i = 0; i < list.length; i++) enhanceElement(list[i]);
  }

  // Count of buttons that still have no accessible name (used by tests).
  window.afmUnlabelledButtons = function () {
    var out = [], list = document.querySelectorAll('button, [role="button"]');
    for (var i = 0; i < list.length; i++) if (needsLabel(list[i])) out.push(list[i]);
    return out.length;
  };

  var queue = [], scheduled = false;
  function flush() {
    scheduled = false;
    var nodes = queue; queue = [];
    for (var i = 0; i < nodes.length; i++) enhance(nodes[i]);
  }

  function start() {
    enhance(document.body);
    if (typeof MutationObserver === 'undefined') return;
    new MutationObserver(function (mutations) {
      for (var i = 0; i < mutations.length; i++) {
        var added = mutations[i].addedNodes;
        for (var j = 0; j < added.length; j++) if (added[j].nodeType === 1) queue.push(added[j]);
      }
      if (queue.length && !scheduled) {
        scheduled = true;
        (window.requestAnimationFrame || setTimeout)(flush, 16);
      }
    }).observe(document.body, { childList: true, subtree: true });
  }

  if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', start);
  else start();
})();
