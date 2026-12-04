// AI enrichment for search: Claude reads each POEM, chapter and risk score once and writes
// the clinical questions it answers and extra search terms (synonyms, abbreviations, plain
// words, drug names and classes). They are stored in ai_enrichment (ai-store.js) and added to
// what the keyword search looks through, so a search finds an item even when it uses other
// words than the item does. Nothing is shown to readers.
//
// Sent as one batch (Message Batches API: half price; usually done within an hour) with
// Claude Haiku 5.5, the least expensive model. The first full run (about 9,500 items) costs
// roughly $1-2. The administrator starts it on the Upload tab (or: npm run ai-enrich -- start).
// After that, every day the server sends a small batch of the items added or changed
// (AI_ENRICH_AUTO=off on Render turns that off). Every 10 minutes it collects ended batches.
//   npm run ai-enrich -- start [poem|chapter|tool ...]
//   npm run ai-enrich -- status
//   npm run ai-enrich -- check     (collect ended batches now)
//   npm run ai-enrich -- summaries (send the POEMs without a summary now)
//
// The same way, Claude writes a 2-3 sentence plain summary of each Published POEM (job
// 'summary'), shown under its title in the search results. About $0.50 for all 8,000+ POEMs;
// the server sends the first run by itself, then new and changed POEMs daily
// (AI_SUMMARY=off on Render turns that off).
const Anthropic = require('@anthropic-ai/sdk');
const store = require('./ai-store');
const { items, KINDS } = require('./ai-items');

const db = store.db;
const MODEL = 'claude-haiku-5-5';
const MAX_ITEMS_PER_BATCH = 20000;

const SYSTEM = `You help the search engine of InfoRetriever, an evidence-based medicine resource for primary care clinicians, find the right items. You are given one item: a POEM (a synopsis of a research study), a chapter, or a risk score.

Return:
- questions: 3 to 5 clinical questions this item answers, phrased the way a busy clinician would type them into a search box: short and plain, using common abbreviations where natural.
- terms: 8 to 20 search terms a clinician might use to look for this item that may not appear in its text: synonyms, abbreviations and their expansions, plain-language words, generic and common brand names of drugs it studies, drug classes, and broader or narrower names of its conditions.

Include only terms that truly describe what this item is about. Do not add conditions, drugs, tests or outcomes the item does not address, and do not add study-design jargon unless it is the topic. Each question and term on its own, no explanations.`;

const SCHEMA = {
  type: 'object',
  properties: {
    questions: { type: 'array', items: { type: 'string' } },
    terms: { type: 'array', items: { type: 'string' } }
  },
  required: ['questions', 'terms'],
  additionalProperties: false
};

const SUMMARY_SYSTEM = `You write the short summaries shown under each POEM's title in the search results of InfoRetriever, an evidence-based medicine resource for primary care clinicians. A POEM is a synopsis of one research study.

Write 2 or 3 plain sentences, under 70 words in all: who was studied and how (kind of study, number of patients), what was compared, and the main result, with the key numbers when the text gives them. Use only what the text says; do not add advice or conclusions of your own. No preamble, no heading, no title: start straight with the summary.`;

function summaryRequestFor(item, cid) {
  return {
    custom_id: cid,
    params: {
      model: MODEL,
      max_tokens: 400,
      thinking: { type: 'disabled' },
      system: SUMMARY_SYSTEM,
      messages: [{ role: 'user', content: item.text }]
    }
  };
}

// The two jobs sent as batches: what each covers, how each request is made, and how each
// result is kept.
const JOBS = {
  enrich: { kinds: KINDS, request: (it, cid) => requestFor(it, cid), done: kind => store.enrichedHashes(kind) },
  summary: { kinds: ['poem'], request: (it, cid) => summaryRequestFor(it, cid), done: () => store.summaryHashes() }
};

const clean = (list, max, maxLen) => [...new Set((Array.isArray(list) ? list : [])
  .map(s => String(s).replace(/\s+/g, ' ').trim()).filter(s => s && s.length <= maxLen))].slice(0, max);

function requestFor(item, cid) {
  return {
    custom_id: cid,
    params: {
      model: MODEL,
      max_tokens: 1024,
      thinking: { type: 'disabled' }, // a short listing task; no need to pay for reasoning
      system: SYSTEM,
      messages: [{ role: 'user', content: item.text }],
      output_config: { format: { type: 'json_schema', schema: SCHEMA } }
    }
  };
}

// The items with no result of this job yet, or whose text has changed since, and are not in a
// batch of this job that is still running.
function pending(kinds = KINDS, job = 'enrich') {
  const busy = new Set();
  for (const b of db.prepare("SELECT items FROM ai_batches WHERE status = 'submitted' AND job = ?").all(job)) {
    for (const it of JSON.parse(b.items)) busy.add(`${it.kind}/${it.id}`);
  }
  const out = [];
  for (const kind of kinds.filter(k => JOBS[job].kinds.includes(k))) {
    const done = JOBS[job].done(kind);
    for (const it of items(kind)) {
      if (done.get(it.id) !== it.hash && !busy.has(`${kind}/${it.id}`)) out.push(it);
    }
  }
  return out;
}

async function start({ kinds = KINDS, note = 'manual', job = 'enrich', limit = MAX_ITEMS_PER_BATCH } = {}) {
  if (!process.env.ANTHROPIC_API_KEY) throw new Error('The server has no Anthropic API key (ANTHROPIC_API_KEY).');
  const list = pending(kinds, job).slice(0, Math.min(limit, MAX_ITEMS_PER_BATCH));
  if (!list.length) return { submitted: 0 };
  const index = list.map((it, i) => ({ cid: `i${i}`, kind: it.kind, id: it.id, hash: it.hash }));
  const created = await new Anthropic().messages.batches.create({ requests: list.map((it, i) => JOBS[job].request(it, `i${i}`)) });
  db.prepare("INSERT INTO ai_batches (batch_id, items, status, submitted_at, note, job) VALUES (?, ?, 'submitted', ?, ?, ?)")
    .run(created.id, JSON.stringify(index), store.now(), note, job);
  return { submitted: list.length, batchId: created.id };
}

// Collects every submitted batch that has ended. Returns how many items were enriched.
async function check() {
  const open = db.prepare("SELECT * FROM ai_batches WHERE status = 'submitted'").all();
  if (!open.length) return { enriched: 0, summarized: 0 };
  const client = new Anthropic();
  let enriched = 0, summarized = 0;
  for (const b of open) {
    const info = await client.messages.batches.retrieve(b.batch_id);
    if (info.processing_status !== 'ended') continue;
    const byCid = new Map(JSON.parse(b.items).map(it => [it.cid, it]));
    let ok = 0, failed = 0;
    const changedPoems = [];
    for await (const r of await client.messages.batches.results(b.batch_id)) {
      const it = byCid.get(r.custom_id);
      if (!it) continue;
      if (r.result.type !== 'succeeded' || r.result.message.stop_reason === 'refusal') { failed++; continue; }
      const text = r.result.message.content.filter(c => c.type === 'text').map(c => c.text).join('');
      if (b.job === 'summary') {
        const summary = text.replace(/\s+/g, ' ').trim();
        if (!summary || summary.length > 800) { failed++; continue; }
        store.saveSummary(it.id, it.hash, summary, MODEL);
        ok++;
        continue;
      }
      let parsed;
      try { parsed = JSON.parse(text); } catch { failed++; continue; }
      store.saveEnrichment(it.kind, it.id, it.hash, {
        questions: clean(parsed.questions, 5, 200), terms: clean(parsed.terms, 20, 80)
      }, MODEL);
      if (it.kind === 'poem') changedPoems.push(it.id);
      ok++;
    }
    refreshPoemSearchText(changedPoems);
    db.prepare("UPDATE ai_batches SET status = 'ended', finished_at = ?, note = ? WHERE id = ?")
      .run(store.now(), `${b.note || ''}; ${ok} ${b.job === 'summary' ? 'summarized' : 'enriched'}, ${failed} failed`.replace(/^; /, ''), b.id);
    console.log(`AI ${b.job} batch ${b.batch_id}: ${ok} done, ${failed} failed.`);
    if (b.job === 'summary') summarized += ok; else enriched += ok;
  }
  if (enriched) {
    // New text to describe: bring the embeddings up to date too (if Voyage is set up).
    require('./ai-semantic').embedPending().catch(err => console.error('Embedding after enrichment failed:', err.message));
  }
  return { enriched, summarized };
}

// The POEMs' searchable text includes their enrichment (search.js buildSearchText).
function refreshPoemSearchText(ids) {
  if (!ids.length) return;
  const { buildSearchText } = require('./search');
  const get = db.prepare('SELECT * FROM poems WHERE id = ?');
  const set = db.prepare('UPDATE poems SET search_text = ? WHERE id = ?');
  db.transaction(() => { for (const id of ids) { const row = get.get(id); if (row) set.run(buildSearchText(row), row.id); } })();
}

function status() {
  const kinds = {};
  for (const kind of KINDS) {
    const list = items(kind);
    const done = store.enrichedHashes(kind);
    const current = list.filter(it => done.get(it.id) === it.hash).length;
    kinds[kind] = { total: list.length, enriched: current, waiting: list.length - current };
  }
  const batches = db.prepare('SELECT batch_id, job, status, submitted_at, finished_at, note, json_array_length(items) AS n FROM ai_batches ORDER BY id DESC LIMIT 5').all();
  const poems = items('poem'), sums = store.summaryHashes();
  const summaries = { total: poems.length, done: poems.filter(it => sums.get(it.id) === it.hash).length, auto: process.env.AI_SUMMARY !== 'off' };
  return { model: MODEL, kinds, batches, auto: process.env.AI_ENRICH_AUTO !== 'off', summaries };
}

// Every 10 minutes: collect ended batches; once a day, send the items added or changed since
// (only after a first full run has finished, so nothing is spent until the administrator
// starts it). The POEM summaries need no first start: the first run (about $0.50) and then
// new and changed POEMs are sent once a day unless AI_SUMMARY=off.
let lastDaily = null, lastSummaryDay = null;
function startTimer() {
  const tick = async () => {
    try {
      await check();
      const day = new Date().toISOString().slice(0, 10);
      const ranBefore = db.prepare("SELECT 1 FROM ai_batches WHERE status = 'ended' AND job = 'enrich'").get();
      const running = db.prepare("SELECT 1 FROM ai_batches WHERE status = 'submitted' AND job = 'enrich'").get();
      if (process.env.AI_ENRICH_AUTO !== 'off' && process.env.ANTHROPIC_API_KEY && ranBefore && !running && lastDaily !== day) {
        lastDaily = day;
        const r = await start({ note: 'daily' });
        if (r.submitted) console.log(`AI enrichment: sent ${r.submitted} new or changed item(s).`);
      }
      const summarizing = db.prepare("SELECT 1 FROM ai_batches WHERE status = 'submitted' AND job = 'summary'").get();
      if (process.env.AI_SUMMARY !== 'off' && process.env.ANTHROPIC_API_KEY && !summarizing && lastSummaryDay !== day) {
        lastSummaryDay = day;
        const r = await start({ job: 'summary', kinds: ['poem'], note: 'summaries' });
        if (r.submitted) console.log(`POEM summaries: sent ${r.submitted} POEM(s).`);
      }
    } catch (err) {
      console.error('AI enrichment check failed:', err.message);
    }
  };
  setTimeout(tick, 60 * 1000).unref();
  setInterval(tick, 10 * 60 * 1000).unref();
}

module.exports = { start, check, status, pending, startTimer, requestFor, summaryRequestFor, refreshPoemSearchText, MODEL, SYSTEM, SCHEMA, SUMMARY_SYSTEM };

if (require.main === module) {
  require('dotenv').config({ path: require('path').join(__dirname, '.env') });
  const [cmd, ...rest] = process.argv.slice(2);
  const kinds = rest.filter(k => KINDS.includes(k));
  (async () => {
    if (cmd === 'start') console.log(await start({ kinds: kinds.length ? kinds : KINDS }));
    else if (cmd === 'check') console.log(await check());
    else if (cmd === 'summaries') console.log(await start({ job: 'summary', kinds: ['poem'] }));
    else console.log(JSON.stringify(status(), null, 2));
    process.exit(0);
  })().catch(err => { console.error(err.message); process.exit(1); });
}
