const express = require('express');
const crypto = require('crypto');
const db = require('../db');
const { requireAuth, requireEditor, isReader } = require('../auth');
const { quota } = require('../limits');
const { assignDailyDate } = require('../daily-poem');
const { normalizePoemBody, toClient, toListItem, generatePoemId, REASSIGN_POETS } = require('../poem-model');
const { buildSearchText, searchPoems, poemsForExport, parseSort } = require('../search');
const { buildDocx, buildPrintHtml, buildPoemFragment, buildReaderPoemFragment } = require('../export-poems');

const router = express.Router();
router.use(requireAuth);

// Editors can use everything here. Readers can only search, print (capped)
// and open POEMs in the pop-up, see only Published POEMs, and have usage limits.

// The list carries only the short columns; the full record (reference,
// synopsis, ...) is fetched when a POEM is opened for editing.
router.get('/', requireEditor, (req, res) => {
  const rows = db.prepare(`
    SELECT id, poem_id, title, poet, publication_date, age_group, status, daily_date, created_by, created_at, source FROM poems
  `).all();
  res.json({ poems: rows.map(toListItem) });
});

// How far back to search: 1, 2, 3, 5 or 10 years; anything else means the whole database.
const parseYears = v => ([1, 2, 3, 5, 10].includes(Number(v)) ? Number(v) : null);

// Search filters: age group 1 (adults), 2 (children) or 3 (both), as on the Browse tab;
// supertype group dx, tx, sc, px or other. Anything else means no filter.
const searchFilters = src => ({
  ageCodes: /^[123]$/.test(String(src.age || '')) ? [Number(src.age)] : null,
  supertypeGroup: ['dx', 'tx', 'sc', 'px', 'other'].includes(src.supertype) ? src.supertype : null
});

// Must come before '/:id'. ?q=boolean query&whole=1|0&years=1|2|3|5|10|all
router.get('/search', quota('search'), (req, res) => {
  const result = searchPoems({ q: req.query.q, whole: req.query.whole !== '0', years: parseYears(req.query.years), sort: parseSort(req.query.sort), ...searchFilters(req.query) }, { reader: isReader(req) });
  if (result.error) return res.status(400).json({ error: result.error });
  res.json(result);
});

// Prints every POEM matching a search, in full. { q, whole, format: 'docx' | 'html' }
// 'docx' returns a Word file; 'html' returns a print-ready page (for Save as PDF).
router.post('/export', quota('download'), async (req, res) => {
  const { q, whole, format } = req.body || {};
  const years = parseYears((req.body || {}).years);
  const reader = isReader(req);
  const result = poemsForExport({ q, whole: whole !== false && whole !== '0', years, sort: parseSort((req.body || {}).sort), ...searchFilters(req.body || {}) }, { reader });
  if (result.error) return res.status(400).json({ error: result.error });

  const q1 = String(q).replace(/\s+/g, ' ').trim();
  const range = years ? `, last ${years === 1 ? 'year' : years + ' years'}` : '';
  const count = result.total > result.poems.length ? `first ${result.poems.length} of ${result.total.toLocaleString()}` : `${result.poems.length}`;
  const description = `POEMs matching: ${q1.length > 100 ? q1.slice(0, 100) + '…' : q1} (${count} POEM${result.total === 1 ? '' : 's'}${range})`;
  try {
    if (format === 'docx') {
      const buffer = await buildDocx(result.poems, { description, reader });
      res.set({
        'Content-Type': 'application/vnd.openxmlformats-officedocument.wordprocessingml.document',
        'Content-Disposition': 'attachment; filename="POEMs.docx"'
      });
      return res.send(buffer);
    }
    res.type('html').send(buildPrintHtml(result.poems, { description, reader }));
  } catch (err) {
    console.error('POEM export failed', err);
    res.status(500).json({ error: 'Could not create the document. See the server log.' });
  }
});

// Browse tab (editors): the POEMs listed for one month, in the order shown, as a Word file
// titled "POEMs written for distribution in <Month>, <year>". { ids: [...], month: 'YYYY-MM' }
const MONTHS = ['January', 'February', 'March', 'April', 'May', 'June', 'July', 'August', 'September', 'October', 'November', 'December'];
// The month's Word document (Print Word doc and Save to Google Drive on Browse POEMs):
// { ids, month: 'YYYY-MM' } -> { buffer, year, month } or { error }.
async function monthDocx(body) {
  const { ids, month } = body || {};
  const m = /^(\d{4})-(0[1-9]|1[0-2])$/.exec(String(month || ''));
  if (!m) return { error: 'Choose one year and one month.' };
  if (!Array.isArray(ids) || !ids.length || ids.length > 1000) return { error: 'No POEMs to print.' };
  const get = db.prepare('SELECT * FROM poems WHERE id = ?');
  const rows = ids.map(id => get.get(String(id))).filter(Boolean);
  if (!rows.length) return { error: 'No POEMs to print.' };
  const title = `POEMs written for distribution in ${MONTHS[Number(m[2]) - 1]}, ${m[1]}`;
  return { buffer: await buildDocx(rows, { description: title, title, internal: true }), year: m[1], month: m[2] };
}
const DOCX_TYPE = 'application/vnd.openxmlformats-officedocument.wordprocessingml.document';

router.post('/export-month', requireEditor, async (req, res) => {
  try {
    const doc = await monthDocx(req.body);
    if (doc.error) return res.status(400).json({ error: doc.error });
    res.set({
      'Content-Type': DOCX_TYPE,
      'Content-Disposition': `attachment; filename="POEMs ${doc.year}-${doc.month}.docx"`
    });
    res.send(doc.buffer);
  } catch (err) {
    console.error('Month export failed', err);
    res.status(500).json({ error: 'Could not create the document. See the server log.' });
  }
});

// The same document, saved to Google Drive in the month's PDF folder ("2027 January POEMs PDFs")
// as "POEMs for January 2027.docx", in place of an earlier copy of the same name.
router.post('/export-month/drive', requireEditor, async (req, res) => {
  const { saveToDrive, monthFolder, driveConfigured } = require('./pdf-copy');
  if (!driveConfigured()) return res.status(503).json({ error: 'Saving to Google Drive is not set up.' });
  let doc;
  try {
    doc = await monthDocx(req.body);
  } catch (err) {
    console.error('Month export failed', err);
    return res.status(500).json({ error: 'Could not create the document. See the server log.' });
  }
  if (doc.error) return res.status(400).json({ error: doc.error });
  const folder = monthFolder(doc.year, doc.month);
  const fileName = `POEMs for ${MONTHS[Number(doc.month) - 1]} ${doc.year}.docx`;
  try {
    const { url } = await saveToDrive({ folder, fileName, data: doc.buffer, mimeType: DOCX_TYPE, replace: true });
    res.json({ ok: true, folder, fileName, url });
  } catch (err) {
    res.status(502).json({ error: err.message });
  }
});

// A POEM by its POEM number (for links from textbook chapters), formatted for the pop-up.
// The few numbers used twice in the archive give the most recent POEM.
router.get('/number/:num/view', quota('view'), (req, res) => {
  const num = Number(req.params.num);
  if (!Number.isInteger(num)) return res.status(404).json({ error: 'POEM not found.' });
  const row = db.prepare(`SELECT * FROM poems WHERE poem_id = ? ${isReader(req) ? "AND status = 'Published'" : ''}
    ORDER BY publication_date DESC LIMIT 1`).get(num);
  if (!row) return res.status(404).json({ error: 'POEM not found.' });
  res.json({ html: isReader(req) ? buildReaderPoemFragment(row) : buildPoemFragment(row), id: row.id });
});

// One POEM formatted for reading in the pop-up (same layout as the printouts).
router.get('/:id/view', quota('view'), (req, res) => {
  const row = db.prepare('SELECT * FROM poems WHERE id = ?').get(req.params.id);
  if (!row || (isReader(req) && row.status !== 'Published')) return res.status(404).json({ error: 'POEM not found.' });
  res.json({ html: isReader(req) ? buildReaderPoemFragment(row) : buildPoemFragment(row), id: row.id });
});

router.get('/:id', requireEditor, (req, res) => {
  const row = db.prepare('SELECT * FROM poems WHERE id = ?').get(req.params.id);
  if (!row) return res.status(404).json({ error: 'POEM not found.' });
  res.json({ poem: toClient(row) });
});

router.post('/', requireEditor, (req, res) => {
  const { error, fields } = normalizePoemBody(req.body, null);
  if (error) return res.status(400).json({ error });
  const now = new Date().toISOString();
  const id = crypto.randomUUID();
  const poemIdTaken = db.prepare('SELECT 1 FROM poems WHERE poem_id = ?');
  const poemId = generatePoemId(n => !!poemIdTaken.get(n));
  fields.search_text = buildSearchText({ ...fields, poem_id: poemId });
  const f = { ...fields, id, poem_id: poemId, source: 'app', created_by: req.session.username, updated_by: req.session.username, created_at: now, updated_at: now };
  const cols = Object.keys(f);
  db.prepare(`INSERT INTO poems (${cols.join(', ')}) VALUES (${cols.map(c => '@' + c).join(', ')})`).run(f);
  assignDailyDate(id); // a POEM saved as Published gets its Daily InfoPOEM day
  res.status(201).json({ poem: toClient(db.prepare('SELECT * FROM poems WHERE id = ?').get(id)) });
});

router.put('/:id', requireEditor, (req, res) => {
  const existing = db.prepare('SELECT * FROM poems WHERE id = ?').get(req.params.id);
  if (!existing) return res.status(404).json({ error: 'POEM not found.' });
  const { error, fields } = normalizePoemBody(req.body, existing);
  if (error) return res.status(400).json({ error });
  // A new PubMed ID means new MeSH headings: clear them, and mesh.js looks them up again.
  if ((fields.pubmed_id || null) !== (existing.pubmed_id || null)) Object.assign(fields, { mesh_terms: null, mesh_major: null, mesh_checked_at: null });
  fields.search_text = buildSearchText({ mesh_terms: existing.mesh_terms, ...fields, id: existing.id, poem_id: existing.poem_id });
  const f = { ...fields, id: req.params.id, updated_by: req.session.username, updated_at: new Date().toISOString() };
  const assignments = Object.keys(fields).concat(['updated_by', 'updated_at']).map(c => `${c} = @${c}`).join(', ');
  db.prepare(`UPDATE poems SET ${assignments} WHERE id = @id`).run(f);
  // Daily InfoPOEM: a POEM no longer Published, or moved to another month, gives up a day
  // it has not been sent on yet; a POEM now Published gets a day (daily-poem.js).
  if (existing.daily_date && (fields.status !== 'Published' || fields.publication_date !== existing.publication_date)
      && !db.prepare('SELECT 1 FROM daily_sends WHERE send_date = ?').get(existing.daily_date)
      && !db.prepare('SELECT 1 FROM daily_recipient_sends WHERE send_date = ?').get(existing.daily_date)) {
    db.prepare('UPDATE poems SET daily_date = NULL WHERE id = ?').run(req.params.id);
  }
  assignDailyDate(req.params.id);
  res.json({ poem: toClient(db.prepare('SELECT * FROM poems WHERE id = ?').get(req.params.id)) });
});

// Browse POEMs: a POET takes over a POEM as its author. Only the 7 POETs in REASSIGN_POETS,
// only for themselves, and only while the POEM is in 'Initial authoring'.
router.post('/:id/reassign-to-me', requireEditor, (req, res) => {
  const poet = REASSIGN_POETS[req.session.username];
  if (!poet) return res.status(403).json({ error: 'Only the POETs can take over a POEM as its author.' });
  const existing = db.prepare('SELECT id, status, poet FROM poems WHERE id = ?').get(req.params.id);
  if (!existing) return res.status(404).json({ error: 'POEM not found.' });
  if (existing.status !== 'Initial authoring') {
    return res.status(409).json({ error: `This POEM is "${existing.status}", so its author can no longer be changed here.` });
  }
  if (existing.poet !== poet) {
    db.prepare('UPDATE poems SET poet = ?, updated_by = ?, updated_at = ? WHERE id = ?')
      .run(poet, req.session.username, new Date().toISOString(), existing.id);
    console.log(`POEM ${existing.id}: author changed from ${existing.poet || '(none)'} to ${poet} by ${req.session.username}`);
  }
  res.json({ poem: toListItem(db.prepare('SELECT * FROM poems WHERE id = ?').get(existing.id)) });
});

router.delete('/:id', requireEditor, (req, res) => {
  const result = db.prepare('DELETE FROM poems WHERE id = ?').run(req.params.id);
  if (result.changes === 0) return res.status(404).json({ error: 'POEM not found.' });
  res.json({ ok: true });
});

module.exports = router;
