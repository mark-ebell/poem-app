// Search by meaning ("semantic search"). Voyage AI turns each POEM, chapter and risk score into
// a list of numbers (an embedding) that describes what it is about; a search is turned into
// one the same way, and the items whose numbers are closest are about the same thing, even if
// they share no words with the search. The site-search route blends these with the keyword
// results (routes/site-search.js).
//
// Needs VOYAGE_API_KEY on Render (a Voyage AI account; https://dash.voyageai.com). Without it
// everything here is off and search works as before. AI_SEARCH=off turns all AI search help off.
// Cost: about 10 million tokens to embed everything once, inside Voyage's 200 million free
// tokens; a search is ~10 tokens. Searches already seen are answered from ai_cache, and
// VOYAGE_DAILY_MAX (default 20,000) caps new ones per day.
const store = require('./ai-store');
const { items, KINDS } = require('./ai-items');

const MODEL = 'voyage-4';
const DIM = 512;
const API = process.env.VOYAGE_API_URL || 'https://api.voyageai.com/v1/embeddings'; // (another address only for testing)
const PER_REQUEST = 100; // inputs per call (each item is under ~1,500 tokens; the limit is 320,000 tokens)

const enabled = () => !!process.env.VOYAGE_API_KEY && process.env.AI_SEARCH !== 'off';

async function embed(texts, inputType, timeoutMs = 60000) {
  const ctrl = new AbortController();
  const timer = setTimeout(() => ctrl.abort(), timeoutMs);
  try {
    const resp = await fetch(API, {
      method: 'POST',
      signal: ctrl.signal,
      headers: { Authorization: `Bearer ${process.env.VOYAGE_API_KEY}`, 'Content-Type': 'application/json' },
      body: JSON.stringify({ input: texts, model: MODEL, input_type: inputType, output_dimension: DIM })
    });
    const data = await resp.json().catch(() => ({}));
    if (!resp.ok) throw new Error(`Voyage AI: ${data.detail || data.error || resp.status}`);
    return data.data.sort((a, b) => a.index - b.index).map(d => normalize(d.embedding));
  } finally {
    clearTimeout(timer);
  }
}

function normalize(v) {
  let s = 0;
  for (const x of v) s += x * x;
  const n = Math.sqrt(s) || 1;
  return v.map(x => x / n);
}

// What is embedded for an item: its text plus its enrichment (the questions it answers).
function embedText(it) {
  const extra = store.enrichmentText(it.kind, it.id);
  return extra ? `${it.text}\nQuestions and terms:\n${extra}` : it.text;
}

// Embeds every item that has no embedding yet, or whose text (or enrichment) has changed.
let embedding = null;
function embedPending(kinds = KINDS) {
  if (!enabled()) return Promise.resolve({ embedded: 0, off: true });
  if (embedding) return embedding; // one run at a time
  embedding = (async () => {
    let total = 0;
    try {
      for (const kind of kinds) {
        const done = store.embeddedHashes(kind, MODEL);
        const todo = items(kind).map(it => { const text = embedText(it); return { it, text, hash: store.hash(text) }; })
          .filter(x => done.get(x.it.id) !== x.hash);
        for (let i = 0; i < todo.length; i += PER_REQUEST) {
          const chunk = todo.slice(i, i + PER_REQUEST);
          const vectors = await embed(chunk.map(x => x.text), 'document');
          store.db.transaction(() => chunk.forEach((x, j) => store.saveEmbedding(kind, x.it.id, x.hash, MODEL, vectors[j])))();
          total += chunk.length;
        }
        if (todo.length) { indexes.delete(kind); console.log(`Embedded ${todo.length} ${kind}(s) for search by meaning.`); }
      }
      return { embedded: total };
    } finally {
      embedding = null;
    }
  })();
  return embedding;
}

// In memory: each kind's vectors in one array, for fast comparison (~10,000 x 512 numbers = 20 MB).
const indexes = new Map();
function indexFor(kind) {
  if (!indexes.has(kind)) {
    const rows = store.allEmbeddings(kind, MODEL);
    const matrix = new Float32Array(rows.length * DIM);
    rows.forEach((r, i) => matrix.set(r.vector, i * DIM));
    indexes.set(kind, { ids: rows.map(r => r.id), matrix });
  }
  return indexes.get(kind);
}

const normQuery = q => String(q || '').toLowerCase().replace(/[“”"]/g, '').replace(/\s+/g, ' ').trim();

// The embedding of a search (cached), or null if it can't be had quickly.
async function queryVector(q) {
  if (!enabled()) return null;
  const key = `qv:${MODEL}:${DIM}:${normQuery(q)}`;
  const kept = store.cacheGet(key);
  if (kept) return store.fromBlob(kept);
  if (!store.underDailyCap('voyage-query', Number(process.env.VOYAGE_DAILY_MAX) || 20000)) return null;
  try {
    const [v] = await embed([normQuery(q)], 'query', 2500);
    store.cacheSet(key, store.toBlob(v));
    return Float32Array.from(v);
  } catch (err) {
    console.error('Search by meaning skipped:', err.message);
    return null;
  }
}

// The k items of a kind closest in meaning to the search vector: [{ id, score }], score from
// -1 to 1 (higher is closer).
function nearest(kind, qv, k = 50) {
  const { ids, matrix } = indexFor(kind);
  const scores = new Array(ids.length);
  for (let i = 0; i < ids.length; i++) {
    let s = 0;
    const off = i * DIM;
    for (let d = 0; d < DIM; d++) s += matrix[off + d] * qv[d];
    scores[i] = { id: ids[i], score: s };
  }
  return scores.sort((a, b) => b.score - a.score).slice(0, k);
}

function status() {
  const out = { enabled: enabled(), model: MODEL, searchesToday: store.usedToday('voyage-query'), kinds: {} };
  for (const kind of KINDS) out.kinds[kind] = store.embeddedHashes(kind, MODEL).size;
  return out;
}

module.exports = { enabled, embedPending, queryVector, nearest, status, normQuery, MODEL, DIM };
