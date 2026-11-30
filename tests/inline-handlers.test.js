// Inline onclick/onchange handlers build JavaScript out of data. A value placed inside quotes there must go through jsq():
// esc() alone is not enough because the browser decodes &#39; back to ' before the script runs.
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');
const { load } = require('./helpers');

const root = path.join(__dirname, '..');
const ctx = load('app.js', ['esc', 'jsq']);
const decode = s => s.replace(/&quot;/g, '"').replace(/&#39;/g, "'").replace(/&lt;/g, '<').replace(/&gt;/g, '>').replace(/&amp;/g, '&');

test('jsq() hands any value to a handler unchanged, whatever quotes or code it contains', () => {
  const hostile = ['plain-id', "it's", 'say "hi"', "x');alert(1);//", '"); alert(1); ("', 'back\\slash', '</script><img src=x onerror=alert(1)>', 'line1\nline2', 'sep\u2028\u2029end', '&amp; &#39; &quot;', '', null, undefined, 42];
  for (const value of hostile) {
    const html = `<button onclick="go(${ctx.jsq(value)})">`;
    const attr = decode(html.match(/onclick="(.*)">/s)[1]);
    let got = 'never called'; const calls = [];
    vm.runInNewContext(attr, { go: v => { got = v; calls.push(v); }, alert: () => calls.push('INJECTED') });
    assert.deepEqual(calls.length, 1, 'handler must make exactly one call: ' + JSON.stringify(value));
    assert.equal(got, value === null || value === undefined ? '' : String(value));
  }
});

test('the HTML around a jsq() value stays well formed (no raw quote can end the attribute early)', () => {
  const out = ctx.jsq(`a"b'c<d>&e`);
  assert.ok(!/["'<>]/.test(out.slice(6, -6)), out);   // between the opening and closing &quot; there is no raw quote, bracket or ampersand
});

// ---- source scan: no handler may put a raw or esc()'d value inside quotes
function skipInterp(t, i) { let d = 0; for (; i < t.length; i++) { const c = t[i]; if (c === '{') d++; else if (c === '}') { d--; if (d === 0) return i + 1; } else if (c === '`') { let j = i + 1; while (j < t.length && t[j] !== '`') { if (t[j] === '\\') j++; j++; } i = j; } } return i; }
function offenders(file) {
  const t = fs.readFileSync(path.join(root, file), 'utf8'), bad = [];
  const re = /\bon[a-z]+\s*=\s*"/g; let m;
  while ((m = re.exec(t))) {
    let i = m.index + m[0].length; const start = i;
    while (i < t.length) {
      if (t.startsWith('${', i)) {
        const e = skipInterp(t, i + 1), expr = t.slice(i + 2, e - 1);
        if (i - 1 >= start && t[i - 1] === "'" && t[e] === "'") bad.push(`${file}:${t.slice(0, i).split('\n').length} '\${${expr.slice(0, 40)}}' sits inside quotes, use \${jsq(...)}`);
        i = e; continue;
      }
      if (t[i] === '"') break; i++;
    }
  }
  return bad;
}
const sources = fs.readdirSync(root).filter(f => /\.(js|html)$/.test(f) && !/^(sw|build)/.test(f));
test('no inline handler wraps an interpolated value in quotes (every one uses jsq)', () => {
  const bad = sources.flatMap(offenders);
  assert.deepEqual(bad, [], '\n' + bad.join('\n'));
});
