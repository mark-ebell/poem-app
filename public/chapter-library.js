// The "Study library" card on the Edit Chapter tab: PDFs of studies and guidelines that the
// editors want worked into future chapter updates (chapter-library.js on the server).
//   - Add PDFs, a whole folder, or drop either on the card. Each PDF's text is read here
//     (pdf.js, as on the Upload tab) and sent with it; files already in the library (same
//     name and size) are skipped, so the same folder can be added again after adding to it.
//   - Claude matches each file to a chapter from its name; editors can change the chapters
//     and the type, open the PDF, send it again with the next update, or delete it.
//   - The open chapter shows its PDFs (libraryForChapter).
const $ = id => document.getElementById(id);
const PDFJS = 'https://cdnjs.cloudflare.com/ajax/libs/pdf.js/6.2.108/pdf.min.mjs';
const KINDS = { study: 'Study', review: 'Review', guideline: 'Guideline', other: 'Other' };
const esc = s => String(s ?? '').replace(/[&<>"]/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[c]));
const day = iso => (iso ? new Date(iso).toLocaleDateString([], { year: 'numeric', month: 'short', day: 'numeric' }) : '');
const mb = n => `${(n / 1048576).toFixed(n < 10485760 ? 1 : 0)} MB`;

let api, onChange, started = false;
let files = [], bytes = 0, matching = false;
let chapterIds = new Map();  // chapter title -> id
let pollTimer = null, uploading = false;
let pdfjs = null;
let shownFor = null;         // the open chapter, whose PDFs are listed under its update plan

export function initLibrary(apiFn, changedFn) {
  api = apiFn;
  onChange = changedFn;
  if (started) return;
  started = true;
  $('ceLibAddFiles').addEventListener('click', () => $('ceLibFiles').click());
  $('ceLibAddFolder').addEventListener('click', () => $('ceLibFolder').click());
  $('ceLibFiles').addEventListener('change', e => { upload([...e.target.files]); e.target.value = ''; });
  $('ceLibFolder').addEventListener('change', e => { upload([...e.target.files]); e.target.value = ''; });
  const drop = $('ceLibrary');
  drop.addEventListener('dragover', e => { e.preventDefault(); drop.classList.add('lib-dragging'); });
  drop.addEventListener('dragleave', e => { if (!drop.contains(e.relatedTarget)) drop.classList.remove('lib-dragging'); });
  drop.addEventListener('drop', async e => {
    e.preventDefault();
    drop.classList.remove('lib-dragging');
    drop.open = true;
    upload(await droppedFiles(e.dataTransfer));
  });
  $('ceLibFind').addEventListener('input', renderRows);
  $('ceLibShow').addEventListener('change', renderRows);
  $('ceLibList').addEventListener('click', onClick);
  $('ceLibList').addEventListener('change', onListChange);
  load();
}

// The chapter titles, for choosing a file's chapter. Called whenever the chapter list is
// reloaded (e.g. when an update finishes), so the library is reloaded too.
export function libraryData(chapters) {
  chapterIds = new Map(chapters.map(c => [c.title, c.id]));
  $('ceLibChapterList').innerHTML = chapters.map(c => `<option value="${esc(c.title)}"></option>`).join('');
  if (started) load();
}

async function load() {
  try {
    ({ files, bytes, matching } = await api('/chapter-library'));
  } catch (err) {
    $('ceLibCount').textContent = `Could not load the study library: ${err.message}`;
    return;
  }
  renderRows();
  if (shownFor) $('ceLibChapter').replaceChildren(libraryForChapter(shownFor));
  clearTimeout(pollTimer);
  if (matching) pollTimer = setTimeout(async () => { await load(); if (!matching) onChange(); }, 8000);
}

// ---------- The list ----------
function renderRows() {
  const unmatched = files.filter(f => f.status === 'ready' && !f.chapters.length).length;
  $('ceLibSummary').textContent = `Study library: ${files.length} PDF${files.length === 1 ? '' : 's'}${files.length ? ` (${mb(bytes)})` : ''}` +
    `${unmatched ? `, ${unmatched} without a chapter` : ''}${matching ? ', matching to chapters…' : ''}`;
  const q = $('ceLibFind').value.trim().toLowerCase();
  const show = $('ceLibShow').value;
  const shown = files.filter(f => {
    if (q && !(f.name.toLowerCase().includes(q) || f.chapters.some(c => c.title.toLowerCase().includes(q)) || (f.citation || '').toLowerCase().includes(q))) return false;
    if (show === 'none') return f.status === 'ready' && !f.chapters.length;
    if (show === 'unused') return f.chapters.some(c => !c.usedAt);
    if (show === 'used') return f.chapters.some(c => c.usedAt);
    if (show === 'problem') return f.status !== 'ready' || !f.words;
    return true;
  });
  $('ceLibCount').textContent = files.length ? `${shown.length} of ${files.length} PDFs` : '';
  if (!shown.length) { $('ceLibList').innerHTML = ''; return; }
  $('ceLibList').innerHTML = `<table class="sched-list lib-list"><thead><tr><th>PDF</th><th>Chapter</th><th>Type</th><th></th></tr></thead><tbody>${shown.map(row).join('')}</tbody></table>`;
}

function row(f) {
  const facts = [f.citation && f.citation !== f.name ? esc(f.citation) : '', f.pmid ? `PMID ${esc(f.pmid)}` : '',
    f.pages ? `${f.pages} page${f.pages === 1 ? '' : 's'}` : '', `added ${day(f.uploadedAt)}${f.uploadedBy ? ` by ${esc(f.uploadedBy)}` : ''}`].filter(Boolean).join(' · ');
  let chapters;
  if (f.status === 'text') chapters = '<span class="ce-warn-text">Its text was not read. Add the file again.</span>';
  else if (f.status === 'new') chapters = '<span class="hint">Matching…</span>';
  else {
    chapters = f.chapters.map(c => `<span class="lib-chip" data-ch="${esc(c.id)}">${esc(c.title)}` +
      `${c.usedAt ? ` <span class="hint">· used ${day(c.usedAt)} (${esc(c.usedHow)})</span> <button type="button" class="link-btn" data-act="again" title="Read this PDF again at the chapter's next update">Use again</button>` : ' <span class="hint">· not yet used</span>'}` +
      ` <button type="button" class="link-btn lib-x" data-act="unlink" title="Not for this chapter" aria-label="Remove ${esc(c.title)}">×</button></span>`).join('') +
      `<input type="text" class="lib-add" list="ceLibChapterList" data-act="add" placeholder="${f.chapters.length ? 'Add another chapter' : 'Choose a chapter'}" aria-label="Add a chapter">`;
  }
  const kind = `<select data-act="kind" aria-label="Type">${(f.kind ? [] : ['<option value=""></option>']).concat(Object.entries(KINDS).map(([k, v]) => `<option value="${k}"${f.kind === k ? ' selected' : ''}>${v}</option>`)).join('')}</select>`;
  return `<tr data-id="${f.id}">
    <td class="lib-name"><a href="/api/chapter-library/files/${f.id}/pdf" target="_blank" rel="noopener">${esc(f.name)}</a><div class="hint">${facts}</div>${f.note ? `<div class="ce-warn-text">${esc(f.note)}</div>` : ''}</td>
    <td class="lib-chapters">${chapters}</td>
    <td>${kind}</td>
    <td class="lib-actions">${f.status === 'failed' || f.status === 'ready' ? '<button type="button" class="link-btn" data-act="match">Match again</button>' : ''} <button type="button" class="link-btn" data-act="delete">Delete</button></td>
  </tr>`;
}

const fileOf = el => files.find(f => f.id === Number(el.closest('tr').dataset.id));

async function save(f, body) {
  try {
    await api(`/chapter-library/files/${f.id}`, { method: 'PUT', body });
  } catch (err) { alert(err.message); }
  await onChange(); // reloads the chapter list (its PDF counts), and the library with it
}

async function onClick(e) {
  const b = e.target.closest('button[data-act]');
  if (!b) return;
  const f = fileOf(b);
  const ch = b.closest('[data-ch]') && b.closest('[data-ch]').dataset.ch;
  try {
    if (b.dataset.act === 'unlink') return save(f, { chapters: f.chapters.map(c => c.id).filter(id => id !== ch) });
    if (b.dataset.act === 'again') await api(`/chapter-library/files/${f.id}/use-again`, { method: 'POST', body: { chapter: ch } });
    if (b.dataset.act === 'match') {
      if (f.chapters.some(c => c.setBy !== 'Claude') && !confirm('Match this file again? Chapters you chose stay; Claude\'s choices are replaced.')) return;
      await api(`/chapter-library/files/${f.id}/match-again`, { method: 'POST' });
    }
    if (b.dataset.act === 'delete') {
      if (!confirm(`Delete "${f.name}" from the study library? It will no longer be read in chapter updates.`)) return;
      await api(`/chapter-library/files/${f.id}`, { method: 'DELETE' });
    }
  } catch (err) { alert(err.message); }
  await onChange(); // reloads the chapter list (its PDF counts), and the library with it
}

function onListChange(e) {
  const t = e.target;
  const f = fileOf(t);
  if (t.dataset.act === 'kind' && t.value) return save(f, { kind: t.value });
  if (t.dataset.act === 'add') {
    const id = chapterIds.get(t.value.trim());
    if (!id) { t.setCustomValidity('Choose a chapter from the list.'); t.reportValidity(); return; }
    t.setCustomValidity('');
    save(f, { chapters: [...f.chapters.map(c => c.id), id] });
  }
}

// ---------- The open chapter's PDFs ----------
export function libraryForChapter(id) {
  shownFor = id;
  const box = document.createElement('div');
  const mine = files.filter(f => f.chapters.some(c => c.id === id));
  if (!mine.length) return box;
  box.className = 'hint lib-for-chapter';
  const unused = mine.filter(f => f.words && !f.chapters.find(c => c.id === id).usedAt);
  box.append(`Study library: ${mine.length} PDF${mine.length === 1 ? '' : 's'} for this chapter` +
    `${unused.length ? `, ${unused.length} to be read at its next update` : ', all used in earlier updates'}: `);
  mine.forEach((f, i) => {
    const a = document.createElement('a');
    a.href = `/api/chapter-library/files/${f.id}/pdf`;
    a.target = '_blank';
    a.rel = 'noopener';
    a.textContent = f.name;
    box.append(i ? '; ' : '', a);
  });
  return box;
}

// ---------- Adding files ----------
// Every file in what was dropped, folders included.
async function droppedFiles(dt) {
  const entries = [...dt.items].map(i => (i.webkitGetAsEntry ? i.webkitGetAsEntry() : null)).filter(Boolean);
  if (!entries.length) return [...dt.files];
  const out = [];
  const walk = async entry => {
    if (entry.isFile) { out.push(await new Promise((res, rej) => entry.file(res, rej))); return; }
    const reader = entry.createReader();
    for (;;) {
      const batch = await new Promise((res, rej) => reader.readEntries(res, rej));
      if (!batch.length) break;
      for (const e of batch) await walk(e);
    }
  };
  for (const e of entries) await walk(e);
  return out;
}

async function pageTexts(buf) {
  if (!pdfjs) {
    pdfjs = await import(PDFJS);
    pdfjs.GlobalWorkerOptions.workerSrc = PDFJS.replace('pdf.min.mjs', 'pdf.worker.min.mjs');
  }
  const task = pdfjs.getDocument({ data: buf });
  const pdf = await task.promise;
  const pages = [];
  for (let i = 1; i <= pdf.numPages; i++) {
    const content = await (await pdf.getPage(i)).getTextContent();
    pages.push(content.items.map(it => it.str + (it.hasEOL ? '\n' : ' ')).join(''));
  }
  await task.destroy(); // frees pdf.js's memory before the next file
  return pages;
}

async function addOne(file) {
  const buf = await file.arrayBuffer();
  const pages = await pageTexts(buf.slice(0)); // pdf.js takes over the buffer it is given
  const resp = await fetch(`/api/chapter-library/files?name=${encodeURIComponent(file.name)}`, { method: 'POST', headers: { 'Content-Type': 'application/pdf' }, body: buf });
  const data = await resp.json().catch(() => ({}));
  if (!resp.ok) throw new Error(data.error || `Upload failed (${resp.status}).`);
  if (data.needText) await api(`/chapter-library/files/${data.id}/text`, { method: 'PUT', body: { pages } });
  return data.duplicate ? 'duplicate' : 'added';
}

async function upload(list) {
  if (uploading) { alert('Files are still being added. Please wait until they are done.'); return; }
  const status = $('ceLibStatus');
  const pdfs = list.filter(f => /\.pdf$/i.test(f.name) && !f.name.startsWith('.'));
  const notPdf = list.filter(f => !/\.pdf$/i.test(f.name) && !f.name.startsWith('.')).length;
  const have = new Set(files.filter(f => f.status !== 'text').map(f => `${f.name}|${f.size}`));
  const todo = pdfs.filter(f => !have.has(`${f.name}|${f.size}`));
  const skipped = pdfs.length - todo.length;
  const counts = { added: 0, duplicate: 0 };
  const failed = [];
  const tail = () => [skipped + counts.duplicate ? `${skipped + counts.duplicate} already in the library` : '', notPdf ? `${notPdf} not PDF${notPdf === 1 ? '' : 's'}, left out` : ''].filter(Boolean).join('; ');
  if (!todo.length) { status.textContent = `Nothing new to add${tail() ? ` (${tail()})` : ''}.`; return; }
  uploading = true;
  let done = 0, next = 0;
  const work = async () => {
    while (next < todo.length) {
      const file = todo[next++];
      try {
        counts[await addOne(file)]++;
      } catch (err) {
        failed.push(`${file.name}: ${err.message}`);
      }
      done++;
      status.textContent = `Adding PDFs: ${done} of ${todo.length}${failed.length ? `, ${failed.length} failed` : ''}… Keep this page open until they are done.`;
    }
  };
  try {
    await Promise.all([work(), work()]);
  } finally {
    uploading = false;
  }
  status.textContent = `Added ${counts.added} PDF${counts.added === 1 ? '' : 's'}${tail() ? ` (${tail()})` : ''}.` +
    `${counts.added ? ' Claude is matching them to chapters; this takes a minute or two per 20 files.' : ''}` +
    `${failed.length ? ` ${failed.length} could not be added: ${failed.join('; ')}` : ''}`;
  await onChange(); // reloads the chapter list (its PDF counts), and the library with it
}
