// Removes extra copies of a POEM, once, when the app starts. Each entry names the POEM ID,
// the issue of the copy to keep and the issues of the copies to remove. Nothing is removed
// unless there is exactly one copy to keep. The removed records are first written to
// <data dir>/backups/removed-poems-<POEM ID>.json. app_settings records that it was done.
const fs = require('fs');
const path = require('path');
const db = require('./db');

const DUPLICATES = [
  { poemId: 377238, keep: '2022-02', remove: ['2021-12', '2022-09'] } // Mark Ebell, 2026-12-30
];

function removeDuplicatePoems() {
  for (const d of DUPLICATES) {
    const key = `removed_duplicates_${d.poemId}`;
    if (db.prepare('SELECT 1 FROM app_settings WHERE key = ?').get(key)) continue;
    const copies = db.prepare('SELECT * FROM poems WHERE poem_id = ?').all(d.poemId);
    const extra = copies.filter(p => d.remove.includes(p.publication_date));
    if (!extra.length || copies.filter(p => p.publication_date === d.keep).length !== 1) continue;
    const dir = path.join(db.dataDir, 'backups');
    fs.mkdirSync(dir, { recursive: true });
    fs.writeFileSync(path.join(dir, `removed-poems-${d.poemId}.json`), JSON.stringify(extra, null, 1));
    db.transaction(() => {
      for (const p of extra) db.prepare('DELETE FROM poems WHERE id = ?').run(p.id);
      db.prepare('INSERT INTO app_settings (key, value, updated_by, updated_at) VALUES (?, ?, ?, ?)')
        .run(key, extra.map(p => p.publication_date).join(', '), 'app', new Date().toISOString());
    })();
    console.log(`POEM ${d.poemId}: kept the ${d.keep} copy, removed ${extra.map(p => p.publication_date).join(' and ')}.`);
  }
}

module.exports = { removeDuplicatePoems };
