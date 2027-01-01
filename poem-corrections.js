// Corrects the text of published POEMs, once, when the app starts. Each entry names the
// POEM ID and the exact words to replace in a field. If an editor has since changed any of
// those words, nothing in that POEM is changed. The record as it was is first written to
// <data dir>/backups/corrected-poem-<POEM ID>.json. app_settings records that it was done.
const fs = require('fs');
const path = require('path');
const db = require('./db');
const { buildSearchText } = require('./search');

const CORRECTIONS = [
  { // Mark Ebell, 2027-01-01: the men's topical drug was clindamycin; 63% vs 35% is an NNT of 4
    poemId: 359081,
    replace: {
      title: [['NNT = 3 (StepUp)', 'NNT = 4 (StepUp)']],
      bottom_line: [['oral and topical metronidazole', 'oral metronidazole and topical clindamycin'], ['(NNT = 3)', '(NNT = 4)']],
      synopsis: [['[NNT] = 3.5)', '[NNT] = 4)']]
    }
  }
];

function correctPoems() {
  for (const c of CORRECTIONS) {
    const key = `corrected_poem_${c.poemId}`;
    if (db.prepare('SELECT 1 FROM app_settings WHERE key = ?').get(key)) continue;
    const poems = db.prepare('SELECT * FROM poems WHERE poem_id = ?').all(c.poemId);
    if (poems.length !== 1) continue;
    const [before] = poems, after = { ...before };
    let fits = true;
    for (const [field, pairs] of Object.entries(c.replace)) {
      for (const [from, to] of pairs) {
        if (String(after[field] || '').split(from).length !== 2) fits = false;
        else after[field] = after[field].replace(from, () => to);
      }
    }
    if (!fits) { console.warn(`POEM ${c.poemId}: not corrected, its text has changed.`); continue; }
    after.search_text = buildSearchText(after);
    const now = new Date().toISOString();
    const dir = path.join(db.dataDir, 'backups');
    fs.mkdirSync(dir, { recursive: true });
    fs.writeFileSync(path.join(dir, `corrected-poem-${c.poemId}.json`), JSON.stringify(before, null, 1));
    const fields = [...Object.keys(c.replace), 'search_text'];
    db.transaction(() => {
      db.prepare(`UPDATE poems SET ${fields.map(f => `${f} = @${f}`).join(', ')}, updated_at = @now WHERE id = @id`)
        .run({ ...Object.fromEntries(fields.map(f => [f, after[f]])), now, id: before.id });
      db.prepare('INSERT INTO app_settings (key, value, updated_by, updated_at) VALUES (?, ?, ?, ?)').run(key, Object.keys(c.replace).join(', '), 'app', now);
    })();
    console.log(`POEM ${c.poemId}: corrected its ${Object.keys(c.replace).join(', ')}.`);
  }
}

module.exports = { correctPoems };
