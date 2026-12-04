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

// The items whose text has no enrichment yet, or has changed since, and are not in a batch
// that is still running.
function pending(kinds = KINDS) {
  const busy = new Set();
  for (const b of db.prepare("SELECT items FROM ai_batches WHERE status = 'submitted'").all()) {
    for (const it of JSON.parse(b.items)) busy.add(`${it.kind}/${it.id}`);
  }
  const out = [];
  for (const kind of kinds) {
    const done = store.enrichedHashes(kind);
    for (const it of items(kind)) {
      if (done.get(it.id) !== it.hash && !busy.has(`${kind}/${it.id}`)) out.push(it);
    }
  }
  return out;
}

async function start({ kinds = KINDS, note = 'manual' } = {}) {
  if (!process.env.ANTHROPIC_API_KEY) throw new Error('The server has no Anthropic API key (ANTHROPIC_API_KEY).');
  const list = pending(kinds).slice(0, MAX_ITEMS_PER_BATCH);
  if (!list.length) return { submitted: 0 };
  const index = list.map((it, i) => ({ cid: `i${i}`, kind: it.kind, id: it.id, hash: it.hash }));
  const created = await new Anthropic().messages.batches.create({ requests: list.map((it, i) => requestFor(it, `i${i}`)) });
  db.prepare("INSERT INTO ai_batches (batch_id, items, status, submitted_at, note) VALUES (?, ?, 'submitted', ?, ?)")
    .run(created.id, JSON.stringify(index), store.now(), note);
  return { submitted: list.length, batchId: created.id };
}

// Collects every submitted batch that has ended. Returns how many items were enriched.
async function check() {
  const open = db.prepare("SELECT * FROM ai_batches WHERE status = 'submitted'").all();
  if (!open.length) return { enriched: 0 };
  const client = new Anthropic();
  let enriched = 0;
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
      .run(store.now(), `${b.note || ''}; ${ok} enriched, ${failed} failed`.replace(/^; /, ''), b.id);
    console.log(`AI enrichment batch ${b.batch_id}: ${ok} enriched, ${failed} failed.`);
    enriched += ok;
  }
  if (enriched) {
    // New text to describe: bring the embeddings up to date too (if Voyage is set up).
    require('./ai-semantic').embedPending().catch(err => console.error('Embedding after enrichment failed:', err.message));
  }
  return { enriched };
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
  const batches = db.prepare('SELECT batch_id, status, submitted_at, finished_at, note, json_array_length(items) AS n FROM ai_batches ORDER BY id DESC LIMIT 5').all();
  return { model: MODEL, kinds, batches, auto: process.env.AI_ENRICH_AUTO !== 'off' };
}

// Every 10 minutes: collect ended batches; once a day, send the items added or changed since
// (only after a first full run has finished, so nothing is spent until the administrator
// starts it).
let lastDaily = null;
function startTimer() {
  const tick = async () => {
    try {
      await check();
      const day = new Date().toISOString().slice(0, 10);
      const ranBefore = db.prepare("SELECT 1 FROM ai_batches WHERE status = 'ended'").get();
      const running = db.prepare("SELECT 1 FROM ai_batches WHERE status = 'submitted'").get();
      if (process.env.AI_ENRICH_AUTO !== 'off' && process.env.ANTHROPIC_API_KEY && ranBefore && !running && lastDaily !== day) {
        lastDaily = day;
        const r = await start({ note: 'daily' });
        if (r.submitted) console.log(`AI enrichment: sent ${r.submitted} new or changed item(s).`);
      }
    } catch (err) {
      console.error('AI enrichment check failed:', err.message);
    }
  };
  setTimeout(tick, 60 * 1000).unref();
  setInterval(tick, 10 * 60 * 1000).unref();
}

module.exports = { start, check, status, pending, startTimer, requestFor, refreshPoemSearchText, MODEL, SYSTEM, SCHEMA };

if (require.main === module) {
  require('dotenv').config({ path: require('path').join(__dirname, '.env') });
  const [cmd, ...rest] = process.argv.slice(2);
  const kinds = rest.filter(k => KINDS.includes(k));
  (async () => {
    if (cmd === 'start') console.log(await start({ kinds: kinds.length ? kinds : KINDS }));
    else if (cmd === 'check') console.log(await check());
    else console.log(JSON.stringify(status(), null, 2));
    process.exit(0);
  })().catch(err => { console.error(err.message); process.exit(1); });
}
