const test = require('node:test');
const assert = require('node:assert/strict');
const AI = require('../ai-crop-engine.js');

test('stage timeline calculates dated windows from the supplied crop guide offsets', () => {
  const stages = AI.buildStageTimeline('2026-11-10', [
    { id: 'pre-sow', name: 'Pre-sowing', start_day: -14 },
    { id: 'sowing', name: 'Sowing and emergence', start_day: 0 },
    { id: 'tillering', name: 'Tillering', start_day: 22 }
  ], [], 0);
  assert.deepEqual(stages.map(({ id, date_from, date_to }) => [id, date_from, date_to]), [
    ['pre-sow', '2026-10-27', '2026-11-09'],
    ['sowing', '2026-11-10', '2026-12-01'],
    ['tillering', '2026-12-02', '']
  ]);
});

test('observed stage takes precedence over an estimate and missing dates stay unknown', () => {
  const guide = [{ id: 'flowering', name: 'Flowering', start_day: 65 }];
  assert.equal(AI.chooseCurrentStage({ today: '2026-12-01', sowingDate: '2026-10-01', guideStages: guide, observedStageId: 'flowering' }).basis, 'observed');
  assert.equal(AI.chooseCurrentStage({ today: '2026-12-01', sowingDate: '', guideStages: guide }).basis, 'unknown');
});

test('farm request flags an observed crop stage that conflicts with the cycle date', () => {
  const context = AI.buildFarmContext({
    cropName: 'Wheat', cropId: 'wheat', sowingDate: '2026-11-01', today: '2026-11-28', observedStageId: 'pre-sow',
    fieldGuide: { stages: [
      { id: 'pre-sow', name: 'Pre-sowing', start_day: -14 },
      { id: 'tillering', name: 'Tillering', start_day: 20 }
    ] }, knowledge: { getSources: () => [] }, weather: { daily: [] }
  });
  assert.equal(context.stage.name, 'Pre-sowing');
  assert.equal(context.stage.basis, 'observed');
  assert.match(context.data_quality_flags[0], /differs from the date-based estimate "Tillering" on cycle day 27/i);
});

test('provider endpoints require HTTPS and the selected official host', () => {
  assert.equal(AI.validateEndpoint('gemini', AI.PROVIDERS.gemini.endpoint, 'gemini-example').ok, true);
  assert.equal(AI.validateEndpoint('groq', 'http://api.groq.com/openai/v1/chat/completions', 'model').ok, false);
  assert.equal(AI.validateEndpoint('openrouter', 'https://evil.example/api/v1/chat/completions', 'model').ok, false);
  assert.equal(AI.validateEndpoint('gemini', 'https://generativelanguage.googleapis.com/v1beta/models/x:generateContent?key=bad', 'x').ok, false);
});

test('Gemini sends its key only in the auth header and limits the response size', () => {
  const request = AI.buildProviderRequest('gemini', AI.PROVIDERS.gemini.endpoint, 'gemini-test', 'secret-key', { crop: { name: 'Wheat' } });
  assert.equal(request.headers['x-goog-api-key'], 'secret-key');
  assert.equal(JSON.stringify(request.body).includes('secret-key'), false);
  assert.equal(request.body.generationConfig.maxOutputTokens, 1100);
  assert.equal(request.body.generationConfig.responseMimeType, 'application/json');
  assert.match(request.body.systemInstruction.parts[0].text, /Gemini protocol.*candidate text/i);
  assert.match(request.url, /models\/gemini-test:generateContent$/);
});

test('OpenAI-compatible providers use chat completions with bounded output', () => {
  const request = AI.buildProviderRequest('groq', AI.PROVIDERS.groq.endpoint, 'test-model', 'secret-key', { crop: { name: 'Wheat' } });
  assert.equal(request.headers.Authorization, 'Bearer secret-key');
  assert.equal(JSON.stringify(request.body).includes('secret-key'), false);
  assert.equal(request.body.max_completion_tokens, 850);
  assert.deepEqual(request.body.response_format, { type: 'json_object' });
  assert.match(request.body.messages[0].content, /Groq protocol.*final Chat Completions message content/i);
  assert.equal(request.body.model, 'test-model');
  assert.equal(AI.extractProviderText('groq', { choices: [{ message: { content: 'answer' } }] }), 'answer');
  const openrouter = AI.buildProviderRequest('openrouter', AI.PROVIDERS.openrouter.endpoint, 'test-model', 'secret-key', { crop: { name: 'Wheat' } });
  assert.equal(openrouter.body.max_tokens, 700);
  assert.deepEqual(openrouter.body.response_format, { type: 'json_object' });
  assert.deepEqual(openrouter.body.provider, { require_parameters: true });
  assert.match(openrouter.body.messages[0].content, /OpenRouter protocol.*choices\[0\]\.message\.content/i);
});

test('manual scientific research enables provider search while automatic requests stay compact and search-free', () => {
  const research = AI.buildProviderRequest('gemini', AI.PROVIDERS.gemini.endpoint, 'gemini-test', 'key', { research_mode: true, crop: { name: 'Wheat' } });
  assert.deepEqual(research.body.tools, [{ google_search: {} }]);
  assert.equal(research.body.generationConfig.maxOutputTokens, 1300);
  assert.equal(research.body.generationConfig.responseMimeType, undefined);
  const automatic = AI.buildProviderRequest('gemini', AI.PROVIDERS.gemini.endpoint, 'gemini-test', 'key', { research_mode: true, automatic: true });
  assert.equal(automatic.body.tools, undefined);
  assert.equal(automatic.body.generationConfig.maxOutputTokens, 600);
  assert.equal(automatic.body.generationConfig.responseMimeType, 'application/json');
  const groqResearch = AI.buildProviderRequest('groq', AI.PROVIDERS.groq.endpoint, 'openai/gpt-oss-20b', 'key', { research_mode: true });
  assert.equal(groqResearch.body.response_format, undefined);
  assert.match(groqResearch.body.messages[0].content, /browser search.*final message content/i);
  const openrouterResearch = AI.buildProviderRequest('openrouter', AI.PROVIDERS.openrouter.endpoint, 'test-model', 'key', { research_mode: true });
  assert.equal(openrouterResearch.body.response_format, undefined);
  assert.match(openrouterResearch.body.messages[0].content, /web search enabled.*JSON object/i);
});

test('OpenRouter and Groq research tools are bounded and unsupported Groq models are rejected', () => {
  const openrouter = AI.buildProviderRequest('openrouter', AI.PROVIDERS.openrouter.endpoint, 'test-model', 'key', { research_mode: true });
  assert.equal(openrouter.body.tools[0].type, 'openrouter:web_search');
  assert.equal(openrouter.body.tools[0].parameters.max_uses, 3);
  assert.equal(openrouter.body.max_tokens, 700);
  assert.throws(() => AI.buildProviderRequest('groq', AI.PROVIDERS.groq.endpoint, 'llama-test', 'key', { research_mode: true }), /requires a supported GPT-OSS/i);
  const groq = AI.buildProviderRequest('groq', AI.PROVIDERS.groq.endpoint, 'openai/gpt-oss-20b', 'key', { research_mode: true });
  assert.equal(groq.body.tools[0].type, 'browser_search');
  assert.equal(groq.body.tool_choice, 'required');
  assert.equal(groq.body.max_completion_tokens, 700);
});

test('provider request compaction retains farm facts and removes duplicate or unmatched soil evidence', () => {
  const context = {
    domain: 'crops', today: '2026-11-28', crop: { id: 'wheat', name: 'Wheat' },
    cycle_start_date: '2026-11-01', sowing_date: '2026-11-01', water_access: 'irrigated',
    stage: { id: 'sowing', name: 'Sowing', basis: 'observed', expected_day_after_sowing: 27 },
    data_quality_flags: ['Observed stage and cycle date differ; verify before timing work.'],
    soil: { linked_field_count: 1, profiles: [], missing: true },
    weather: { status: 'available', daily: [{ date: '2026-11-29', rain_mm: 8 }], beyond_forecast: 'Unknown' },
    crop_calendar_and_guidance: [
      { id: 'guide:wheat', status: 'active', focus: 'Establishment and water timing.', soil_fit: { constraints: ['saline'] }, priorities: ['Count plants'] },
      { id: 'field-guide:wheat', stages: [{ id: 'sowing', name: 'Sowing', start_day: 0, tasks: [{ title: 'Check stand', action: 'Count plants', check: 'Use fixed points' }] }] },
      { id: 'calendar:wheat', stage_timeline: [{ id: 'sowing', name: 'Sowing', start_day: 0, end_day: 20, date_from: '2026-11-01', date_to: '2026-11-21' }, { id: 'tillering', name: 'Tillering', start_day: 21, date_from: '2026-11-22' }], reference_calendar_stage_windows: [{ name: 'Sowing', start_day: 0, end_day: 20, date_from: '2026-11-01', date_to: '2026-11-21' }] },
      { id: 'moment:salinity', title: 'Salinity treatment', trigger: 'Saline soil', check: 'Check salt symptoms', do: 'Leach salts' },
      { id: 'moment:residue', title: 'Residue check', trigger: 'Before sowing', check: 'Estimate residue cover', do: 'Retain suitable residue' }
    ],
    decision_evidence: [
      { id: 'practice:wheat-establishment', type: 'crop and soil practice', title: 'Check seed placement', action: 'Compare seed depth and emergence at fixed points.', source_ids: ['src-wheat'] },
      { id: 'practice:wheat-salinity', type: 'crop and soil practice', title: 'Salinity treatment', action: 'Leach saline soil before sowing.', source_ids: ['src-salt'] },
      { id: 'playbook:wheat-water', type: 'decision playbook', title: 'Irrigation decision', decision_rule: 'Use root-zone depletion and available water.', decision_steps: ['Inspect soil', 'Check forecast', 'Record applied water'], source_ids: ['src-water'] },
      { id: 'fertilizer-baseline:wheat', type: 'fertilizer reference status; not a rate recommendation', title: 'Wheat fertilizer status', status: 'reference_only', decision_rule: 'No verified local numeric rate.', source_ids: ['src-fert'] },
      { id: 'operation-template:wheat', type: 'crop operation schedule; check status before action', title: 'Wheat operation schedule', tasks: Array.from({ length: 7 }, (_, i) => ({ title: `Task ${i}`, planning_detail: 'A'.repeat(300) })) }
    ],
    matching_local_source_titles: [{ id: 'src-wheat', title: 'Local wheat guide', source_url: 'https://example.org/wheat' }],
    retrieved_inhouse_evidence: [{ id: 'knowledge:wheat-1', source_id: 'src-wheat', source_url: 'https://example.org/wheat', excerpt: 'B'.repeat(3000), source_ids: ['src-wheat'] }],
    recent_structured_field_checks: [{ date: '2026-11-27', type: 'stand count' }], recent_crop_operations: [{ date: '2026-11-26', type: 'planting' }]
  };
  for (const provider of ['gemini', 'groq', 'openrouter']) {
    const endpoint = AI.PROVIDERS[provider].endpoint;
    const fit = AI.fitProviderContext(provider, endpoint, 'test-model', context);
    const request = AI.buildProviderRequest(provider, endpoint, 'test-model', 'key', fit.context);
    assert.ok(fit.promptCharacters <= fit.limit, `${provider} prompt must fit its provider budget`);
    assert.equal(fit.promptTokenEstimate, Math.ceil(fit.promptCharacters / 1.7));
    assert.ok(fit.estimatedRequestTokens <= fit.tokenBudget, `${provider} estimated input plus output must fit the request budget`);
    assert.equal(fit.estimatedRequestTokens, fit.promptTokenEstimate + fit.outputTokens);
    assert.equal(fit.context.crop.name, 'Wheat');
    assert.equal(fit.context.sowing_date, '2026-11-01');
    assert.equal(fit.context.weather.daily[0].rain_mm, 8);
    assert.equal(fit.context.crop_calendar_and_guidance.find(item => item.id === 'calendar:wheat').stage_timeline.length, 2);
    assert.deepEqual(fit.context.crop_calendar_and_guidance.find(item => item.id === 'calendar:wheat').reference_calendar_stage_windows, []);
    assert.equal(fit.context.crop_calendar_and_guidance.some(item => item.id === 'moment:salinity'), false);
    assert.equal(fit.context.crop_calendar_and_guidance.some(item => item.id === 'moment:residue'), true);
    assert.equal(fit.context.decision_evidence.some(item => item.id === 'practice:wheat-salinity'), false);
    assert.equal(fit.context.decision_evidence.some(item => item.id === 'fertilizer-baseline:wheat'), true);
    assert.equal(fit.context.decision_evidence.some(item => item.id === 'playbook:wheat-water'), true);
    assert.doesNotMatch(JSON.stringify(fit.context), /"(?:source_ids|source_id|source_url|matching_local_source_titles)"\s*:/);
    assert.ok(fit.allowedEvidence.includes('practice:wheat-establishment'));
    assert.equal(fit.allowedEvidence.includes('src-wheat'), false);
    assert.equal(fit.localEvidence.find(item => item.id === 'src-wheat')?.url, 'https://example.org/wheat');
    assert.equal(fit.localEvidence.find(item => item.id === 'practice:wheat-establishment')?.url, 'https://example.org/wheat');
    assert.ok(request.body);
  }
});

test('Gemini retries one temporary capacity failure and provider errors give actionable guidance', async () => {
  let calls = 0, retries = 0;
  const response = await AI.fetchProviderResponse('gemini', { url: 'https://example.org', headers: {}, body: {} }, new AbortController().signal, {
    fetcher: async () => ({ status: ++calls === 1 ? 503 : 200 }), pause: async () => {}, onRetry: status => { retries++; assert.equal(status, 503); }
  });
  assert.equal(response.status, 200);
  assert.equal(calls, 2);
  assert.equal(retries, 1);
  let groqCalls = 0;
  await AI.fetchProviderResponse('groq', { url: 'https://example.org', headers: {}, body: {} }, undefined, {
    fetcher: async () => ({ status: ++groqCalls === 1 ? 503 : 200 }), pause: async () => {}
  });
  assert.equal(groqCalls, 1);
  assert.match(AI.providerFailureMessage('openrouter', 402, "This request's maximum cost exceeds your available credits."), /lower-cost or free model/i);
  assert.match(AI.providerFailureMessage('groq', 413, 'tokens per minute (TPM): Limit 8000'), /organization token limit/i);
  assert.match(AI.providerFailureMessage('gemini', 503, 'high demand'), /temporarily overloaded/i);
});

test('provider research citations accept only safe HTTPS sources', () => {
  const gemini = AI.extractProviderCitations('gemini', { candidates: [{ groundingMetadata: { groundingChunks: [
    { web: { uri: 'https://www.fao.org/guide', title: 'FAO guide' } },
    { web: { uri: 'http://unsafe.example', title: 'Unsafe' } }
  ] } }] });
  assert.deepEqual(gemini.map(item => item.title), ['FAO guide']);
  const router = AI.extractProviderCitations('openrouter', { choices: [{ message: { content: 'See [trial](https://example.org/trial).', annotations: [
    { type: 'url_citation', url_citation: { url: 'https://example.org/trial', title: 'Trial result', content: 'Controlled field trial.' } }
  ] } }] });
  assert.equal(router.length, 1);
  assert.equal(router[0].url, 'https://example.org/trial');
  assert.equal(router[0].supports, 'Controlled field trial.');
});

test('livestock context uses only an explicit, anonymized record allowlist', () => {
  const context = AI.buildLivestockContext({
    today: '2026-11-27', decision: 'existing livestock group review', class_id: 'dairy', class_name: 'Milking cows & buffalo',
    species: 'Buffalo', production_goal: 'dairy', start_date: '2025-01-01',
    stage: { name: 'Adult', basis: 'record-derived estimate', age_days: 700 },
    herd: { active_head_count: 3, average_age_days: 700 },
    focus_animal: { present: true, sex: 'F', age_days: 700, stage: 'Adult', weight: { latest_kg: 420, measured_on: '2026-11-20' } },
    recent_records: [{ date: '2026-11-20', type: 'weigh', weight_kg: 420, note: 'PRIVATE EVENT NOTE', amount: 999999 }],
    lifecycle_tasks: [{ evidence_id: 'livestock-task:dairy-weekly-review:weekly-review', title: 'Weekly milk and feed review', due_date: '2026-11-28', source_ids: ['aciar-dairy-water-access-2016'], action: 'Compare recorded milk and feed measures.' }],
    location: { id: 'PK-PB-SP', label: 'South Punjab' }, weather: { daily: [] },
    weather_signals: [{ type: 'wet-housing-check', rain: 12, note: 'PRIVATE WEATHER NOTE' }],
    group_name: 'PRIVATE GROUP NAME', tag: 'PRIVATE ANIMAL TAG', notes: 'PRIVATE FREE TEXT', partnerShares: [{ name: 'PRIVATE PARTNER' }],
    financialPlan: { feedCost: 998877 }, cost: 987654, revenue: 123456,
    knowledge: { getSources: () => [] }
  });
  const serialized = JSON.stringify(context);
  assert.equal(context.domain, 'livestock');
  assert.equal(context.enterprise.species, 'Buffalo');
  assert.equal(context.herd.active_head_count, 3);
  assert.equal(context.lifecycle_tasks[0].due_date, '2026-11-28');
  assert.equal(context.existing_app_weather_signals[0].rain_mm, 12);
  assert.doesNotMatch(serialized, /PRIVATE|998877|987654|123456|partnerShares|financialPlan/);
  assert.equal(context.recent_structured_records[0].weight_kg, 420);
});

test('livestock provider request uses veterinary safety and app-derived stage/date limits', () => {
  const context = {
    domain: 'livestock', enterprise: { class_name: 'Dairy', species: 'Buffalo' },
    stage: { name: 'Adult', basis: 'record-derived estimate' },
    lifecycle_tasks: [{ title: 'Weekly milk review', due_date: '2026-11-28', date_basis: 'app recurring schedule' }]
  };
  const request = AI.buildProviderRequest('groq', AI.PROVIDERS.groq.endpoint, 'test-model', 'secret-key', context);
  const system = request.body.messages[0].content;
  assert.match(system, /Never diagnose disease or prescribe/i);
  const report = AI.normalizeReport({
    current_stage: { name: 'Pregnant', basis: 'observed', risk: 'moderate' },
    upcoming_stages: [
      { name: 'Weekly milk review', date_window: 'tomorrow', date_basis: 'guess', risk: 'low' },
      { name: 'Possible calving', date_window: '2026-12-30', date_basis: 'guess', risk: 'unknown' }
    ],
    livestock_review: { checks: ['Observe intake.'], veterinary_review: 'Ask a veterinarian if symptoms appear.' }
  }, ['livestock-task:dairy-weekly-review:weekly-review'], context);
  assert.equal(report.current_stage.name, 'Adult');
  assert.equal(report.current_stage.basis, 'record-derived estimate');
  assert.equal(report.upcoming_stages[0].date_window, '2026-11-28');
  assert.equal(report.upcoming_stages[1].date_window, 'Unknown');
  assert.match(report.upcoming_stages[1].date_basis, /no matching dated lifecycle task/i);
  assert.deepEqual(report.livestock_review.checks, ['Observe intake.']);
});

test('JSON responses are normalized and unknown evidence citations are rejected', () => {
  const parsed = AI.parseJsonResponse('```json\n{"overview":"Good start","confidence":"high","evidence_refs":["field-guide:wheat","invented"]}\n```');
  const report = AI.normalizeReport(parsed, ['field-guide:wheat']);
  assert.equal(report.overview, 'Good start');
  assert.deepEqual(report.evidence_refs, ['field-guide:wheat']);
  assert.deepEqual(report.unverified_refs, ['invented']);
  assert.equal(report.current_stage.risk, 'unknown');
});

test('JSON parser extracts one complete object from provider wrappers and rejects truncation clearly', () => {
  assert.deepEqual(AI.parseJsonResponse('Result follows: ```json\n{"overview":"A brace } in text is safe"}\n```\nDone.'), { overview: 'A brace } in text is safe' });
  assert.throws(() => AI.parseJsonResponse('{"overview":"unfinished"'), /incomplete JSON report/i);
  assert.throws(() => AI.parseJsonResponse('No JSON returned'), /did not contain a JSON report/i);
});

test('decision, alternatives and forecast impacts keep only evidence and dates supplied to the model', () => {
  const context = {
    stage: { name: 'Booting', basis: 'calendar estimate' },
    weather: { daily: [{ date: '2026-12-01' }] },
    weather_stage_alignment: [{ stage: 'Booting', forecast_days: [{ date: '2026-12-01' }] }]
  };
  const report = AI.normalizeReport({
    decision_logic: { decision: 'Delay the rate decision until the lab result is checked.', mechanism: 'Avoids applying a blanket rate to an unknown soil supply.', evidence_used: ['practice:soil-test', 'invented-ref'], limiting_factors: ['No calibrated nutrient result'] },
    confidence_basis: ['Two measured soil values are available.'],
    options: [{ name: 'Split application', type: 'alternative', condition: 'If irrigation is reliable', reason: 'Allows an in-season adjustment.', tradeoff: 'Requires another pass.', measurement: 'Crop response at fixed transects', evidence_refs: ['practice:soil-test', 'fake'] }],
    field_trial: { question: 'Does the split schedule improve crop response?', control: 'Current locally accepted practice', treatment: 'Split schedule on paired strips', measurements: ['Stand count', 'Yield at harvest'], stop_or_scale_rule: 'Scale only after a measured advantage without a quality loss.' },
    weather_review: { stage_impacts: [
      { stage: 'Booting', date: '2026-12-01', signal: 'Cool night overlaps forecast stage.', risk: 'moderate', basis: 'Supplied daily forecast' },
      { stage: 'Flowering', date: '2027-01-01', signal: 'Invented date', risk: 'high' }
    ] }
  }, ['practice:soil-test'], context, [{ title: 'Valid source', url: 'https://example.org/research', supports: 'Relevant study' }, { title: 'Unsafe source', url: 'http://bad.example' }]);
  assert.deepEqual(report.decision_logic.evidence_used, ['practice:soil-test']);
  assert.deepEqual(report.options[0].evidence_refs, ['practice:soil-test']);
  assert.equal(report.field_trial.measurements.length, 2);
  assert.equal(report.weather_review.stage_impacts.length, 1);
  assert.equal(report.weather_review.stage_impacts[0].date, '2026-12-01');
  assert.equal(report.web_sources.length, 1);
});

test('AI cannot replace the app stage or invent dates for an undated sub-stage', () => {
  const context = {
    stage: { name: 'Early growth and weeds', basis: 'calendar estimate' },
    crop_calendar_and_guidance: [{ id: 'calendar:wheat', stage_timeline: [
      { name: 'Early growth and weeds', date_from: '2026-11-20', date_to: '2026-12-01', basis: 'in-house field-guide estimate' }
    ] }]
  };
  const report = AI.normalizeReport({
    current_stage: { name: 'Flowering', basis: 'observed', risk: 'moderate' },
    upcoming_stages: [
      { name: 'Early growth and weeds', date_window: 'Tomorrow', date_basis: 'AI guess' },
      { name: 'Pollination', date_window: '2027-01-12', date_basis: 'AI guess' }
    ]
  }, ['calendar:wheat'], context);
  assert.equal(report.current_stage.name, 'Early growth and weeds');
  assert.equal(report.current_stage.basis, 'calendar estimate');
  assert.equal(report.upcoming_stages[0].date_window, '2026-11-20 to 2026-12-01');
  assert.match(report.upcoming_stages[1].date_basis, /no matching dated stage marker/i);
  assert.equal(report.upcoming_stages[1].date_window, 'Unknown');
});

test('weather context is capped to seven days and states the forecast limit', () => {
  const data = AI.weatherContext({ daily: {
    time: Array.from({ length: 10 }, (_, i) => `2026-11-${String(i + 1).padStart(2, '0')}`),
    temperature_2m_max: Array(10).fill(20), precipitation_sum: Array(10).fill(0)
  } });
  assert.equal(data.daily.length, 7);
  assert.equal(data.forecast_through, '2026-11-07');
  assert.match(data.beyond_forecast, /unknown, not a forecast/i);
});
