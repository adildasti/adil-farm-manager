const fs = require('fs');
const path = require('path');

const root = path.resolve(__dirname, '..');
const outDir = path.join(root, 'www');
const entries = [
  'index.html',
  'style.css',
  'app.js',
  'khata.js',
  'engine.js',
  'market-intelligence.js',
  'ai-intelligence.js',
  'crop-tracker.js',
  'plans-v2.js',
  'settings.js',
  'sw.js',
  'manifest.json',
  'geomeasure.html',
  'geomeasure-manifest.json',
  'icons',
  'vendor'
];

function copyRecursive(src, dest) {
  const stat = fs.statSync(src);
  if (stat.isDirectory()) {
    fs.mkdirSync(dest, { recursive: true });
    for (const child of fs.readdirSync(src)) {
      copyRecursive(path.join(src, child), path.join(dest, child));
    }
    return;
  }
  fs.mkdirSync(path.dirname(dest), { recursive: true });
  fs.copyFileSync(src, dest);
}

fs.rmSync(outDir, { recursive: true, force: true });
fs.mkdirSync(outDir, { recursive: true });

for (const entry of entries) {
  const src = path.join(root, entry);
  if (fs.existsSync(src)) copyRecursive(src, path.join(outDir, entry));
}

console.log(`Built Capacitor web assets in ${outDir}`);
