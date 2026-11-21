// Loads REAL functions out of the app's source files into a sandbox, so tests exercise the shipped code
// (not a copy). Brace-matching extractor; each helper fails loudly if a function can't be found.
const fs = require('fs');
const path = require('path');
const vm = require('vm');

function extractFunction(src, name) {
  const re = new RegExp('(?:async\\s+)?function\\s+' + name + '\\s*\\(');
  const m = re.exec(src);
  if (!m) throw new Error('function not found: ' + name);
  let i = src.indexOf('{', m.index), depth = 0;
  for (let k = i; k < src.length; k++) {
    const c = src[k];
    if (c === '{') depth++;
    else if (c === '}') { depth--; if (depth === 0) return src.slice(m.index, k + 1); }
  }
  throw new Error('unbalanced braces in ' + name);
}
function extractStatement(src, startRegex) {
  const m = startRegex.exec(src);
  if (!m) throw new Error('statement not found: ' + startRegex);
  const end = src.indexOf(';', m.index);
  return src.slice(m.index, end + 1);
}
function load(file, fnNames, { statements = [], globals = {} } = {}) {
  const src = fs.readFileSync(path.join(__dirname, '..', file), 'utf8');
  const ctx = vm.createContext(Object.assign({ console, Math, Date, JSON, Number, String, Array, Object, Set, Uint32Array, crypto: require('crypto').webcrypto }, globals));
  const code = [
    ...statements.map(r => extractStatement(src, r)),
    ...fnNames.map(n => extractFunction(src, n)),
  ].join('\n');
  vm.runInContext(code, ctx);
  return ctx;
}
module.exports = { load, extractFunction };
