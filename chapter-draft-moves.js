// When a deploy changes a chapter's file only outside the text edited in Edit Chapters
// (numbered tables, special topics, references), a review in progress moves onto the new
// file: it gets the new read-only parts and references, and keeps every edit. Without this
// the editor would be told that someone else saved the chapter.
//
// Decisions already made by the editor in chief are written into the chapter files, and also
// change editable text. Those changes ("text" in the moves file: pairs of old and new HTML)
// are made in the review too; one that no longer fits is listed for the editor.
// chapter-draft-fixes.json changes Claude's own pending suggestions: "drop" removes a
// suggested bullet, "source" replaces the study cited for one.
//
// chapter-draft-moves.json: { <chapter>: { from: [hashes of the earlier files], to: hash } },
// written by scripts/chapter-draft-moves.js, which checks that the editable text is the same.
const fs = require('fs');
const path = require('path');
const db = require('./db');
const store = require('./chapter-store');
const { buildEditorState } = require('./chapter-update');

// The words of a piece of HTML, which may lack its closing tags.
const plain = h => String(h).replace(/<[^>]+>/g, '').replace(/&lt;/g, '<').replace(/&gt;/g, '>').replace(/&amp;/g, '&').replace(/\s+/g, ' ').trim();
const count = (s, part) => s.split(part).length - 1;

// A bullet's words as they were before the suggestions in it, without its citations.
const original = h => plain(h.replace(/<ins\b[^>]*>[\s\S]*?<\/ins>/g, '').replace(/<a class="cite"[^>]*>[\s\S]*?<\/a>/g, '')).replace(/\s+([.,;)])/g, '$1');

// Changes the old wording to the new in a part: the whole bullet if nobody has touched it;
// in a bullet with suggestions, only the characters that differ (with some on each side to
// find them). null if it does not fit.
function changeText(html, [before, after]) {
  if (count(html, before) === 1) return html.replace(before, () => after);
  if (!after) return null; // a bullet to remove, but it has suggestions in it
  let a = 0, z = 0;
  while (a < before.length && a < after.length && before[a] === after[a]) a++;
  while (z < before.length - a && z < after.length - a && before[before.length - 1 - z] === after[after.length - 1 - z]) z++;
  const bullets = html.split('</li>'), was = original(before);
  const at = bullets.map((x, i) => (original(x) === was ? i : -1)).filter(i => i >= 0);
  if (at.length !== 1) return null;
  for (const pad of [40, 25, 12, 5, 0]) {
    const s = Math.max(0, a - pad), e = Math.max(0, z - pad);
    const find = before.slice(s, before.length - e), put = after.slice(s, after.length - e);
    if (find.length > 12 && count(bullets[at[0]], find) === 1) {
      bullets[at[0]] = bullets[at[0]].replace(find, () => put);
      return bullets.join('</li>');
    }
  }
  return null;
}

function moveState(state, fresh, text = []) {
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
  for (const { section, tag, pairs } of text) {
    const part = state.parts.find(p => p.editable && p.section === section && p.tag === tag);
    for (const pair of pairs) {
      const html = part ? changeText(part.html, pair) : null;
      if (html !== null) { part.html = html; continue; }
      (state.unplaced = state.unplaced || []).push({ action: 'replace_text', part: part ? part.label : tag, item: part ? part.label : tag, find: plain(pair[0]), replace: plain(pair[1]), text: '', reason: 'text changed in the review', noteText: 'Decided by the editor in chief and already corrected in the chapter; the text was changed in this review.' });
    }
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
  for (const [id, { from, to, text }] of Object.entries(moves)) {
    const draft = store.getDraft(id);
    if (!draft || !draft.state || store.liveBase(id) !== `file:${to}` || !from.some(h => draft.base === `file:${h}`)) continue;
    const state = moveState(draft.state, buildEditorState(store.liveChapter(id)), text);
    db.prepare('UPDATE chapter_drafts SET state = ?, base = ? WHERE chapter_id = ?').run(JSON.stringify(state), `file:${to}`, id);
    moved.push(id);
  }
  return moved;
}

function fixSuggestions() {
  let fixes;
  try { fixes = JSON.parse(fs.readFileSync(path.join(__dirname, 'chapter-draft-fixes.json'), 'utf8')); } catch { return []; }
  const fixed = [];
  for (const [id, { drop = [], source }] of Object.entries(fixes)) {
    const draft = store.getDraft(id);
    if (!draft || !draft.state) continue;
    const state = draft.state, before = JSON.stringify(state);
    for (const p of state.parts) {
      if (!p.editable) continue;
      // Only a bullet that is still a suggestion (an insertion by Claude, and nothing else).
      for (const start of drop) p.html = p.html.replace(/<li><ins [^>]*data-author="Claude"[^>]*>(?:(?!<\/?(?:ins|del|li)\b)[\s\S])*<\/ins><\/li>/g, li => (plain(li).startsWith(start) ? '' : li));
      if (source) p.html = p.html.split(`data-key="${source.from}"`).join(`data-key="pubmed${source.to.pmid}"`);
    }
    if (source) {
      const { pmid, kind, citation, meta } = source.to, ref = `pubmed${pmid}`;
      state.newReferences = (state.newReferences || []).map(r => (r.id === source.from ? { id: ref, pmid, poem: null, ...meta, short: citation, kind } : r));
      state.evidence = (state.evidence || []).map(e => (`pubmed${e.pmid}` === source.from ? { ...e, kind, citation, pmid } : e));
    }
    if (JSON.stringify(state) === before) continue;
    db.prepare('UPDATE chapter_drafts SET state = ? WHERE chapter_id = ?').run(JSON.stringify(state), id);
    fixed.push(id);
  }
  return fixed;
}

module.exports = { moveDrafts, fixSuggestions };
