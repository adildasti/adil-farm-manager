(() => {
  'use strict';

  const RELEASE_API = 'https://api.github.com/repos/adilfaqeer313/adil-farm-manager/releases/tags/villicus-web-latest';
  const CHECKED_AT_KEY = 'villicus_live_update_checked_at_v1';
  const NOTIFIED_BUNDLE_KEY = 'villicus_live_update_notified_bundle_v1';
  const CHECK_INTERVAL_MS = 12 * 60 * 60 * 1000;
  const state = {
    status: 'idle',
    message: 'Check for web updates. Updates are downloaded only over the internet.',
    manifest: null,
    currentBundleId: null,
    nextBundleId: null,
    checking: false,
    ready: false,
    notifiedBundleId: ''
  };
  let checkPromise = null;

  function plugin() {
    return window.capacitorLiveUpdate?.LiveUpdate
      || window.Capacitor?.Plugins?.LiveUpdate
      || null;
  }

  function isNativeApp() {
    const capacitor = window.Capacitor;
    return !!(capacitor && typeof capacitor.isNativePlatform === 'function' && capacitor.isNativePlatform());
  }

  function escapeHtml(value) {
    return String(value).replace(/[&<>"']/g, char => ({
      '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;'
    })[char]);
  }

  function render() {
    const root = document.getElementById('afm-app-update-controls');
    if (!root) return;

    const available = state.status === 'available';
    const downloaded = state.status === 'downloaded';
    const checking = state.checking;
    root.innerHTML = `
      <div role="status" aria-live="polite" style="font-size:12px;color:var(--g4);line-height:1.5;margin-bottom:10px">${escapeHtml(state.message)}</div>
      <div style="display:flex;gap:8px;flex-wrap:wrap">
        <button class="btn-s" type="button" onclick="FARM_APP_UPDATES.checkNow()" ${checking ? 'disabled' : ''}>${checking ? 'Checking…' : 'Check for updates'}</button>
        ${available ? '<button class="btn-p" type="button" onclick="FARM_APP_UPDATES.downloadUpdate()">Download update</button>' : ''}
        ${downloaded ? '<button class="btn-p" type="button" onclick="FARM_APP_UPDATES.applyUpdate()">Restart and apply</button>' : ''}
      </div>
    `;
  }

  function readStoredTime() {
    try {
      return Number(window.localStorage.getItem(CHECKED_AT_KEY)) || 0;
    } catch (_) {
      return 0;
    }
  }

  function storeCheckedTime() {
    try {
      window.localStorage.setItem(CHECKED_AT_KEY, String(Date.now()));
    } catch (_) {
      // Storage is optional; the update check itself must still work.
    }
  }

  function validateManifest(value) {
    if (!value || typeof value !== 'object' || Array.isArray(value)) throw new Error('The update manifest is not valid.');
    if (typeof value.bundleId !== 'string' || !/^[0-9]+-[0-9]+$/.test(value.bundleId)) throw new Error('The update bundle ID is invalid.');
    if (typeof value.nativeVersion !== 'string' || !/^\d+\.\d+\.\d+$/.test(value.nativeVersion)) throw new Error('The update native version is invalid.');
    const expectedUrl = `https://github.com/adilfaqeer313/adil-farm-manager/releases/download/villicus-web-${value.bundleId}/villicus-web-update.zip`;
    if (typeof value.url !== 'string' || value.url !== expectedUrl) {
      throw new Error('The update download URL is not an approved Villicus release.');
    }
    if (typeof value.checksum !== 'string' || !/^[a-f0-9]{64}$/i.test(value.checksum)) throw new Error('The update checksum is invalid.');
    if (typeof value.signature !== 'string' || !/^[A-Za-z0-9+/]+={0,2}$/.test(value.signature)) throw new Error('The update signature is invalid.');
    if (typeof value.manifestSignature !== 'string' || !/^[A-Za-z0-9+/]+={0,2}$/.test(value.manifestSignature)) throw new Error('The update manifest signature is invalid.');
    return {
      bundleId: value.bundleId,
      nativeVersion: value.nativeVersion,
      url: value.url,
      checksum: value.checksum.toLowerCase(),
      signature: value.signature,
      manifestSignature: value.manifestSignature
    };
  }

  function manifestPayload(manifest) {
    return JSON.stringify({
      bundleId: manifest.bundleId,
      nativeVersion: manifest.nativeVersion,
      url: manifest.url,
      checksum: manifest.checksum,
      signature: manifest.signature
    });
  }

  async function verifyManifestSignature(manifest) {
    const publicKey = window.AFMLiveUpdateConfig && window.AFMLiveUpdateConfig.publicKey;
    const cryptoApi = window.crypto && window.crypto.subtle;
    if (!publicKey || !cryptoApi || !window.TextEncoder || !window.atob) {
      throw new Error('Signed manifest verification is unavailable.');
    }
    const encodedKey = publicKey.replace(/-----BEGIN PUBLIC KEY-----|-----END PUBLIC KEY-----|\s/g, '');
    const keyString = window.atob(encodedKey);
    const keyBytes = new Uint8Array(keyString.length);
    for (let i = 0; i < keyString.length; i++) keyBytes[i] = keyString.charCodeAt(i);
    const signatureString = window.atob(manifest.manifestSignature);
    const signatureBytes = new Uint8Array(signatureString.length);
    for (let i = 0; i < signatureString.length; i++) signatureBytes[i] = signatureString.charCodeAt(i);
    const key = await cryptoApi.importKey(
      'spki',
      keyBytes,
      { name: 'RSASSA-PKCS1-v1_5', hash: 'SHA-256' },
      false,
      ['verify']
    );
    const valid = await cryptoApi.verify(
      { name: 'RSASSA-PKCS1-v1_5' },
      key,
      signatureBytes,
      new window.TextEncoder().encode(manifestPayload(manifest))
    );
    if (!valid) throw new Error('The update manifest signature is invalid.');
  }

  function isOlderBundle(candidateId, referenceId) {
    if (!candidateId || !referenceId) return false;
    const candidate = candidateId.split('-').map(Number);
    const reference = referenceId.split('-').map(Number);
    if (candidate.length !== 2 || reference.length !== 2 || candidate.concat(reference).some(value => !Number.isSafeInteger(value))) return false;
    return candidate[0] < reference[0] || (candidate[0] === reference[0] && candidate[1] < reference[1]);
  }

  async function checkForUpdates(options) {
    const settings = options || {};
    if (checkPromise) return checkPromise;
    if (!isNativeApp()) {
      state.status = 'unsupported';
      state.message = 'Web updates are available in the installed Android app.';
      render();
      return null;
    }

    const liveUpdate = plugin();
    if (!liveUpdate) {
      state.status = 'unsupported';
      state.message = 'Update support is missing. Install the latest signed APK to enable in-app updates.';
      render();
      return null;
    }
    if (!window.AFMLiveUpdateConfig?.signatureVerificationConfigured) {
      state.status = 'unconfigured';
      state.message = 'Signed updates are not configured yet. Ask the app administrator to finish the one-time signing setup.';
      render();
      return null;
    }

    if (!settings.force && Date.now() - readStoredTime() < CHECK_INTERVAL_MS) {
      render();
      return null;
    }
    if (window.navigator && window.navigator.onLine === false) {
      state.status = 'offline';
      state.message = 'You are offline. Villicus remains available; connect to check for updates.';
      render();
      return null;
    }

    state.checking = true;
    state.status = 'checking';
    state.message = 'Checking for a signed update…';
    render();
    checkPromise = (async () => {
      const controller = new AbortController();
      const timeout = setTimeout(() => controller.abort(), 15000);
      try {
        const response = await window.fetch(RELEASE_API, {
          cache: 'no-store',
          headers: { Accept: 'application/vnd.github+json' },
          signal: controller.signal
        });
        if (response.status === 404) {
          storeCheckedTime();
          state.status = 'current';
          state.message = 'No web update has been published yet.';
          return null;
        }
        if (!response.ok) throw new Error(`Update server returned HTTP ${response.status}.`);
        const release = await response.json();
        if (typeof release.body !== 'string') throw new Error('The update release has no manifest.');
        const manifest = validateManifest(JSON.parse(release.body));
        await verifyManifestSignature(manifest);
        storeCheckedTime();
        const version = await liveUpdate.getVersionName();
        if (String(version.versionName) !== manifest.nativeVersion) {
          state.manifest = null;
          state.status = 'incompatible';
          state.message = `This update requires app version ${manifest.nativeVersion}. Install the matching APK first.`;
          return null;
        }

        const current = await liveUpdate.getCurrentBundle();
        const next = await liveUpdate.getNextBundle();
        state.currentBundleId = current.bundleId || null;
        state.nextBundleId = next.bundleId || null;

        if (state.currentBundleId === manifest.bundleId) {
          state.manifest = manifest;
          state.status = 'current';
          state.message = `Villicus is up to date (web bundle ${manifest.bundleId}).`;
        } else if (state.nextBundleId === manifest.bundleId) {
          state.manifest = manifest;
          state.status = 'downloaded';
          state.message = 'An update is ready. Restart Villicus to apply it.';
        } else if (isOlderBundle(manifest.bundleId, state.currentBundleId) || isOlderBundle(manifest.bundleId, state.nextBundleId)) {
          state.manifest = null;
          state.status = 'current';
          state.message = 'A newer signed update is already installed or queued. Refusing to install an older release.';
        } else {
          state.manifest = manifest;
          state.status = 'available';
          state.message = 'A signed web update is available. Your farm data stays on this device.';
          notifyAvailable(manifest.bundleId, settings.notify);
        }
        return manifest;
      } catch (error) {
        state.status = 'error';
        state.message = 'Could not check for updates. Check your connection and try again.';
        console.warn('[Villicus update check]', error);
        if (!settings.quiet && typeof window.toast === 'function') window.toast(state.message);
        return null;
      } finally {
        clearTimeout(timeout);
        state.checking = false;
        checkPromise = null;
        render();
      }
    })();
    return checkPromise;
  }

  function notifyAvailable(bundleId, enabled) {
    if (!enabled || state.notifiedBundleId === bundleId) return;
    state.notifiedBundleId = bundleId;
    try {
      if (window.localStorage.getItem(NOTIFIED_BUNDLE_KEY) === bundleId) return;
      window.localStorage.setItem(NOTIFIED_BUNDLE_KEY, bundleId);
    } catch (_) {
      // A toast is still useful if local storage is unavailable.
    }
    if (typeof window.toast === 'function') window.toast('A Villicus update is available in Settings.');
  }

  async function initialize() {
    if (!isNativeApp() || state.ready) return;
    const liveUpdate = plugin();
    if (!liveUpdate) {
      state.status = 'unsupported';
      state.message = 'Update support is missing. Install the latest signed APK to enable in-app updates.';
      render();
      return;
    }
    try {
      await liveUpdate.ready();
      state.ready = true;
    } catch (error) {
      state.status = 'error';
      state.message = 'Villicus could not initialize safe update recovery.';
      console.warn('[Villicus update recovery]', error);
      render();
      return;
    }
    render();
    void checkForUpdates({ notify: true, quiet: true });
    window.addEventListener('online', () => {
      if (state.status === 'offline' || state.status === 'error') void checkForUpdates({ force: true, notify: true, quiet: true });
    }, { once: true });
  }

  async function checkNow() {
    return checkForUpdates({ force: true, notify: false, quiet: false });
  }

  async function downloadUpdate() {
    const liveUpdate = plugin();
    if (!state.manifest || !liveUpdate || !state.ready) return;
    state.status = 'downloading';
    state.message = 'Downloading and verifying the signed update…';
    render();
    try {
      const bundles = await liveUpdate.getBundles();
      if (!bundles.bundleIds.includes(state.manifest.bundleId)) {
        await liveUpdate.downloadBundle({
          artifactType: 'zip',
          bundleId: state.manifest.bundleId,
          url: state.manifest.url,
          checksum: state.manifest.checksum,
          signature: state.manifest.signature
        });
      }
      await liveUpdate.setNextBundle({ bundleId: state.manifest.bundleId });
      state.nextBundleId = state.manifest.bundleId;
      state.status = 'downloaded';
      state.message = 'Update downloaded and verified. Restart Villicus to apply it.';
    } catch (error) {
      state.status = 'error';
      state.message = 'The update could not be downloaded or verified. Your current app is unchanged.';
      console.warn('[Villicus update download]', error);
    }
    render();
  }

  async function applyUpdate() {
    const liveUpdate = plugin();
    if (!liveUpdate || state.status !== 'downloaded') return;
    if (typeof window.confirm === 'function' && !window.confirm('Restart Villicus to apply the update? Any unsaved entry will be lost.')) return;
    try {
      await liveUpdate.reload();
    } catch (error) {
      state.status = 'error';
      state.message = 'The update is ready, but Villicus could not restart. Close and reopen the app to apply it.';
      console.warn('[Villicus update reload]', error);
      render();
    }
  }

  window.FARM_APP_UPDATES = { initialize, render, checkNow, downloadUpdate, applyUpdate };
})();
