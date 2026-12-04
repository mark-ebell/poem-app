// The prompt (Claude's instructions) for updating a chapter with new evidence: the Update with
// Claude button on the Edit Chapter tab and the monthly batch (chapter-update.js,
// chapter-batch.js). The built-in default is chapter-rules.js SYSTEM. An administrator can
// save a new version on the Upload tab (routes/admin.js); the newest saved version is used,
// and every save is kept with who saved it and when. A version with no text means "back to
// the built-in default". The form of Claude's answer (chapter-rules.js SCHEMA) stays fixed.
const db = require('./db');
const { SYSTEM, RULES_VERSION } = require('./chapter-rules');

const NAME = 'chapter_update';
const DEFAULT_PROMPT = SYSTEM;
const MAX_LENGTH = 40000;

// Words the edits are read by (chapter-update.js applyEdits): a prompt without them would
// leave Claude not knowing how to suggest a change.
const REQUIRED_WORDS = ['delete_item', 'replace_text', 'insert_item', 'add_table_row', '{E'];

const latest = db.prepare('SELECT * FROM prompt_versions WHERE name = ? ORDER BY id DESC LIMIT 1');

// { text, custom, savedBy, savedAt, rulesVersion }: custom is false while the built-in
// default is in use. rulesVersion is recorded with each review, so its prompt can be traced.
function current() {
  const row = latest.get(NAME);
  if (!row || row.text === null) {
    return { text: DEFAULT_PROMPT, custom: false, savedBy: row ? row.saved_by : null, savedAt: row ? row.saved_at : null, rulesVersion: RULES_VERSION };
  }
  return { text: row.text, custom: true, savedBy: row.saved_by, savedAt: row.saved_at, rulesVersion: `${RULES_VERSION}+saved-prompt-${row.id}` };
}

const missingWords = text => REQUIRED_WORDS.filter(w => !text.includes(w));

// Saves a new version (text) or goes back to the default (text null). Throws if the text is unusable.
function save(text, username) {
  if (text !== null) {
    text = String(text).replace(/\r\n/g, '\n').trim();
    if (!text) throw new Error('The prompt is empty.');
    if (text.length > MAX_LENGTH) throw new Error(`The prompt is too long (more than ${MAX_LENGTH.toLocaleString()} characters).`);
    const missing = missingWords(text);
    if (missing.length) throw new Error(`The prompt must still explain how to suggest changes: keep ${missing.map(w => `"${w}"`).join(', ')}.`);
    if (text === DEFAULT_PROMPT) text = null;
  }
  db.prepare('INSERT INTO prompt_versions (name, text, saved_by, saved_at) VALUES (?, ?, ?, ?)')
    .run(NAME, text, username, new Date().toISOString());
  return current();
}

// The most recent saves, newest first.
function history(limit = 20) {
  return db.prepare('SELECT id, text, saved_by, saved_at FROM prompt_versions WHERE name = ? ORDER BY id DESC LIMIT ?')
    .all(NAME, limit)
    .map(r => ({ id: r.id, text: r.text === null ? DEFAULT_PROMPT : r.text, isDefault: r.text === null, savedBy: r.saved_by, savedAt: r.saved_at }));
}

module.exports = { DEFAULT_PROMPT, REQUIRED_WORDS, current, save, history };
