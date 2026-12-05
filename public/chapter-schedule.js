// The "Update schedule" card on the Edit Chapter tab: when each chapter is updated and by whom
// (chapter-plan.js on the server).
//   - A table of how many chapters each editor has due in each month of a year; clicking a
//     number lists those chapters below.
//   - The list of chapters, filtered by editor, month or title, where the editor, month and
//     how often can be changed in place and saved together.
//   - Download as Excel (any editor) and, for the administrator, upload an edited copy: the
//     changes are shown first and saved only when confirmed (routes/chapter-edit.js,
//     chapter-schedule.js).
const $ = id => document.getElementById(id);
const MONTHS = ['January', 'February', 'March', 'April', 'May', 'June', 'July', 'August', 'September', 'October', 'November', 'December'];
const OFTEN = { every: 'Every year', even: 'Every other year (even years)', odd: 'Every other year (odd years)' };
const esc = s => String(s ?? '').replace(/[&<>"]/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[c]));

let api, reload, isAdmin = false, started = false;
let chapters = [], editors = [];
const edits = new Map();   // chapter id -> { month, years, editor } changed in the list, not saved yet
let pending = null;        // the changes found in an uploaded file, waiting for confirmation

const nameOf = u => (u ? ((editors.find(e => e.username === u) || {}).name || `${u} (no account)`) : 'No one yet');
const planOf = c => ({ ...c.plan, ...(edits.get(c.id) || {}) });

export function initSchedule(apiFn, reloadFn, admin) {
  api = apiFn;
  reload = reloadFn;
  isAdmin = !!admin;
  $('ceSchedUpload').classList.toggle('hidden', !isAdmin);
  if (started) return;
  started = true;
  const now = new Date().getFullYear();
  $('ceSchedYear').innerHTML = [now, now + 1, now + 2].map(y => `<option value="${y}">${y}</option>`).join('');
  $('ceSchedYear').value = String(now + 1);
  $('ceSchedIn').innerHTML = '<option value="*">Any year</option>' + [now, now + 1, now + 2].map(y => `<option value="${y}">${y}</option>`).join('');
  // A new year redraws the counts and lists that year's chapters below.
  $('ceSchedYear').addEventListener('change', () => {
    renderCounts();
    $('ceSchedIn').value = $('ceSchedYear').value;
    renderRows();
    const box = $('ceSchedCounts');
    box.classList.remove('sched-flash'); void box.offsetWidth; box.classList.add('sched-flash');
  });
  ['ceSchedEditor', 'ceSchedMonth', 'ceSchedIn'].forEach(id => $(id).addEventListener('change', renderRows));
  $('ceSchedFind').addEventListener('input', renderRows);
  $('ceSchedSave').addEventListener('click', saveEdits);
  $('ceSchedUndo').addEventListener('click', () => { edits.clear(); renderRows(); });
  $('ceSchedDownload').addEventListener('click', () => { window.location.href = '/api/chapter-edit/schedule.xlsx'; });
  $('ceSchedFile').addEventListener('change', () => { $('ceSchedCheck').disabled = !$('ceSchedFile').files.length; });
  $('ceSchedCheck').addEventListener('click', checkFile);
  $('ceSchedCounts').addEventListener('click', e => {
    const td = e.target.closest('td[data-month]');
    if (!td) return;
    $('ceSchedEditor').value = td.dataset.editor;
    $('ceSchedMonth').value = td.dataset.month;
    $('ceSchedIn').value = $('ceSchedYear').value;
    renderRows();
    $('ceSchedList').scrollIntoView({ block: 'start', behavior: 'smooth' });
  });
  $('ceSchedList').addEventListener('change', e => {
    const sel = e.target.closest('select[data-field]');
    if (!sel) return;
    const c = chapters.find(x => x.id === sel.dataset.id);
    const next = { ...planOf(c), [sel.dataset.field]: sel.dataset.field === 'month' ? Number(sel.value) : (sel.value || null) };
    const same = ['month', 'years', 'editor'].every(f => (next[f] || null) === (c.plan[f] || null));
    if (same) edits.delete(c.id); else edits.set(c.id, { month: next.month, years: next.years, editor: next.editor });
    sel.closest('tr').classList.toggle('sched-changed', !same);
    showSaveState();
  });
}

// Called whenever the chapter list is loaded (chapter-editor.js).
export function scheduleData(list, eds) {
  chapters = list;
  editors = eds;
  const ed = $('ceSchedEditor'), was = ed.value;
  const used = [...new Set(chapters.map(c => c.plan.editor || ''))];
  ed.innerHTML = '<option value="*">All editors</option>' + used.sort((a, b) => nameOf(a).localeCompare(nameOf(b)))
    .map(u => `<option value="${esc(u)}">${esc(nameOf(u))}</option>`).join('');
  ed.value = [...ed.options].some(o => o.value === was) ? was : '*';
  const mo = $('ceSchedMonth'), wasM = mo.value;
  mo.innerHTML = '<option value="*">Any month</option>' + MONTHS.map((m, i) => `<option value="${i + 1}">${m}</option>`).join('');
  mo.value = wasM || '*';
  renderCounts();
  renderRows();
}

// Editors by month: how many chapters are due in each month of the chosen year.
function renderCounts() {
  const year = Number($('ceSchedYear').value);
  const even = year % 2 === 0;
  const by = new Map();
  for (const c of chapters) {
    const p = c.plan;
    if (!p.month || (p.years === 'even' && !even) || (p.years === 'odd' && even)) continue;
    const k = p.editor || '';
    if (!by.has(k)) by.set(k, new Array(12).fill(0));
    by.get(k)[p.month - 1]++;
  }
  const keys = [...by.keys()].sort((a, b) => nameOf(a).localeCompare(nameOf(b)));
  // Say which chapters the year holds: the every-year ones plus that year's half of the rest.
  const half = chapters.filter(c => c.plan.month && c.plan.years === (even ? 'even' : 'odd')).length;
  const yearly = chapters.filter(c => c.plan.month && (c.plan.years === 'every' || !c.plan.years)).length;
  $('ceSchedYearNote').textContent = `${year} is an ${even ? 'even' : 'odd'} year: ${yearly} every-year chapters plus ${half} ${even ? 'even' : 'odd'}-year chapters.`;
  const total = new Array(12).fill(0);
  const body = keys.map(k => {
    const n = by.get(k);
    n.forEach((v, i) => { total[i] += v; });
    return `<tr><th scope="row">${esc(nameOf(k))}</th>${n.map((v, i) => `<td data-editor="${esc(k)}" data-month="${i + 1}" class="${v ? 'sched-n' : 'sched-zero'}" title="${v} chapter${v === 1 ? '' : 's'}: click to list them">${v || '·'}</td>`).join('')}<td class="sched-total">${n.reduce((a, b) => a + b, 0)}</td></tr>`;
  }).join('');
  $('ceSchedCounts').innerHTML = `<table class="sched-table"><thead><tr><th></th>${MONTHS.map(m => `<th>${m.slice(0, 3)}</th>`).join('')}<th>Total</th></tr></thead>
    <tbody>${body}</tbody><tfoot><tr><th scope="row">All editors</th>${total.map(v => `<td>${v}</td>`).join('')}<td class="sched-total">${total.reduce((a, b) => a + b, 0)}</td></tr></tfoot></table>`;
}

function options(list, value) {
  return list.map(([v, label]) => `<option value="${esc(v)}"${String(v) === String(value ?? '') ? ' selected' : ''}>${esc(label)}</option>`).join('');
}

function renderRows() {
  const ed = $('ceSchedEditor').value, mo = $('ceSchedMonth').value, q = $('ceSchedFind').value.trim().toLowerCase();
  const inYear = $('ceSchedIn').value;
  const dueIn = p => inYear === '*' || p.years === 'every' || !p.years || (p.years === 'even') === (Number(inYear) % 2 === 0);
  const list = chapters.filter(c => {
    const p = planOf(c);
    return (ed === '*' || (p.editor || '') === ed) && (mo === '*' || String(p.month) === mo) && dueIn(p) && (!q || c.title.toLowerCase().includes(q));
  }).sort((a, b) => a.title.localeCompare(b.title));
  const edOpts = [['', 'No one yet'], ...editors.map(e => [e.username, e.name])];
  const monthOpts = MONTHS.map((m, i) => [i + 1, m]);
  const oftenOpts = Object.entries(OFTEN);
  $('ceSchedCount').textContent = `${list.length} of ${chapters.length} chapters`;
  $('ceSchedList').innerHTML = list.length ? `<table class="sched-list"><thead><tr><th>Chapter</th><th>Editor</th><th>Month</th><th>How often</th><th>Next due</th></tr></thead><tbody>${list.map(c => {
    const p = planOf(c);
    const eds = p.editor && !editors.some(e => e.username === p.editor) ? [...edOpts, [p.editor, `${p.editor} (no account)`]] : edOpts;
    const due = c.plan.nextDue ? `${MONTHS[Number(c.plan.nextDue.slice(5, 7)) - 1].slice(0, 3)} ${c.plan.nextDue.slice(0, 4)}` : '';
    return `<tr class="${edits.has(c.id) ? 'sched-changed' : ''}"><td>${esc(c.title)}</td>
      <td><select data-id="${c.id}" data-field="editor" aria-label="Editor for ${esc(c.title)}">${options(eds, p.editor || '')}</select></td>
      <td><select data-id="${c.id}" data-field="month" aria-label="Update month for ${esc(c.title)}">${options(monthOpts, p.month)}</select></td>
      <td><select data-id="${c.id}" data-field="years" aria-label="How often for ${esc(c.title)}">${options(oftenOpts, p.years || 'every')}</select></td>
      <td class="sched-due">${due}</td></tr>`;
  }).join('')}</tbody></table>` : '<p class="hint">No chapters match.</p>';
  showSaveState();
}

function showSaveState() {
  const n = edits.size;
  $('ceSchedSave').disabled = !n;
  $('ceSchedUndo').disabled = !n;
  $('ceSchedSave').textContent = n ? `Save ${n} change${n === 1 ? '' : 's'}` : 'Save changes';
}

async function saveEdits() {
  const list = [...edits.entries()];
  if (!list.length) return;
  $('ceSchedSave').disabled = true;
  let failed = 0;
  for (const [id, e] of list) {
    const c = chapters.find(x => x.id === id);
    try {
      await api(`/chapter-edit/${id}/plan`, { method: 'PUT', body: { searchTerms: c.plan.searchTerms || '', month: e.month, years: e.years, editor: e.editor || '' } });
      edits.delete(id);
    } catch (err) {
      failed++;
      $('ceSchedStatus').textContent = `${c.title}: ${err.message}`;
    }
  }
  if (!failed) $('ceSchedStatus').textContent = `Saved ${list.length} change${list.length === 1 ? '' : 's'}.`;
  await reload();
}

// ---------- Upload an edited Excel copy (administrator) ----------
const FIELD = { month: 'month', years: 'how often', editor: 'editor', searchTerms: 'search terms' };
function show(field, v) {
  if (field === 'month') return v ? MONTHS[v - 1] : '—';
  if (field === 'years') return OFTEN[v] || '—';
  if (field === 'editor') return nameOf(v);
  return v ? `“${v}”` : '(the title)';
}

async function checkFile() {
  const file = $('ceSchedFile').files[0];
  if (!file) return;
  $('ceSchedCheck').disabled = true;
  $('ceSchedReport').textContent = 'Reading the file…';
  try {
    const resp = await fetch('/api/chapter-edit/schedule/check', { method: 'POST', headers: { 'Content-Type': 'application/octet-stream' }, body: file });
    const data = await resp.json().catch(() => ({}));
    if (!resp.ok) throw new Error(data.error || `Could not check the file (${resp.status}).`);
    pending = data.changes;
    const changes = data.changes.map(c => `<li><b>${esc(c.title)}</b>: ${c.fields.map(f => `${FIELD[f]} ${esc(show(f, c.from[f]))} → ${esc(show(f, c.to[f]))}`).join('; ')}</li>`).join('');
    const problems = data.problems.map(p => `<li>Row ${p.row} (${esc(p.title || p.id)}): ${esc(p.message)}</li>`).join('');
    $('ceSchedReport').innerHTML = `<p>${data.rows} chapters read: <b>${data.changes.length} to change</b>, ${data.unchanged} unchanged${data.problems.length ? `, ${data.problems.length} with a problem (left as they are)` : ''}. Nothing has changed yet.</p>
      ${changes ? `<ul class="sched-report">${changes}</ul>` : ''}
      ${problems ? `<p><b>Problems</b></p><ul class="sched-report sched-problems">${problems}</ul>` : ''}
      ${data.changes.length ? `<div class="evidence-actions"><button type="button" id="ceSchedApply">Save these ${data.changes.length} change${data.changes.length === 1 ? '' : 's'}</button><button type="button" id="ceSchedCancel" class="secondary">Cancel</button></div>` : ''}`;
    if (data.changes.length) {
      $('ceSchedApply').addEventListener('click', applyFile);
      $('ceSchedCancel').addEventListener('click', () => { pending = null; $('ceSchedReport').textContent = 'Cancelled; nothing changed.'; });
    }
  } catch (err) {
    $('ceSchedReport').textContent = err.message;
  } finally {
    $('ceSchedCheck').disabled = false;
  }
}

async function applyFile() {
  if (!pending) return;
  $('ceSchedApply').disabled = true;
  try {
    const r = await api('/chapter-edit/schedule/apply', { method: 'POST', body: { changes: pending } });
    pending = null;
    $('ceSchedReport').textContent = `Saved ${r.saved} change${r.saved === 1 ? '' : 's'}${r.skipped.length ? `; ${r.skipped.length} could not be saved (${r.skipped.join(', ')})` : ''}.`;
    $('ceSchedFile').value = '';
    await reload();
  } catch (err) {
    $('ceSchedReport').textContent = err.message;
  }
}
