// The Diagnostic Tests and Signs and Symptoms tabs (one Bayesian calculator with
// two data sets) and the Differential Diagnosis tab, from the Diagnostic App
// project. The menus are fetched one level at a time and an entry's numbers only
// when it is chosen (see routes/calculator.js); the arithmetic is done here.

import { pretestStart, pretestNote, renderSummaryTables } from './summary-table.js';
import { t as tr, nm, withLang, learnNames, lang } from './i18n.js';

const $ = id => document.getElementById(id);
let api = null;
// The calculator look-ups, with the names in the interface language (i18n.js nm()).
async function capi(url) {
  const r = await api(withLang(url));
  learnNames(r.names);
  return r;
}
const byLabel = (a, b) => a.localeCompare(b, lang);

// ---------- Calculator (Signs and Symptoms / Diagnostic Tests) ----------
const panels = new Map(); // key -> { key, label, itemLabel, specialties }
let activePanel = null;
let currentTest = null;
let menuSeq = 0; // ignores answers to menu choices that have since changed

// A multichotomous entry whose worksheet name is the placeholder "Various" gets a friendlier label.
const VARIOUS_LABELS = {
  test: { heading: 'Various tests', dropdown: 'Various tests' },
  finding: { heading: 'Various Signs or Symptoms', dropdown: 'Various signs or symptoms' }
};
const isVariousMulti = t => t.multi === 1 && (t.name || '').trim().toLowerCase() === 'various';

// What the entries are called: the data set's itemLabel ('test' or 'finding'), shown to
// users as "test" or "sign or symptom".
// Whole sentences for each, so that each language can word them in its own way.
const ITEM_NAMES = {
  test: {
    one: 'test', many: 'tests', step: 'Test',
    subtitle: 'Select a specialty, clinical presentation, and test to see how the result changes the probability of disease.',
    empty: 'Choose a specialty, then a clinical presentation, then a test to open the calculator.',
    choose: 'Choose a test to open the calculator.',
    select: 'Select test…',
    compare: 'Compare all tests for this presentation'
  },
  finding: {
    one: 'sign or symptom', many: 'signs or symptoms', step: 'Signs or symptoms',
    subtitle: 'Select a specialty, clinical presentation, and sign or symptom to see how the result changes the probability of disease.',
    empty: 'Choose a specialty, then a clinical presentation, then a sign or symptom to open the calculator.',
    choose: 'Choose a sign or symptom to open the calculator.',
    select: 'Select sign or symptom…',
    compare: 'Compare all signs or symptoms for this presentation'
  }
};
const itemNames = () => ITEM_NAMES[(activePanel && activePanel.itemLabel) || 'test'] || ITEM_NAMES.test;
function itemLabel(capitalized) {
  const label = itemNames().one;
  return capitalized ? label.charAt(0).toUpperCase() + label.slice(1) : label;
}

function testHeading(t) {
  const v = isVariousMulti(t) && VARIOUS_LABELS[activePanel.itemLabel];
  return v ? tr(v.heading) : nm(t.name);
}

function testDropdownLabel(t) {
  const v = isVariousMulti(t) && VARIOUS_LABELS[activePanel.itemLabel];
  if (v) return tr(v.dropdown);
  let label = nm(t.name);
  if (t.disambig) label += ` (${t.disambig})`;
  if (t.multi === 1) label += ` ${tr('— multiple result categories')}`;
  return label;
}

function resetSelect(select, placeholder, disabled = true) {
  select.textContent = '';
  const opt = document.createElement('option');
  opt.value = '';
  opt.textContent = placeholder;
  select.appendChild(opt);
  select.disabled = disabled;
}

function addOption(select, value, label) {
  const opt = document.createElement('option');
  opt.value = value;
  opt.textContent = label;
  select.appendChild(opt);
}

function setStatus(text) { $('calcStatus').textContent = text || ''; }

// ---------- Phones: a full-width list for the symptom / disease and test menus ----------
// A phone draws a dropdown's list itself, often too narrow for these long names, and a page
// cannot change that. On phones each of these menus is shown as a button that opens a
// full-width scrolling list instead; choosing from it sets the menu as if it had been used.
function phonePicker(select, title) {
  const button = document.createElement('button');
  button.type = 'button';
  button.className = 'picker-btn';
  select.after(button);
  const sync = () => {
    const opt = select.selectedOptions[0] || select.options[0];
    button.textContent = opt ? opt.textContent : '';
    button.disabled = select.disabled;
    button.classList.toggle('placeholder', !select.value);
  };
  new MutationObserver(sync).observe(select, { childList: true, subtree: true, attributes: true, attributeFilter: ['disabled'] });
  select.addEventListener('change', sync);
  // Values set by code (e.g. from the Search tab) do not fire 'change'; check after each menu load.
  const desc = Object.getOwnPropertyDescriptor(HTMLSelectElement.prototype, 'value');
  Object.defineProperty(select, 'value', { get() { return desc.get.call(this); }, set(v) { desc.set.call(this, v); sync(); }, configurable: true });
  sync();
  button.addEventListener('click', () => openPicker(select, typeof title === 'function' ? title() : title));
}

function openPicker(select, title) {
  const overlay = document.createElement('div');
  overlay.className = 'picker-overlay';
  const sheet = document.createElement('div');
  sheet.className = 'picker-sheet';
  sheet.setAttribute('role', 'dialog');
  sheet.setAttribute('aria-label', title);
  const head = document.createElement('div');
  head.className = 'picker-head';
  const h = document.createElement('span');
  h.textContent = title;
  const close = document.createElement('button');
  close.type = 'button';
  close.className = 'secondary small-btn';
  close.textContent = 'Close';
  head.append(h, close);
  const list = document.createElement('ul');
  list.className = 'picker-list';
  const done = () => { overlay.remove(); document.body.classList.remove('modal-open'); };
  const addItem = opt => {
    if (opt.value === '') return; // the placeholder
    const li = document.createElement('li');
    const b = document.createElement('button');
    b.type = 'button';
    b.textContent = opt.textContent;
    if (opt.value === select.value) b.classList.add('current');
    b.addEventListener('click', () => {
      select.value = opt.value;
      select.dispatchEvent(new Event('change'));
      done();
    });
    li.appendChild(b);
    list.appendChild(li);
  };
  for (const child of select.children) {
    if (child.tagName === 'OPTGROUP') {
      const li = document.createElement('li');
      li.className = 'picker-group';
      li.textContent = child.label;
      list.appendChild(li);
      [...child.children].forEach(addItem);
    } else addItem(child);
  }
  sheet.append(head, list);
  overlay.appendChild(sheet);
  overlay.addEventListener('mousedown', e => { if (e.target === overlay) done(); });
  close.addEventListener('click', done);
  document.addEventListener('keydown', function esc(e) { if (e.key === 'Escape') { done(); document.removeEventListener('keydown', esc); } });
  document.body.appendChild(overlay);
  document.body.classList.add('modal-open');
  const current = list.querySelector('.current');
  if (current) current.scrollIntoView({ block: 'center' });
}

phonePicker($('calcPair'), () => tr('Symptom / disease pair'));
phonePicker($('calcItem'), () => tr(itemLabel(true)));

// Shows the Signs and Symptoms ('signsSymptoms') or Diagnostic Tests ('diagnosticTests') data set.
function showPanel(key) {
  const panel = panels.get(key);
  if (!panel || panel === activePanel) return;
  activePanel = panel;
  menuSeq++;
  $('calcHeading').textContent = panel.label;
  $('calcSubtitle').textContent = tr(itemNames().subtitle);
  $('calcEmptyText').textContent = tr(itemNames().empty);
  $('calcItemLabel').textContent = itemNames().step;
  resetSelect($('calcSpecialty'), 'Select specialty…', false);
  // Specialty names are menu labels, translated (the value stays the English name).
  panel.specialties.map(sp => [sp, tr(sp)]).sort((a, b) => a[1].localeCompare(b[1]))
    .forEach(([sp, label]) => addOption($('calcSpecialty'), sp, label));
  resetSelect($('calcPair'), 'Select specialty first…');
  resetSelect($('calcItem'), 'Select symptom/disease first…');
  setStatus('');
  hideCalculator();
  resetCompare();
}

// ---------- Compare all (every finding or test for the chosen pair, side by side) ----------
// Shown once a symptom / disease pair is chosen, closed; its numbers are fetched the first
// time it is opened (one calculator look-up for a reader).
let compare = null; // { key, specialty, symptom, disease, data, start, seq }
let compareSeq = 0;

function resetCompare() {
  compare = null;
  compareSeq++;
  $('calcCompareCard').classList.add('hidden');
  $('calcCompare').open = false;
  $('compareTables').textContent = '';
  $('compareNote').textContent = '';
}

function offerCompare(specialty, symptom, disease) {
  resetCompare();
  compare = { key: activePanel.key, specialty, symptom, disease, data: null };
  $('calcCompareTitle').textContent = tr(itemNames().compare);
  $('calcCompareCard').classList.remove('hidden');
}

async function loadCompare() {
  if (!compare || compare.data) return;
  const seq = ++compareSeq;
  $('compareNote').textContent = 'Loading…';
  try {
    const { specialty, symptom, disease } = compare;
    const data = await capi(`/calculator/${compare.key}/pair/summary?${new URLSearchParams({ specialty, symptom, disease })}`);
    if (seq !== compareSeq) return;
    compare.data = data;
    compare.start = pretestStart(data.tests).start;
    $('compareSlider').value = $('compareNum').value = compare.start;
    $('compareNote').textContent = pretestNote(data.tests, 'Move the slider or enter');
    renderCompare();
  } catch (err) {
    if (seq === compareSeq) $('compareNote').textContent = err.message;
  }
}

function renderCompare() {
  if (!compare || !compare.data) return;
  let p = Number($('compareNum').value);
  if (!Number.isFinite(p)) p = compare.start;
  p = Math.min(Math.max(p, 0.1), 99.9);
  renderSummaryTables($('compareTables'), compare.data.tests, compare.key === 'signsSymptoms' ? 'signs' : 'tests', p, openFromCompare);
}

// A name in the Compare all table: opens the calculator for it, as choosing it in step 3 does.
async function openFromCompare(test) {
  if (test.id === undefined || test.id === null) return;
  $('calcItem').value = String(test.id);
  await onItemChange();
  $('calcResult').scrollIntoView({ block: 'start' });
}

$('calcCompare').addEventListener('toggle', () => { if ($('calcCompare').open) loadCompare(); });
$('compareSlider').addEventListener('input', () => { $('compareNum').value = $('compareSlider').value; renderCompare(); });
$('compareNum').addEventListener('input', () => {
  const v = Number($('compareNum').value);
  if (Number.isFinite(v) && v >= 0.1 && v <= 99.9) $('compareSlider').value = v;
  renderCompare();
});
$('compareReset').addEventListener('click', () => {
  if (!compare || !compare.data) return;
  $('compareSlider').value = $('compareNum').value = compare.start;
  renderCompare();
});

// Opens the calculator at an SxDxNum (from a link in a textbook chapter): its specialty
// and symptom / disease pair are chosen, ready for a test or finding to be picked.
export async function openCalculatorAt(name, num) {
  try {
    await loaded;
  } catch (err) {
    setStatus(tr('Could not load the calculator: {msg}', { msg: tr(err.message) }));
    return;
  }
  const key = name === 'signs' ? 'signsSymptoms' : 'diagnosticTests';
  showPanel(key);
  setStatus('Loading…');
  let where;
  try {
    where = await capi(`/calculator/${key}/number/${encodeURIComponent(num)}`);
  } catch (err) {
    setStatus(err.message);
    return;
  }
  $('calcSpecialty').value = where.specialty;
  await onSpecialtyChange();
  $('calcPair').value = JSON.stringify([where.symptom, where.disease]);
  await onPairChange();
  setStatus(tr(itemNames().choose));
}

// Opens what the Search tab found: a symptom / disease pair (in its specialty), and, if an id
// is given, that test or finding, with the calculator shown; or, with compare, the pair's
// Compare all panel, opened.
export async function openCalculatorItem(name, item) {
  try {
    await loaded;
  } catch (err) {
    setStatus(tr('Could not load the calculator: {msg}', { msg: tr(err.message) }));
    return;
  }
  showPanel(name === 'signs' ? 'signsSymptoms' : 'diagnosticTests');
  $('calcSpecialty').value = item.specialty;
  await onSpecialtyChange();
  $('calcPair').value = JSON.stringify([item.symptom, item.disease]);
  await onPairChange();
  if (item.compare) {
    setStatus('');
    $('calcCompare').open = true; // its toggle event loads the numbers
    $('calcCompareCard').scrollIntoView({ block: 'start' });
    return;
  }
  if (item.id === undefined || item.id === null) { setStatus(tr(itemNames().choose)); return; }
  $('calcItem').value = String(item.id);
  await onItemChange();
}

async function onSpecialtyChange() {
  const specialty = $('calcSpecialty').value;
  const seq = ++menuSeq;
  resetSelect($('calcPair'), specialty ? 'Loading…' : 'Select specialty first…');
  resetSelect($('calcItem'), 'Select symptom/disease first…');
  hideCalculator();
  resetCompare();
  if (!specialty) return;
  try {
    const { pairs } = await capi(`/calculator/${activePanel.key}/pairs?${new URLSearchParams({ specialty })}`);
    if (seq !== menuSeq) return;
    resetSelect($('calcPair'), 'Select symptom/disease…', false);
    pairs.map(p => [JSON.stringify([p.symptom, p.disease]), `${nm(p.symptom)}  →  ${nm(p.disease)}`])
      .sort((a, b) => (lang === 'en' ? 0 : byLabel(a[1], b[1])))
      .forEach(([value, label]) => addOption($('calcPair'), value, label));
    setStatus('');
  } catch (err) {
    if (seq === menuSeq) { resetSelect($('calcPair'), 'Select specialty first…'); setStatus(err.message); }
  }
}

async function onPairChange() {
  const value = $('calcPair').value;
  const seq = ++menuSeq;
  resetSelect($('calcItem'), value ? 'Loading…' : 'Select symptom/disease first…');
  hideCalculator();
  resetCompare();
  if (!value) return;
  const [symptom, disease] = JSON.parse(value);
  offerCompare($('calcSpecialty').value, symptom, disease);
  try {
    const { items } = await capi(`/calculator/${activePanel.key}/items?${new URLSearchParams({ specialty: $('calcSpecialty').value, symptom, disease })}`);
    if (seq !== menuSeq) return;
    resetSelect($('calcItem'), tr(itemNames().select), false);
    items.map(t => [t.id, testDropdownLabel(t)])
      .sort((a, b) => (lang === 'en' ? 0 : byLabel(a[1], b[1])))
      .forEach(([id, label]) => addOption($('calcItem'), id, label));
    setStatus('');
  } catch (err) {
    if (seq === menuSeq) { resetSelect($('calcItem'), 'Select symptom/disease first…'); setStatus(err.message); }
  }
}

async function onItemChange() {
  const id = $('calcItem').value;
  const seq = ++menuSeq;
  if (id === '') { hideCalculator(); return; }
  try {
    const { test } = await capi(`/calculator/${activePanel.key}/items/${encodeURIComponent(id)}`);
    if (seq !== menuSeq) return;
    setStatus('');
    showCalculator(test);
  } catch (err) {
    if (seq === menuSeq) { hideCalculator(); setStatus(err.message); }
  }
}

function hideCalculator() {
  $('calcResult').classList.add('hidden');
  $('calcEmpty').classList.remove('hidden');
  currentTest = null;
}

// One digit after the decimal point, or two when the value is below 1, so small values stay legible.
const decimalPlaces = x => (Math.abs(x) < 1 ? 2 : 1);
const fmtPct = x => (x === null || x === undefined || isNaN(x) ? '–' : x.toFixed(decimalPlaces(x)) + '%');
const fmtLR = x => (x === null || x === undefined || isNaN(x) || !isFinite(x) ? '–' : x.toFixed(decimalPlaces(x)));

function postTestProb(pretestPct, lr) {
  const p = Math.min(Math.max(pretestPct / 100, 0.0001), 0.9999);
  const postOdds = (p / (1 - p)) * lr;
  return (postOdds / (1 + postOdds)) * 100;
}

function computeLR(t) {
  let { plr, nlr } = t;
  const sens = t.sens / 100, spec = t.spec / 100;
  if (plr === null || plr === undefined) plr = spec < 1 ? sens / (1 - spec) : Infinity;
  if (nlr === null || nlr === undefined) nlr = spec > 0 ? (1 - sens) / spec : Infinity;
  return { plr, nlr };
}

const defaultPretest = t => (t.pretest !== null && t.pretest !== undefined ? t.pretest : 50);

function showCalculator(t) {
  currentTest = t;
  $('calcEmpty').classList.add('hidden');
  $('calcResult').classList.remove('hidden');

  $('calcTitle').textContent = testHeading(t);
  $('calcSub').textContent = `${nm(t.symptom)}  →  ${nm(t.disease)}`;

  const source = $('calcSource');
  source.textContent = '';
  const addLine = (label, value, pmid) => {
    if (value === null || value === undefined || value === '') return;
    const div = document.createElement('div');
    const b = document.createElement('strong');
    b.textContent = `${label}: `;
    div.appendChild(b);
    if (pmid) {
      const a = document.createElement('a');
      a.href = `https://pubmed.ncbi.nlm.nih.gov/${encodeURIComponent(value)}/`;
      a.target = '_blank';
      a.rel = 'noopener';
      a.textContent = tr('PMID {n}', { n: value });
      div.appendChild(a);
    } else {
      div.append(String(value));
    }
    source.appendChild(div);
  };
  addLine(tr('Reference'), t.reference);
  addLine('PubMed', t.pmid, true);
  addLine(tr('Sample size'), t.number);
  addLine(tr('Setting / demographics'), t.setting);
  addLine(tr('Comment'), t.comment);
  addLine(tr('Level of evidence'), t.loe);
  if (!source.childNodes.length) source.textContent = tr('No additional source details available.');
  // The symptom / disease pair's number, by which Insert link in Edit Chapters finds it. The two
  // data sets are numbered separately, so it says which one this is.
  if (t.sxdxNum !== null && t.sxdxNum !== undefined) addLine(tr('Calculator ID'), `${t.sxdxNum} (${tr(activePanel.label)})`);

  const pre = defaultPretest(t);
  $('pretestSlider').value = pre;
  $('pretestNum').value = pre;
  $('pretestHint').textContent = t.pretest !== null && t.pretest !== undefined
    ? tr('Default from the cited study: {pct}. Drag the slider or edit the number to use your own estimate.', { pct: fmtPct(t.pretest) })
    : 'No study pre-test probability was reported; defaulting to 50%. Adjust as needed.';

  $('binarySection').classList.toggle('hidden', t.multi === 1);
  $('multiSection').classList.toggle('hidden', t.multi !== 1);
  if (t.multi !== 1) {
    $('statSens').textContent = fmtPct(t.sens);
    $('statSpec').textContent = fmtPct(t.spec);
    const { plr, nlr } = computeLR(t);
    $('statPLR').textContent = fmtLR(plr);
    $('statNLR').textContent = fmtLR(nlr);
  }
  updateResults();
}

function positionMarker(id, pct) {
  $(id).style.left = `calc(${Math.min(Math.max(pct, 0), 100)}% - 1px)`;
}

function updateResults() {
  if (!currentTest) return;
  const pretest = Number($('pretestNum').value);
  if (currentTest.multi === 1) { renderMultiTable(currentTest, pretest); return; }
  const { plr, nlr } = computeLR(currentTest);
  const postPos = postTestProb(pretest, plr);
  const postNeg = postTestProb(pretest, nlr);
  $('postPos').textContent = fmtPct(postPos);
  $('postNeg').textContent = fmtPct(postNeg);
  positionMarker('markerPretest', pretest);
  positionMarker('markerPos', postPos);
  positionMarker('markerNeg', postNeg);
  $('barFillPos').style.width = `${Math.max(pretest, postPos)}%`;
}

function renderMultiTable(t, pretest) {
  const tbody = $('multiTableBody');
  tbody.textContent = '';
  t.options.slice().sort((a, b) => b.sslr - a.sslr).forEach(opt => {
    const post = postTestProb(pretest, opt.sslr);
    const row = document.createElement('tr');
    const cell = (text, className) => {
      const td = document.createElement('td');
      if (className) td.className = className;
      if (text !== null) td.textContent = text;
      row.appendChild(td);
      return td;
    };
    cell(nm(opt.range));
    cell(fmtLR(opt.sslr), 'num');
    cell(fmtPct(post), 'num post-prob');
    const bar = cell(null, 'bar-col');
    const track = document.createElement('div');
    track.className = 'mini-bar-track';
    const fill = document.createElement('div');
    fill.className = 'mini-bar-fill';
    fill.style.width = `${Math.min(Math.max(post, 0), 100)}%`;
    track.appendChild(fill);
    bar.appendChild(track);
    tbody.appendChild(row);
  });
}

function syncFromNum() {
  let v = Number($('pretestNum').value);
  if (isNaN(v)) v = 50;
  v = Math.min(Math.max(v, 0.1), 99.9);
  $('pretestNum').value = v;
  $('pretestSlider').value = v;
  updateResults();
}

// ---------- Differential Diagnosis ----------
const TIER_LABEL = { 'very-common': 'Very common', common: 'Common', 'less-common': 'Less common', uncommon: 'Uncommon', rare: 'Rare' };
let ddxItems = [];
let ddxCategory = 'All';
let ddxSeq = 0;

function renderDdxList() {
  const query = $('ddxSearch').value.trim().toLowerCase();
  const list = $('ddxList');
  list.textContent = '';
  const matched = ddxItems
    .filter(item => (ddxCategory === 'All' || item.category === ddxCategory) &&
      (!query || [item.name, ...(item.aliases || [])].flatMap(n => [n, nm(n)]).join(' | ').toLowerCase().includes(query)))
    .sort((a, b) => byLabel(nm(a.name), nm(b.name)));
  if (!matched.length) {
    const li = document.createElement('li');
    li.className = 'ddx-none';
    li.textContent = 'No matches. Try a different search term.';
    list.appendChild(li);
    return;
  }
  for (const item of matched) {
    const li = document.createElement('li');
    const btn = document.createElement('button');
    btn.type = 'button';
    const name = document.createElement('span');
    name.textContent = nm(item.name);
    const badge = document.createElement('span');
    badge.className = 'calc-badge';
    badge.textContent = item.category;
    btn.append(name, badge);
    btn.addEventListener('click', () => selectDdx(item.id));
    li.appendChild(btn);
    list.appendChild(li);
  }
}

async function selectDdx(id) {
  const seq = ++ddxSeq;
  let item;
  try {
    ({ item } = await capi(`/calculator/differential/${encodeURIComponent(id)}`));
  } catch (err) {
    if (seq === ddxSeq) alert(err.message);
    return;
  }
  if (seq !== ddxSeq) return;
  $('ddxEmpty').classList.add('hidden');
  $('ddxResult').classList.remove('hidden');
  $('ddxResultCat').textContent = item.category;
  $('ddxResultTitle').textContent = nm(item.name);
  $('ddxResultAliases').textContent = item.aliases && item.aliases.length ? tr('Also known as: {names}', { names: item.aliases.map(nm).join(', ') }) : '';
  const ranked = $('ddxRanked');
  ranked.textContent = '';
  item.ddx.forEach((entry, i) => {
    const li = document.createElement('li');
    const rank = document.createElement('span');
    rank.className = 'rank';
    rank.textContent = String(i + 1);
    const main = document.createElement('div');
    main.className = 'ddx-main';
    const name = document.createElement('div');
    name.className = 'ddx-name';
    name.textContent = nm(entry.dx);
    const meta = document.createElement('div');
    meta.className = 'ddx-meta';
    const tier = document.createElement('span');
    tier.className = `tier-badge tier-${entry.tier}`;
    tier.textContent = TIER_LABEL[entry.tier] || entry.tier;
    meta.appendChild(tier);
    if (entry.redFlag) {
      const flag = document.createElement('span');
      flag.className = 'redflag-badge';
      flag.textContent = "⚑ Don't miss";
      meta.appendChild(flag);
    }
    main.append(name, meta);
    li.append(rank, main);
    ranked.appendChild(li);
  });
  $('ddxResult').scrollIntoView({ behavior: 'smooth', block: 'start' });
}

// Shows the category filter as "All" whenever the tab is opened.
function resetDdxFilter() {
  if (ddxCategory === 'All') return;
  ddxCategory = 'All';
  $('ddxFilters').querySelectorAll('.cat-btn').forEach(b => b.classList.toggle('active', b.dataset.cat === 'All'));
  renderDdxList();
}

// ---------- Setup ----------
let loaded = null;

// Loads the menus once, after login. apiFn is the page's API helper.
export function loadCalculators(apiFn) {
  api = apiFn;
  loaded = loaded || (async () => {
    const [{ panels: list }, { items }] = await Promise.all([api('/calculator/panels'), capi('/calculator/differential')]);
    list.forEach(p => panels.set(p.key, p));
    ddxItems = items;
    $('ddxAllBtn').textContent = tr('All ({n})', { n: items.length });
    renderDdxList();
  })().catch(err => { loaded = null; throw err; });
  return loaded;
}

// Called when one of the three tabs is opened: 'ddx', 'signs' or 'tests'.
export async function openCalculatorTab(name) {
  try {
    await loaded;
  } catch (err) {
    setStatus(tr('Could not load the calculator: {msg}', { msg: tr(err.message) }));
    return;
  }
  if (name === 'ddx') { resetDdxFilter(); return; }
  showPanel(name === 'signs' ? 'signsSymptoms' : 'diagnosticTests');
}

$('calcSpecialty').addEventListener('change', onSpecialtyChange);
$('calcPair').addEventListener('change', onPairChange);
$('calcItem').addEventListener('change', onItemChange);
$('pretestSlider').addEventListener('input', () => { $('pretestNum').value = $('pretestSlider').value; updateResults(); });
$('pretestNum').addEventListener('change', syncFromNum);
$('resetPretest').addEventListener('click', () => {
  if (!currentTest) return;
  $('pretestSlider').value = $('pretestNum').value = defaultPretest(currentTest);
  updateResults();
});
$('ddxSearch').addEventListener('input', renderDdxList);
$('ddxFilters').addEventListener('click', (e) => {
  const btn = e.target.closest('.cat-btn');
  if (!btn) return;
  $('ddxFilters').querySelectorAll('.cat-btn').forEach(b => b.classList.toggle('active', b === btn));
  ddxCategory = btn.dataset.cat;
  renderDdxList();
});
