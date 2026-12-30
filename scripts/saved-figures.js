// Lists the chapters saved in Edit Chapters whose figures differ from those in the chapter
// files (run it in Render's Shell): a saved version wins over the file, so figures updated
// in the files do not reach these chapters by themselves.   npm run saved-figures
const db = require('../db');
const fs = require('fs');
const path = require('path');
const store = require('../chapter-store');
const { convertChapter, loadCalculatorLabels } = require('../chapter-convert');
const labels = loadCalculatorLabels();
const sig = f => JSON.stringify([f.title, f.cells.map(c => [c.html, c.paths]), f.notes]);
let n = 0;
for (const { chapter_id: id } of db.prepare('SELECT DISTINCT chapter_id FROM chapter_versions ORDER BY chapter_id').all()) {
  const file = path.join(__dirname, '..', 'chapters', 'xml', `${id}.xml`);
  if (!fs.existsSync(file)) continue;
  const saved = store.liveChapter(id);
  const mine = new Map(saved.figures.map(f => [f.id, sig(f)]));
  const theirs = new Map(convertChapter(fs.readFileSync(file, 'utf8'), labels).chapter.figures.map(f => [f.id, sig(f)]));
  const diff = [...new Set([...mine.keys(), ...theirs.keys()])].filter(k => mine.get(k) !== theirs.get(k));
  if (diff.length) { n++; console.log(`${id}  ${saved.title}: ${diff.join(', ')}`); }
}
console.log(n ? `${n} saved chapter(s) with other figures than the files.` : 'No saved chapter has other figures than the files.');
