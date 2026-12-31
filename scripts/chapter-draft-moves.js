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
const editable = xml => JSON.stringify(buildEditorState(store.convertChapter(xml).chapter).parts.filter(p => p.editable).map(p => [p.section, p.tag, p.html]));

const moves = fs.existsSync(FILE) ? JSON.parse(fs.readFileSync(FILE, 'utf8')) : {};
for (const f of git('diff', '--name-only', '--relative', 'origin/main', '--', 'chapters/xml').split('\n').filter(Boolean)) {
  const id = path.basename(f, '.xml');
  const before = git('show', `origin/main:./${f}`), after = fs.readFileSync(path.join(ROOT, f), 'utf8');
  if (editable(before) !== editable(after)) { console.log(`${id}: editable text changed too; a review in progress will be marked as out of date`); delete moves[id]; continue; }
  const from = [...new Set([...((moves[id] || {}).from || []), (moves[id] || {}).to, sha(before)])].filter(h => h && h !== sha(after));
  moves[id] = { from, to: sha(after) };
  console.log(`${id}: reviews in progress will move to the new file`);
}
fs.writeFileSync(FILE, `${JSON.stringify(moves, null, 1)}\n`);
