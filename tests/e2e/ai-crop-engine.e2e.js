const { JSDOM, VirtualConsole } = require('jsdom');
const { IDBFactory } = require('fake-indexeddb');
const errors = [];
const vc = new VirtualConsole();
vc.on('jsdomError', error => errors.push(String(error.message).split('\n')[0]));

JSDOM.fromFile(require('path').join(__dirname, '..', '..', process.argv[2] || '', 'index.html'), {
  runScripts: 'dangerously', resources: 'usable', pretendToBeVisual: true, virtualConsole: vc,
  beforeParse(window) {
    window.indexedDB = new IDBFactory();
    window.matchMedia = () => ({ matches: false, addListener() {}, removeListener() {}, addEventListener() {}, removeEventListener() {} });
    for (const property of ['localStorage', 'sessionStorage']) {
      const values = new Map();
      Object.defineProperty(window, property, { value: {
        getItem: key => values.has(key) ? values.get(key) : null,
        setItem: (key, value) => values.set(key, String(value)),
        removeItem: key => values.delete(key), key: index => [...values.keys()][index],
        get length() { return values.size; }
      } });
    }
    window.fetch = () => Promise.reject(new Error('offline'));
    window.HTMLCanvasElement.prototype.getContext = () => null;
    window.scrollTo = () => {};
    window.confirm = () => true;
    window.alert = () => {};
    window.addEventListener('error', event => errors.push(`window error: ${event.message || String(event.error || 'unknown error')}`));
  }
}).then(dom => {
  const window = dom.window, document = window.document, evaluate = code => window.eval(code), results = [];
  const check = (name, pass, detail) => results.push(`${pass ? 'PASS ' : 'FAIL '}${name}${detail ? `  -> ${detail}` : ''}`);
  const startedAt = Date.now();

  async function run() {
    const ready = () => typeof window.AI_CROP_ENGINE === 'object' && evaluate('_afmStorageReady === true');
    while (!ready() && Date.now() - startedAt < 15000) await new Promise(resolve => setTimeout(resolve, 100));
    if (!ready()) throw new Error('App or AI crop engine did not finish loading.');

    let automaticProbeCalls = 0;
    window.fetch = async () => { automaticProbeCalls++; throw new Error('unexpected automatic provider call'); };
    window.AI_CROP_ENGINE.onPageChange('dash');
    check('AI automatic provider updates are opt-in and off by default', !window.AI_CROP_ENGINE.autoRefreshEnabled() && automaticProbeCalls === 0);

    window.AI_CROP_ENGINE.render();
    window.FARM_ADVISOR.renderIntelligencePage();
    check('AI guide keeps provider setup in Settings', !document.querySelector('#ai-crop-engine #ai-provider') && /managed in Settings/i.test(document.getElementById('ai-crop-engine').textContent));
    check('Farm Intelligence page has no knowledge update or import controls', !document.querySelector('#engine-page-content #farm-kb-import') && !/Import updated database JSON|Check for data update/.test(document.getElementById('engine-page-content').textContent));
    window.showPage('settings');
    check('Settings owns the provider form and knowledge database update/import tools', document.getElementById('ai-provider-settings')?.contains(document.getElementById('ai-provider')) && document.getElementById('farm-knowledge-update-settings')?.contains(document.getElementById('farm-kb-import')));
    window.showPage('engine');

    evaluate(`S.farmName='PRIVATE FARM NAME';
      S.ownerName='PRIVATE OWNER';
      S.fields=[{id:'w1',name:'PRIVATE FIELD NAME',soil:'clay_loam',salinityClass:'concern_ungraded',sodicityClass:'unknown',soilTests:{ece:2.1,ph:8.2,sar:7.4,waterEcw:1.2,testDate:'2026-10-30',methodNote:'PRIVATE FREE TEXT'}}];
      S.cycles=[{id:'wheat-test',cropId:'wheat',crop:'Wheat',fieldIds:['w1'],fields:['PRIVATE FIELD NAME'],start:'2026-11-10',status:'active',observedStageId:'sowing'}];
      S.activities=[{id:'private-cost',cycleId:'wheat-test',type:'Irrigation',date:'2026-11-25',amount:987654321,note:'PRIVATE OPERATION NOTE'}];
      S.khataEntries=[{amount:987654321,note:'PRIVATE FINANCIAL NOTE'}];
      S.livestock={groups:[{name:'PRIVATE HERD'}],events:[{note:'PRIVATE LIVESTOCK NOTE'}]};
      S.fieldObservations=[{id:'check',cycleId:'wheat-test',date:'2026-11-26',kind:'Stand check',count:'even',note:'PRIVATE OBSERVATION NOTE'}];
      window._wxCache={current:{temperature_2m:18,relative_humidity_2m:65,wind_speed_10m:8},daily:{time:['2026-11-27','2026-11-28'],temperature_2m_max:[22,23],temperature_2m_min:[9,10],precipitation_sum:[0,1],precipitation_probability_max:[0,20],wind_speed_10m_max:[10,12]}};
      AI_CROP_ENGINE.render();
      window.__aiCatalogCount=document.getElementById('ai-plan-crop').options.length;
      document.getElementById('ai-context-mode').value='cycle:wheat-test';
      AI_CROP_ENGINE.onContextChange();
      document.getElementById('ai-water-access').value='irrigated';
      document.getElementById('ai-provider').value='groq';
      AI_CROP_ENGINE.onProviderChange();
      document.getElementById('ai-model').value='unit-test-model';
      document.getElementById('ai-api-key').value='test-secret-key';
      AI_CROP_ENGINE.saveConfig();`);

    check('crop planning exposes the full in-house catalog with per-crop coverage labels', evaluate(`__aiCatalogCount===FARM_KB.cropCatalog().length && __aiCatalogCount>30 && document.getElementById('ai-plan-crop').options[0].text.includes('limited local guidance')`), `catalogued ${evaluate('__aiCatalogCount')} crops`);

    const reviewed = await window.AI_CROP_ENGINE.reviewRequest();
    const previewStatus = document.getElementById('ai-engine-status').textContent;
    check('AI request preview is built on device before sending', reviewed && !document.getElementById('ai-request-preview').hidden, previewStatus);
    if (!reviewed) throw new Error(`AI request preview was not ready: ${previewStatus}`);
    const previewText = document.getElementById('ai-preview-json').textContent;
    const context = JSON.parse(previewText);
    check('preview uses selected wheat crop cycle and observed stage', context.crop.id === 'wheat' && context.sowing_date === '2026-11-10' && context.stage.basis === 'observed');
    check('preview contains field soil profile, numeric soil tests and short forecast', context.soil.profiles[0]?.texture === 'clay_loam' && context.soil.profiles[0]?.tests.ece === 2.1 && context.weather.daily.length === 2);
    check('crop request adds decision evidence beyond the short crop guide', context.decision_evidence?.length > 0 && context.decision_evidence.some(item => /fertilizer|operation schedule|playbook/i.test(item.type)));
    check('preview excludes farmer and field names, free text, financial data and livestock', !/PRIVATE|987654321/.test(previewText));
    check('provider key is held for this session and excluded from farm records and config', evaluate(`!!sessionStorage.getItem('villicus_ai_session_keys_v1') && !JSON.stringify(JSON.parse(localStorage.getItem('afm2')||'{}')).includes('test-secret-key') && !JSON.stringify(JSON.parse(localStorage.getItem('villicus_ai_provider_settings_v1')||'{}')).includes('test-secret-key')`));

    let calls = 0, captured = null;
    window.fetch = async (url, options) => {
      calls++; captured = { url, options };
      return { ok: true, status: 200, json: async () => ({ choices: [{ message: { content: JSON.stringify({
        overview: '<img src=x onerror=alert(1)> Outlook', confidence: 'moderate',
        current_stage: { name: 'Sowing and emergence', basis: 'observed', risk: 'unknown', actions: [{ action: 'Inspect the marked emergence rows.' }] },
        upcoming_stages: [{ name: 'Early growth and weeds', date_window: '2026-11-20 to 2026-12-01', date_basis: 'in-house guide estimate', risk: 'low', watch_for: 'Emergence gaps', prepare: 'Mark a repeatable transect.' }],
        decision_logic: { decision: 'Use the recorded soil profile and confirm establishment before choosing an input.', mechanism: 'Stand observations can distinguish emergence failure from a nutrient limitation.', evidence_used: ['field-guide:wheat'], limiting_factors: ['Only two forecast days are available.'] },
        confidence_basis: ['The crop and observed stage are recorded.', 'Soil methods need confirmation.'],
        soil_review: { fit: 'Use the recorded texture and lab values; confirm the sample method.', mechanism: 'The measured soil values need method-aware interpretation.', nutrient_strategy: 'Wait for calibrated results before setting a rate.', data_needed: ['Sample depth and laboratory method'], checks: ['Check drainage after irrigation.'] },
        weather_review: { forecast_signal: 'No rain is shown in the supplied days.', beyond_forecast: 'Later weather is unknown.' },
        options: [{ name: 'Repeatable emergence transect', type: 'baseline', condition: 'Before any corrective input', reason: 'Tests whether establishment is uniform.', tradeoff: 'Requires returning to marked rows.', measurement: 'Plants per fixed row length', evidence_refs: ['field-guide:wheat'] }],
        field_trial: { question: 'Does a targeted correction improve stand?', control: 'Unaffected matched rows', treatment: 'Only a confirmed and locally approved correction', measurements: ['Plant count', 'Crop injury'], stop_or_scale_rule: 'Stop if injury increases or the diagnosis is unconfirmed.' },
        today_checks: ['Check the same rows for emergence.'], open_questions: [],
        evidence_refs: ['field-guide:wheat', 'invented-source-id']
      }) } }] }) };
    };
    const sent = await window.AI_CROP_ENGINE.sendRequest();
    check('one explicit send action makes exactly one provider call', sent && calls === 1);
    const sentBody = JSON.parse(captured.options.body);
    const userMessage = sentBody.messages.find(message => message.role === 'user').content;
    check('provider preview reports a conservative combined token estimate', /conservative estimate .* request tokens/.test(document.getElementById('ai-preview-size').textContent));
    check('provider receives reviewed context within the Groq output cap', JSON.parse(userMessage).crop.id === 'wheat' && sentBody.max_completion_tokens <= 850);
    check('provider payload omits internal source-ID arrays and local source-title index', !/"(?:source_ids|source_id|source_url|matching_local_source_titles)"\s*:/i.test(userMessage));
    check('provider key is in Authorization header only', captured.options.headers.Authorization === 'Bearer test-secret-key' && !captured.options.body.includes('test-secret-key'));
    check('AI output is escaped and unknown evidence references are marked unverified', !document.querySelector('#ai-engine-result img') && /&lt;img/.test(document.getElementById('ai-engine-result').innerHTML) && /not in the supplied farm knowledge/i.test(document.getElementById('ai-engine-result').textContent));
    check('AI report displays decision reasoning, soil mechanics, alternatives and a measured trial', /Why this decision fits the records/.test(document.getElementById('ai-engine-result').textContent) && /Soil mechanism/.test(document.getElementById('ai-engine-result').textContent) && /Compare management options/.test(document.getElementById('ai-engine-result').textContent) && /Small local comparison/.test(document.getElementById('ai-engine-result').textContent));
    check('AI outlook is stored separately from the farm-state mirror', !!window.localStorage.getItem('villicus_ai_crop_outlook_v1') && !JSON.stringify(JSON.parse(window.localStorage.getItem('afm2') || '{}')).includes('test-secret-key'));
    check('AI outlook appears in the dashboard field brief', !!document.querySelector('#ai-dash-insight .ai-dash-card') && /Sowing and emergence/.test(document.getElementById('ai-dash-insight').textContent));
    check('AI notebook keeps a bounded report separate from trusted farm knowledge', window.AI_CROP_ENGINE.saveCurrentToNotebook() && JSON.parse(window.localStorage.getItem('villicus_ai_notebook_v1')).length === 1 && /AI notebook/.test(document.getElementById('ai-engine-result').textContent));
    const aiTaskCreated = window.AI_CROP_ENGINE.createFarmTask(0), aiTask = evaluate('S.tasks[0]');
    check('AI recommendations can be added as reviewable farm tasks without guessed dates', aiTaskCreated && aiTask.cycleId === 'wheat-test' && aiTask.sourceAiActionKey && !aiTask.dueDate && /AI-generated/.test(aiTask.note));
    document.getElementById('ai-provider').value = 'openrouter';
    window.AI_CROP_ENGINE.onProviderChange();
    document.getElementById('ai-model').value = 'test-research-model';
    document.getElementById('ai-deep-research').checked = true;
    window.AI_CROP_ENGINE.onResearchModeChange();
    const researchReviewed = await window.AI_CROP_ENGINE.reviewRequest();
    const researchContext = JSON.parse(document.getElementById('ai-preview-json').textContent);
    check('manual research preview adds local source retrieval and records explicit opt-in', researchReviewed && researchContext.research_mode === true && Array.isArray(researchContext.retrieved_inhouse_evidence), JSON.stringify({ reviewed: researchReviewed, research: researchContext.research_mode, retrieved: Array.isArray(researchContext.retrieved_inhouse_evidence), status: document.getElementById('ai-engine-status').textContent }));
    document.getElementById('ai-deep-research').checked = false;
    window.AI_CROP_ENGINE.onResearchModeChange();
    check('changing research mode invalidates the reviewed payload', document.getElementById('ai-request-preview').hidden && document.getElementById('ai-send-request').disabled);
    document.getElementById('ai-provider').value = 'groq';
    window.AI_CROP_ENGINE.onProviderChange();

    document.getElementById('ai-follow-up-question').value = 'Which field observation would best confirm this stage?';
    const followUpReviewed = await window.AI_CROP_ENGINE.reviewFollowUp();
    const followUpPayload = JSON.parse(document.getElementById('ai-preview-json').textContent);
    check('AI follow-up preview includes the question and prior outlook with current context', followUpReviewed && followUpPayload.follow_up?.farmer_question === 'Which field observation would best confirm this stage?' && followUpPayload.follow_up?.previous_ai_outlook.current_stage === 'Sowing and emergence');
    const followUpSent = await window.AI_CROP_ENGINE.sendRequest();
    const followUpUserMessage = JSON.parse(captured.options.body).messages.find(message => message.role === 'user').content;
    check('AI follow-up is sent only after preview and remains a separate provider request', followUpSent && calls === 2 && JSON.parse(followUpUserMessage).follow_up?.farmer_question === 'Which field observation would best confirm this stage?');

    evaluate(`document.getElementById('ai-domain').value='crops';
      AI_CROP_ENGINE.onDomainChange();
      document.getElementById('ai-plan-crop').value='Rice';
      AI_CROP_ENGINE.onCropChange();`);
    const otherCropReviewed = await window.AI_CROP_ENGINE.reviewRequest();
    const otherCropContext = JSON.parse(document.getElementById('ai-preview-json').textContent);
    check('crop engine builds non-wheat plans from crop-specific local evidence', otherCropReviewed && otherCropContext.crop.id === 'rice' && otherCropContext.crop.name === 'Rice' && Array.isArray(otherCropContext.crop_calendar_and_guidance));

    evaluate(`window._wxCache.daily.temperature_2m_max[0]=42;
      const livestockToday=LIVESTOCK_CORE.todayISO();
      const livestockGroup=LIVESTOCK_CORE.addGroup(S,{name:'PRIVATE HERD NAME',classId:'dairy',species:'buffalo',openedOn:livestockToday});
      if(!livestockGroup.ok) throw new Error(livestockGroup.errors.join(' '));
      window.__aiTestGroupId=livestockGroup.group.id;
      const livestockAnimal=LIVESTOCK_CORE.addAnimal(S,{groupId:livestockGroup.group.id,tag:'PRIVATE ANIMAL TAG',sex:'F',entryType:'existing',entryDate:livestockToday,ageDays:800,amount:0,note:'PRIVATE ANIMAL NOTE'});
      if(!livestockAnimal.ok) throw new Error(livestockAnimal.errors.join(' '));
      window.__aiTestAnimalId=livestockAnimal.animal.id;
      document.getElementById('ai-domain').value='livestock';
      AI_CROP_ENGINE.onDomainChange();
      document.getElementById('ai-context-mode').value='group:'+window.__aiTestGroupId;
      AI_CROP_ENGINE.onContextChange();
      document.getElementById('ai-livestock-animal').value=window.__aiTestAnimalId;
      AI_CROP_ENGINE.onContextInput();`);
    check('livestock mode supports active groups and an individual animal focus', document.getElementById('ai-context-mode').value.startsWith('group:') && document.getElementById('ai-livestock-animal').value !== '');
    const livestockReviewed = await window.AI_CROP_ENGINE.reviewRequest();
    const livestockPreviewText = document.getElementById('ai-preview-json').textContent;
    const livestockContext = JSON.parse(livestockPreviewText);
    check('livestock preview includes species, record-derived stage, local guide and weather', livestockReviewed && livestockContext.domain === 'livestock' && livestockContext.enterprise.species === 'Buffalo' && livestockContext.stage.name !== 'Pre-stocking enterprise plan' && livestockContext.weather.daily.length === 2 && livestockContext.inhouse_evidence.some(item => item.id === 'livestock-guide:dairy-farming'));
    check('livestock preview carries species-aware weather flags without applying cow THI to buffalo', livestockContext.existing_app_weather_signals.some(item => item.type === 'high-heat-forecast') && !livestockContext.existing_app_weather_signals.some(item => item.type === 'dairy-thi'));
    check('livestock preview strips group names, animal tags, notes and all financial details', !/PRIVATE|987654321|partnerShares|financialPlan|"amount"|"revenue"/i.test(livestockPreviewText));
    let livestockCalls = 0, livestockRequest = null;
    const livestockCallLog = [];
    window.fetch = async (url, options) => {
      if (!String(url).includes('api.groq.com')) return { ok:false, status:503, json:async()=>({ message:'offline test stub' }) };
      livestockCalls++; livestockRequest = { url, options };
      const body = JSON.parse(options.body), user = JSON.parse(body.messages.find(message => message.role === 'user').content);
      livestockCallLog.push({ url:String(url), domain:user.domain, stage:user.stage?.name, basis:user.stage?.basis, followup:!!user.follow_up });
      return { ok: true, status: 200, json: async () => ({ choices: [{ message: { content: JSON.stringify({
        overview: 'Review body condition, water access and the next recorded management check.', confidence: 'moderate',
        current_stage: { name: 'Adult', basis: 'record-derived estimate', risk: 'unknown', actions: [{ action: 'Review the latest measured weight with a qualified advisor.' }] },
        upcoming_stages: [
          ...user.lifecycle_tasks.slice(0, 1).map(task => ({ name: task.title, date_window: 'AI generated date', date_basis: 'AI guess', risk: 'low', prepare: 'Review the recorded measure.' })),
          { name: 'Possible calving', date_window: '2099-12-30', date_basis: 'AI guess', risk: 'unknown' }
        ],
        livestock_review: { fit: 'Use buffalo-specific local advice.', checks: ['Observe appetite and water access.'], veterinary_review: 'Ask a local veterinarian about clinical concerns.' },
        weather_review: { forecast_signal: 'Use the supplied local forecast for shelter checks.', beyond_forecast: 'Later weather is unknown.' },
        today_checks: [], open_questions: [], evidence_refs: user.inhouse_evidence.map(item => item.id).slice(0, 1)
      }) } }] }) };
    };
    const livestockSent = await window.AI_CROP_ENGINE.sendRequest();
    const livestockBody = JSON.parse(livestockRequest.options.body);
    check('livestock sends only after review and uses the veterinary-safe prompt', livestockSent && livestockCalls === 1 && /Never diagnose disease or prescribe/i.test(livestockBody.messages[0].content));
    check('livestock milestone dates are locked to app tasks and never AI guesses', livestockContext.lifecycle_tasks.length > 0 && document.getElementById('ai-engine-result').textContent.includes(livestockContext.lifecycle_tasks[0].due_date) && document.getElementById('ai-engine-result').textContent.includes('Unknown') && /No matching dated lifecycle task/i.test(document.getElementById('ai-engine-result').textContent) && !document.getElementById('ai-engine-result').textContent.includes('2099-12-30'));
    check('livestock result explains veterinary limits and stores the selected domain', /not veterinary advice/i.test(document.getElementById('ai-engine-result').textContent) && JSON.parse(window.localStorage.getItem('villicus_ai_crop_outlook_v1')).domain === 'livestock');

    evaluate(`document.getElementById('ai-context-mode').value='plan';
      AI_CROP_ENGINE.onContextChange();
      document.getElementById('ai-livestock-class').value='poultry';
      AI_CROP_ENGINE.onLivestockClassChange();
      document.getElementById('ai-livestock-species').value='layer';
      document.getElementById('ai-livestock-goal').value='eggs';
      AI_CROP_ENGINE.onContextInput();`);
    const livestockPlanReviewed = await window.AI_CROP_ENGINE.reviewRequest();
    const livestockPlan = JSON.parse(document.getElementById('ai-preview-json').textContent);
    check('initial livestock planning supports a second class, bird type and enterprise goal', livestockPlanReviewed && livestockPlan.enterprise.class_id === 'poultry' && livestockPlan.enterprise.species === 'Layer' && livestockPlan.enterprise.production_goal === 'eggs', JSON.stringify(livestockPlan.enterprise));
    check('unrecorded livestock events keep lifecycle dates unknown during initial planning', livestockPlan.lifecycle_tasks.length === 0 && livestockPlan.stage.basis === 'planned enterprise' && livestockPlan.inhouse_evidence.some(item => item.id.includes('poultry')) && livestockPlan.inhouse_evidence.every(item => !item.due_date || item.due_date === 'not scheduled'));

    evaluate(`document.getElementById('ai-domain').value='livestock'; AI_CROP_ENGINE.onDomainChange();
      document.getElementById('ai-context-mode').value='group:'+window.__aiTestGroupId; AI_CROP_ENGINE.onContextChange();
      window._wxCache.daily.temperature_2m_max[0]=41; showPage('dash');
      document.getElementById('ai-auto-refresh').checked=true;`);
    const automaticSent = await window.AI_CROP_ENGINE.onAutoRefreshChange();
    check('opted-in auto refresh sends one data-specific update for an active stage and avoids repeats', automaticSent === true && window.AI_CROP_ENGINE.autoRefreshEnabled() && livestockCalls === 2);
    const repeatAutomatic = await window.AI_CROP_ENGINE.onPageChange('engine');
    check('dashboard and guide visits do not duplicate an automatic update for the same stage and day', repeatAutomatic === false && livestockCalls === 2);
    evaluate(`showPage('engine')`);
    const livestockStage = document.getElementById('ai-livestock-stage');
    const nextStage = [...livestockStage.options].find(option => option.value && option.value !== livestockStage.value);
    if (nextStage) { livestockStage.value = nextStage.value; window.AI_CROP_ENGINE.onContextInput(); }
    await new Promise(resolve => setTimeout(resolve, 800));
    check('automatic AI permits one additional refresh when the selected stage changes', !!nextStage && livestockCalls === 3);
    const thirdAutomatic = await window.AI_CROP_ENGINE.onPageChange('engine');
    check('automatic AI caps stage-change refreshes at two per selected context per day', thirdAutomatic === false && livestockCalls === 3);
    check('no browser errors occurred', errors.length === 0, errors.slice(0, 3).join(' | '));

    console.log(results.join('\n'));
    dom.window.close();
    process.exit(results.some(result => result.startsWith('FAIL')) || errors.length ? 1 : 0);
  }
  run().catch(error => {
    console.log(results.join('\n'));
    console.error('AI crop E2E crashed:', error.message, 'Runtime errors:', errors.slice(0, 5));
    dom.window.close();
    process.exit(1);
  });
});
