// Storage for the AI help with searching (ai-enrich.js, ai-semantic.js, ai-query.js).
//
//   ai_enrichment   for each POEM, chapter and risk score: clinical questions it answers and extra
//                   search terms (synonyms, abbreviations, plain-language words), written once by
//                   Claude. They are added to what the keyword search looks through.
//   ai_embeddings   for each item, a list of numbers describing its meaning (Voyage AI), so a
//                   search can find items about the same thing in other words.
//   ai_cache        answers worth keeping: a search's own embedding, a rewritten search.
//   ai_summary      for each POEM, a 2-3 sentence plain summary written by Claude, shown under
//                   its title in the search results (the down arrow).
//   ai_batches      the batches sent to Claude (Message Batches API) and their state; job is
//                   'enrich' (questions and terms) or 'summary'.
//   ai_daily        how many paid calls of each kind were made today (for the daily caps).
const crypto = require('crypto');
const db = require('./db');

db.exec(`CREATE TABLE IF NOT EXISTS ai_enrichment (
  kind TEXT NOT NULL, item_id TEXT NOT NULL, source_hash TEXT NOT NULL,
  questions TEXT, terms TEXT, model TEXT, created_at TEXT NOT NULL,
  PRIMARY KEY (kind, item_id)
)`);
db.exec(`CREATE TABLE IF NOT EXISTS ai_embeddings (
  kind TEXT NOT NULL, item_id TEXT NOT NULL, source_hash TEXT NOT NULL,
  model TEXT NOT NULL, vector BLOB NOT NULL, created_at TEXT NOT NULL,
  PRIMARY KEY (kind, item_id)
)`);
db.exec(`CREATE TABLE IF NOT EXISTS ai_cache (
  key TEXT PRIMARY KEY, value BLOB NOT NULL, created_at TEXT NOT NULL
)`);
db.exec(`CREATE TABLE IF NOT EXISTS ai_batches (
  id INTEGER PRIMARY KEY AUTOINCREMENT, batch_id TEXT NOT NULL, items TEXT NOT NULL,
  status TEXT NOT NULL, submitted_at TEXT NOT NULL, finished_at TEXT, note TEXT
)`);
if (!db.prepare('PRAGMA table_info(ai_batches)').all().some(c => c.name === 'job')) {
  db.exec("ALTER TABLE ai_batches ADD COLUMN job TEXT NOT NULL DEFAULT 'enrich'");
}
db.exec(`CREATE TABLE IF NOT EXISTS ai_summary (
  poem_id TEXT PRIMARY KEY, source_hash TEXT NOT NULL, summary TEXT NOT NULL, model TEXT, created_at TEXT NOT NULL
)`);
db.exec(`CREATE TABLE IF NOT EXISTS ai_daily (day TEXT NOT NULL, kind TEXT NOT NULL, n INTEGER NOT NULL, PRIMARY KEY (day, kind))`);

const hash = text => crypto.createHash('sha1').update(String(text)).digest('hex');
const now = () => new Date().toISOString();

// ---------- Enrichment ----------
const getEnrichment = db.prepare('SELECT questions, terms FROM ai_enrichment WHERE kind = ? AND item_id = ?');
// The extra searchable text for an item ('' if none): its questions and terms, one per line.
function enrichmentText(kind, id) {
  const row = getEnrichment.get(kind, String(id));
  if (!row) return '';
  const list = v => { try { return JSON.parse(v || '[]'); } catch { return []; } };
  return [...list(row.questions), ...list(row.terms)].join('\n');
}
function saveEnrichment(kind, id, sourceHash, { questions, terms }, model) {
  db.prepare(`INSERT INTO ai_enrichment (kind, item_id, source_hash, questions, terms, model, created_at) VALUES (?, ?, ?, ?, ?, ?, ?)
    ON CONFLICT(kind, item_id) DO UPDATE SET source_hash = excluded.source_hash, questions = excluded.questions,
    terms = excluded.terms, model = excluded.model, created_at = excluded.created_at`)
    .run(kind, String(id), sourceHash, JSON.stringify(questions || []), JSON.stringify(terms || []), model, now());
}
const enrichedHashes = kind => new Map(db.prepare('SELECT item_id, source_hash FROM ai_enrichment WHERE kind = ?').all(kind).map(r => [r.item_id, r.source_hash]));

// ---------- POEM summaries ----------
function saveSummary(id, sourceHash, summary, model) {
  db.prepare(`INSERT INTO ai_summary (poem_id, source_hash, summary, model, created_at) VALUES (?, ?, ?, ?, ?)
    ON CONFLICT(poem_id) DO UPDATE SET source_hash = excluded.source_hash, summary = excluded.summary,
    model = excluded.model, created_at = excluded.created_at`).run(String(id), sourceHash, summary, model, now());
}
const summaryHashes = () => new Map(db.prepare('SELECT poem_id, source_hash FROM ai_summary').all().map(r => [r.poem_id, r.source_hash]));
const getSummary = id => (db.prepare('SELECT summary FROM ai_summary WHERE poem_id = ?').get(String(id)) || {}).summary || null;

// ---------- Embeddings ----------
const toBlob = floats => Buffer.from(new Float32Array(floats).buffer);
const fromBlob = buf => new Float32Array(buf.buffer, buf.byteOffset, buf.byteLength / 4);
function saveEmbedding(kind, id, sourceHash, model, floats) {
  db.prepare(`INSERT INTO ai_embeddings (kind, item_id, source_hash, model, vector, created_at) VALUES (?, ?, ?, ?, ?, ?)
    ON CONFLICT(kind, item_id) DO UPDATE SET source_hash = excluded.source_hash, model = excluded.model,
    vector = excluded.vector, created_at = excluded.created_at`)
    .run(kind, String(id), sourceHash, model, toBlob(floats), now());
}
const embeddedHashes = (kind, model) => new Map(db.prepare('SELECT item_id, source_hash FROM ai_embeddings WHERE kind = ? AND model = ?').all(kind, model).map(r => [r.item_id, r.source_hash]));
const allEmbeddings = (kind, model) => db.prepare('SELECT item_id, vector FROM ai_embeddings WHERE kind = ? AND model = ?').all(kind, model)
  .map(r => ({ id: r.item_id, vector: fromBlob(r.vector) }));

// ---------- Cache ----------
const MAX_CACHE = 50000;
function cacheGet(key) {
  const row = db.prepare('SELECT value FROM ai_cache WHERE key = ?').get(key);
  return row ? row.value : null;
}
function cacheSet(key, value) {
  db.prepare('INSERT OR REPLACE INTO ai_cache (key, value, created_at) VALUES (?, ?, ?)').run(key, value, now());
}
function pruneCache() {
  const n = db.prepare('SELECT COUNT(*) AS n FROM ai_cache').get().n;
  if (n > MAX_CACHE) db.prepare('DELETE FROM ai_cache WHERE key IN (SELECT key FROM ai_cache ORDER BY created_at LIMIT ?)').run(n - MAX_CACHE);
}

// ---------- Daily caps on paid calls ----------
const today = () => new Date().toISOString().slice(0, 10);
// Counts one call of this kind; false (and not counted) if today's cap is already reached.
function underDailyCap(kind, max) {
  const day = today();
  const row = db.prepare('SELECT n FROM ai_daily WHERE day = ? AND kind = ?').get(day, kind);
  if (row && row.n >= max) return false;
  db.prepare('INSERT INTO ai_daily (day, kind, n) VALUES (?, ?, 1) ON CONFLICT(day, kind) DO UPDATE SET n = n + 1').run(day, kind);
  return true;
}
const usedToday = kind => (db.prepare('SELECT n FROM ai_daily WHERE day = ? AND kind = ?').get(today(), kind) || {}).n || 0;

module.exports = {
  db, hash, now, enrichmentText, saveEnrichment, enrichedHashes, saveSummary, summaryHashes, getSummary,
  saveEmbedding, embeddedHashes, allEmbeddings, cacheGet, cacheSet, pruneCache, underDailyCap, usedToday,
  toBlob, fromBlob
};
