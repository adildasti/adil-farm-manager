// Villicus shared farm workspaces. Auth tokens remain on this device and never enter backups.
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
  let switchingFarm = false;
  let resyncRequested = false;
  let applyingRemote = false;
  let conflictText = '';
  let farms = [];
  let memberships = [];
  let farmsLoaded = false;
  let farmsPromise = null;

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
  function activeFarmId() { return String(FARM_SETTINGS.get().cloudFarmId || ''); }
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
        ? 'Cloud sync is not set up yet. The app developer must configure its Supabase URL and publishable key.'
        : activeUser() ? `Signed in as ${activeUser().email || 'account'}. Farm access is controlled by Supabase membership rules.`
        : 'Sign in or create an account to sync your farm across devices.';
    }
    if(conflict) conflict.innerHTML = conflictText ? `<div style="background:var(--al);border-radius:8px;padding:9px;font-size:12px;color:#856404">${esc(conflictText)}<div style="display:flex;gap:8px;margin-top:8px"><button class="btn-p" onclick="AFM_CLOUD.syncNow('download')">Use Cloud Copy</button><button class="btn-s" onclick="AFM_CLOUD.syncNow('upload')">Replace Cloud Copy</button></div></div>` : '';
    renderFarmControls();
    if(activeUser() && !farmsLoaded && !farmsPromise) refreshFarms().catch(e => setStatus(e.message, true));
  }
  function renderFarmControls() {
    const root = document.getElementById('afm-cloud-farms');
    if(!root) return;
    if(!activeUser()) { root.innerHTML = ''; return; }
    const selected = activeFarmId();
    const options = farms.map(f => `<option value="${esc(f.id)}" ${f.id === selected ? 'selected' : ''}>${esc(f.name)}${memberships.find(m => m.farm_id === f.id)?.role === 'owner' ? ' · Owner' : ' · Partner'}</option>`).join('');
    const membership = memberships.find(m => m.farm_id === selected);
    root.innerHTML = `
      ${farms.length ? `<div class="fg"><label class="fl">Your farms</label><select class="fi" onchange="AFM_CLOUD.selectFarm(this.value)"><option value="">Choose a farm…</option>${options}</select></div>` : '<div style="font-size:12px;color:var(--g4);margin:8px 0">No farms are linked to this account yet.</div>'}
      <div class="fg" style="margin-top:8px"><label class="fl">New farm name</label><input class="fi" id="afm-cloud-new-farm-name" value="${esc(FARM_SETTINGS.get().farmName || 'My Farm')}" maxlength="120"></div>
      <div style="display:flex;gap:8px;flex-wrap:wrap"><button class="btn-s" onclick="AFM_CLOUD.createFarmFromLocal()">Copy this device's records</button><button class="btn-s" onclick="AFM_CLOUD.createEmptyFarm()">Create empty farm</button></div>
      <div style="display:flex;gap:8px;align-items:end;margin-top:8px"><div class="fg" style="flex:1;margin:0"><label class="fl">Join with invitation code</label><input class="fi" id="afm-cloud-join-code" autocomplete="off" placeholder="Paste one-time code"></div><button class="btn-s" onclick="AFM_CLOUD.acceptInvite()">Join Farm</button></div>
      ${membership?.role === 'owner' ? `<div style="border-top:1px solid var(--g1);margin:12px 0"></div><div style="font-size:12px;font-weight:700;margin-bottom:6px">Invite a partner (full read/write access)</div><div class="fg"><label class="fl">Optional: restrict code to this email</label><input class="fi" type="email" id="afm-cloud-invite-email" placeholder="partner@example.com"></div><div style="display:flex;gap:8px;flex-wrap:wrap"><button class="btn-s" onclick="AFM_CLOUD.createInvite()">Create share code</button><button class="btn-s" onclick="AFM_CLOUD.emailInvite()">Create email invitation</button></div><div id="afm-cloud-invite-result" style="font-size:12px;margin-top:8px"></div>` : ''}
    `;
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
      writeSession(result); conflictText = '';
      farmsLoaded = false;
      await refreshFarms();
      renderControls();
      setStatus(`Signed in as ${result.user?.email || 'account'}. Choose a farm or create/join one.`);
      await acceptPendingInvite();
    } catch(e) { setStatus(e.message, true); }
  }
  async function signUp() {
    try {
      const result = await api('/auth/v1/signup', {method:'POST',body:JSON.stringify(emailAndPassword())}, false, false);
      if(result.access_token) {
        writeSession(result);
        farmsLoaded = false;
        await refreshFarms();
        setStatus(`Account created and signed in as ${result.user?.email || 'account'}. Create a farm or join an invitation.`);
        await acceptPendingInvite();
      } else setStatus('Account created. Confirm your email, then sign in here.');
      renderControls();
    } catch(e) { setStatus(e.message, true); }
  }
  async function signOut() {
    try { if(session?.access_token) await api('/auth/v1/logout', {method:'POST'}, true); } catch(_) { /* non-critical: ignored */ }
    writeSession(null); conflictText = ''; farms = []; memberships = []; farmsLoaded = true;
    FARM_SETTINGS.setAll({cloudUserId:'',cloudFarmId:'',cloudLastRevision:0});
    renderControls();
    if(typeof toast === 'function') toast('Signed out of cloud account');
  }
  async function farmForUpload(farm) {
    const hasExternalPhotos = (farm?.activities || []).some(a => (a?.attachments || []).some(x => x && x.storeKey && !x.dataUrl));
    if(hasExternalPhotos && typeof afmStateWithInlineAttachments === 'function') return afmStateWithInlineAttachments(farm);
    return farm;
  }
  function snapshotEnvelope(farm = S, settingsOverride = null) {
    const s = settingsOverride || (typeof FARM_SETTINGS !== 'undefined' ? FARM_SETTINGS.get() : {});
    let cropTracker = null;
    try {
      cropTracker = typeof CROP_TRACKER !== 'undefined' && CROP_TRACKER.getStateSnapshot
        ? CROP_TRACKER.getStateSnapshot()
        : JSON.parse(localStorage.getItem('afm_crop_tracker_v1') || 'null');
    } catch(_) { typeof afmLogHandled === 'function' && afmLogHandled('cloud-sync:snapshotEnvelope', _); }
    return {
      schema:'villicus-farm-v2',
      farm:JSON.parse(JSON.stringify(farm)),
      cropTracker,
      settings:syncableSettings(s)
    };
  }
  function syncableSettings(s) {
    return {farmName:s.farmName,farmSubtitle:s.farmSubtitle,ownerName:s.ownerName,locationName:s.locationName,latitude:s.latitude,longitude:s.longitude,currency:s.currency,yieldUnit:s.yieldUnit,season:s.season,agronomyRegion:s.agronomyRegion,knowledgeRegionId:s.knowledgeRegionId,marketCountry:s.marketCountry,marketRegion:s.marketRegion};
  }
  function unpackSnapshot(value) {
    return ['villicus-farm-v2','fasorix-farm-v1','agrivanta-farm-v1'].includes(value?.schema) ? {farm:value.farm,settings:value.settings || {},cropTracker:value.cropTracker || null} : {farm:value,settings:{},cropTracker:null};
  }
  async function getRemote(farmId) {
    const rows = await api(`/rest/v1/farm_workspace_snapshots?select=revision,state,updated_at&farm_id=eq.${encodeURIComponent(farmId)}&limit=1`, {method:'GET'});
    return Array.isArray(rows) && rows.length ? rows[0] : null;
  }
  async function refreshFarms() {
    if(!session?.access_token) { farms = []; memberships = []; farmsLoaded = true; return; }
    if(farmsPromise) return farmsPromise;
    const userId = session.user.id;
    farmsPromise = (async () => {
      const [farmRows, memberRows] = await Promise.all([
        api('/rest/v1/farm_workspaces?select=id,name,created_by,created_at&order=created_at.asc', {method:'GET'}),
        api(`/rest/v1/farm_workspace_members?select=farm_id,role&user_id=eq.${encodeURIComponent(userId)}`, {method:'GET'})
      ]);
      if(session?.user?.id !== userId) return;
      farms = Array.isArray(farmRows) ? farmRows : [];
      memberships = Array.isArray(memberRows) ? memberRows : [];
      farmsLoaded = true;
      renderFarmControls();
    })();
    try { await farmsPromise; }
    finally { farmsPromise = null; }
  }
  function hasFarmData() {
    return ['fields','activities','cycles','khataEntries','bankTransactions','harvestDist','loans','receivables'].some(k => Array.isArray(S[k]) && S[k].length > 0)
      || (typeof CROP_TRACKER !== 'undefined' && (CROP_TRACKER.getAllTrackers?.() || []).length > 0);
  }
  async function keepLocalCopy() {
    const settings=typeof FARM_SETTINGS!=='undefined'?FARM_SETTINGS.get():{};
    const copy = {at:new Date().toISOString(),state:JSON.parse(JSON.stringify(S)),settings:syncableSettings(settings),cropTracker:typeof CROP_TRACKER !== 'undefined' ? CROP_TRACKER.getStateSnapshot?.() || null : null};
    try { if(typeof afmDbSet === 'function') { await afmDbSet('pre-cloud-download-' + Date.now() + '-' + Math.random().toString(36).slice(2), copy); return true; } } catch(_) { typeof afmLogHandled === 'function' && afmLogHandled('cloud-sync:keepLocalCopy', _); }
    try { localStorage.setItem('agrivanta_pre_cloud_download_v1', JSON.stringify(copy)); return true; } catch(_) { typeof afmLogHandled === 'function' && afmLogHandled('cloud-sync:keepLocalCopy', _); }
    return false;
  }
  async function useRemote(remote, farmId) {
    if(!remote?.state) throw new Error('The cloud farm copy is empty.');
    const unpacked = unpackSnapshot(remote.state);
    if(!unpacked.farm || typeof unpacked.farm !== 'object') throw new Error('The cloud farm snapshot is invalid.');
    if(!await keepLocalCopy()) throw new Error('Could not keep a local recovery copy. The selected farm was not loaded, so current records remain unchanged.');
    applyingRemote = true;
    try {
      S = typeof afmPrepareFarmState === 'function' ? afmPrepareFarmState(unpacked.farm) : unpacked.farm;
      if(unpacked.settings && typeof FARM_SETTINGS !== 'undefined') FARM_SETTINGS.setAll(unpacked.settings);
      if(typeof runAfmMigrations === 'function') await runAfmMigrations();
      if(typeof CROP_TRACKER !== 'undefined' && CROP_TRACKER.replaceStateSnapshot) CROP_TRACKER.replaceStateSnapshot(unpacked.cropTracker);
      save();
      if(typeof _afmFlushPendingSave === 'function') await _afmFlushPendingSave();
    } finally { applyingRemote = false; }
    FARM_SETTINGS.setAll({cloudUserId:session.user.id,cloudFarmId:farmId,cloudLastRevision:Number(remote.revision)});
    conflictText = '';
    renderControls();
    if(typeof renderDash === 'function') renderDash();
    if(typeof toast === 'function') toast('Cloud farm copied to this device');
  }
  async function upload(local, farmId, expectedRevision) {
    const farm = await farmForUpload(local);
    const result = await api('/rest/v1/rpc/save_farm_workspace_snapshot', {method:'POST',body:JSON.stringify({p_farm_id:farmId,p_state:snapshotEnvelope(farm),p_expected_revision:expectedRevision})});
    const row = Array.isArray(result) ? result[0] : result;
    if(row?.status === 'conflict') {
      conflictText = `The farm changed since this device last synced (cloud revision ${row.revision}). Choose which copy to keep.`;
      renderControls();
      return false;
    }
    if(row?.status !== 'saved' || !Number(row.revision)) throw new Error('The cloud service did not confirm the farm save. Apply the shared-farms SQL migration and try again.');
    FARM_SETTINGS.setAll({cloudUserId:session.user.id,cloudFarmId:farmId,cloudLastRevision:Number(row.revision)});
    conflictText = '';
    renderControls();
    return true;
  }
  async function selectFarm(farmId) {
    if(!farmId) return false;
    if(!farms.some(f => f.id === farmId)) { setStatus('That farm is not available to this account.', true); return false; }
    if(syncing || switchingFarm) { setStatus('Wait for the current cloud operation to finish before switching farms.', true); return false; }
    switchingFarm = true;
    clearTimeout(syncTimer);
    syncTimer = null;
    try {
      const current = FARM_SETTINGS.get();
      if(current.cloudFarmId && current.cloudFarmId !== farmId
        && current.cloudUserId === session?.user?.id && Number(current.cloudLastRevision)) {
        const previous = await getRemote(current.cloudFarmId);
        if(!previous || Number(previous.revision) !== Number(current.cloudLastRevision)) {
          conflictText = 'The current farm changed in the cloud. Resolve its sync conflict before switching farms so local edits are not lost.';
          renderControls();
          throw new Error(conflictText);
        }
        if(!await upload(S, current.cloudFarmId, Number(previous.revision))) throw new Error('The current farm could not be saved; switching was cancelled.');
      }
      setStatus('Loading selected farm…');
      const remote = await getRemote(farmId);
      if(!remote) throw new Error('The farm has no cloud snapshot yet.');
      await useRemote(remote, farmId);
      setStatus(`Using ${farms.find(f => f.id === farmId)?.name || 'selected farm'}.`);
      return true;
    } catch(e) { setStatus(e.message, true); }
    finally { switchingFarm = false; }
    return false;
  }
  async function createFarm(name, farmState, confirmMessage) {
    try {
      if(!session?.access_token) throw new Error('Sign in before creating a farm.');
      name = String(name || '').trim();
      if(!name || name.length > 120) throw new Error('Enter a farm name between 1 and 120 characters.');
      if(!confirm(confirmMessage)) return;
      setStatus('Creating farm and uploading its first snapshot…');
      const farm = await farmForUpload(farmState);
      const profile = Object.assign({}, FARM_SETTINGS.get(), {farmName:name});
      const result = await api('/rest/v1/rpc/create_farm_workspace', {method:'POST',body:JSON.stringify({p_name:name,p_state:snapshotEnvelope(farm, profile)})});
      const row = Array.isArray(result) ? result[0] : result;
      if(!row?.farm_id || !Number(row.revision)) throw new Error('The cloud service did not confirm farm creation.');
      await refreshFarms();
      if(!await selectFarm(row.farm_id)) return;
      setStatus(`Created ${name} and synced this device.`);
    } catch(e) { setStatus(e.message, true); }
  }
  async function createFarmFromLocal() {
    const name = document.getElementById('afm-cloud-new-farm-name')?.value || '';
    return createFarm(name, S, `Create "${String(name).trim()}" and upload all farm records currently on this device?`);
  }
  async function createEmptyFarm() {
    const name = document.getElementById('afm-cloud-new-farm-name')?.value || '';
    if(typeof defaultState !== 'function') { setStatus('Could not create an empty farm because the farm state schema is unavailable.', true); return; }
    return createFarm(name, defaultState(), `Create an empty farm named "${String(name).trim()}"? The farm currently open on this device will be kept in the local pre-switch recovery copy.`);
  }
  async function invite(email = '') {
    if(!session?.access_token) throw new Error('Sign in before inviting a partner.');
    const farmId = activeFarmId();
    if(!memberships.some(m => m.farm_id === farmId && m.role === 'owner')) throw new Error('Only a farm owner can invite partners.');
    const bytes = new Uint8Array(32);
    if(!globalThis.crypto?.getRandomValues || !globalThis.crypto?.subtle) throw new Error('Secure invitation codes require a modern browser with Web Crypto.');
    globalThis.crypto.getRandomValues(bytes);
    const token = [...bytes].map(b => b.toString(16).padStart(2, '0')).join('');
    const digest = await globalThis.crypto.subtle.digest('SHA-256', new TextEncoder().encode(token));
    const tokenHash = [...new Uint8Array(digest)].map(b => b.toString(16).padStart(2, '0')).join('');
    const normalizedEmail = String(email || '').trim().toLowerCase();
    if(normalizedEmail && !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(normalizedEmail)) throw new Error('Enter a valid partner email address.');
    await api('/rest/v1/rpc/create_farm_workspace_invite', {method:'POST',body:JSON.stringify({p_farm_id:farmId,p_token_hash:tokenHash,p_invited_email:normalizedEmail || null})});
    return {token,email:normalizedEmail};
  }
  async function createInvite() {
    const out = document.getElementById('afm-cloud-invite-result');
    try {
      const email = document.getElementById('afm-cloud-invite-email')?.value || '';
      const result = await invite(email);
      if(out) out.innerHTML = `One-time code (expires in 7 days):<br><code style="word-break:break-all">${esc(result.token)}</code>${result.email ? `<br>Restricted to ${esc(result.email)}.` : ''}<br>Send this code to the partner. They sign in, paste it under “Join with invitation code,” and receive full read/write access.`;
    } catch(e) { if(out) out.textContent = e.message; else setStatus(e.message, true); }
  }
  async function emailInvite() {
    const out = document.getElementById('afm-cloud-invite-result');
    try {
      const email = document.getElementById('afm-cloud-invite-email')?.value || '';
      if(!email.trim()) throw new Error('Enter the partner email address first.');
      const result = await invite(email);
      const farmName = farms.find(f => f.id === activeFarmId())?.name || 'a Villicus farm';
      const subject = encodeURIComponent(`Invitation to ${farmName}`);
      const body = encodeURIComponent(`You are invited to join ${farmName} in Villicus with full read/write access.\n\nOne-time invitation code (expires in 7 days): ${result.token}\n\nSign in or create your Villicus account using ${result.email}, then paste the code under Settings → Account & Cloud Sync → Join with invitation code.`);
      if(out) out.innerHTML = `Invitation prepared for ${esc(result.email)}. Your email app will open with the code and instructions. The invite is one-time and expires in 7 days.`;
      location.href = `mailto:${encodeURIComponent(result.email)}?subject=${subject}&body=${body}`;
    } catch(e) { if(out) out.textContent = e.message; else setStatus(e.message, true); }
  }
  async function acceptInvite() {
    const code = document.getElementById('afm-cloud-join-code')?.value?.trim() || '';
    try {
      if(!session?.access_token) throw new Error('Sign in before joining a farm.');
      if(!code) throw new Error('Paste the invitation code first.');
      const digest = await globalThis.crypto.subtle.digest('SHA-256', new TextEncoder().encode(code));
      const tokenHash = [...new Uint8Array(digest)].map(b => b.toString(16).padStart(2, '0')).join('');
      const result = await api('/rest/v1/rpc/accept_farm_workspace_invite', {method:'POST',body:JSON.stringify({p_token_hash:tokenHash})});
      const row = Array.isArray(result) ? result[0] : result;
      if(!row?.farm_id) throw new Error('The cloud service did not confirm the invitation.');
      await refreshFarms();
      if(!await selectFarm(row.farm_id)) return;
      setStatus('Joined the farm and loaded its shared records.');
      return true;
    } catch(e) { setStatus(e.message, true); }
    return false;
  }
  async function acceptPendingInvite() {
    const token = new URLSearchParams(location.search || '').get('farm_invite');
    if(!token) return;
    const input = document.getElementById('afm-cloud-join-code');
    if(input) input.value = token;
    if(!await acceptInvite()) return;
    const url = new URL(location.href);
    url.searchParams.delete('farm_invite');
    history.replaceState({}, '', url.toString());
  }
  async function syncNow(mode) {
    if(switchingFarm) { if(mode) setStatus('Wait for the farm switch to finish before syncing.', true); return; }
    if(syncing) { if(!mode) resyncRequested = true; return; }
    syncing = true; setStatus('Checking cloud account and farm revision…');
    try {
      if(!session?.access_token) throw new Error('Sign in to your cloud account first.');
      if(session.expires_at && Number(session.expires_at) * 1000 < Date.now() + 30000) await refreshSession();
      await refreshFarms();
      const farmId = activeFarmId();
      if(!farmId || !farms.some(f => f.id === farmId)) throw new Error('Choose a farm, create one from this device, or join with an invitation code.');
      const remote = await getRemote(farmId);
      if(!remote) throw new Error('This farm has no cloud snapshot. Create it from this device or contact its owner.');
      const settings = FARM_SETTINGS.get();
      const sameFarm = settings.cloudUserId === session.user.id && settings.cloudFarmId === farmId;
      const knownRevision = sameFarm ? Number(settings.cloudLastRevision) : 0;
      if(mode === 'download') {
        await useRemote(remote, farmId);
      } else if(mode === 'upload') {
        if(await upload(S, farmId, Number(remote.revision))) setStatus('This device is synced to the selected farm.');
      } else if(!sameFarm || knownRevision !== Number(remote.revision)) {
        conflictText = `The selected farm is at cloud revision ${remote.revision}; this device last synced ${sameFarm ? 'revision ' + knownRevision : 'a different farm or account'}. Choose which copy to keep.`;
        renderControls();
      } else {
        if(await upload(S, farmId, Number(remote.revision))) setStatus('This device is synced to the selected farm.');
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
    if(settings.cloudUserId !== session.user.id || !settings.cloudFarmId || !Number(settings.cloudLastRevision)) return;
    clearTimeout(syncTimer);
    syncTimer = setTimeout(() => syncNow().then(() => {}), 1800);
  }
  return {renderControls,signIn,signUp,signOut,syncNow,scheduleSync,refreshFarms,selectFarm,createFarmFromLocal,createEmptyFarm,createInvite,emailInvite,acceptInvite};
})();
