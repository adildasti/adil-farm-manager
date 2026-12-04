// Villicus account and optimistic, per-user farm snapshot sync.
// Auth tokens live only in this device's localStorage and are never put in backups.
const AFM_CLOUD = (() => {
  // ===== YOUR SUPABASE PROJECT (edit these two lines) =====
  // Both values are public by design (row-level security protects the data).
  // NEVER put the "secret" or "service_role" key here.
  const SUPABASE_URL = 'https://clvmxfruweftxtjsqdta.supabase.co';
  const SUPABASE_KEY = 'sb_publishable_x5GDyCUVkaVPK-h6-Hn6kg_iWlZVcbc';
  // =========================================================
  const SESSION_KEY = 'agrivanta_cloud_session_v1';
  let session = readSession();
  let syncTimer = null;
  let syncing = false;
  let resyncRequested = false; // an auto-sync was asked for while another sync was in flight
  let applyingRemote = false;
  let conflictText = '';

  function readSession() {
    try { return JSON.parse(localStorage.getItem(SESSION_KEY) || 'null'); } catch(_) { return null; }
  }
  function writeSession(value) {
    session = value || null;
    try { if(session) localStorage.setItem(SESSION_KEY, JSON.stringify(session)); else localStorage.removeItem(SESSION_KEY); } catch(_) { /* non-critical: ignored */ }
  }
  function config() {
    const s = typeof FARM_SETTINGS !== 'undefined' ? FARM_SETTINGS.get() : {};
    const builtIn = !SUPABASE_URL.includes('YOUR-PROJECT-ID') && !SUPABASE_KEY.includes('YOUR_KEY_HERE');
    return builtIn
      ? {url:SUPABASE_URL.replace(/\/$/, ''), key:SUPABASE_KEY}
      : {url:String(s.supabaseUrl || '').replace(/\/$/, ''), key:String(s.supabaseAnonKey || '')};
  }
  function activeUser() { return session?.user || null; }
  function esc(value) { return String(value || '').replace(/[&<>"']/g, c => ({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[c])); }
  function setStatus(message, isError = false) {
    const el = document.getElementById('afm-cloud-status');
    if(el) { el.textContent = message; el.style.color = isError ? 'var(--rd)' : 'var(--g4)'; }
  }
  function renderControls() {
    const cfg = config();
    const status = document.getElementById('afm-cloud-status');
    const conflict = document.getElementById('afm-cloud-conflict');
    if(status) {
      status.textContent = !cfg.url || !cfg.key
        ? 'Cloud sync is not set up yet. The app developer must add the Supabase URL and key in cloud-sync.js.'
        : activeUser() ? `Signed in as ${activeUser().email || 'account'}. Sync is protected by row-level security.`
        : 'Sign in or create an account to sync your farm across devices.';
    }
    if(conflict) conflict.innerHTML = conflictText ? `<div style="background:var(--al);border-radius:8px;padding:9px;font-size:12px;color:#856404">${esc(conflictText)}<div style="display:flex;gap:8px;margin-top:8px"><button class="btn-p" onclick="AFM_CLOUD.syncNow('download')">Use Cloud Copy</button><button class="btn-s" onclick="AFM_CLOUD.syncNow('upload')">Replace Cloud Copy</button></div></div>` : '';
  }
  function requireConfig() {
    const cfg = config();
    if(!cfg.url || !cfg.key) throw new Error('Cloud sync is not configured in this app build.');
    return cfg;
  }
  async function api(path, options = {}, useAuth = true, retry = true) {
    const cfg = requireConfig();
    const headers = Object.assign({'Content-Type':'application/json','apikey':cfg.key}, options.headers || {});
    if(useAuth && session?.access_token) headers.Authorization = `Bearer ${session.access_token}`;
    const response = await fetch(cfg.url + path, Object.assign({}, options, {headers}));
    if(response.status === 401 && useAuth && retry && session?.refresh_token) {
      await refreshSession();
      return api(path, options, useAuth, false);
    }
    const raw = await response.text();
    let body = null;
    try { body = raw ? JSON.parse(raw) : null; } catch(_) { body = raw; }
    if(!response.ok) throw new Error(body?.msg || body?.message || body?.error_description || body?.error || `Cloud request failed (${response.status})`);
    return body;
  }
  async function refreshSession() {
    const result = await api('/auth/v1/token?grant_type=refresh_token', {method:'POST',body:JSON.stringify({refresh_token:session.refresh_token})}, false, false);
    writeSession(result);
    return result;
  }
  function emailAndPassword() {
    const email = document.getElementById('st-cloud-email')?.value?.trim() || '';
    const password = document.getElementById('st-cloud-password')?.value || '';
    if(!email || !password) throw new Error('Enter your email and password.');
    return {email,password};
  }
  async function signIn() {
    try {
      const result = await api('/auth/v1/token?grant_type=password', {method:'POST',body:JSON.stringify(emailAndPassword())}, false, false);
      writeSession(result); conflictText = ''; renderControls(); setStatus(`Signed in as ${result.user?.email || 'account'}. Choose Sync Now to link this device. `);
    } catch(e) { setStatus(e.message, true); }
  }
  async function signUp() {
    try {
      const result = await api('/auth/v1/signup', {method:'POST',body:JSON.stringify(emailAndPassword())}, false, false);
      if(result.access_token) { writeSession(result); setStatus(`Account created and signed in as ${result.user?.email || 'account'}. Choose Sync Now to link this device.`); }
      else setStatus('Account created. Confirm your email, then sign in here.');
      renderControls();
    } catch(e) { setStatus(e.message, true); }
  }
  async function signOut() {
    try { if(session?.access_token) await api('/auth/v1/logout', {method:'POST'}, true); } catch(_) { /* non-critical: ignored */ }
    writeSession(null); conflictText = ''; renderControls();
    if(typeof toast === 'function') toast('Signed out of cloud account');
  }
  // Photos are stored as references to local storage keys (attachment.storeKey), which mean nothing on
  // another device. Inline them into the uploaded copy so photos actually reach the cloud snapshot.
  async function farmForUpload(farm) {
    const hasExternalPhotos = (farm?.activities || []).some(a => (a?.attachments || []).some(x => x && x.storeKey && !x.dataUrl));
    if(hasExternalPhotos && typeof afmStateWithInlineAttachments === 'function') return afmStateWithInlineAttachments(farm);
    return farm;
  }
  function snapshotEnvelope(farm = S) {
    const s = typeof FARM_SETTINGS !== 'undefined' ? FARM_SETTINGS.get() : {};
    let cropTracker = null;
    try {
      cropTracker = typeof CROP_TRACKER !== 'undefined' && CROP_TRACKER.getStateSnapshot
        ? CROP_TRACKER.getStateSnapshot()
        : JSON.parse(localStorage.getItem('afm_crop_tracker_v1') || 'null');
    } catch(_) { typeof afmLogHandled === 'function' && afmLogHandled('cloud-sync:snapshotEnvelope', _); }
    return {
      schema:'fasorix-farm-v1',
      farm:JSON.parse(JSON.stringify(farm)),
      cropTracker,
      settings:syncableSettings(s)
    };
  }
  function syncableSettings(s) {
    return {farmName:s.farmName,farmSubtitle:s.farmSubtitle,ownerName:s.ownerName,locationName:s.locationName,latitude:s.latitude,longitude:s.longitude,currency:s.currency,yieldUnit:s.yieldUnit,season:s.season,agronomyRegion:s.agronomyRegion,knowledgeRegionId:s.knowledgeRegionId,marketCountry:s.marketCountry,marketRegion:s.marketRegion};
  }
  function unpackSnapshot(value) {
    return ['fasorix-farm-v1','agrivanta-farm-v1'].includes(value?.schema) ? {farm:value.farm,settings:value.settings || {},cropTracker:value.cropTracker || null} : {farm:value,settings:{},cropTracker:null};
  }
  async function getRemote() {
    const rows = await api('/rest/v1/farm_snapshots?select=revision,state,updated_at&limit=1', {method:'GET'});
    return Array.isArray(rows) && rows.length ? rows[0] : null;
  }
  function hasFarmData() {
    return ['fields','activities','cycles','khataEntries','loans','receivables'].some(k => Array.isArray(S[k]) && S[k].length > 0)
      || (typeof CROP_TRACKER !== 'undefined' && (CROP_TRACKER.getAllTrackers?.() || []).length > 0);
  }
  async function keepLocalCopy() {
    const settings=typeof FARM_SETTINGS!=='undefined'?FARM_SETTINGS.get():{};
    const copy = {at:new Date().toISOString(),state:JSON.parse(JSON.stringify(S)),settings:syncableSettings(settings),cropTracker:typeof CROP_TRACKER !== 'undefined' ? CROP_TRACKER.getStateSnapshot?.() || null : null};
    try { if(typeof afmDbSet === 'function') await afmDbSet('pre-cloud-download-' + Date.now(), copy); return; } catch(_) { typeof afmLogHandled === 'function' && afmLogHandled('cloud-sync:keepLocalCopy', _); }
    try { localStorage.setItem('agrivanta_pre_cloud_download_v1', JSON.stringify(copy)); } catch(_) { typeof afmLogHandled === 'function' && afmLogHandled('cloud-sync:keepLocalCopy', _); }
  }
  async function useRemote(remote) {
    if(!remote?.state) throw new Error('The cloud copy is empty.');
    const unpacked = unpackSnapshot(remote.state);
    if(!unpacked.farm || typeof unpacked.farm !== 'object') throw new Error('The cloud farm snapshot is invalid.');
    await keepLocalCopy();
    applyingRemote = true;
    try {
      S = typeof afmPrepareFarmState === 'function' ? afmPrepareFarmState(unpacked.farm) : unpacked.farm;
      if(unpacked.settings && typeof FARM_SETTINGS !== 'undefined') FARM_SETTINGS.setAll(unpacked.settings);
      if(typeof runAfmMigrations === 'function') await runAfmMigrations();
      if(typeof CROP_TRACKER !== 'undefined' && CROP_TRACKER.replaceStateSnapshot) CROP_TRACKER.replaceStateSnapshot(unpacked.cropTracker);
      save();
      if(typeof _afmFlushPendingSave === 'function') await _afmFlushPendingSave();
    } finally { applyingRemote = false; }
    FARM_SETTINGS.setAll({cloudUserId:session.user.id,cloudLastRevision:Number(remote.revision)});
    conflictText = '';
    renderControls();
    if(typeof renderDash === 'function') renderDash();
    if(typeof toast === 'function') toast('Cloud farm copied to this device');
  }
  async function upload(local, expectedRevision) {
    const farm = await farmForUpload(local);
    const result = await api('/rest/v1/rpc/save_farm_snapshot', {method:'POST',body:JSON.stringify({p_state:snapshotEnvelope(farm),p_expected_revision:expectedRevision})});
    const row = Array.isArray(result) ? result[0] : result;
    if(row?.status === 'conflict') {
      conflictText = `The cloud copy changed since this device last synced (cloud revision ${row.revision}). Choose which copy to keep.`;
      renderControls();
      return false;
    }
    if(row?.status !== 'saved' || !Number(row.revision)) throw new Error('The cloud service did not confirm the farm save. Apply the SQL migration and try again.');
    FARM_SETTINGS.setAll({cloudUserId:session.user.id,cloudLastRevision:Number(row.revision)});
    conflictText = '';
    renderControls();
    return true;
  }
  async function syncNow(mode) {
    if(syncing) { if(!mode) resyncRequested = true; return; } // don't lose an edit made mid-sync
    syncing = true; setStatus('Checking cloud account and farm revision…');
    try {
      if(!session?.access_token) throw new Error('Sign in to your cloud account first.');
      if(session.expires_at && Number(session.expires_at) * 1000 < Date.now() + 30000) await refreshSession();
      const remote = await getRemote();
      const settings = FARM_SETTINGS.get();
      const sameUser = settings.cloudUserId === session.user.id;
      const knownRevision = sameUser ? Number(settings.cloudLastRevision) : 0;
      if(mode === 'download') {
        if(!remote) throw new Error('There is no cloud farm to download.');
        await useRemote(remote);
      } else if(mode === 'upload') {
        if(await upload(S, Number(remote?.revision || 0))) setStatus('This device is synced to the cloud.');
      } else if(remote && !sameUser && !hasFarmData()) {
        await useRemote(remote);
      } else if(remote && (!sameUser || knownRevision !== Number(remote.revision))) {
        conflictText = `This account has cloud revision ${remote.revision}, while this device has ${hasFarmData() ? 'local farm data' : 'no saved farm data'}. Choose which copy to keep.`;
        renderControls();
      } else {
        if(await upload(S, Number(remote?.revision || 0))) setStatus('This device is synced to the cloud.');
      }
    } catch(e) { setStatus(e.message, true); }
    finally {
      syncing = false;
      if(resyncRequested) { resyncRequested = false; scheduleSync(); }
    }
  }
  function scheduleSync() {
    if(applyingRemote || !session?.access_token) return;
    const settings = FARM_SETTINGS.get();
    if(settings.cloudUserId !== session.user.id || !Number(settings.cloudLastRevision)) return;
    clearTimeout(syncTimer);
    syncTimer = setTimeout(() => syncNow().then(() => {}), 1800);
  }
  return {renderControls,signIn,signUp,signOut,syncNow,scheduleSync};
})();
