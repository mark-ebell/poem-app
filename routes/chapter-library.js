// The study library on the Edit Chapter tab (chapter-library.js), editors only.
const express = require('express');
const fs = require('fs');
const { requireEditor } = require('../auth');
const db = require('../db');
const library = require('../chapter-library');

const router = express.Router();
router.use(requireEditor);

const displayName = req => {
  const u = db.prepare('SELECT display_name FROM users WHERE id = ?').get(req.session.userId);
  return (u && u.display_name) || req.session.username;
};
const fileId = req => Number.parseInt(req.params.id, 10);
const fail = (res, err, status = 400) => res.status(status).json({ error: err.message });

router.get('/', (req, res) => res.json(library.list()));

// Step 1 of an upload: the PDF (body), its name in ?name=.
router.post('/files', express.raw({ type: () => true, limit: '80mb' }), (req, res) => {
  try {
    res.json(library.addPdf(req.query.name, req.body, displayName(req)));
  } catch (err) { fail(res, err); }
});

// Step 2: its text, { pages: [...] }.
router.put('/files/:id/text', (req, res) => {
  try {
    library.addText(fileId(req), req.body && req.body.pages);
    res.json({ ok: true });
  } catch (err) { fail(res, err); }
});

router.get('/files/:id/pdf', (req, res) => {
  const f = library.pdfPath(fileId(req));
  if (!f || !fs.existsSync(f.file)) return res.status(404).json({ error: 'File not found.' });
  res.set('Content-Type', 'application/pdf');
  res.set('Content-Disposition', `inline; filename*=UTF-8''${encodeURIComponent(f.name)}`);
  res.sendFile(f.file);
});

router.put('/files/:id', (req, res) => {
  try {
    const { chapters, kind } = req.body || {};
    if (chapters) library.setChapters(fileId(req), chapters, displayName(req));
    if (kind) library.setKind(fileId(req), kind);
    res.json({ ok: true });
  } catch (err) { fail(res, err); }
});

router.post('/files/:id/use-again', (req, res) => {
  library.useAgain(fileId(req), (req.body || {}).chapter || '');
  res.json({ ok: true });
});

router.post('/files/:id/match-again', (req, res) => {
  library.matchAgain(fileId(req));
  res.json({ ok: true });
});

router.delete('/files/:id', (req, res) => {
  if (!library.removeFile(fileId(req))) return res.status(404).json({ error: 'File not found.' });
  res.json({ ok: true });
});

module.exports = router;
