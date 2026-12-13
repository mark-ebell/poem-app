// The study library (Edit Chapter tab, editors only): PDFs of studies and guidelines that the
// editors want worked into future chapter updates (Mark, 2026-12-13).
//
// Uploading: the browser reads each PDF's text (pdf.js, as on the Upload tab) and sends the PDF,
// then its text, page by page (routes/chapter-library.js). The PDF is kept on the data disk
// (DATA_DIR/library/<sha256>.pdf), its text gzipped in the database.
//
// Matching: files are named by disease ("Breast cancer RCT 12-26.pdf"; "No chapter ..." for
// none). Claude Sonnet reads each name and the first page, picks the chapter or chapters (from
// all chapter titles), says what it is (study, review, guideline) and writes its citation; the
// citation is then looked up in PubMed (pmid-check.js), as for POEM uploads. Editors can change
// the chapters and the type.
//
// Chapter updates (chapter-update.js gatherEvidence, for a single update and the monthly
// batch): the chapter's PDFs not yet used in one of its updates are added to the evidence,
// without relevance screening (the editors chose them).
//   - Studies and reviews: the abstract first. Haiku reads each abstract with the chapter's
//     title and asks for the full article only when the abstract is not enough (Mark: "first
//     just read the abstract and only read full article if needed"). The full article goes
//     without its reference list, up to STUDY_WORDS words.
//   - Guidelines: the whole guideline up to GUIDELINE_WORDS words; a longer one is sent as its
//     first pages plus the pages with the most recommendations, up to that limit, and the
//     editor is told which pages Claude read.
// When the update's suggestions arrive, each PDF is marked as used for that chapter (and how
// much was read); "Use again" clears that.
const fs = require('fs');
const path = require('path');
const crypto = require('crypto');
const zlib = require('zlib');
const Anthropic = require('@anthropic-ai/sdk');
const db = require('./db');
const store = require('./chapter-store');
const pm = require('./pubmed');
const { checkPmid } = require('./pmid-check');
const { formatAuthors } = require('./chapter-xml-write');

const DIR = path.join(db.dataDir, 'library');
fs.mkdirSync(DIR, { recursive: true });

const HAIKU = 'claude-haiku-5-5';
// Matching names to 810 chapter titles: Haiku missed obvious ones in testing (a skin abscess
// guideline filed under acne); Sonnet costs a few cents per 20 files, once per file.
const MATCH_MODEL = 'claude-sonnet-5-5';
const STUDY_WORDS = 20000;      // about 27,000 tokens: the whole of nearly any trial report
const GUIDELINE_WORDS = 30000;  // about 40,000 tokens
const FIRST_PAGES = 6;          // of a long guideline, always read (summary, key recommendations)
const MATCH_GROUP = 20;         // files per matching request
const KINDS = ['study', 'review', 'guideline', 'other'];
const KIND_LABEL = { study: 'Study', review: 'Review', guideline: 'Practice guideline', other: 'Other' };

db.exec(`
  CREATE TABLE IF NOT EXISTS library_files (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    name TEXT NOT NULL,           -- the file's own name
    hash TEXT NOT NULL UNIQUE,    -- sha256 of the PDF, also its name on disk
    size INTEGER NOT NULL,
    pages INTEGER NOT NULL DEFAULT 0,
    words INTEGER NOT NULL DEFAULT 0,  -- 0 with pages: no text could be read (a scanned PDF)
    text BLOB,                    -- gzipped JSON array of the pages' text
    status TEXT NOT NULL,         -- 'text' (waiting for its text), 'new' (to be matched), 'ready', 'failed'
    kind TEXT,                    -- study, review, guideline, other
    citation TEXT,
    pmid TEXT,
    meta TEXT,                    -- JSON: the reference's parts (from PubMed) or { citation }
    note TEXT,
    uploaded_by TEXT,
    uploaded_at TEXT NOT NULL
  );
  CREATE TABLE IF NOT EXISTS library_links (
    file_id INTEGER NOT NULL,
    chapter_id TEXT NOT NULL,
    set_by TEXT NOT NULL,         -- 'Claude' (matched from the name) or the editor
    used_at TEXT,                 -- when an update of this chapter used it
    used_how TEXT,                -- what was read: 'abstract', 'full text', 'pages 1-6, 14 of 120'
    PRIMARY KEY (file_id, chapter_id)
  );
  CREATE INDEX IF NOT EXISTS idx_library_links_chapter ON library_links(chapter_id);
`);

const now = () => new Date().toISOString();
const fileOnDisk = hash => path.join(DIR, `${hash}.pdf`);
const countWords = s => (String(s).match(/\S+/g) || []).length;
const pagesOf = row => (row.text ? JSON.parse(zlib.gunzipSync(row.text).toString('utf8')) : []);
const titles = () => new Map(store.chapterIndex().map(c => [c.id, c.title]));

// ---------- Adding and removing files ----------
// Step 1: the PDF itself. Returns { id, duplicate, needText }.
function addPdf(name, pdf, user) {
  if (!Buffer.isBuffer(pdf) || pdf.length < 5 || pdf.subarray(0, 5).toString() !== '%PDF-') throw new Error('That is not a PDF file.');
  const clean = String(name || '').replace(/[\\/\u0000-\u001f]+/g, ' ').replace(/\s+/g, ' ').trim().slice(0, 200) || 'study.pdf';
  const hash = crypto.createHash('sha256').update(pdf).digest('hex');
  const existing = db.prepare('SELECT id, status FROM library_files WHERE hash = ?').get(hash);
  if (existing) return { id: existing.id, duplicate: existing.status !== 'text', needText: existing.status === 'text' };
  fs.writeFileSync(fileOnDisk(hash), pdf);
  const info = db.prepare("INSERT INTO library_files (name, hash, size, status, uploaded_by, uploaded_at) VALUES (?, ?, ?, 'text', ?, ?)")
    .run(clean, hash, pdf.length, user, now());
  return { id: info.lastInsertRowid, duplicate: false, needText: true };
}

// Step 2: its text, one string per page (as the browser read it).
function addText(id, pages) {
  const row = db.prepare('SELECT id FROM library_files WHERE id = ?').get(id);
  if (!row) throw new Error('That file is not in the library.');
  if (!Array.isArray(pages) || pages.length > 3000) throw new Error('No page text was sent.');
  pages = pages.map(p => String(p || '').replace(/[ \t]+/g, ' ').replace(/\n{3,}/g, '\n\n').trim());
  const words = pages.reduce((n, p) => n + countWords(p), 0);
  db.prepare("UPDATE library_files SET pages = ?, words = ?, text = ?, status = 'new', note = ? WHERE id = ?")
    .run(pages.length, words, zlib.gzipSync(JSON.stringify(pages)), words ? null : 'No text could be read from this PDF (probably a scanned image), so chapter updates cannot use it.', id);
  scheduleMatching();
}

function removeFile(id) {
  const row = db.prepare('SELECT hash FROM library_files WHERE id = ?').get(id);
  if (!row) return false;
  db.prepare('DELETE FROM library_links WHERE file_id = ?').run(id);
  db.prepare('DELETE FROM library_files WHERE id = ?').run(id);
  fs.rmSync(fileOnDisk(row.hash), { force: true });
  return true;
}

function pdfPath(id) {
  const row = db.prepare('SELECT name, hash FROM library_files WHERE id = ?').get(id);
  return row && { name: row.name, file: fileOnDisk(row.hash) };
}

// ---------- The list ----------
function list() {
  const t = titles();
  const links = new Map();
  for (const l of db.prepare('SELECT * FROM library_links ORDER BY chapter_id').all()) {
    if (!links.has(l.file_id)) links.set(l.file_id, []);
    links.get(l.file_id).push({ id: l.chapter_id, title: t.get(l.chapter_id) || l.chapter_id, setBy: l.set_by, usedAt: l.used_at, usedHow: l.used_how });
  }
  const files = db.prepare('SELECT id, name, size, pages, words, status, kind, citation, pmid, note, uploaded_by, uploaded_at FROM library_files ORDER BY name COLLATE NOCASE').all()
    .map(f => ({ id: f.id, name: f.name, size: f.size, pages: f.pages, words: f.words, status: f.status, kind: f.kind, citation: f.citation, pmid: f.pmid,
      note: f.note, uploadedBy: f.uploaded_by, uploadedAt: f.uploaded_at, chapters: links.get(f.id) || [] }));
  return { files, bytes: files.reduce((n, f) => n + f.size, 0), matching: matchingRunning || files.some(f => f.status === 'new') };
}

function setChapters(id, chapterIds, user) {
  if (!db.prepare('SELECT id FROM library_files WHERE id = ?').get(id)) throw new Error('That file is not in the library.');
  const wanted = [...new Set((chapterIds || []).map(c => String(c).toLowerCase()))];
  for (const c of wanted) if (!store.known(c)) throw new Error(`Chapter ${c} not found.`);
  const have = new Map(db.prepare('SELECT * FROM library_links WHERE file_id = ?').all(id).map(l => [l.chapter_id, l]));
  db.transaction(() => {
    for (const c of have.keys()) if (!wanted.includes(c)) db.prepare('DELETE FROM library_links WHERE file_id = ? AND chapter_id = ?').run(id, c);
    for (const c of wanted) if (!have.has(c)) db.prepare('INSERT INTO library_links (file_id, chapter_id, set_by) VALUES (?, ?, ?)').run(id, c, user);
  })();
}

function setKind(id, kind) {
  if (!KINDS.includes(kind)) throw new Error('Unknown type.');
  db.prepare('UPDATE library_files SET kind = ? WHERE id = ?').run(kind, id);
}

// "Use again": the next update of the chapter reads the file again.
function useAgain(id, chapterId) {
  db.prepare('UPDATE library_links SET used_at = NULL, used_how = NULL WHERE file_id = ? AND chapter_id = ?').run(id, String(chapterId).toLowerCase());
}

function matchAgain(id) {
  db.prepare("UPDATE library_files SET status = 'new', note = NULL WHERE id = ? AND status IN ('failed', 'ready') AND text IS NOT NULL").run(id);
  db.prepare("DELETE FROM library_links WHERE file_id = ? AND set_by = 'Claude' AND used_at IS NULL").run(id);
  scheduleMatching();
}

// ---------- Matching files to chapters (Claude Haiku) ----------
const MATCH_SYSTEM = `You file PDFs of new research for the editors of Essential Evidence, an evidence-based clinical reference for primary care with one chapter per condition. Each PDF is a study, review or practice guideline that an editor wants worked into a chapter at its next update. For each file you are given its file name and the text of its first page; the chapters are listed below as "id | title".

For each file:
- chapters: the id of the chapter the editor meant, as a list. The file name usually begins with the condition (e.g. "Breast cancer RCT 12-26.pdf" or "Heart failure - dapagliflozin inpt HF.pdf"), often abbreviated or loosely worded (T2DM, UC, CA, "MS"); a date such as "12-26" or "Jan 26" is when it was added. Use the first page to choose between related chapters (e.g. heart failure with reduced or preserved ejection fraction; type 1 or type 2 diabetes). Give two or three chapters only when the file is clearly about each of them (e.g. "Crohns and UC" names two conditions). Give an empty list when the name begins with "No chapter", or when no chapter is about the file's subject.
- kind: "guideline" for a practice guideline, consensus statement or set of recommendations; "review" for a systematic review, meta-analysis or review article; "study" for a trial, cohort, case-control, diagnostic accuracy or other original study; "other" for anything else.
- citation: the article's reference in AMA style from the first page (authors, up to 6 then "et al."; title; journal abbreviation; year;volume(issue):pages), leaving out any part you cannot find; an empty string if the first page shows no title.

Return one result for every file number given.`;

const MATCH_SCHEMA = {
  type: 'object', additionalProperties: false, required: ['results'],
  properties: { results: { type: 'array', items: { type: 'object', additionalProperties: false, required: ['n', 'chapters', 'kind', 'citation'],
    properties: { n: { type: 'integer' }, chapters: { type: 'array', items: { type: 'string' } }, kind: { type: 'string', enum: KINDS }, citation: { type: 'string' } } } } }
};

let matchTimer = null, matchingRunning = false, matchAgainAfter = false;
function scheduleMatching(delay = 3000) {
  clearTimeout(matchTimer);
  matchTimer = setTimeout(() => { matchNew().catch(err => console.error('Study library matching failed', err)); }, delay);
}

async function matchNew() {
  if (matchingRunning) { matchAgainAfter = true; return; }
  if (!process.env.ANTHROPIC_API_KEY) return;
  matchingRunning = true;
  try {
    for (;;) {
      const group = db.prepare("SELECT * FROM library_files WHERE status = 'new' ORDER BY id LIMIT ?").all(MATCH_GROUP);
      if (!group.length) break;
      await matchGroup(group);
    }
  } finally {
    matchingRunning = false;
    if (matchAgainAfter) { matchAgainAfter = false; scheduleMatching(500); }
  }
}

async function matchGroup(group) {
  const t = titles();
  const chapterList = [...t].map(([id, title]) => `${id} | ${title}`).join('\n');
  const files = group.map((f, i) => `[${i + 1}] File name: ${f.name}\nFirst page:\n${(pagesOf(f)[0] || '(no text)').slice(0, 1500)}`).join('\n\n');
  let results;
  try {
    const resp = await new Anthropic().messages.create({
      model: MATCH_MODEL,
      max_tokens: 8000,
      thinking: { type: 'between_tools' }, // Sonnet 5.5's "no thinking" (it uses no tools here)
      // The chapter list is the same for every request: cached after the first.
      system: [{ type: 'text', text: `${MATCH_SYSTEM}\n\n<chapters>\n${chapterList}\n</chapters>`, cache_control: { type: 'ephemeral' } }],
      messages: [{ role: 'user', content: `<files>\n${files}\n</files>` }],
      output_config: { format: { type: 'json_schema', schema: MATCH_SCHEMA } }
    }, { timeout: 120000, maxRetries: 2 });
    if (resp.stop_reason !== 'end_turn') throw new Error(`Claude stopped (${resp.stop_reason}).`);
    results = JSON.parse(resp.content.filter(c => c.type === 'text').map(c => c.text).join('')).results;
    console.log(`Study library: matched ${group.length} files; ${MATCH_MODEL} tokens in ${resp.usage.input_tokens} (cached ${resp.usage.cache_read_input_tokens || 0}), out ${resp.usage.output_tokens}`);
  } catch (err) {
    console.error('Study library matching failed', err.message);
    const fail = db.prepare("UPDATE library_files SET status = 'failed', note = ? WHERE id = ?");
    for (const f of group) fail.run('Could not be matched to a chapter (Claude could not be reached). Press Match again, or choose the chapter yourself.', f.id);
    return;
  }
  const byN = new Map(results.map(r => [r.n, r]));
  for (const [i, f] of group.entries()) {
    const r = byN.get(i + 1) || { chapters: [], kind: 'other', citation: '' };
    const chapters = [...new Set(r.chapters.map(c => String(c).toLowerCase()))].filter(c => t.has(c)).slice(0, 3);
    let citation = r.citation.trim() || null, pmid = null, meta = citation ? { citation } : null;
    // The article in PubMed, from a DOI on its first pages or the citation's title (pmid-check.js).
    if (f.words) {
      try {
        const found = await checkPmid({ text: pagesOf(f).slice(0, 3).join('\n'), claudeId: '', reference: citation || '' });
        if (found.pmid && found.article) {
          const a = found.article;
          pmid = found.pmid;
          citation = pm.amaRuns(a).map(x => x.text).join('');
          meta = { authors: formatAuthors(a.authors), title: a.title, source: a.journal, pubdate: a.year, volume: a.volume, pages: a.pages };
        }
      } catch (err) {
        console.warn(`Study library: PubMed lookup for "${f.name}" failed: ${err.message}`);
      }
    }
    db.transaction(() => {
      const editorSet = db.prepare("SELECT COUNT(*) AS n FROM library_links WHERE file_id = ? AND set_by != 'Claude'").get(f.id).n;
      if (!editorSet) {
        db.prepare("DELETE FROM library_links WHERE file_id = ? AND set_by = 'Claude' AND used_at IS NULL").run(f.id);
        for (const c of chapters) db.prepare("INSERT OR IGNORE INTO library_links (file_id, chapter_id, set_by) VALUES (?, ?, 'Claude')").run(f.id, c);
      }
      db.prepare("UPDATE library_files SET status = 'ready', kind = COALESCE(kind, ?), citation = ?, pmid = ?, meta = ? WHERE id = ?")
        .run(r.kind, citation, pmid, meta ? JSON.stringify(meta) : null, f.id);
    })();
  }
}

// ---------- What a chapter update reads ----------
// The abstract: from "Abstract" (or "Summary", or a structured abstract's "Background") on the
// first two pages to the introduction or key words; else the start of the first page.
function abstractOf(pages) {
  const t = pages.slice(0, 2).join('\n');
  const start = t.search(/\b(?:Abstract|ABSTRACT|Summary|SUMMARY)\b|\bBACKGROUND\b|(?:^|\n)\s*Background\b/);
  let s = start >= 0 ? t.slice(start) : t;
  const end = s.slice(150).search(/(?:^|\n)\s*(?:\d\.?\s*)?(?:Introduction|INTRODUCTION|Key ?words|KEY ?WORDS|Keywords|KEYWORDS)\b/);
  if (end >= 0) s = s.slice(0, end + 150);
  return s.replace(/\s+/g, ' ').trim().slice(0, 3500);
}

// The text without its reference list (the last "References" heading in the second half).
function withoutReferences(text) {
  let cut = -1;
  for (const m of text.matchAll(/(?:^|\n)\s*(?:References|REFERENCES|Bibliography|Literature Cited)\s*(?:\n|$)/g)) if (m.index > text.length / 2) cut = m.index;
  return cut > 0 ? text.slice(0, cut) : text;
}

const firstWords = (text, n) => {
  const words = text.match(/\S+/g) || [];
  return { text: words.slice(0, n).join(' '), all: words.length <= n };
};

function studyText(pages) {
  const { text, all } = firstWords(withoutReferences(pages.join('\n\n')), STUDY_WORDS);
  return { text, how: all ? 'full text' : `full text, first ${STUDY_WORDS.toLocaleString('en-US')} words` };
}

// Page numbers as ranges: 1-6, 14, 20-21.
function ranges(nums) {
  const out = [];
  for (const n of nums) {
    const last = out[out.length - 1];
    if (last && n === last[1] + 1) last[1] = n; else out.push([n, n]);
  }
  return out.map(([a, b]) => (a === b ? `${a}` : `${a}-${b}`)).join(', ');
}

function guidelineText(pages) {
  const clean = pages.map(p => p.replace(/\s+/g, ' ').trim());
  const total = clean.reduce((n, p) => n + countWords(p), 0);
  if (total <= GUIDELINE_WORDS) return { text: clean.map((p, i) => `[Page ${i + 1}] ${p}`).join('\n'), how: 'whole guideline' };
  const score = p => (p.match(/recommend/gi) || []).length + 2 * (p.match(/\b(?:strong|weak|conditional) recommendation|\bgrade [A-D]\b|\blevel of evidence\b|\bquality of evidence\b|\bcertainty of evidence\b/gi) || []).length;
  const chosen = new Set();
  let words = 0;
  const take = i => { const w = countWords(clean[i]); if (words + w > GUIDELINE_WORDS) return false; chosen.add(i); words += w; return true; };
  for (let i = 0; i < Math.min(FIRST_PAGES, clean.length); i++) take(i);
  clean.map((p, i) => ({ i, s: score(p) })).filter(x => x.s > 0 && !chosen.has(x.i)).sort((a, b) => b.s - a.s || a.i - b.i).forEach(x => take(x.i));
  const order = [...chosen].sort((a, b) => a - b);
  return { text: order.map(i => `[Page ${i + 1}] ${clean[i]}`).join('\n'), how: `pages ${ranges(order.map(i => i + 1))} of ${clean.length}` };
}

const FULL_SYSTEM = `You help the editors of Essential Evidence, an evidence-based clinical reference for primary care, update one chapter. An editor has chosen each article below to be worked into the chapter. Another model will update the chapter, and you decide for each article whether it can do that from the abstract alone or needs the full article.

Ask for the full article (full: true) when the abstract leaves out something the chapter would need: the main results as numbers (event rates in each group, an effect size with its confidence interval, or sensitivity, specificity and likelihood ratios for a diagnostic study); important harms or adverse effects; results for a subgroup that matters in primary care; dosing or how the intervention was given; or when the abstract text below is missing, garbled or is not an abstract at all. Otherwise the abstract is enough (full: false). Return a decision for every number given.`;

const FULL_SCHEMA = {
  type: 'object', additionalProperties: false, required: ['decisions'],
  properties: { decisions: { type: 'array', items: { type: 'object', additionalProperties: false, required: ['n', 'full'],
    properties: { n: { type: 'integer' }, full: { type: 'boolean' } } } } }
};

// Which studies need their full article. If Haiku can't answer, the full article is read, so no
// result is missed.
async function needFullText(items, title) {
  if (!items.length) return new Set();
  const all = new Set(items.map((_, i) => i));
  if (!process.env.ANTHROPIC_API_KEY) return all;
  const list = items.map((it, i) => `[${i + 1}] ${it.citation || it.name}\n${it.abstract || '(no abstract found)'}`).join('\n\n');
  try {
    const resp = await new Anthropic().messages.create({
      model: HAIKU,
      max_tokens: 2000,
      thinking: { type: 'disabled' },
      system: FULL_SYSTEM,
      messages: [{ role: 'user', content: `<chapter title="${String(title).replace(/"/g, "'")}"/>\n\n<articles>\n${list}\n</articles>` }],
      output_config: { format: { type: 'json_schema', schema: FULL_SCHEMA } }
    }, { timeout: 60000, maxRetries: 2 });
    if (resp.stop_reason !== 'end_turn') return all;
    const { decisions } = JSON.parse(resp.content.filter(c => c.type === 'text').map(c => c.text).join(''));
    const abstractOnly = new Set(decisions.filter(d => d.full === false).map(d => d.n - 1));
    return new Set([...all].filter(i => !abstractOnly.has(i)));
  } catch (err) {
    console.warn(`Study library: full-text decision failed, reading every article in full (${err.message})`);
    return all;
  }
}

// The evidence items for a chapter update: its library PDFs not yet used for this chapter.
async function evidenceFor(chapterId, title, progress = () => {}) {
  const rows = db.prepare(`SELECT f.* FROM library_files f JOIN library_links l ON l.file_id = f.id
    WHERE l.chapter_id = ? AND l.used_at IS NULL AND f.status = 'ready' AND f.words > 0 ORDER BY f.id`).all(chapterId);
  if (!rows.length) return [];
  progress(`Reading ${rows.length} PDF${rows.length === 1 ? '' : 's'} from the study library…`);
  const items = rows.map(f => {
    const pages = pagesOf(f);
    return { f, pages, name: f.name, citation: f.citation || f.name.replace(/\.pdf$/i, ''), abstract: abstractOf(pages) };
  });
  const studies = items.filter(it => it.f.kind !== 'guideline');
  const full = await needFullText(studies, title);
  return items.map(it => {
    let body, how;
    if (it.f.kind === 'guideline') ({ text: body, how } = guidelineText(it.pages));
    else if (full.has(studies.indexOf(it))) ({ text: body, how } = studyText(it.pages));
    else { body = it.abstract; how = 'abstract'; }
    const meta = it.f.meta ? JSON.parse(it.f.meta) : { citation: it.citation };
    return {
      kind: `Editors' study library: ${KIND_LABEL[it.f.kind] || 'Study'}`,
      pmid: it.f.pmid || null,
      refId: `library${it.f.id}`,
      citation: it.citation,
      abstract: `[${how === 'abstract' ? 'Abstract' : how === 'whole guideline' ? 'Whole guideline' : how === 'full text' ? 'Full article' : `Part of the document: ${how}`}, from the PDF "${it.name}"]\n${body}`,
      meta,
      library: { file: it.f.id, how }
    };
  });
}

// After an update's suggestions are in: the chapter's library PDFs it read are used.
function markUsed(chapterId, evidence) {
  const set = db.prepare('UPDATE library_links SET used_at = ?, used_how = ? WHERE file_id = ? AND chapter_id = ?');
  const at = now();
  for (const e of evidence || []) if (e.library) set.run(at, e.library.how, e.library.file, chapterId);
}

// Chapter id -> { files, unused }, for the chapter list.
function counts() {
  const out = {};
  for (const r of db.prepare(`SELECT l.chapter_id AS id, COUNT(*) AS files, SUM(l.used_at IS NULL AND f.words > 0) AS unused
    FROM library_links l JOIN library_files f ON f.id = l.file_id GROUP BY l.chapter_id`).all()) out[r.id] = { files: r.files, unused: r.unused };
  return out;
}

// Files left unmatched when the server stopped are matched now.
if (db.prepare("SELECT COUNT(*) AS n FROM library_files WHERE status = 'new'").get().n) scheduleMatching(10000);

module.exports = { addPdf, addText, removeFile, pdfPath, list, setChapters, setKind, useAgain, matchAgain, evidenceFor, markUsed, counts,
  abstractOf, studyText, guidelineText, KINDS };
