// The Edit Chapter tab (editors only): review a textbook chapter with tracked changes.
//
// The chapter's parts are shown as editable blocks. Every change is tracked, whoever
// makes it: Claude's suggestions (from "Update with Claude") and the editor's own typing
// and deleting appear as insertions (<ins>, green) and deletions (<del>, struck through),
// each with its author, and each can be accepted or rejected. Citations and SORT ratings
// are single units. Tables can be added and edited (rows and columns added or deleted),
// each such change tracked as a whole row, column or table (class "tc tc-ins" / "tc tc-del"
// on the element; one change can span several cells, sharing its data-change id).
// "Insert reference" adds a POEM or PubMed article at the cursor. The
// review is saved as you work; "Save and publish" (once every change is accepted or rejected)
// writes the chapter back as XML, removing references that are no longer cited.

import { markCiteRuns } from './cite-runs.js';
import { loadAlgorithms } from './algorithm-editor.js';
import { initSchedule, scheduleData } from './chapter-schedule.js';
import { initLibrary, libraryData, libraryForChapter } from './chapter-library.js';

const $ = id => document.getElementById(id);
const ZWSP = '​';
let api = null;
let me = 'Editor';
let chapters = [];
let editors = [];        // [{ username, name }]
let myUsername = '';
let monthly = null;      // this month's updates (chapter-batch.js batchStatus)
const MONTHS = ['January', 'February', 'March', 'April', 'May', 'June', 'July', 'August', 'September', 'October', 'November', 'December'];
const busy = job => !!job && (job.status === 'running' || job.status === 'queued');
let current = null;      // { id, title, updated, state, ... }
let changes = [];        // the <ins>/<del> elements, in document order
let changeIndex = -1;
let dirty = false;
let saveTimer = null;
let pollTimer = null;
let savedRange = null;   // where "Insert reference" puts the citation
// Undo and Redo: each step is a list of { part, html } (Accept all touches several parts at once).
let undoSteps = [];
let redoSteps = [];
let typingIn = null, typingAt = 0;

const el = (tag, className, text) => {
  const e = document.createElement(tag);
  if (className) e.className = className;
  if (text !== undefined) e.textContent = text;
  return e;
};

// ---------- Chapter list ----------
async function loadList() {
  try {
    ({ chapters, editors, me: myUsername, monthly } = await api('/chapter-edit'));
  } catch (err) {
    $('ceCount').textContent = `Could not load the chapters: ${err.message}`;
    return;
  }
  renderMonthly();
  renderList();
  scheduleData(chapters, editors);
  libraryData(chapters); // reloads the study library, and the open chapter's PDFs with it
}

// The list again when the editor comes back to this tab or window, so reviews that others
// started, or that were loaded on the server, show without reloading the page. Only the
// list: the open chapter, the schedule and the study library stay as they are.
let refreshedAt = 0;
async function refreshList() {
  if (!api || document.hidden || !$('ceList').offsetParent || Date.now() - refreshedAt < 1000) return;
  refreshedAt = Date.now();
  let data;
  try { data = await api('/chapter-edit'); } catch { return; } // keep the list that is there
  // Redrawn only when something changed, so a click on the list is not lost.
  if (JSON.stringify([data.chapters, data.monthly]) === JSON.stringify([chapters, monthly])) return;
  ({ chapters, editors, me: myUsername, monthly } = data);
  renderMonthly();
  const at = $('ceList').scrollTop;
  renderList();
  $('ceList').scrollTop = at;
}

// The monthly updates: this month's chapters, recent runs, and running this month's now.
function renderMonthly() {
  const box = $('ceMonthly');
  box.textContent = '';
  if (!monthly) return;
  const head = el('p');
  head.appendChild(el('strong', '', `${monthly.monthName}: `));
  head.appendChild(document.createTextNode(`${monthly.due} chapter${monthly.due === 1 ? '' : 's'} waiting for this month's update` +
    `${monthly.skipped ? ` (${monthly.skipped} more already updated or under review)` : ''}. ` +
    (monthly.auto ? 'The monthly update starts by itself at the start of each month.' : 'The monthly update is started by hand (automatic start is off).')));
  box.appendChild(head);
  const run = el('button', '', monthly.active ? 'This month\'s update is under way' : 'Run this month\'s update now');
  run.type = 'button';
  run.disabled = monthly.active || !monthly.due;
  run.addEventListener('click', startMonthly);
  box.appendChild(run);
  if (monthly.batches.length) {
    const ul = el('ul', 'ce-batches');
    for (const b of monthly.batches.slice(0, 4)) {
      const when = new Date(b.createdAt).toLocaleDateString([], { month: 'short', day: 'numeric' });
      const status = { gathering: 'gathering evidence', submitted: 'with Claude', collected: 'finished', failed: 'failed' }[b.status] || b.status;
      ul.appendChild(el('li', '', `${b.monthName} (started ${when} by ${b.createdBy || '—'}): ${status}. ${b.message || ''}`));
    }
    box.appendChild(ul);
  }
}

async function startMonthly() {
  if (!confirm(`Send this month's ${monthly.due} chapter${monthly.due === 1 ? '' : 's'} to Claude now? Gathering the evidence takes a few minutes; Claude's suggestions usually arrive within an hour (at most a day), and the editors are emailed when they do.`)) return;
  try {
    await api('/chapter-edit/batches', { method: 'POST' });
  } catch (err) {
    alert(err.message);
  }
  await loadList();
  if (current) await openChapter(current.id); // it may be one of them
}

function renderList() {
  const q = $('ceFilter').value.trim().toLowerCase();
  const show = $('ceShow').value;
  const list = $('ceList');
  list.textContent = '';
  const matches = chapters.filter(c => (!q || c.title.toLowerCase().includes(q)) &&
    (show === 'all' || (show === 'month' && c.plan.due) || (show === 'mine' && c.plan.editor === myUsername) ||
      (show === 'review' && c.draft && (c.draft.hasState || busy({ status: c.draft.status })))));
  $('ceCount').textContent = `${matches.length} of ${chapters.length} chapter${chapters.length === 1 ? '' : 's'}`;
  for (const c of matches) {
    const li = el('li');
    const b = el('button', current && current.id === c.id ? 'current' : '');
    b.type = 'button';
    b.appendChild(el('span', 'ce-list-title', c.title));
    const tags = el('span', 'ce-list-tags');
    tags.appendChild(el('span', 'ce-tag', `Updated ${c.updated || '—'}`));
    if (c.plan.nextDue) tags.appendChild(el('span', 'ce-tag', `Due ${dueText(c.plan)}`));
    if (c.plan.editor) tags.appendChild(el('span', 'ce-tag', (editors.find(e => e.username === c.plan.editor) || {}).name || c.plan.editor));
    if (c.draft && c.draft.status === 'running') tags.appendChild(el('span', 'ce-tag ce-tag-busy', 'Claude updating…'));
    else if (c.draft && c.draft.status === 'queued') tags.appendChild(el('span', 'ce-tag ce-tag-busy', 'In monthly update…'));
    else if (c.draft && c.draft.hasState) tags.appendChild(el('span', 'ce-tag ce-tag-draft', 'Review in progress'));
    if (c.edited) tags.appendChild(el('span', 'ce-tag ce-tag-edited', `Edited by ${c.edited.by}`));
    if (c.library && c.library.unused) tags.appendChild(el('span', 'ce-tag ce-tag-lib', `${c.library.unused} PDF${c.library.unused === 1 ? '' : 's'} to read`));
    if (c.newerFile) tags.appendChild(el('span', 'ce-tag ce-tag-warn', 'Newer file from content transfer'));
    b.appendChild(tags);
    b.addEventListener('click', () => openChapter(c.id));
    li.appendChild(b);
    list.appendChild(li);
  }
}

// ---------- Opening a chapter ----------
async function openChapter(id) {
  if (current && dirty) await saveDraft();
  let data;
  try {
    data = await api(`/chapter-edit/${encodeURIComponent(id)}`);
  } catch (err) {
    alert(err.message);
    return;
  }
  current = data;
  undoSteps = []; redoSteps = [];
  render();
  loadAlgorithms(api, id, async message => { await openChapter(id); setStatus(message); loadList(); });
  renderPlan();
  $('ceLibChapter').replaceChildren(libraryForChapter(id));
  renderList();
  $('ceEditor').classList.remove('hidden');
  $('ceEditor').scrollIntoView({ behavior: 'smooth', block: 'start' });
  if (busy(data.job)) startPolling();
}

function setStatus(text) { $('ceStatus').textContent = text || ''; }

function render() {
  const { state } = current;
  $('ceTitle').textContent = current.title;
  $('ceUpdated').textContent = `Last updated ${current.updated || '—'}${current.versions.length ? ` · saved ${current.versions.length} time${current.versions.length === 1 ? '' : 's'} in POEMs+Answers` : ''}`;
  const job = current.job;
  setStatus(job && job.message ? job.message : '');
  $('ceStale').classList.toggle('hidden', !current.staleDraft);

  // Claude's summary, and suggestions that could not be placed.
  const sum = $('ceSummary');
  sum.textContent = '';
  if (state.summary) {
    sum.appendChild(el('h3', '', 'Claude\'s summary'));
    sum.appendChild(el('p', '', state.summary));
    const u = state.update;
    if (u) {
      const when = new Date(u.at).toLocaleDateString([], { year: 'numeric', month: 'short', day: 'numeric' });
      sum.appendChild(el('p', 'hint', `${u.how === 'monthly batch' ? 'Monthly update' : 'Update'} of ${when} · ${u.model} · rules ${u.rulesVersion} · PubMed search: ${u.searchTerms}`));
    }
    const pdfs = (state.evidence || []).filter(e => e.library);
    if (pdfs.length) {
      sum.appendChild(el('p', 'hint', `Study library PDFs read: ${pdfs.map(e => `${e.citation.slice(0, 120)} (${e.library.how})`).join('; ')}`));
    }
  }
  if (state.unplaced && state.unplaced.length) {
    const det = el('details', 'ce-unplaced');
    det.appendChild(el('summary', '', `${state.unplaced.length} suggestion${state.unplaced.length === 1 ? '' : 's'} that could not be placed automatically`));
    const ul = el('ul');
    for (const u of state.unplaced) {
      const li = el('li');
      const what = u.action === 'insert_item' ? `Add to ${u.part}${u.item ? ` after ${u.item}` : ''}: “${u.text}”`
        : u.action === 'replace_text' ? `In ${u.item}, replace “${u.find}” with “${u.replace}”` : `Delete ${u.item}`;
      li.appendChild(el('div', '', what));
      li.appendChild(el('div', 'hint', u.noteText || u.note || ''));
      ul.appendChild(li);
    }
    det.appendChild(ul);
    sum.appendChild(det);
  }
  sum.classList.toggle('hidden', !sum.childNodes.length);

  // The parts, grouped by section.
  const body = $('ceBody');
  body.textContent = '';
  let section = null, sectionBody = null;
  state.parts.forEach((p, i) => {
    if (p.sectionLabel !== section) {
      section = p.sectionLabel;
      const s = sectionBox(section);
      sectionBody = s.lastChild;
      body.appendChild(s);
    }
    sectionBody.appendChild(partBox(p, i));
  });
  prepareAtoms(body);
  renderReferences();
  collectChanges();
  showParts();
  updateButtons();
}

// A section's heading, with a place for its subsections.
function sectionBox(name) {
  const s = el('section', 'ce-section');
  const heading = el('h3', 'ce-section-title', name);
  heading.title = 'Double-click to go to the top of the page';
  s.append(heading, el('div'));
  return s;
}

// What an empty subsection starts with: a bullet, or the table it is saved as.
const STARTERS = { riskfactors: ['Risk factor', 'Odds ratio (95% CI)'], differentialdiagnosis: ['Diagnosis', 'Features'] };
function starter(tag) {
  const heads = STARTERS[tagKey(tag)];
  if (!heads) return `<ul><li>${ZWSP}</li></ul>`;
  return `<div class="chapter-table-wrap"><table class="chapter-table"><tr>${heads.map(h => `<th>${h}</th>`).join('')}</tr><tr>${heads.map(() => `<td>${ZWSP}</td>`).join('')}</tr></table></div>`;
}

// One subsection (state.parts[i]): its heading and its text.
function partBox(p, i) {
  const part = el('div', `ce-part${p.bottomLine ? ' bottom-line' : ''}`);
  if (p.label !== p.sectionLabel) part.appendChild(el('h4', '', p.label));
  const content = el('div', `ce-content chapter-content${p.editable ? '' : ' ce-readonly'}`);
  content.innerHTML = p.html; // the chapter's own markup, from the server
  if (p.editable && !p.html) content.innerHTML = starter(p.tag); // a subheading not yet in the chapter
  content.dataset.part = String(i);
  content.dataset.tag = p.tag;
  if (p.editable) {
    content.contentEditable = 'true';
    content.spellcheck = true;
    content.lang = 'en'; // chapters are in English, even when the menus are in Italian
    content.addEventListener('beforeinput', onBeforeInput);
    content.addEventListener('keydown', onKeyDown);
  } else {
    part.appendChild(el('p', 'hint', 'Shown for reference; this part is not edited here.'));
  }
  part.appendChild(content);
  return part;
}

// ---------- Empty subsections: not shown; added from a menu ----------
const tagKey = tag => String(tag || '').replace(/[_-]/g, '').toLowerCase();
const samePart = (p, x) => tagKey(p.section) === tagKey(x.section) && tagKey(p.tag) === tagKey(x.tag);
function isEmptyPart(c) {
  if (fixedTable(c)) return !c.querySelector('a.cite') && !Array.from(c.querySelectorAll('td')).some(hasWords);
  return !hasWords(c) && !c.querySelector('table');
}

// Hides the subsections with nothing in them, except one just added or being typed in, and
// the sections with nothing to show. Runs after every change, so Undo brings them back.
function showParts() {
  $('ceBody').querySelectorAll('.ce-content[contenteditable]').forEach(c => {
    const hide = isEmptyPart(c) && !c.dataset.keep && c !== document.activeElement;
    c.closest('.ce-part').classList.toggle('hidden', hide);
    if (hide && savedRange && c.contains(savedRange.startContainer)) savedRange = null;
  });
  $('ceBody').querySelectorAll('.ce-section').forEach(s => s.classList.toggle('hidden', !s.querySelector('.ce-part:not(.hidden)')));
  // The menu: the template's subsections not on the page, by section.
  const shown = Array.from($('ceBody').querySelectorAll('.ce-part:not(.hidden) .ce-content')).map(c => current.state.parts[Number(c.dataset.part)]);
  const missing = (current.subsections || []).map((x, i) => ({ ...x, i })).filter(x => !shown.some(p => samePart(p, x)));
  const menu = $('ceAddPart'), now = missing.map(x => x.i).join();
  if (menu.dataset.now === now) return;
  menu.dataset.now = now;
  menu.replaceChildren(menu.options[0]);
  let group = null;
  for (const x of missing) {
    if (!group || group.label !== x.sectionLabel) { group = el('optgroup'); group.label = x.sectionLabel; menu.appendChild(group); }
    const o = el('option', '', x.label);
    o.value = String(x.i);
    group.appendChild(o);
  }
  menu.disabled = !missing.length;
}

function addSubsection(i) {
  const all = current.subsections, x = all[i], parts = current.state.parts;
  const contentOf = n => $('ceBody').querySelector(`.ce-content[data-part="${n}"]`);
  let at = parts.findIndex(p => p.editable && samePart(p, x));
  if (at < 0) {
    // After the last subsection that comes before it in the template, or before the first that comes after it.
    const order = p => (p.tag === 'BottomLine' ? -1 : all.findIndex(y => samePart(p, y)));
    const same = parts.filter(p => tagKey(p.section) === tagKey(x.section));
    const known = p => p.tag === 'BottomLine' || order(p) >= 0;
    const later = (same.some(p => p.tag !== 'BottomLine') ? same : parts).find(p => known(p) && order(p) > i);
    const earlier = (same.length ? same : parts).filter(p => known(p) && order(p) < i).pop();
    if (later) at = parts.indexOf(later);
    else if (earlier) { // past what follows it in the same section, e.g. a list of calculators
      at = parts.indexOf(earlier) + 1;
      while (at < parts.length && parts[at].sectionLabel === earlier.sectionLabel) at++;
    } else at = 0;
    const like = same.find(p => p.tag !== 'BottomLine');
    const p = { section: like ? like.section : x.section, sectionLabel: like ? like.sectionLabel : x.sectionLabel, tag: x.tag, label: x.label, bottomLine: x.bottomLine, editable: true, html: '', added: true };
    parts.splice(at, 0, p);
    $('ceBody').querySelectorAll('.ce-content').forEach(c => { if (Number(c.dataset.part) >= at) c.dataset.part = String(Number(c.dataset.part) + 1); });
    const box = partBox(p, at);
    const before = at > 0 ? contentOf(at - 1).closest('.ce-part') : null, after = at + 1 < parts.length ? contentOf(at + 1).closest('.ce-part') : null;
    if (before && parts[at - 1].sectionLabel === p.sectionLabel) before.after(box);
    else if (after && parts[at + 1].sectionLabel === p.sectionLabel) after.before(box);
    else {
      const s = sectionBox(p.sectionLabel);
      s.lastChild.appendChild(box);
      if (before) before.closest('.ce-section').after(s); else $('ceBody').prepend(s);
    }
  }
  const c = contentOf(at);
  if (!c.firstChild) c.innerHTML = starter(x.tag);
  if (fixedTable(c) && !c.querySelector('td')) c.innerHTML = starter(x.tag);
  c.dataset.keep = '1';
  showParts();
  c.closest('.ce-part').scrollIntoView({ block: 'center' });
  const covered = document.querySelector('.ce-bar').getBoundingClientRect().bottom + 12 - c.closest('.ce-part').getBoundingClientRect().top;
  if (covered > 0) window.scrollBy(0, -covered); // out from under the toolbar
  c.focus({ preventScroll: true });
  placeCaret(c.querySelector('td, li') || c, 'end');
}

// Citations and SORT ratings are single, non-editable units; citations show their number.
function prepareAtoms(root) {
  root.querySelectorAll('a.cite, button.sort-tag, a.fig-link, a.table-link, a.tool-link, a.calc-named').forEach(a => { a.contentEditable = 'false'; });
  root.querySelectorAll('.tc-del:not(del)').forEach(e => { e.contentEditable = 'false'; });
  // Inserted text shows every space and line break (styles.css), so it may hold no stray line breaks.
  root.querySelectorAll('ins').forEach(ins => {
    const walker = document.createTreeWalker(ins, NodeFilter.SHOW_TEXT);
    for (let n = walker.nextNode(); n; n = walker.nextNode()) if (n.nodeValue.includes('\n')) n.nodeValue = n.nodeValue.replace(/\s*\n\s*/g, ' ');
  });
  renumber();
}

function allRefs() {
  return [...current.state.references, ...current.state.newReferences];
}

function renumber() {
  const num = new Map(allRefs().map((r, i) => [r.id, i + 1]));
  const byId = new Map(allRefs().map(r => [r.id, r]));
  $('ceBody').querySelectorAll('a.cite').forEach(a => {
    const k = a.dataset.key;
    a.textContent = num.has(k) ? String(num.get(k)) : '?';
    a.title = byId.has(k) ? byId.get(k).short : 'Reference not found';
    a.href = '#';
    // Green when the reference has a POEM or a Cochrane review (as in the chapter view).
    const links = (byId.get(k) && byId.get(k).links) || [];
    a.classList.toggle('cite-poem', /^poem/.test(k) || links.some(l => l.poem || /cochrane/i.test(l.label || '')));
  });
  markCiteRuns($('ceBody'));
}

function citedKeys() {
  const keys = new Set();
  $('ceBody').querySelectorAll('a.cite').forEach(a => { if (!a.closest('del, .tc-del')) keys.add(a.dataset.key); });
  return keys;
}

function renderReferences() {
  const list = $('ceRefs');
  list.textContent = '';
  const cited = citedKeys();
  const newIds = new Set(current.state.newReferences.map(r => r.id));
  allRefs().forEach((r, i) => {
    const li = el('li');
    li.value = i + 1;
    li.appendChild(el('span', '', r.short || r.citation || r.id));
    if (newIds.has(r.id)) li.appendChild(el('span', 'ce-tag ce-tag-draft', 'New'));
    if (!cited.has(r.id)) li.appendChild(el('span', 'ce-tag ce-tag-warn', 'Not cited: removed on save'));
    list.appendChild(li);
  });
}

// ---------- Tracked changes ----------
const newChangeId = () => `u${Date.now().toString(36)}${Math.random().toString(36).slice(2, 6)}`;
// Marks an element (a row, cell or table) as a tracked insertion or deletion.
function track(e, kind, change = newChangeId()) {
  e.classList.add('tc', `tc-${kind}`);
  e.dataset.author = me;
  e.dataset.date = new Date().toISOString();
  e.dataset.change = change;
  return e;
}
function makeMark(tag) {
  return track(document.createElement(tag), tag);
}
const isIns = n => n.classList.contains('tc-ins');
// A tracked row, column cell or table (not an inline <ins>/<del>) around the node, or null.
const structural = node => {
  for (let n = node && node.nodeType === 3 ? node.parentNode : node; n && !(n.classList && n.classList.contains('ce-content')); n = n.parentNode) {
    if (n.classList && n.classList.contains('tc') && n.nodeName !== 'INS' && n.nodeName !== 'DEL') return n;
  }
  return null;
};
const mine = node => node && node.dataset && node.dataset.author === me;
const markOf = (node, tag) => {
  for (let n = node; n && !(n.classList && n.classList.contains('ce-content')); n = n.parentNode) {
    if (n.nodeName === tag.toUpperCase()) return n;
  }
  return null;
};
const partOf = node => {
  for (let n = node; n; n = n.parentNode) if (n.classList && n.classList.contains('ce-content')) return n;
  return null;
};

// Call before changing one or more parts: their current contents become one Undo step.
function snapshot(...parts) {
  parts = parts.filter(Boolean);
  if (!parts.length) return;
  const step = parts.map(part => ({ part, html: part.innerHTML }));
  const last = undoSteps[undoSteps.length - 1];
  const same = last && last.length === step.length && last.every((x, i) => x.part === step[i].part && x.html === step[i].html);
  if (!same) undoSteps.push(step);
  if (undoSteps.length > 200) undoSteps.shift();
  redoSteps = [];
  typingIn = null;
  updateUndoButtons();
}

function updateUndoButtons() {
  const live = steps => steps.some(step => step.some(x => x.part.isConnected));
  $('ceUndo').disabled = !live(undoSteps);
  $('ceRedo').disabled = !live(redoSteps);
}

function changed() {
  markCiteRuns($('ceBody'));
  dirty = true;
  clearTimeout(saveTimer);
  saveTimer = setTimeout(saveDraft, 2500);
  showParts();
  collectChanges();
  renderReferences();
  updateButtons();
}

// Inserts text at the cursor as a tracked insertion by the current editor.
function insertTracked(text, range) {
  const part = partOf(range.startContainer);
  if (!part) return;
  range.collapse(true);
  const st = structural(range.startContainer);
  if (st && !isIns(st)) return; // a deleted row, column or table
  if (st && mine(st) && !markOf(range.startContainer, 'del')) { // a row or table I added: plain text
    const t = document.createTextNode(text);
    range.insertNode(t);
    placeCaret(t, 'end');
    return;
  }
  // Never type inside a deletion: move out of it, past its end.
  const inDel = markOf(range.startContainer, 'del');
  if (inDel) range.setStartAfter(inDel), range.collapse(true);
  const inIns = markOf(range.startContainer, 'ins');
  if (inIns && mine(inIns)) {
    const t = document.createTextNode(text);
    range.insertNode(t);
    placeCaret(t, 'end');
  } else {
    // Continue a tracked insertion of mine right before the cursor, or start a new one.
    const prev = range.startContainer.nodeType === 3 && range.startOffset === 0 ? range.startContainer.previousSibling
      : range.startContainer.nodeType === 1 ? range.startContainer.childNodes[range.startOffset - 1] : null;
    if (range.startContainer.nodeType === 3 && range.startOffset < range.startContainer.length && range.startOffset > 0) {
      range.startContainer.splitText(range.startOffset);
    }
    if (prev && prev.nodeName === 'INS' && mine(prev)) {
      prev.appendChild(document.createTextNode(text));
      placeCaret(prev, 'end');
      return;
    }
    const ins = makeMark('ins');
    ins.textContent = text;
    range.insertNode(ins);
    placeCaret(ins, 'end');
  }
}

function placeCaret(node, where) {
  const r = document.createRange();
  if (where === 'end') { r.selectNodeContents(node); r.collapse(false); } else { r.setStartBefore(node); r.collapse(true); }
  const sel = window.getSelection();
  sel.removeAllRanges();
  sel.addRange(r);
}

// Marks a range as deleted: text the editor inserted is simply removed; anything else is
// wrapped in a tracked deletion. Returns where the cursor goes, as a collapsed range: before
// what was deleted, or after it (after = true); null if nothing was.
function deleteTracked(range, after) {
  const part = partOf(range.commonAncestorContainer);
  if (!part) return null;
  // Text pieces and single units (citations, SORT ratings) inside the range.
  const pieces = [];
  const walker = document.createTreeWalker(part, NodeFilter.SHOW_TEXT | NodeFilter.SHOW_ELEMENT, {
    acceptNode: n => {
      if (!range.intersectsNode(n)) return NodeFilter.FILTER_REJECT;
      if (n.nodeType === 1 && n.contentEditable === 'false') return NodeFilter.FILTER_ACCEPT;
      if (n.nodeType === 1) return NodeFilter.FILTER_SKIP;
      return NodeFilter.FILTER_ACCEPT;
    }
  });
  for (let n = walker.nextNode(); n; n = walker.nextNode()) {
    if (n.nodeType === 1) { pieces.push(n); continue; }
    if (n.parentNode && n.parentNode.contentEditable === 'false') continue;
    if (!n.nodeValue.trim() && n.parentNode.matches('ul, ol, table, thead, tbody, tr, .chapter-table-wrap, .ce-content')) continue; // space between blocks
    let start = n === range.startContainer ? range.startOffset : 0;
    let end = n === range.endContainer ? range.endOffset : n.length;
    if (end <= start) continue;
    let node = n;
    if (end < node.length) node.splitText(end);
    if (start > 0) node = node.splitText(start);
    pieces.push(node);
  }
  let anchor = null;
  const anchors = [], spots = [];
  const removed = node => { // takes it out, leaving an empty text node to mark the place
    const spot = document.createTextNode('');
    spots.push(spot);
    node.replaceWith(spot);
    return spot;
  };
  for (const p of pieces) {
    if (anchor) anchors.push(anchor);
    if (!p.isConnected) continue; // its deletion was joined with the one beside it
    if (markOf(p, 'del')) { anchor = p; continue; } // already deleted
    const st = structural(p);
    if (st && !isIns(st)) { anchor = p; continue; } // in a deleted row, column or table
    if (st && mine(st) && !markOf(p, 'ins')) { anchor = removed(p); continue; } // in a row I added
    const ins = markOf(p, 'ins');
    if (ins && mine(ins)) { // my own insertion: just remove it
      anchor = removed(p);
      if (!ins.textContent.replace(new RegExp(ZWSP, 'g'), '') && !ins.querySelector('a,button')) {
        const li = ins.closest('li');
        if (li && blank(li)) ins.replaceChildren(ZWSP, anchor); // keeps a place to type in the bullet
        else anchor = removed(ins);
      }
      continue;
    }
    const prev = p.previousSibling, next = p.nextSibling;
    if (prev && prev.nodeName === 'DEL' && mine(prev)) { prev.appendChild(p); anchor = mergeDeletions(prev); continue; }
    if (next && next.nodeName === 'DEL' && mine(next)) { next.insertBefore(p, next.firstChild); anchor = mergeDeletions(next); continue; }
    const del = makeMark('del');
    p.parentNode.insertBefore(del, p);
    del.appendChild(p);
    anchor = mergeDeletions(del);
  }
  if (anchor) anchors.push(anchor);
  const live = anchors.filter(n => n.isConnected);
  if (!live.length) return null;
  const at = after ? live[live.length - 1] : live[0];
  const caret = document.createRange();
  const before = spots.includes(at) && at.previousSibling;
  if (before && before.nodeType === 3) caret.setStart(before, before.length); // in the text, where the letters were
  else if (after) caret.setStartAfter(at);
  else caret.setStartBefore(at);
  caret.collapse(true);
  spots.forEach(s => s.remove());
  return caret;
}

// Neighbouring deletions by the same editor become one change (as a run of Backspaces does in Word).
function mergeDeletions(del) {
  const next = del.nextSibling;
  if (next && next.nodeName === 'DEL' && mine(next)) { del.append(...Array.from(next.childNodes)); next.remove(); }
  const prev = del.previousSibling;
  if (prev && prev.nodeName === 'DEL' && mine(prev)) { prev.append(...Array.from(del.childNodes)); del.remove(); del = prev; }
  del.normalize();
  return del;
}

function onBeforeInput(e) {
  const t = e.inputType;
  const part = e.currentTarget;
  if (t === 'historyUndo') { e.preventDefault(); undo(); return; }
  if (t === 'historyRedo') { e.preventDefault(); redo(); return; }
  if (t.startsWith('format')) { snapshot(part); return; } // bold, italic, ... (not tracked)
  const sel = window.getSelection();
  if (!sel.rangeCount) return;
  e.preventDefault();
  // Typing in one place is one Undo step until a pause of a second or more.
  const typing = t === 'insertText' && sel.isCollapsed;
  if (typing && typingIn === part && Date.now() - typingAt < 1000) { redoSteps = []; updateUndoButtons(); }
  else snapshot(part);
  typingIn = typing ? part : null;
  typingAt = Date.now();
  const ranges = e.getTargetRanges ? e.getTargetRanges() : [];
  const target = () => {
    if (ranges.length) { const r = document.createRange(); r.setStart(ranges[0].startContainer, ranges[0].startOffset); r.setEnd(ranges[0].endContainer, ranges[0].endOffset); return r; }
    return sel.getRangeAt(0).cloneRange();
  };

  if (t.startsWith('insert') && t !== 'insertParagraph' && t !== 'insertLineBreak') {
    let text = e.data;
    if (text == null && e.dataTransfer) text = e.dataTransfer.getData('text/plain');
    if (!text) return;
    text = text.replace(/\s*\n\s*/g, ' ');
    const r = target();
    if (!r.collapsed) {
      const caret = deleteTracked(r, true);
      if (caret) insertTracked(text, caret);
    } else {
      insertTracked(text, r);
    }
    changed();
    return;
  }
  if (t.startsWith('delete')) {
    if (sel.isCollapsed && removeBlankBullet(part, bulletAt(sel.anchorNode))) { changed(); return; }
    let r = target();
    if (r.collapsed) { // e.g. a deletion the browser gave no range for: one character
      sel.modify && sel.modify('extend', t.endsWith('Forward') ? 'forward' : 'backward', t.includes('Word') ? 'word' : 'character');
      r = sel.getRangeAt(0).cloneRange();
    }
    const caret = deleteTracked(r, t.endsWith('Forward'));
    if (caret) {
      sel.removeAllRanges();
      sel.addRange(caret);
    }
    changed();
    return;
  }
  if (t === 'insertParagraph' || t === 'insertLineBreak') {
    // Enter in a bullet starts a new (inserted) bullet after it.
    const li = bulletAt(sel.anchorNode);
    if (!li) return;
    const newLi = document.createElement('li');
    const ins = makeMark('ins');
    ins.textContent = ZWSP;
    newLi.appendChild(ins);
    li.parentNode.insertBefore(newLi, li.nextSibling);
    placeCaret(ins, 'end');
    changed();
  }
}

// ---------- Bullets ----------
const isList = n => !!n && (n.nodeName === 'UL' || n.nodeName === 'OL');
const bulletAt = node => { // the bullet the node is in, or null
  for (let n = node; n && !(n.classList && n.classList.contains('ce-content')); n = n.parentNode) if (n.nodeName === 'LI') return n;
  return null;
};
const hasWords = n => !!n.textContent.replace(new RegExp(`[\\s${ZWSP}]`, 'g'), '') || !!(n.nodeType === 1 && (n.matches('a,button') || n.querySelector('a,button')));
const blank = li => !hasWords(li);

// Backspace or Delete in an empty bullet removes the bullet.
function removeBlankBullet(part, li) {
  if (!li || !blank(li)) return false;
  const all = Array.from(part.querySelectorAll('li'));
  if (all.length < 2) return false;
  const i = all.indexOf(li), near = all[i - 1] || all[i + 1];
  const list = li.parentNode;
  li.remove();
  if (isList(list) && !list.querySelector('li')) list.remove();
  const own = Array.from(near.childNodes).filter(n => !isList(n) && hasWords(n));
  const at = own[own.length - 1];
  if (at) { const r = document.createRange(); r.setStartAfter(at); r.collapse(true); const sel = window.getSelection(); sel.removeAllRanges(); sel.addRange(r); } else placeCaret(near, 'end');
  return true;
}

// Where the cursor is, or last was: { range, part }, or null.
function cursorPlace() {
  const sel = window.getSelection();
  const range = sel.rangeCount && partOf(sel.anchorNode) ? sel.getRangeAt(0) : savedRange;
  if (!range || !range.startContainer.isConnected) return null;
  const part = partOf(range.commonAncestorContainer);
  return part && part.isContentEditable ? { range, part } : null;
}

// The bullets at the cursor or in the selection. Without all: not those inside another of
// them (sub-bullets move with their bullet).
function selectedBullets(all) {
  const place = cursorPlace();
  if (!place) return [];
  const { range: r, part } = place;
  const found = new Set();
  if (!r.collapsed) {
    const walker = document.createTreeWalker(part, NodeFilter.SHOW_TEXT);
    for (let n = walker.nextNode(); n; n = walker.nextNode()) {
      if (!r.intersectsNode(n) || !n.nodeValue.trim()) continue;
      const from = n === r.startContainer ? r.startOffset : 0, to = n === r.endContainer ? r.endOffset : n.length;
      const li = to > from && bulletAt(n);
      if (li) found.add(li);
    }
  }
  if (!found.size && bulletAt(r.startContainer)) found.add(bulletAt(r.startContainer));
  if (all) return [...found];
  return [...found].filter(li => { for (let p = bulletAt(li.parentNode); p; p = bulletAt(p.parentNode)) if (found.has(p)) return false; return true; });
}

const bulletBefore = li => { let p = li.previousElementSibling; while (p && p.nodeName !== 'LI') p = p.previousElementSibling; return p; };
const canIndent = li => isList(li.parentNode) && !!bulletBefore(li);
const canOutdent = li => isList(li.parentNode) && !!bulletAt(li.parentNode);

// The list at the very end of a bullet, made if there is none.
function subList(li, like) {
  let last = li.lastChild;
  while (last && !isList(last) && !hasWords(last)) last = last.previousSibling;
  return isList(last) ? last : li.appendChild(document.createElement(like.nodeName));
}

// One level in: the bullet becomes the last sub-bullet of the bullet above it.
function indent(li) {
  subList(bulletBefore(li), li.parentNode).append(li);
}

// One level out: it follows the bullet it was under. What came after it there stays where it
// is on the page, as its own sub-bullets.
function outdent(li) {
  const list = li.parentNode, parent = bulletAt(list);
  const later = [];
  for (let n = li.nextSibling; n; n = n.nextSibling) if (n.nodeName === 'LI') later.push(n);
  if (later.length) subList(li, list).append(...later);
  let top = list;
  while (top.parentNode !== parent) top = top.parentNode;
  const rest = [];
  for (let n = top.nextSibling; n; n = n.nextSibling) rest.push(n);
  li.append(...rest);
  parent.after(li);
  if (!list.querySelector('li')) list.remove();
}

// Indents (or outdents) the selected bullets. Like bold, this is made at once and is not a
// tracked change; Undo takes it back.
function shiftBullets(inward) {
  const bullets = selectedBullets();
  const stuck = new Set();
  const move = bullets.filter(li => {
    const ok = inward ? canIndent(li) && !stuck.has(bulletBefore(li)) : canOutdent(li);
    if (!ok) stuck.add(li);
    return ok;
  });
  if (!move.length) return;
  snapshot(partOf(move[0]));
  const sel = window.getSelection();
  const at = sel.rangeCount ? [sel.anchorNode, sel.anchorOffset, sel.focusNode, sel.focusOffset] : null;
  move.forEach(inward ? indent : outdent);
  if (at && at[0].isConnected && at[2].isConnected) sel.setBaseAndExtent(...at); // moving a bullet drops the cursor
  changed();
  updateIndentButtons();
}

function updateIndentButtons() {
  const bullets = $('ceEditor').classList.contains('hidden') ? [] : selectedBullets();
  $('ceIndent').disabled = !bullets.some(canIndent);
  $('ceOutdent').disabled = !bullets.some(canOutdent);
}

// ---------- Deleting a bullet, paragraph, subsection or section ----------
// What each entry of the Delete menu would delete at the cursor: { bullet: [li…],
// paragraph: [p…], subsection: [part], section: [part…] }, empty where there is none.
function deleteTargets() {
  const place = cursorPlace();
  if (!place) return { bullet: [], paragraph: [], subsection: [], section: [] };
  const { range, part } = place;
  const bullet = selectedBullets(true);
  const paragraph = bullet.length ? [] : Array.from(part.querySelectorAll('p')).filter(p => (range.collapsed ? p.contains(range.startContainer) : range.intersectsNode(p)));
  const section = Array.from(part.closest('.ce-section').querySelectorAll('.ce-content[contenteditable="true"]'));
  return { bullet, paragraph, subsection: [part], section };
}

// Marks the whole of a bullet (its sub-bullets stay), a paragraph or a subsection as deleted,
// as one change to accept or reject. What this editor had added is simply removed.
function deleteWhole(node) {
  const part = partOf(node), change = newChangeId(), whole = node === part;
  if (whole) {
    for (const table of node.querySelectorAll('table')) {
      if (fixedTable(part)) removeOrMark(rowsOf(table).filter(tr => tr.querySelector('td')), change); // its headings stay
      else removeOrMark([table.closest('.chapter-table-wrap') || table], change);
    }
  }
  // The stretches of its content between sub-lists.
  const runs = [[]];
  for (const n of node.childNodes) if (!whole && isList(n)) runs.push([]); else runs[runs.length - 1].push(n);
  for (const run of runs.filter(x => x.length)) {
    const r = document.createRange();
    r.setStartBefore(run[0]);
    r.setEndAfter(run[run.length - 1]);
    deleteTracked(r);
  }
  const own = n => whole || n.closest('li, p, .ce-content') === node;
  const marks = Array.from(node.querySelectorAll('del')).filter(d => mine(d) && !structural(d) && own(d));
  marks.forEach(d => { d.dataset.change = change; });
  if (marks.length) { const r = document.createRange(); r.setStartAfter(marks[marks.length - 1]); r.collapse(true); const sel = window.getSelection(); sel.removeAllRanges(); sel.addRange(r); }
  // Bullets and paragraphs that were all this editor's own are now empty.
  for (const b of [...node.querySelectorAll('li, p'), node]) if (b !== part && b.isConnected) removeIfEmpty(b);
  keepPlaceToType(part);
}

// An empty bullet or paragraph goes; sub-bullets of an empty bullet take its place.
function removeIfEmpty(b) {
  const list = b.parentNode;
  if (!hasWords(b)) b.remove();
  else if (b.nodeName === 'LI' && isList(list) && !Array.from(b.childNodes).some(n => !isList(n) && hasWords(n))) {
    b.replaceWith(...Array.from(b.children).filter(isList).flatMap(l => Array.from(l.children)));
  }
  if (isList(list) && !list.querySelector('li')) list.remove();
}

// A subsection with nothing left gets an empty bullet, as one not yet in the chapter has.
function keepPlaceToType(part) {
  if (part && part.isContentEditable && !hasWords(part) && !part.querySelector('li, table')) part.innerHTML = `<ul><li>${ZWSP}</li></ul>`;
}

function deleteChosen(what) {
  const nodes = deleteTargets()[what];
  if (!nodes || !nodes.length) return;
  const parts = [...new Set(nodes.map(partOf))];
  snapshot(...parts);
  nodes.forEach(n => { if (n.isConnected) deleteWhole(n); });
  if (what === 'subsection' || what === 'section') {
    for (const p of parts) if (isEmptyPart(p)) { delete p.dataset.keep; p.blur(); } // nothing left (or there never was): it goes
  }
  const shown = parts.find(p => !isEmptyPart(p) || p.dataset.keep || (what !== 'subsection' && what !== 'section'));
  if (shown) shown.focus({ preventScroll: true });
  changed();
  updateIndentButtons();
}

function closeDeleteMenu() {
  $('ceDeleteMenu').classList.add('hidden');
  $('ceDelete').setAttribute('aria-expanded', 'false');
}

function toggleDeleteMenu() {
  if (!$('ceDeleteMenu').classList.contains('hidden')) { closeDeleteMenu(); return; }
  const t = deleteTargets(), part = t.subsection[0];
  const sectionName = part ? part.closest('.ce-section').querySelector('.ce-section-title').textContent : '';
  const heading = part && part.parentNode.querySelector('h4');
  const count = (n, word) => (n > 1 ? `These ${n} ${word}s` : `This ${word}`);
  const label = {
    bullet: count(t.bullet.length, 'bullet'),
    paragraph: count(t.paragraph.length, 'paragraph'),
    subsection: `This subsection${part ? `: ${heading ? heading.textContent : sectionName}` : ''}`,
    section: `This whole section${part ? `: ${sectionName}` : ''}`
  };
  $('ceDeleteMenu').querySelectorAll('button').forEach(b => {
    b.textContent = label[b.dataset.what];
    b.disabled = !t[b.dataset.what].length;
  });
  $('ceDeleteHint').classList.toggle('hidden', !!part);
  const at = window.getSelection().anchorNode;
  $('ceDeleteHint').textContent = at && partOf(at) && !partOf(at).isContentEditable ? 'This part is shown for reference and is not edited here.' : 'First click in the chapter.';
  const menu = $('ceDeleteMenu');
  menu.classList.remove('hidden');
  menu.style.left = '0'; // moved left if it would run off the window
  menu.style.left = `${Math.min(0, document.documentElement.clientWidth - 8 - menu.getBoundingClientRect().right)}px`;
  $('ceDelete').setAttribute('aria-expanded', 'true');
}

function onKeyDown(e) {
  const key = e.key.toLowerCase();
  if ((e.metaKey || e.ctrlKey) && ((key === 'z' && e.shiftKey) || key === 'y')) { e.preventDefault(); redo(); return; }
  if ((e.metaKey || e.ctrlKey) && !e.shiftKey && key === 'z') { e.preventDefault(); undo(); return; }
  if (e.key === 'Tab' && !e.metaKey && !e.ctrlKey && !e.altKey) { // in a table: the next (or previous) cell, as in Word
    const sel = window.getSelection();
    const n = sel.anchorNode && (sel.anchorNode.nodeType === 1 ? sel.anchorNode : sel.anchorNode.parentNode);
    const cell = n && n.closest('td, th');
    if (!cell || !e.currentTarget.contains(cell)) { // in a bullet: one level in, or out with Shift
      if (bulletAt(sel.anchorNode)) { e.preventDefault(); shiftBullets(!e.shiftKey); }
      return;
    }
    e.preventDefault();
    const cells = Array.from(cell.closest('table').querySelectorAll('td, th')).filter(c => !c.closest('.tc-del'));
    const i = cells.indexOf(cell) + (e.shiftKey ? -1 : 1);
    if (i >= cells.length) { rememberCursor(); addRow(); return; }
    if (i >= 0) placeCaret(cells[i], 'end');
  }
}

// Undo puts back the parts' earlier contents and keeps their present contents for Redo.
function stepBack(from, to) {
  while (from.length) {
    const step = from.pop().filter(x => x.part.isConnected);
    if (!step.length) continue; // the chapter was reloaded since
    to.push(step.map(({ part }) => ({ part, html: part.innerHTML })));
    step.forEach(({ part, html }) => { part.innerHTML = html; prepareAtoms(part); });
    changed();
    const first = step[0].part;
    const r = first.getBoundingClientRect();
    if (r.bottom < 0 || r.top > window.innerHeight) first.scrollIntoView({ behavior: 'smooth', block: 'center' });
    break;
  }
  updateUndoButtons();
}
function undo() { stepBack(undoSteps, redoSteps); }
function redo() { stepBack(redoSteps, undoSteps); }

// All tracked changes, in order; the current one is highlighted in the review bar.
function collectChanges() {
  const seen = new Set();
  changes = Array.from($('ceBody').querySelectorAll('.tc')).filter(n => {
    const id = n.dataset.change;
    if (!id) return true;
    if (seen.has(id)) return false;
    seen.add(id);
    return true;
  });
  if (changeIndex >= changes.length) changeIndex = changes.length - 1;
  showCurrent();
}

function showCurrent(scroll) {
  $('ceBody').querySelectorAll('.tc-current').forEach(n => n.classList.remove('tc-current'));
  const c = changes[changeIndex];
  const what = n => ({ TR: 'row', TD: 'column', TH: 'column', DIV: 'table', TABLE: 'table' })[n.nodeName];
  $('ceChangeCount').textContent = changes.length
    ? (c ? `Change ${changeIndex + 1} of ${changes.length}` : `${changes.length} change${changes.length === 1 ? '' : 's'} to review`)
    : 'No changes to review';
  $('ceChangeNote').textContent = '';
  if (c) {
    sameChange(c).forEach(n => n.classList.add('tc-current'));
    const who = c.dataset.author || 'Unknown';
    const kind = what(c) ? ` ${what(c)}` : '';
    $('ceChangeNote').textContent = `${isIns(c) ? 'Inserted' : 'Deleted'}${kind} by ${who}${c.dataset.note ? ` — ${c.dataset.note}` : ''}`;
    if (scroll) c.scrollIntoView({ behavior: 'smooth', block: 'center' });
  }
  ['ceAccept', 'ceReject'].forEach(id => { $(id).disabled = !c; });
  ['cePrev', 'ceNext', 'ceAcceptAll', 'ceRejectAll'].forEach(id => { $(id).disabled = !changes.length; });
}

function go(step) {
  if (!changes.length) return;
  changeIndex = changeIndex < 0 ? (step > 0 ? 0 : changes.length - 1) : (changeIndex + step + changes.length) % changes.length;
  showCurrent(true);
}

// Accepting an insertion keeps its content; accepting a deletion removes it (rejecting is
// the reverse). A bullet left empty is removed.
// A tracked row, column or table is kept (its marks removed) or removed as a whole; a
// table left without rows, or a row without cells, is removed.
function sameChange(node) {
  const id = node.dataset.change;
  const part = partOf(node) || $('ceBody');
  return id ? Array.from(part.querySelectorAll(`.tc[data-change="${CSS.escape(id)}"]`)) : [node];
}
function resolve(node, accept) {
  const part = partOf(node);
  for (const n of sameChange(node)) resolveOne(n, accept);
  keepPlaceToType(part);
}
function resolveOne(node, accept) {
  if (!node.isConnected) return;
  const keep = isIns(node) === accept;
  if (node.nodeName !== 'INS' && node.nodeName !== 'DEL') {
    const table = node.closest('table');
    if (keep) {
      node.classList.remove('tc', 'tc-ins', 'tc-del', 'tc-current');
      if (!node.className) node.removeAttribute('class');
      ['author', 'date', 'note', 'change'].forEach(k => delete node.dataset[k]);
      node.removeAttribute('contenteditable');
    } else {
      const row = node.closest('tr');
      node.remove();
      if (row && row !== node && !row.querySelector('td, th')) row.remove();
      if (table && table !== node && !table.querySelector('tr')) (table.closest('.chapter-table-wrap') || table).remove();
    }
    return;
  }
  const block = node.closest('li, p');
  if (keep) node.replaceWith(...Array.from(node.childNodes)); else node.remove();
  if (block) removeIfEmpty(block);
}

function resolveCurrent(accept) {
  const c = changes[changeIndex];
  if (!c) return;
  snapshot(partOf(c));
  resolve(c, accept);
  changed();
  if (changeIndex >= changes.length) changeIndex = changes.length - 1;
  showCurrent(true);
}

function resolveAll(accept) {
  if (!changes.length) return;
  if (!confirm(`${accept ? 'Accept' : 'Reject'} all ${changes.length} changes?`)) return;
  snapshot(...$('ceBody').querySelectorAll('.ce-content[contenteditable="true"]'));
  changes.slice().reverse().forEach(n => resolve(n, accept));
  prepareAtoms($('ceBody'));
  changeIndex = -1;
  changed();
}

// ---------- Saving ----------
function currentState() {
  const state = current.state;
  $('ceBody').querySelectorAll('.ce-content[contenteditable="true"]').forEach(c => {
    state.parts[Number(c.dataset.part)].html = c.innerHTML;
  });
  return state;
}

async function saveDraft() {
  clearTimeout(saveTimer);
  if (!current || !dirty) return;
  dirty = false;
  try {
    await api(`/chapter-edit/${current.id}/draft`, { method: 'PUT', body: { state: currentState() } });
    current.hasDraft = true;
    setStatus(`Review saved ${new Date().toLocaleTimeString([], { hour: 'numeric', minute: '2-digit' })}.`);
    updateButtons();
  } catch (err) {
    dirty = true;
    setStatus(`Could not save the review: ${err.message}`);
  }
}

function domToTree(n) {
  if (n.nodeType === 3) return { text: n.nodeValue.replace(new RegExp(ZWSP, 'g'), '') };
  if (n.nodeType !== 1) return null;
  const data = { ...n.dataset };
  if (n.getAttribute('colspan')) data.colspan = n.getAttribute('colspan');
  return { tag: n.nodeName.toLowerCase(), cls: n.className || '', data, children: Array.from(n.childNodes).map(domToTree).filter(Boolean) };
}

async function saveChapter() {
  if (changes.length) {
    alert(`There ${changes.length === 1 ? 'is 1 change' : `are ${changes.length} changes`} still to accept or reject. Review every change before saving the chapter.`);
    return;
  }
  const state = currentState();
  const parts = [];
  $('ceBody').querySelectorAll('.ce-content[contenteditable="true"]').forEach(c => {
    const p = state.parts[Number(c.dataset.part)];
    parts.push({ section: p.section, tag: p.tag, tree: domToTree(c) });
  });
  const cited = citedKeys();
  const newReferences = state.newReferences.filter(r => cited.has(r.id));
  const removed = state.references.filter(r => !cited.has(r.id)).length;
  if (!confirm(`Publish this chapter now? Readers will see your changes in the Chapters tab immediately.${removed ? ` ${removed} reference${removed === 1 ? '' : 's'} no longer cited will be removed and the rest renumbered.` : ''} The chapter will show "Last updated on" today's date with your name. (Your work in progress is saved automatically as you go; you only need this button when the chapter is ready for readers.)`)) return;
  $('ceSave').disabled = true;
  setStatus('Saving the chapter…');
  try {
    let result;
    try {
      result = await api(`/chapter-edit/${current.id}/save`, { method: 'POST', body: { parts, newReferences } });
    } catch (err) {
      if (!/saved by someone else/.test(err.message) || !confirm(`${err.message}\n\nSave anyway?`)) throw err;
      result = await api(`/chapter-edit/${current.id}/save`, { method: 'POST', body: { parts, newReferences, overwrite: true } });
    }
    dirty = false;
    await openChapter(current.id);
    setStatus(`Chapter published (version ${result.version}): ${result.referencesKept} references${result.referencesRemoved ? `, ${result.referencesRemoved} removed` : ''}.`);
    loadList();
  } catch (err) {
    setStatus(`Not saved: ${err.message}`);
  } finally {
    updateButtons();
  }
}

async function discardReview() {
  if (!confirm('Discard this review, including all of Claude\'s suggestions and your changes? The chapter itself is not changed.')) return;
  dirty = false;
  clearTimeout(saveTimer);
  await api(`/chapter-edit/${current.id}/draft`, { method: 'DELETE' });
  await openChapter(current.id);
  setStatus('Review discarded.');
  loadList();
}

// ---------- Claude's update ----------
async function startUpdate() {
  if (current.hasDraft && !confirm('Running an update starts a new review. Discard the review in progress first?')) return;
  if (current.hasDraft) {
    await api(`/chapter-edit/${current.id}/draft`, { method: 'DELETE' });
    current.hasDraft = false;
  }
  try {
    await api(`/chapter-edit/${current.id}/update`, { method: 'POST' });
  } catch (err) {
    setStatus(err.message);
    return;
  }
  current.job = { status: 'running', message: 'Starting…' };
  updateButtons();
  startPolling();
}

function startPolling() {
  clearInterval(pollTimer);
  const id = current.id;
  pollTimer = setInterval(async () => {
    if (!current || current.id !== id) { clearInterval(pollTimer); return; }
    let data;
    try { data = await api(`/chapter-edit/${id}/job`); } catch { return; }
    const job = data.job || {};
    setStatus(job.message || '');
    if (!busy(job)) {
      clearInterval(pollTimer);
      await openChapter(id);
      setStatus(job.message || '');
      loadList();
    }
  }, current.job && current.job.status === 'queued' ? 60000 : 4000); // a monthly update takes up to an hour or more
}

function updateButtons() {
  updateUndoButtons();
  const running = !!current && busy(current.job);
  $('ceUpdate').disabled = running;
  $('ceUpdate').textContent = !running ? 'Update with Claude' : current.job.status === 'queued' ? 'In monthly update…' : 'Claude is updating…';
  $('ceSave').disabled = running;
  $('ceDiscard').disabled = running || !current || !current.hasDraft;
  $('ceBody').querySelectorAll('.ce-content[contenteditable]').forEach(c => { if (c.dataset.part) c.contentEditable = running ? 'false' : 'true'; });
}

// ---------- Insert reference ----------
function rememberCursor() {
  const sel = window.getSelection();
  if (sel.rangeCount && partOf(sel.anchorNode) && partOf(sel.anchorNode).isContentEditable) { savedRange = sel.getRangeAt(0).cloneRange(); updateIndentButtons(); }
}

function openRefDialog() {
  if (!savedRange || !savedRange.startContainer.isConnected) {
    alert('First click in the chapter where the citation should go.');
    return;
  }
  $('refResults').textContent = '';
  $('refSearch').value = '';
  $('refStatus').textContent = '';
  $('refModal').classList.remove('hidden');
  $('refSearch').focus();
}

async function searchRefs(e) {
  e.preventDefault();
  const q = $('refSearch').value.trim();
  const kind = $('refKind').value;
  $('refStatus').textContent = 'Searching…';
  $('refResults').textContent = '';
  let results;
  try {
    ({ results } = await api(`/chapter-edit/refs/${kind}?${new URLSearchParams({ q })}`));
  } catch (err) {
    $('refStatus').textContent = err.message;
    return;
  }
  $('refStatus').textContent = results.length ? `${results.length} found. Choose one to insert.` : 'Nothing found.';
  for (const r of results) {
    const li = el('li');
    const b = el('button', 'ref-result', r.short);
    b.type = 'button';
    b.addEventListener('click', () => insertReference(r));
    li.appendChild(b);
    $('refResults').appendChild(li);
  }
}

async function insertReference(r) {
  const state = current.state;
  let id = r.id;
  // A POEM with a PMID is cited by its POEM; fill in the article details from PubMed.
  let ref = state.references.find(x => x.id === id) || state.newReferences.find(x => x.id === id);
  if (!ref && r.poem && r.pmid) {
    const same = state.references.find(x => x.id === `pubmed${r.pmid}`);
    if (same) id = same.id, ref = same;
  }
  if (!ref) {
    ref = { ...r };
    if (r.poem && r.pmid) {
      try {
        const { results } = await api(`/chapter-edit/refs/pubmed?${new URLSearchParams({ q: r.pmid })}`);
        if (results[0]) Object.assign(ref, { authors: results[0].authors, title: results[0].title, source: results[0].source, pubdate: results[0].pubdate, volume: results[0].volume, pages: results[0].pages });
      } catch { /* the POEM's own citation is used */ }
    }
    state.newReferences.push(ref);
  }
  $('refModal').classList.add('hidden');
  const a = document.createElement('a');
  a.className = 'cite';
  a.dataset.key = id;
  insertUnit(a);
}

// ---------- Citations, SORT ratings and links, inserted at the cursor ----------
// Puts one non-editable unit at the cursor (or, with replace, in place of the selected words)
// as a tracked insertion, with a space on either side where the text needs one.
function insertUnit(unit, { replace = false } = {}) {
  const part = partOf(savedRange.startContainer);
  snapshot(part);
  let r = savedRange.cloneRange();
  let change = null;
  if (replace && !r.collapsed) {
    const words = r.toString();
    r = deleteTracked(r, true) || r;
    const del = markOf(r.startContainer, 'del') || (r.startContainer.nodeType === 1 ? r.startContainer.childNodes[r.startOffset - 1] : null);
    if (del && del.nodeName === 'DEL' && del.textContent === words) change = del.dataset.change; // one change: these words, now a link
  }
  r.collapse(false);
  const at = r.startContainer.nodeType === 1 ? r.startContainer : r.startContainer.parentNode;
  const fixed = at.closest('[contenteditable="false"]'); // inside another citation, rating or link
  if (fixed && part.contains(fixed)) r.setStartAfter(fixed), r.collapse(true);
  const inDel = markOf(r.startContainer, 'del');
  if (inDel) r.setStartAfter(inDel), r.collapse(true);

  unit.contentEditable = 'false';
  const [before, after] = lettersBeside(r);
  const nodes = [];
  if (before && !/[\s(]/.test(before)) nodes.push(document.createTextNode(' '));
  nodes.push(unit);
  if (after && /[\p{L}\p{N}(]/u.test(after)) nodes.push(document.createTextNode(' '));
  const own = markOf(r.startContainer, 'ins');
  const st = structural(r.startContainer);
  const holder = (own && mine(own)) || (st && isIns(st) && mine(st)) ? document.createDocumentFragment() : makeMark('ins'); // already in my own insertion
  if (change && holder.dataset) holder.dataset.change = change;
  holder.append(...nodes);
  const last = holder.nodeType === 11 ? holder.lastChild : holder;
  r.insertNode(holder);
  if (last.nodeName === 'INS') placeCaret(last, 'end');
  else { const c = document.createRange(); c.setStartAfter(last); c.collapse(true); const sel = window.getSelection(); sel.removeAllRanges(); sel.addRange(c); }
  rememberCursor();
  renumber();
  changed();
}

// The characters just before and after the cursor in its bullet, paragraph or cell, leaving out deleted text.
function lettersBeside(r) {
  const at = r.startContainer.nodeType === 1 ? r.startContainer : r.startContainer.parentNode;
  const block = at.closest('li, p, td, th, .ce-content');
  const text = (setStart, setEnd) => {
    const side = document.createRange();
    setStart(side); setEnd(side);
    const f = side.cloneContents();
    f.querySelectorAll('del, ul, ol').forEach(d => d.remove());
    return f.textContent.replace(new RegExp(ZWSP, 'g'), '');
  };
  return [
    text(s => s.setStart(block, 0), s => s.setEnd(r.startContainer, r.startOffset)).slice(-1),
    text(s => s.setStart(r.startContainer, r.startOffset), s => s.setEnd(block, block.childNodes.length)).slice(0, 1)
  ];
}

// The cursor's place, if something can be inserted there; otherwise says why not.
function placeToInsert(what) {
  const at = cursorAt();
  if (!at) { alert(`First click in the chapter where the ${what} should go.`); return null; }
  const st = structural(at.range.startContainer);
  if (st && !isIns(st)) { alert('That part of the table is marked for deletion.'); return null; }
  return at;
}

function insertSort(rating) {
  if (!placeToInsert('SORT rating')) return;
  const b = el('button', 'sort-tag', `(SORT ${rating})`);
  b.type = 'button';
  b.dataset.sort = rating;
  insertUnit(b);
}

// ---------- Insert link (risk scores and calculators) ----------
const LINK_KINDS = { score: 'Risk score', tests: 'Diagnostic tests', signs: 'Signs and symptoms' };
let linkSeq = 0, linkTimer = null;

function openLinkDialog() {
  const at = placeToInsert('link');
  if (!at) return;
  let words = '';
  if (!at.range.collapsed) {
    const picked = at.range.cloneContents();
    if (partOf(at.range.endContainer) !== at.part || picked.querySelector('a, button, del, li, p, td')) {
      alert('To make a link from words already in the chapter, select only those words: not citations, SORT ratings, deleted text or more than one bullet.');
      return;
    }
    words = picked.textContent.replace(new RegExp(ZWSP, 'g'), '').trim();
  }
  $('linkWords').value = words;
  $('linkWords').placeholder = 'Leave empty to use the name of the risk score or calculator';
  $('linkSearch').value = words;
  $('linkModal').classList.remove('hidden');
  $('linkSearch').focus();
  $('linkSearch').select();
  searchLinks();
}

async function searchLinks() {
  const seq = ++linkSeq;
  let data;
  try {
    data = await api(`/chapter-edit/refs/links?${new URLSearchParams({ q: $('linkSearch').value.trim(), kind: $('linkKind').value })}`);
  } catch (err) {
    if (seq === linkSeq) $('linkStatus').textContent = err.message;
    return;
  }
  if (seq !== linkSeq) return; // more has been typed since
  $('linkStatus').textContent = !data.total ? 'Nothing found. Try fewer words.'
    : data.total > data.results.length ? `${data.total} found; the first ${data.results.length} are shown. Choose one to link to.` : `${data.total} found. Choose one to link to.`;
  $('linkResults').textContent = '';
  for (const x of data.results) {
    const li = el('li');
    const b = el('button', 'ref-result', x.title);
    b.type = 'button';
    b.appendChild(el('span', 'ref-result-note', [`${LINK_KINDS[x.kind]} ${x.rule || x.num}`, x.note].filter(Boolean).join(': ')));
    b.addEventListener('click', () => insertLink(x));
    li.appendChild(b);
    $('linkResults').appendChild(li);
  }
}

function insertLink(x) {
  $('linkModal').classList.add('hidden');
  const a = el('a', x.kind === 'score' ? 'tool-link tool-named' : 'calc-link calc-named', $('linkWords').value.trim() || x.title);
  a.href = '#';
  if (x.kind === 'score') a.dataset.rule = x.rule;
  else { a.dataset.calc = x.kind; a.dataset.num = x.num; }
  // Selected words with a space at an end: the space stays as it is.
  const r = savedRange;
  while (!r.collapsed && r.startContainer.nodeType === 3 && /\s/.test(r.startContainer.nodeValue[r.startOffset] || '')) r.setStart(r.startContainer, r.startOffset + 1);
  while (!r.collapsed && r.endContainer.nodeType === 3 && r.endOffset > 0 && /\s/.test(r.endContainer.nodeValue[r.endOffset - 1])) r.setEnd(r.endContainer, r.endOffset - 1);
  insertUnit(a, { replace: true });
}

// ---------- Tables ----------
// Risk factors and the differential diagnosis are fixed two-column tables (they are saved
// as their own chapter elements), so they take rows but not columns or other tables.
const FIXED_TABLES = new Set(['riskfactors', 'differentialdiagnosis']);
const fixedTable = part => FIXED_TABLES.has(tagKey(part.dataset.tag));

// The editable part, and the table cell, at the cursor.
function cursorAt() {
  const r = savedRange && savedRange.startContainer.isConnected ? savedRange : null;
  if (!r) return null;
  const part = partOf(r.startContainer);
  if (!part || !part.isContentEditable) return null;
  const n = r.startContainer.nodeType === 1 ? r.startContainer : r.startContainer.parentNode;
  const cell = n.closest('td, th');
  return { part, range: r, cell: cell && part.contains(cell) ? cell : null };
}
function needCell() {
  const at = cursorAt();
  if (!at || !at.cell) { alert('First click in a cell of the table.'); return null; }
  if (structural(at.cell) && !isIns(structural(at.cell))) { alert('That part of the table is marked for deletion.'); return null; }
  return { ...at, row: at.cell.parentNode, table: at.cell.closest('table') };
}
const cellIndex = cell => Array.from(cell.parentNode.children).indexOf(cell);
const rowsOf = table => Array.from(table.querySelectorAll('tr'));
const emptyCell = tag => { const c = document.createElement(tag); c.textContent = ZWSP; return c; };
// Inside a row, column or table this editor added (not yet accepted): changes there are not tracked separately.
const insideMine = n => { const st = structural(n); return !!st && isIns(st) && mine(st); };
function tableDone(part) {
  prepareAtoms(part);
  changed();
}

function insertTable() {
  const at = cursorAt();
  if (!at) { alert('First click in the chapter where the table should go.'); return; }
  if (fixedTable(at.part) || at.cell) { alert('A table cannot be added here.'); return; }
  const answer = prompt('How many columns and rows (including the heading row)? For example: 2 x 4', '2 x 4');
  if (!answer) return;
  const m = /^\s*(\d+)\s*[x×,* ]\s*(\d+)\s*$/i.exec(answer);
  const cols = m ? Number(m[1]) : 0, rows = m ? Number(m[2]) : 0;
  if (!(cols >= 1 && cols <= 8 && rows >= 1 && rows <= 40)) { alert('Enter the columns and rows as, for example, 2 x 4 (up to 8 columns and 40 rows).'); return; }
  snapshot(at.part);
  const wrap = track(el('div', 'chapter-table-wrap'), 'ins');
  const table = el('table', 'chapter-table');
  for (let r = 0; r < rows; r++) {
    const tr = document.createElement('tr');
    for (let c = 0; c < cols; c++) tr.appendChild(emptyCell(r === 0 ? 'th' : 'td'));
    table.appendChild(tr);
  }
  wrap.appendChild(table);
  // After the paragraph or list the cursor is in.
  let block = at.range.startContainer;
  while (block && block.parentNode !== at.part) block = block.parentNode;
  at.part.insertBefore(wrap, block ? block.nextSibling : null);
  placeCaret(table.querySelector('th, td'), 'end');
  tableDone(at.part);
}

function addRow() {
  const at = needCell();
  if (!at) return;
  snapshot(at.part);
  const width = Math.max(...rowsOf(at.table).map(r => r.children.length));
  const tr = document.createElement('tr');
  if (!insideMine(at.table)) track(tr, 'ins');
  for (let c = 0; c < width; c++) tr.appendChild(emptyCell('td'));
  at.row.parentNode.insertBefore(tr, at.row.nextSibling);
  placeCaret(tr.firstChild, 'end');
  tableDone(at.part);
}

function addColumn() {
  const at = needCell();
  if (!at) return;
  if (fixedTable(at.part)) { alert('This table has a fixed set of columns.'); return; }
  snapshot(at.part);
  const i = cellIndex(at.cell), change = newChangeId(), tracked = !insideMine(at.table);
  for (const tr of rowsOf(at.table)) {
    const ref = tr.children[i];
    const c = emptyCell(ref && ref.nodeName === 'TH' ? 'th' : 'td');
    if (tracked) track(c, 'ins', change);
    tr.insertBefore(c, ref ? ref.nextSibling : null);
  }
  tableDone(at.part);
}

// Deleting what the editor added removes it; anything else is marked for deletion.
function removeOrMark(nodes, change = newChangeId()) {
  for (const n of nodes) {
    const st = structural(n);
    if (st && isIns(st)) n.remove(); // a suggestion not yet accepted (or inside one)
    else if (!(st && !isIns(st))) track(n, 'del', change); // unless already deleted
  }
}

function deleteRow() {
  const at = needCell();
  if (!at) return;
  snapshot(at.part);
  removeOrMark([at.row]);
  tableDone(at.part);
}

function deleteColumn() {
  const at = needCell();
  if (!at) return;
  if (fixedTable(at.part)) { alert('This table has a fixed set of columns.'); return; }
  snapshot(at.part);
  const i = cellIndex(at.cell);
  removeOrMark(rowsOf(at.table).map(tr => tr.children[i]).filter(Boolean));
  tableDone(at.part);
}

function deleteTable() {
  const at = needCell();
  if (!at) return;
  if (fixedTable(at.part)) { alert('Delete this table\'s rows instead.'); return; }
  if (!confirm('Delete this table?')) return;
  snapshot(at.part);
  removeOrMark([at.table.closest('.chapter-table-wrap') || at.table]);
  tableDone(at.part);
}

// ---------- The chapter's update plan ----------
const YEARS_TEXT = { every: 'every year', even: 'every other year', odd: 'every other year' };
// "Mar 2027" (the next month the chapter is due).
const dueText = p => `${MONTHS[Number(p.nextDue.slice(5, 7)) - 1].slice(0, 3)} ${p.nextDue.slice(0, 4)}`;

function renderPlan() {
  const c = chapters.find(x => x.id === current.id);
  const plan = (c && c.plan) || { month: null, editor: null, searchTerms: '' };
  $('cePlanTerms').value = plan.searchTerms;
  $('cePlanTerms').placeholder = current.title;
  const month = $('cePlanMonth');
  month.textContent = '';
  MONTHS.forEach((m, i) => { const o = el('option', '', m); o.value = String(i + 1); month.appendChild(o); });
  month.value = String(plan.month || 1);
  $('cePlanYears').value = plan.years || 'every';
  const ed = $('cePlanEditor');
  ed.textContent = '';
  const none = el('option', '', 'No one yet');
  none.value = '';
  ed.appendChild(none);
  for (const e of editors) { const o = el('option', '', e.name); o.value = e.username; ed.appendChild(o); }
  // An editor from the assignment spreadsheet who has no account yet.
  if (plan.editor && !editors.some(e => e.username === plan.editor)) { const o = el('option', '', `${plan.editor} (no account)`); o.value = plan.editor; ed.appendChild(o); }
  ed.value = plan.editor || '';
  $('cePlanResult').textContent = '';
  $('cePlanSummary').textContent = `Update plan: ${MONTHS[(plan.month || 1) - 1]}, ${YEARS_TEXT[plan.years] || 'every year'}${plan.nextDue ? ` (next ${dueText(plan)})` : ''}${plan.editor ? `, ${(editors.find(e => e.username === plan.editor) || {}).name || plan.editor}` : ', no editor assigned'}${plan.searchTerms ? ', own search terms' : ''}`;
}

async function savePlan() {
  try {
    await api(`/chapter-edit/${current.id}/plan`, { method: 'PUT', body: { searchTerms: $('cePlanTerms').value, month: $('cePlanMonth').value, years: $('cePlanYears').value, editor: $('cePlanEditor').value } });
    await loadList();
    renderPlan();
    $('cePlanResult').textContent = 'Plan saved.';
  } catch (err) {
    $('cePlanResult').textContent = err.message;
  }
}

async function testSearch() {
  const out = $('cePlanResult');
  out.textContent = 'Searching PubMed…';
  $('cePlanTest').disabled = true;
  try {
    const r = await api(`/chapter-edit/${current.id}/search-test?terms=${encodeURIComponent($('cePlanTerms').value)}`);
    out.textContent = `Articles since ${r.since} for “${r.terms}”: ` + r.counts.map(c => `${c.label.replace(/y$/, 'ie')}s ${c.count}`).join(' · ') +
      '. (Up to 25 per kind are read, 40 for diagnosis, prognosis and decision rules, newest first.)';
  } catch (err) {
    out.textContent = err.message;
  } finally {
    $('cePlanTest').disabled = false;
  }
}

// ---------- Setup ----------
export function loadChapterEditor(apiFn, user) {
  api = apiFn;
  me = (user && (user.displayName || user.username)) || 'Editor';
  initSchedule(apiFn, async () => { await loadList(); if (current) renderPlan(); }, user && user.username === 'ebell');
  initLibrary(apiFn, loadList);
  loadList();
}

$('tabBtnChapterEdit').addEventListener('click', () => setTimeout(refreshList)); // once the tab is showing
document.addEventListener('visibilitychange', refreshList);
window.addEventListener('focus', refreshList);
$('ceFilter').addEventListener('input', renderList);
$('ceShow').addEventListener('change', renderList);
$('cePlanSave').addEventListener('click', savePlan);
$('cePlanTest').addEventListener('click', testSearch);
$('ceUpdate').addEventListener('click', startUpdate);
$('ceSave').addEventListener('click', saveChapter);
$('ceDiscard').addEventListener('click', discardReview);
$('ceDownload').addEventListener('click', () => { if (current) window.location.href = `/api/chapter-edit/${current.id}/xml`; });
['ceUndo', 'ceRedo'].forEach(id => $(id).addEventListener('mousedown', e => e.preventDefault())); // keep the cursor where it is
$('ceUndo').addEventListener('click', undo);
$('ceRedo').addEventListener('click', redo);
$('cePrev').addEventListener('click', () => go(-1));
$('ceNext').addEventListener('click', () => go(1));
$('ceAccept').addEventListener('click', () => resolveCurrent(true));
$('ceReject').addEventListener('click', () => resolveCurrent(false));
$('ceAcceptAll').addEventListener('click', () => resolveAll(true));
$('ceRejectAll').addEventListener('click', () => resolveAll(false));
$('ceInsertRef').addEventListener('mousedown', e => e.preventDefault()); // keep the cursor where it is
$('ceInsertRef').addEventListener('click', openRefDialog);
[['ceTable', insertTable], ['ceRowAdd', addRow], ['ceColAdd', addColumn], ['ceRowDel', deleteRow], ['ceColDel', deleteColumn], ['ceTableDel', deleteTable]].forEach(([id, fn]) => {
  $(id).addEventListener('mousedown', e => e.preventDefault()); // keep the cursor where it is
  $(id).addEventListener('click', fn);
});
[['ceIndent', true], ['ceOutdent', false]].forEach(([id, inward]) => {
  $(id).addEventListener('mousedown', e => e.preventDefault()); // keep the cursor where it is
  $(id).addEventListener('click', () => shiftBullets(inward));
});
$('ceDelete').addEventListener('mousedown', e => e.preventDefault()); // keep the cursor where it is
$('ceDelete').addEventListener('click', toggleDeleteMenu);
$('ceDeleteMenu').addEventListener('mousedown', e => e.preventDefault());
$('ceDeleteMenu').addEventListener('click', e => {
  const b = e.target.closest('button');
  if (!b || b.disabled) return;
  closeDeleteMenu();
  deleteChosen(b.dataset.what);
});
document.addEventListener('mousedown', e => { if (!e.target.closest('.ce-menu')) closeDeleteMenu(); });
document.addEventListener('keydown', e => { if (e.key === 'Escape') closeDeleteMenu(); });
[['ceBold', 'bold'], ['ceItalic', 'italic'], ['ceSup', 'superscript'], ['ceSub', 'subscript']].forEach(([id, cmd]) => {
  $(id).addEventListener('mousedown', e => e.preventDefault());
  $(id).addEventListener('click', () => {
    const sel = window.getSelection();
    snapshot(sel.rangeCount ? partOf(sel.anchorNode) : null);
    document.execCommand(cmd);
    changed();
  });
});
document.addEventListener('selectionchange', rememberCursor);
$('ceBody').addEventListener('click', e => {
  const tc = e.target.closest('.tc');
  if (tc && !changes.includes(tc)) { const first = changes.find(c => c.dataset.change && c.dataset.change === tc.dataset.change); if (first) { changeIndex = changes.indexOf(first); showCurrent(false); return; } }
  if (tc) { changeIndex = changes.indexOf(tc); showCurrent(false); }
  const a = e.target.closest('a');
  if (a && !(a.target === '_blank' && a.closest('.ce-readonly'))) e.preventDefault(); // links open only in the parts not edited here
});
$('ceAddPart').addEventListener('change', () => { const i = $('ceAddPart').value; $('ceAddPart').value = ''; if (i !== '') addSubsection(Number(i)); });
$('ceInsertLink').addEventListener('mousedown', e => e.preventDefault()); // keep the cursor where it is
$('ceInsertLink').addEventListener('click', openLinkDialog);
document.querySelectorAll('.ce-sort button').forEach(b => {
  b.addEventListener('mousedown', e => e.preventDefault()); // keep the cursor where it is
  b.addEventListener('click', () => insertSort(b.dataset.sort));
});
$('linkForm').addEventListener('submit', e => { e.preventDefault(); searchLinks(); });
$('linkSearch').addEventListener('input', () => { clearTimeout(linkTimer); linkTimer = setTimeout(searchLinks, 200); });
$('linkKind').addEventListener('change', searchLinks);
$('linkClose').addEventListener('click', () => $('linkModal').classList.add('hidden'));
$('refForm').addEventListener('submit', searchRefs);
$('refClose').addEventListener('click', () => $('refModal').classList.add('hidden'));
window.addEventListener('beforeunload', e => { if (dirty) { saveDraft(); e.preventDefault(); } });
