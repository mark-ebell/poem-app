// The chapters' update schedule as an Excel workbook, both ways (Edit Chapter tab, "Update
// schedule" card; routes/chapter-edit.js):
//
//   workbook()   downloads every chapter's plan (chapter-plan.js): editor, update month, how
//                often, next due, PubMed search terms; with a month-by-editor count sheet and
//                the list of editors.
//   check(buf)   reads an edited copy and says what would change (and what can't be read),
//                changing nothing.
//   apply(list)  saves the changes check() found, once the administrator confirms them.
//
// Rows are matched by chapter ID; chapters left out of the file, and columns not changed, stay
// as they are. Editors can be written by name or by username.
const ExcelJS = require('exceljs');
const store = require('./chapter-store');
const planner = require('./chapter-plan');

const MONTHS = planner.MONTHS;
const OFTEN = { every: 'Every year', even: 'Every other year (even years)', odd: 'Every other year (odd years)' };
const NO_EDITOR = 'No one yet';
const HEADERS = ['Chapter ID', 'Chapter', 'Editor', 'Update month', 'How often', 'Next due', 'PubMed search terms (blank = the title)'];

const thisMonth = () => new Date().toISOString().slice(0, 7);
const titles = () => new Map(store.chapterIndex().map(c => [c.id, c.title]));

// Every chapter with its plan, by title.
function rows() {
  const plans = planner.plans();
  const ym = thisMonth();
  return store.chapterIndex().map(c => {
    const p = plans.get(c.id) || {};
    return { id: c.id, title: c.title, month: p.month || null, years: p.years || 'every', editor: p.editor || null,
      searchTerms: p.search_terms || '', nextDue: planner.nextDue(p, ym) };
  }).sort((a, b) => a.title.localeCompare(b.title));
}

function editorName(username, editors) {
  if (!username) return NO_EDITOR;
  const e = editors.find(x => x.username === username);
  return e ? e.name : username; // a name from the assignment spreadsheet with no account yet
}

// How many chapters are due in each month of a year, for each editor.
function countsFor(list, year) {
  const even = year % 2 === 0;
  const by = new Map();
  for (const r of list) {
    if (!r.month) continue;
    if ((r.years === 'even' && !even) || (r.years === 'odd' && even)) continue;
    const k = r.editor || '';
    if (!by.has(k)) by.set(k, new Array(12).fill(0));
    by.get(k)[r.month - 1]++;
  }
  return by;
}

async function workbook() {
  const list = rows();
  const editors = planner.editors();
  const wb = new ExcelJS.Workbook();
  wb.creator = 'InfoRetriever';

  const ws = wb.addWorksheet('Schedule', { views: [{ state: 'frozen', ySplit: 1 }] });
  ws.columns = [{ width: 11 }, { width: 46 }, { width: 24 }, { width: 14 }, { width: 30 }, { width: 11 }, { width: 50 }];
  ws.addRow(HEADERS).font = { bold: true };
  for (const r of list) {
    ws.addRow([r.id, r.title, editorName(r.editor, editors), r.month ? MONTHS[r.month - 1] : '', OFTEN[r.years] || OFTEN.every,
      r.nextDue ? `${MONTHS[Number(r.nextDue.slice(5, 7)) - 1].slice(0, 3)} ${r.nextDue.slice(0, 4)}` : '', r.searchTerms]);
  }
  ws.autoFilter = { from: 'A1', to: `G${list.length + 1}` };
  // Choices from a list for the editor, month and how often (the Editors sheet holds the names).
  const last = list.length + 1;
  for (let i = 2; i <= last; i++) {
    ws.getCell(`C${i}`).dataValidation = { type: 'list', allowBlank: true, formulae: [`Editors!$A$2:$A$${editors.length + 2}`] };
    ws.getCell(`D${i}`).dataValidation = { type: 'list', allowBlank: false, formulae: [`"${MONTHS.join(',')}"`] };
    ws.getCell(`E${i}`).dataValidation = { type: 'list', allowBlank: false, formulae: [`"${Object.values(OFTEN).join(',')}"`] };
  }
  ['A', 'B', 'F'].forEach(col => { for (let i = 2; i <= last; i++) ws.getCell(`${col}${i}`).font = { color: { argb: 'FF666666' } }; });

  const year = Number(thisMonth().slice(0, 4)) + 1;
  const sum = wb.addWorksheet('By month');
  sum.columns = [{ width: 26 }, ...MONTHS.map(() => ({ width: 6 })), { width: 8 }];
  for (const y of [year, year + 1]) {
    const counts = countsFor(list, y);
    sum.addRow([`Chapters due in ${y}`]).font = { bold: true };
    sum.addRow(['Editor', ...MONTHS.map(m => m.slice(0, 3)), 'Total']).font = { bold: true };
    const keys = [...counts.keys()].sort((a, b) => editorName(a, editors).localeCompare(editorName(b, editors)));
    const total = new Array(12).fill(0);
    for (const k of keys) {
      const n = counts.get(k);
      n.forEach((v, i) => { total[i] += v; });
      sum.addRow([editorName(k, editors), ...n, n.reduce((a, b) => a + b, 0)]);
    }
    sum.addRow(['All editors', ...total, total.reduce((a, b) => a + b, 0)]).font = { bold: true };
    sum.addRow([]);
  }
  sum.addRow(['This sheet is for reading only: changes here are not read back. Change the Schedule sheet.']).font = { italic: true };

  const ed = wb.addWorksheet('Editors');
  ed.columns = [{ width: 26 }, { width: 16 }];
  ed.addRow(['Editor', 'Username']).font = { bold: true };
  for (const e of editors) ed.addRow([e.name, e.username]);
  ed.addRow([NO_EDITOR, '']);

  return wb.xlsx.writeBuffer();
}

const cellText = v => {
  if (v === null || v === undefined) return '';
  if (typeof v === 'object') {
    if (v.richText) return v.richText.map(t => t.text).join('');
    if (v.text !== undefined) return String(v.text);
    if (v.result !== undefined) return String(v.result);
  }
  return String(v);
};
const norm = s => cellText(s).replace(/\s+/g, ' ').trim();

function readMonth(s) {
  const t = norm(s).toLowerCase();
  if (!t) return null;
  if (/^\d{1,2}$/.test(t) && Number(t) >= 1 && Number(t) <= 12) return Number(t);
  const i = MONTHS.findIndex(m => m.toLowerCase() === t || m.slice(0, 3).toLowerCase() === t.slice(0, 3));
  return i >= 0 ? i + 1 : undefined;
}
function readOften(s) {
  const t = norm(s).toLowerCase();
  if (!t || t.startsWith('every year') || t === 'annual' || t === 'yearly') return 'every';
  if (t.includes('even')) return 'even';
  if (t.includes('odd')) return 'odd';
  return undefined;
}

// Reads an edited workbook: { changes: [{ id, title, fields, from, to }], problems: [{ row, id,
// message }], rows, unchanged }. Changes nothing.
async function check(buffer) {
  const wb = new ExcelJS.Workbook();
  try { await wb.xlsx.load(buffer); } catch { throw new Error('That file could not be read as an Excel workbook (.xlsx).'); }
  const ws = wb.getWorksheet('Schedule') || wb.worksheets[0];
  if (!ws) throw new Error('The workbook has no sheets.');
  const head = Array.from(ws.getRow(1).values, v => norm(v).toLowerCase()); // (values has gaps)
  const col = name => head.findIndex(h => h.startsWith(name));
  const c = { id: col('chapter id'), editor: col('editor'), month: col('update month'), often: col('how often'), terms: col('pubmed search') };
  if (c.id < 0) throw new Error('The Schedule sheet needs its "Chapter ID" column (as downloaded).');

  const editors = planner.editors();
  const byName = new Map();
  for (const e of editors) { byName.set(e.name.toLowerCase(), e.username); byName.set(e.username.toLowerCase(), e.username); }
  const current = new Map(rows().map(r => [r.id, r]));
  const changes = [], problems = [];
  let seen = 0, unchanged = 0;
  const done = new Set();

  ws.eachRow((row, n) => {
    if (n === 1) return;
    const v = row.values;
    const id = norm(v[c.id]).toLowerCase();
    if (!id) return;
    seen++;
    const was = current.get(id);
    if (!was) { problems.push({ row: n, id, message: 'No chapter has this ID.' }); return; }
    if (done.has(id)) { problems.push({ row: n, id, message: 'This chapter is listed more than once; only its first row is used.' }); return; }
    done.add(id);
    const to = { month: was.month, years: was.years, editor: was.editor, searchTerms: was.searchTerms };
    const bad = [];
    if (c.month >= 0) {
      const m = readMonth(v[c.month]);
      if (m === undefined || m === null) bad.push(`"${norm(v[c.month]) || '(blank)'}" is not a month`); else to.month = m;
    }
    if (c.often >= 0) {
      const y = readOften(v[c.often]);
      if (y === undefined) bad.push(`"${norm(v[c.often])}" is not one of: ${Object.values(OFTEN).join('; ')}`); else to.years = y;
    }
    if (c.editor >= 0) {
      const t = norm(v[c.editor]);
      if (!t || t.toLowerCase() === NO_EDITOR.toLowerCase()) to.editor = null;
      else if (byName.has(t.toLowerCase())) to.editor = byName.get(t.toLowerCase());
      else if (was.editor && t === editorName(was.editor, editors)) to.editor = was.editor; // unchanged name with no account
      else bad.push(`no editor account is named "${t}"`);
    }
    if (c.terms >= 0) to.searchTerms = norm(v[c.terms]).slice(0, 1000);
    if (bad.length) { problems.push({ row: n, id, title: was.title, message: `Not changed: ${bad.join('; ')}.` }); return; }
    const fields = ['month', 'years', 'editor', 'searchTerms'].filter(f => (to[f] || null) !== (was[f] || null));
    if (!fields.length) { unchanged++; return; }
    changes.push({ id, title: was.title, fields,
      from: { month: was.month, years: was.years, editor: was.editor, searchTerms: was.searchTerms }, to });
  });
  return { changes, problems, rows: seen, unchanged };
}

// Saves the changes check() found (sent back by the page): each is checked again here.
function apply(list, user) {
  const editors = new Set(planner.editors().map(e => e.username));
  const current = new Map(rows().map(r => [r.id, r]));
  let saved = 0;
  const skipped = [];
  for (const ch of Array.isArray(list) ? list : []) {
    const id = String(ch.id || '').toLowerCase();
    const was = current.get(id);
    const to = ch.to || {};
    const month = Number(to.month);
    const years = planner.YEARS.includes(to.years) ? to.years : null;
    const editor = to.editor ? String(to.editor) : null;
    if (!was || !(month >= 1 && month <= 12) || !years || (editor && editor !== was.editor && !editors.has(editor))) { skipped.push(id); continue; }
    planner.savePlan(id, { searchTerms: String(to.searchTerms || '').slice(0, 1000), month, years, editor }, user);
    saved++;
  }
  return { saved, skipped };
}

module.exports = { workbook, check, apply, rows, OFTEN };
