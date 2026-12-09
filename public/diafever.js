// The DIAFEVER calculator page (public/diafever.html). Kept in step with the self-contained
// copy, "DIAFEVER calculator.html" in the Diagnostic App folder (the same script, inline).
// The DIAFEVER algorithm (Malorey 2026, figure), branch for branch: age group, toxic appearance,
// then urine (leukocyturia under 1 month, a positive dipstick otherwise), point-of-care procalcitonin
// (cut-off 0.5 ng/mL up to 3 months, 1 ng/mL after), and, for well-appearing children over
// 3 months, a history of UTI or urinary tract malformation and fever for more than 48 hours.
const YES = 0, NO = 1, LOW = 0;
const UNDER1 = 0, ONE_TO_3 = 1, OVER3 = 2;
const yesNo = ['Yes', 'No'];
const pct = (id, cut, when) => ({ id, label: 'Point-of-care procalcitonin', options: [`Below ${cut} ng/mL`, `${cut} ng/mL or more`], when });
const DIPSTICK = 'Positive: any trace of leukocytes, or nitrites (with or without leukocytes).';

const QUESTIONS = [
  { id: 'age', label: 'Age', options: ['6 days to < 1 month', '1 to 3 months', 'Over 3 months (to 36 months)'] },
  { id: 'toxic', label: 'Toxic appearance?', options: yesNo,
    note: 'Any of: the clinician’s sense that something is wrong; abnormal skin color; dehydration or lethargy; cyanosis or rapid breathing; petechial rash; altered crying pattern or inconsolability; fever over 40 °C.' },
  { id: 'leuk', label: 'Leukocyturia (positive urine analysis)?', options: yesNo,
    note: 'Positive: dipstick with any trace of leukocytes or with nitrites, or leukocytes over 10/mm³, or a Gram stain showing bacteria. Under 1 month, microscopy and culture are also needed.',
    when: a => a.age === UNDER1 && a.toxic === NO },
  pct('pct1', '0.5', a => a.age === UNDER1 && a.toxic === NO && a.leuk === NO),
  { id: 'ud', label: 'Urine dipstick positive?', options: yesNo, note: DIPSTICK,
    when: a => (a.age === ONE_TO_3 && a.toxic !== undefined) || (a.age === OVER3 && a.toxic === YES) },
  pct('pct2', '0.5', a => a.age === ONE_TO_3 && a.ud === NO),
  pct('pct3', '1', a => a.age === OVER3 && a.toxic === YES && a.ud === NO),
  { id: 'uti', label: 'History of urinary tract infection, or a urinary tract malformation?', options: yesNo,
    when: a => a.age === OVER3 && a.toxic === NO },
  { id: 'long', label: 'Fever for more than 48 hours?', options: yesNo,
    when: a => a.age === OVER3 && a.toxic === NO && a.uti === NO },
  { id: 'ud2', label: 'Urine dipstick positive?', options: yesNo, note: DIPSTICK,
    when: a => a.age === OVER3 && a.toxic === NO && (a.uti === YES || a.long === YES) }
];

const REPEAT = 'Repeat the procalcitonin 6 hours later (H6). A second measurement is most informative when the first was taken within 6 hours of the onset of fever.';
const RISK = { 4: 'High infectious risk', 3: 'Intermediate infectious risk', 1: 'Low infectious risk' };
const CLASS = { 4: 'high', 3: 'mid', 1: 'low' };
const TOXIC_COURSE = 'With a toxic appearance, the course decides: keep observing in hospital if the child improves quickly; if toxic signs persist or worsen, start antibiotics promptly after blood, urine and, if needed, cerebrospinal fluid cultures.';

// What each risk level means (figure legend), for the child's age group. The box's own action
// comes first; the legend's disposition is added only where the box gives none.
function guidance(level, age, action) {
  const saysHospital = /hospitali/i.test(action);
  if (level === 4) return [
    `Blood cultures; urine analysis${age === UNDER1 ? '; lumbar puncture' : ''}.`,
    'Start parenteral empirical antibiotics for 48 hours while waiting for the culture results.',
    ...(saysHospital ? [] : [age === OVER3
      ? 'Short-stay unit or ambulatory management, depending on the symptoms and whether the family can watch the child.'
      : 'Hospital admission.'])
  ];
  if (level === 3) return [
    'Blood cultures; urine analysis.',
    ...(saysHospital ? [] : [age === UNDER1 ? 'Hospital admission.' : 'Hospital observation for a few hours.'])
  ];
  return [
    'Discharge home with treatment of the fever, and spoken and written instructions on what to watch for.',
    'Return if worrying symptoms appear (explain them carefully to the parents or caregivers) or if fever lasts more than 48 hours.'
  ];
}

function compute(a) {
  const r = (level, action, ...extra) => ({ level, headline: `${RISK[level]}: ${action}`,
    lines: [...extra, ...guidance(level, a.age, action), ...(level === 3 && a.toxic === YES ? [TOXIC_COURSE] : [])] });
  if (a.age === UNDER1) {
    if (a.toxic === YES) return r(4, 'Lumbar puncture and antibiotics');
    if (a.leuk === YES) return r(4, 'Antibiotics');
    return a.pct1 === LOW ? r(3, 'Hospitalization', REPEAT) : r(4, 'Lumbar puncture and antibiotics');
  }
  if (a.age === ONE_TO_3) {
    if (a.toxic === YES) {
      if (a.ud === YES) return r(4, 'Antibiotics and hospitalization');
      return a.pct2 === LOW ? r(3, 'Short hospitalization', REPEAT) : r(4, 'Antibiotics and hospitalization');
    }
    if (a.ud === YES) return r(4, 'Antibiotics, with or without hospitalization');
    return a.pct2 === LOW ? r(1, 'Discharge with parental surveillance') : r(3, 'Antibiotics and hospitalization');
  }
  if (a.toxic === YES) {
    if (a.ud === YES) return r(4, 'Antibiotics and hospitalization');
    return a.pct3 === LOW ? r(3, 'Hospitalization', REPEAT) : r(4, 'Antibiotics and hospitalization');
  }
  if (a.uti === NO && a.long === NO) return r(1, 'Discharge');
  return a.ud2 === YES ? r(4, 'Antibiotics') : r(1, 'Discharge');
}

// ---- Page ----
const answers = {};
const box = document.getElementById('questions');
const result = document.getElementById('result');

function visible() { return QUESTIONS.filter(q => !q.when || q.when(answers)); }

function render() {
  // Answers to questions no longer asked are dropped, so a changed answer can't leave a stale branch.
  let changed = true;
  while (changed) {
    changed = false;
    const shown = new Set(visible().map(q => q.id));
    for (const k of Object.keys(answers)) if (!shown.has(k)) { delete answers[k]; changed = true; }
  }
  const shown = visible();
  box.textContent = '';
  for (const q of shown) {
    const fs = document.createElement('fieldset');
    const lg = document.createElement('legend');
    lg.textContent = q.label;
    fs.appendChild(lg);
    const opts = document.createElement('div');
    opts.className = 'opts';
    q.options.forEach((label, i) => {
      const l = document.createElement('label');
      const input = document.createElement('input');
      input.type = 'radio'; input.name = q.id; input.value = i;
      input.checked = answers[q.id] === i;
      // A changed answer clears the answers after it, so the next questions start unanswered.
      input.addEventListener('change', () => {
        const at = QUESTIONS.indexOf(q);
        QUESTIONS.slice(at + 1).forEach(later => delete answers[later.id]);
        answers[q.id] = i; render(); focusNext(q.id);
      });
      const span = document.createElement('span');
      span.textContent = label;
      l.append(input, span);
      opts.appendChild(l);
    });
    fs.appendChild(opts);
    if (q.note) { const n = document.createElement('p'); n.className = 'note'; n.textContent = q.note; fs.appendChild(n); }
    box.appendChild(fs);
  }
  const done = shown.every(q => answers[q.id] !== undefined);
  if (!done) {
    result.className = 'result pending';
    result.innerHTML = '<h2>Result</h2><p style="margin:0">Answer the questions above to see the recommendation.</p>';
    return;
  }
  const out = compute(answers);
  result.className = `result ${CLASS[out.level]}`;
  result.textContent = '';
  const h = document.createElement('h2'); h.textContent = out.headline;
  const ul = document.createElement('ul');
  for (const line of out.lines) { const li = document.createElement('li'); li.textContent = line; ul.appendChild(li); }
  result.append(h, ul);
}

function focusNext(id) {
  const shown = visible();
  const next = shown[shown.findIndex(q => q.id === id) + 1];
  const el = next && box.querySelector(`input[name="${next.id}"]`);
  if (el) el.focus({ preventScroll: true });
}

document.getElementById('reset').addEventListener('click', () => { for (const k of Object.keys(answers)) delete answers[k]; render(); window.scrollTo(0, 0); });
document.getElementById('print').addEventListener('click', () => window.print());
render();
