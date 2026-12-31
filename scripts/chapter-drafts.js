// Suggested edits to chapter text, drafted by Claude outside the app (one file per chapter,
// chapter-text-drafts/<id>.json) and put into Edit Chapters as tracked changes for the
// editor to accept or reject.
//
//     npm run chapter-drafts                      lists the drafts and whether each is loaded
//     npm run chapter-drafts -- load              loads those not loaded yet (Render's Shell)
//     npm run chapter-drafts -- load eee0127      loads this one, even if held or loaded before
//     npm run chapter-drafts -- show eee0127      prints the chapter as the drafts refer to it
//     npm run chapter-drafts -- check [ids]       tries the edits on the chapter; saves nothing
//     npm run chapter-drafts -- final eee0127     prints the parts changed, as if all accepted
//
// A chapter with a review in progress is never touched: save or discard that review first.
//
// A draft: { chapter, title, hold?, summary, sources: [{ id: "E1", pmid, kind, citation, meta }],
//   edits: [{ action, part, bullet, find, replace, text, sort, evidence, note }] }
// as in chapter-rules.js, but a part is named by "Section > Label" as "show" prints it, and a
// bullet by words found in it and in no other bullet of that part, so that edits still find
// their place in a chapter that has been saved since. In text, {E1} cites a source and
// {pubmed123} (any reference id of the chapter) an existing reference.
const fs = require('fs');
const path = require('path');
const db = require('../db');
const store = require('../chapter-store');
const { buildEditorState, applyEdits, itemsOf } = require('../chapter-update');
const { htmlToTree, treeText } = require('../html-tree');
const { writeChapterXml } = require('../chapter-xml-write');
const { RULES_VERSION } = require('../chapter-rules');

const DIR = path.join(__dirname, '..', 'chapter-text-drafts');
db.exec('CREATE TABLE IF NOT EXISTS chapter_text_drafts (chapter_id TEXT PRIMARY KEY, loaded_at TEXT NOT NULL)');

const flat = s => String(s || '').replace(/\s+/g, ' ').trim();
const nameOf = p => `${p.sectionLabel} > ${p.label}${p.bottomLine && p.sectionLabel !== p.label ? ' (bottom line)' : ''}`;
const read = id => JSON.parse(fs.readFileSync(path.join(DIR, `${id}.json`), 'utf8'));
const all = () => fs.readdirSync(DIR).filter(f => /^eee\d+\.json$/.test(f)).map(f => f.slice(0, -5)).sort();

// Text as a reader sees it, each citation as {reference id}.
function withKeys(t) {
  if (t.text !== undefined) return t.text;
  if (t.tag === 'a' && t.data.key) return `{${t.data.key}}`;
  if (t.tag === 'button' && t.data.sort) return ` (SORT ${t.data.sort})`;
  if (t.tag === 'tr') return `\n    | ${(t.children || []).map(c => flat(withKeys(c))).join(' | ')}`;
  return (t.children || []).map(withKeys).join('');
}

// The review state with a draft's edits placed as tracked changes; what does not fit any
// longer is listed in state.unplaced, which the editor sees above the chapter.
function build(id, draft) {
  const chapter = store.liveChapter(id);
  if (!chapter) throw new Error(`${id}: no such chapter`);
  const state = buildEditorState(chapter, { allTemplate: true });
  const items = state.parts.map(p => (p.editable ? itemsOf(htmlToTree(p.html)).map(t => flat(treeText(t))) : []));
  const number = new Map(state.references.map((r, i) => [r.id, i + 1]));
  const missing = [];
  const cites = s => String(s || '').replace(/\{((?!E\d+\})[^{}\s]+)\}/g, (m, ref) => {
    if (number.has(ref)) return `[${number.get(ref)}]`;
    missing.push(ref);
    return '';
  });
  const edits = draft.edits.map(e => {
    const i = state.parts.findIndex(p => p.editable && nameOf(p) === e.part);
    let item = '';
    if (e.bullet) {
      const hits = i < 0 ? [] : items[i].map((t, j) => [t, j]).filter(([t]) => t.includes(flat(e.bullet)));
      item = hits.length === 1 ? `P${i + 1}.${hits[0][1] + 1}` : 'P0.0';
    }
    return { action: e.action, part: i < 0 ? 'P0' : `P${i + 1}`, item, find: e.find || '', replace: cites(e.replace), text: cites(e.text), sort: e.sort || 'none', evidence: e.evidence || [], note: e.note || '' };
  });
  applyEdits(state, edits, draft.sources);
  state.summary = draft.summary;
  state.evidence = draft.sources.map(e => ({ id: e.id, kind: e.kind, citation: e.citation, pmid: e.pmid || null, poem: null }));
  state.update = { model: 'Claude', rulesVersion: RULES_VERSION, searchTerms: '', at: new Date().toISOString(), how: 'follow-up list' };
  return { state, missing, chapter };
}

// A part's tree with every tracked change accepted.
function accepted(t) {
  if (t.text !== undefined) return [t];
  if (/\btc-del\b/.test(t.cls)) return [];
  const children = (t.children || []).flatMap(accepted);
  if (t.tag === 'ins') return children;
  if (t.tag === 'li' && !flat(children.map(treeText).join(''))) return [];
  return [{ ...t, children }];
}

function check(id) {
  const draft = read(id), problems = [];
  const { state, missing, chapter } = build(id, draft);
  for (const u of state.unplaced) problems.push(`not placed (${u.reason}): ${u.action} ${u.part} ${u.item} "${flat(u.find || u.text).slice(0, 90)}"`);
  for (const m of missing) problems.push(`cites ${m}, which is not among the chapter's references`);
  for (const s of draft.sources) {
    if (!s.meta || !s.meta.title) problems.push(`${s.id}: no reference details (run scripts/chapter-draft-sources.js)`);
    if (!JSON.stringify(draft.edits).includes(`{${s.id}}`)) problems.push(`${s.id} is not cited in the text`);
  }
  for (const m of JSON.stringify(draft.edits).matchAll(/\{(E\d+)\}/g)) if (!draft.sources.some(s => s.id === m[1])) problems.push(`cites ${m[1]}, which is not in sources`);
  // As if the editor accepted everything and saved.
  const parts = state.parts.filter(p => p.editable).map(p => ({ section: p.section, tag: p.tag, tree: accepted(htmlToTree(p.html))[0] }));
  let after = null;
  try {
    const live = store.liveXml(id);
    const out = writeChapterXml(live.xml, { parts, newReferences: state.newReferences });
    after = store.convertChapter(typeof out === 'string' ? out : out.xml).chapter;
    if (after.references.length < chapter.references.length - 40) problems.push(`references fall from ${chapter.references.length} to ${after.references.length}`);
  } catch (err) { problems.push(`could not be written back: ${err.message}`); }
  return { draft, state, problems, chapter, after };
}

function show(id) {
  const chapter = store.liveChapter(id);
  const state = buildEditorState(chapter, { allTemplate: true });
  console.log(`# ${id} ${chapter.title}`);
  for (const p of state.parts) {
    if (!p.editable) continue;
    console.log(`\n### ${nameOf(p)}${p.html ? '' : '   (empty: not yet in this chapter)'}`);
    for (const t of p.html ? itemsOf(htmlToTree(p.html)) : []) console.log(`- ${withKeys(t).replace(/[ \t]+/g, ' ').trim()}`);
  }
  console.log('\n# References');
  for (const r of state.references) console.log(`{${r.id}} ${r.short}`);
  console.log('\n# Figures (algorithms already up to date)');
  for (const f of chapter.figures) {
    console.log(`\nFigure ${f.n}. ${f.title}`);
    for (const c of f.cells || []) console.log(`  [${c.id}] ${flat(treeText(htmlToTree(c.html)))} ${(c.paths || []).map(x => `-> ${flat(treeText(htmlToTree(x.html || x.label || '')))} [${x.target || x.to || ''}]`).join(' ')}`);
    if (f.notes) console.log(`  Notes: ${flat(treeText(htmlToTree([].concat(f.notes).map(n => (typeof n === 'string' ? n : n.html || '')).join(' '))))}`);
  }
}

const [cmd = 'list', ...ids] = process.argv.slice(2);
if (cmd === 'show') ids.forEach(show);
else if (cmd === 'final') {
  for (const id of ids) {
    const { state } = check(id);
    for (const p of state.parts) {
      if (!/\btc-(ins|del)\b/.test(p.html)) continue;
      console.log(`\n### ${nameOf(p)}`);
      for (const t of itemsOf(accepted(htmlToTree(p.html))[0])) console.log(`- ${withKeys(t).replace(/[ \t]+/g, ' ').trim()}`);
    }
  }
} else if (cmd === 'check') {
  let bad = 0;
  for (const id of ids.length ? ids : all()) {
    const { draft, problems, chapter } = check(id);
    console.log(`${id}  ${chapter.title}: ${draft.edits.length} edits, ${draft.sources.length} new sources${problems.length ? '' : ', all placed'}`);
    for (const p of problems) { bad++; console.log(`    ${p}`); }
  }
  process.exitCode = bad ? 1 : 0;
} else if (cmd === 'load') {
  for (const id of ids.length ? ids : all()) {
    const draft = read(id);
    const existing = store.getDraft(id);
    const busy = existing && (existing.state || ['running', 'queued'].includes(existing.job_status));
    if (busy) { console.log(`${id}  ${draft.title}: skipped, a review is already in progress (save or discard it, then load this chapter)`); continue; }
    if (!ids.length && draft.hold) { console.log(`${id}  ${draft.title}: held (${draft.hold})`); continue; }
    if (!ids.length && db.prepare('SELECT 1 FROM chapter_text_drafts WHERE chapter_id = ?').get(id)) { console.log(`${id}  ${draft.title}: loaded before`); continue; }
    const { state } = build(id, draft);
    const n = draft.edits.length, left = state.unplaced.length;
    store.saveDraft(id, state, 'Claude');
    store.setJob(id, 'done', `Claude suggested ${n} change${n === 1 ? '' : 's'} to text that no longer matched current guidelines or the chapter's figures${left ? `; ${left} could not be placed and are listed for you` : ''}.`, 'Claude');
    db.prepare('INSERT OR REPLACE INTO chapter_text_drafts (chapter_id, loaded_at) VALUES (?, ?)').run(id, new Date().toISOString());
    console.log(`${id}  ${draft.title}: loaded, ${n - left} of ${n} edits placed`);
  }
} else if (cmd === 'list') {
  for (const id of all()) {
    const draft = read(id), row = db.prepare('SELECT loaded_at FROM chapter_text_drafts WHERE chapter_id = ?').get(id);
    console.log(`${id}  ${draft.title}: ${draft.edits.length} edits, ${row ? `loaded ${row.loaded_at.slice(0, 10)}` : draft.hold ? `held (${draft.hold})` : 'not loaded'}`);
  }
} else console.log('Use: list, load, show, check or final');
