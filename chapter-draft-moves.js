// When a deploy changes a chapter's file only outside the text edited in Edit Chapters
// (numbered tables, special topics, references), a review in progress moves onto the new
// file: it gets the new read-only parts and references, and keeps every edit. Without this
// the editor would be told that someone else saved the chapter.
//
// chapter-draft-moves.json: { <chapter>: { from: [hashes of the earlier files], to: hash } },
// written by scripts/chapter-draft-moves.js, which checks that the editable text is the same.
const fs = require('fs');
const path = require('path');
const db = require('./db');
const store = require('./chapter-store');
const { buildEditorState } = require('./chapter-update');

function moveState(state, fresh) {
  const place = (parts, p) => parts.filter(q => q.section === p.section && q.tag === p.tag && q.label === p.label);
  // Read-only parts are taken from the new file, matched by position within the same name.
  const sameReadOnly = state.parts.filter(p => !p.editable).length === fresh.parts.filter(p => !p.editable).length;
  if (sameReadOnly) {
    const next = fresh.parts.filter(p => !p.editable);
    state.parts = state.parts.map(p => (p.editable ? p : next.shift()));
  } else {
    state.parts = state.parts.map(p => {
      if (p.editable) return p;
      const [q] = place(fresh.parts, p);
      return q || p;
    });
  }
  const have = new Set(state.references.map(r => r.id));
  state.references.push(...fresh.references.filter(r => !have.has(r.id)));
  const listed = new Set(state.references.map(r => r.id));
  state.newReferences = (state.newReferences || []).filter(r => !listed.has(r.id));
  return state;
}

function moveDrafts() {
  let moves;
  try { moves = JSON.parse(fs.readFileSync(path.join(__dirname, 'chapter-draft-moves.json'), 'utf8')); } catch { return []; }
  const moved = [];
  for (const [id, { from, to }] of Object.entries(moves)) {
    const draft = store.getDraft(id);
    if (!draft || !draft.state || store.liveBase(id) !== `file:${to}` || !from.some(h => draft.base === `file:${h}`)) continue;
    const state = moveState(draft.state, buildEditorState(store.liveChapter(id)));
    db.prepare('UPDATE chapter_drafts SET state = ?, base = ? WHERE chapter_id = ?').run(JSON.stringify(state), `file:${to}`, id);
    moved.push(id);
  }
  return moved;
}

module.exports = { moveDrafts };
