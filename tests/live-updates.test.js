const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');
const { generateKeyPairSync, sign, webcrypto } = require('node:crypto');

const source = fs.readFileSync(path.join(__dirname, '..', 'live-updates.js'), 'utf8');
const keyPair = generateKeyPairSync('rsa', { modulusLength: 2048 });
const publicKeyPem = keyPair.publicKey.export({ type: 'spki', format: 'pem' });

function signManifest(manifest) {
  const payload = JSON.stringify({
    bundleId: manifest.bundleId,
    nativeVersion: manifest.nativeVersion,
    url: manifest.url,
    checksum: manifest.checksum,
    signature: manifest.signature
  });
  return Object.assign({}, manifest, {
    manifestSignature: sign('sha256', Buffer.from(payload), keyPair.privateKey).toString('base64')
  });
}

function createHarness(options = {}) {
  const calls = [];
  const root = { innerHTML: '' };
  const values = new Map();
  const defaultManifest = {
    bundleId: '12345-1',
    nativeVersion: '2.0.0',
    url: 'https://github.com/adilfaqeer313/adil-farm-manager/releases/download/villicus-web-12345-1/villicus-web-update.zip',
    checksum: 'a'.repeat(64),
    signature: 'c2lnbmF0dXJl'
  };
  const manifest = options.manifest
    ? (options.manifest.manifestSignature ? options.manifest : signManifest(options.manifest))
    : signManifest(defaultManifest);
  const liveUpdate = Object.assign({
    ready: async () => calls.push(['ready']),
    getVersionName: async () => ({ versionName: options.version || '2.0.0' }),
    getCurrentBundle: async () => ({ bundleId: options.currentBundleId || null }),
    getNextBundle: async () => ({ bundleId: options.nextBundleId || null }),
    getBundles: async () => ({ bundleIds: options.bundles || [] }),
    downloadBundle: async value => calls.push(['downloadBundle', value]),
    setNextBundle: async value => calls.push(['setNextBundle', value]),
    reload: async () => calls.push(['reload'])
  }, options.plugin || {});
  const window = {
    Capacitor: { isNativePlatform: () => options.native !== false },
    capacitorLiveUpdate: { LiveUpdate: liveUpdate },
    AFMLiveUpdateConfig: {
      signatureVerificationConfigured: options.configured !== false,
      publicKey: publicKeyPem
    },
    crypto: webcrypto,
    TextEncoder,
    atob: value => Buffer.from(value, 'base64').toString('binary'),
    navigator: { onLine: options.online !== false },
    localStorage: {
      getItem: key => values.get(key) || null,
      setItem: (key, value) => values.set(key, String(value))
    },
    fetch: async () => ({
      status: options.status || 200,
      ok: options.status !== 404 && (options.status || 200) < 400,
      json: async () => ({ body: JSON.stringify(manifest) })
    }),
    addEventListener: () => {},
    toast: message => calls.push(['toast', message]),
    confirm: () => true
  };
  vm.runInNewContext(source, {
    window,
    document: { getElementById: () => root },
    console: { warn: () => {} },
    Date,
    AbortController,
    setTimeout,
    clearTimeout,
    Promise,
    JSON,
    String,
    Error,
    RegExp
  });
  return { app: window.FARM_APP_UPDATES, calls, root, liveUpdate, window };
}

test('offline startup stays available and skips the update request', async () => {
  const harness = createHarness({ online: false });
  await harness.app.initialize();
  assert.deepEqual(harness.calls[0], ['ready']);
  assert.equal(harness.root.innerHTML.includes('You are offline'), true);
  assert.equal(harness.calls.some(call => call[0] === 'downloadBundle'), false);
});

test('update manifest cannot point outside the approved release path', async () => {
  const harness = createHarness({
    manifest: {
      bundleId: '12345-1',
      nativeVersion: '2.0.0',
      url: 'https://attacker.example/update.zip',
      checksum: 'a'.repeat(64),
      signature: 'c2lnbmF0dXJl'
    }
  });
  await harness.app.checkNow();
  assert.match(harness.root.innerHTML, /Could not check for updates/);
  assert.equal(harness.calls.some(call => call[0] === 'downloadBundle'), false);
});

test('updates for a different native version are not offered', async () => {
  const harness = createHarness({ version: '2.0.1' });
  await harness.app.checkNow();
  assert.match(harness.root.innerHTML, /requires app version 2\.0\.0/);
  assert.equal(harness.root.innerHTML.includes('Download update'), false);
});

test('a tampered release manifest fails cryptographic verification', async () => {
  const manifest = signManifest({
    bundleId: '12345-1',
    nativeVersion: '2.0.0',
    url: 'https://github.com/adilfaqeer313/adil-farm-manager/releases/download/villicus-web-12345-1/villicus-web-update.zip',
    checksum: 'a'.repeat(64),
    signature: 'c2lnbmF0dXJl'
  });
  manifest.checksum = 'b'.repeat(64);
  const harness = createHarness({ manifest });
  await harness.app.checkNow();
  assert.match(harness.root.innerHTML, /Could not check for updates/);
  assert.equal(harness.calls.some(call => call[0] === 'downloadBundle'), false);
});

test('a signed release older than the installed bundle is refused', async () => {
  const harness = createHarness({ currentBundleId: '20000-1' });
  await harness.app.checkNow();
  assert.match(harness.root.innerHTML, /Refusing to install an older release/);
  assert.equal(harness.root.innerHTML.includes('Download update'), false);
});

test('download verifies the signed bundle before queuing it for user-confirmed apply', async () => {
  const harness = createHarness();
  await harness.app.initialize();
  await harness.app.checkNow();
  assert.match(harness.root.innerHTML, /A signed web update is available/);

  await harness.app.downloadUpdate();
  const downloaded = harness.calls.find(call => call[0] === 'downloadBundle');
  assert.equal(downloaded[1].checksum, 'a'.repeat(64));
  assert.equal(downloaded[1].signature, 'c2lnbmF0dXJl');
  assert.equal(downloaded[1].artifactType, 'zip');
  assert.deepEqual(
    JSON.parse(JSON.stringify(harness.calls.find(call => call[0] === 'setNextBundle')[1])),
    { bundleId: '12345-1' }
  );
  assert.match(harness.root.innerHTML, /Restart and apply/);
});

test('unconfigured signature verification blocks network update checks', async () => {
  const harness = createHarness({ configured: false });
  let requests = 0;
  harness.window.fetch = async () => { requests++; throw new Error('must not fetch'); };
  await harness.app.checkNow();
  assert.equal(requests, 0);
  assert.match(harness.root.innerHTML, /one-time signing setup/);
});
