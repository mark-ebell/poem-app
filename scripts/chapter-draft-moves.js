// Before pushing changed chapter files: notes which reviews in progress can move onto them
// (chapter-draft-moves.js), comparing each with the files at origin/main.
//     npm run chapter-draft-moves
const fs = require('fs');
const path = require('path');
const crypto = require('crypto');
const { execFileSync } = require('child_process');
const store = require('../chapter-store');
const { buildEditorState } = require('../chapter-update');

const ROOT = path.join(__dirname, '..');
const FILE = path.join(ROOT, 'chapter-draft-moves.json');
const git = (...a) => execFileSync('git', a, { cwd: ROOT, encoding: 'utf8', maxBuffer: 64e6 });
const sha = s => crypto.createHash('sha256').update(s).digest('hex').slice(0, 16);
const partsOf = xml => buildEditorState(store.convertChapter(xml).chapter).parts.filter(p => p.editable);
// The bullets whose text differs, part by part; null if bullets or parts were added or removed.
function textChanges(before, after) {
  const a = partsOf(before), b = partsOf(after), out = [];
  if (a.length !== b.length) return null;
  for (let i = 0; i < a.length; i++) {
    if (a[i].section !== b[i].section || a[i].tag !== b[i].tag) return null;
    if (a[i].html === b[i].html) continue;
    const x = a[i].html.split('</li>'), y = b[i].html.split('</li>');
    if (x.length !== y.length) return null;
    out.push({ section: a[i].section, tag: a[i].tag, pairs: x.map((s, j) => [s, y[j]]).filter(([s, n]) => s !== n) });
  }
  return out;
}

const moves = fs.existsSync(FILE) ? JSON.parse(fs.readFileSync(FILE, 'utf8')) : {};
for (const f of git('diff', '--name-only', '--relative', 'origin/main', '--', 'chapters/xml').split('\n').filter(Boolean)) {
  const id = path.basename(f, '.xml');
  const before = git('show', `origin/main:./${f}`), after = fs.readFileSync(path.join(ROOT, f), 'utf8');
  const text = textChanges(before, after);
  if (!text) { console.log(`${id}: bullets added or removed; a review in progress will be marked as out of date`); delete moves[id]; continue; }
  // Reviews from still earlier files move too, unless text changes would be skipped on the way.
  const earlier = text.length ? [] : [...((moves[id] || {}).from || []), (moves[id] || {}).to];
  const from = [...new Set([...earlier, sha(before)])].filter(h => h && h !== sha(after));
  moves[id] = { from, to: sha(after), ...(text.length ? { text } : {}) };
  console.log(`${id}: reviews in progress will move to the new file${text.length ? `, with ${text.reduce((n, t) => n + t.pairs.length, 0)} text changes` : ''}`);
}
fs.writeFileSync(FILE, `${JSON.stringify(moves, null, 1)}\n`);
