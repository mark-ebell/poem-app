// The prompt that writes draft POEMs on the Upload tab (routes/generate.js).
// The built-in default is below. An administrator can save a new version on the Upload tab
// (routes/admin.js); the newest saved version is used, and every save is kept with who saved
// it and when. A version with no text means "back to the built-in default".
const db = require('./db');

const NAME = 'poem_draft';

const DEFAULT_PROMPT = `I am a physician who summarizes research studies for other primary care physicians. Our summaries are called POEMs (Patient Oriented Evidence that Matters) and we have written over 8000 in the past 25 years. Help write the first draft of a new POEM about the attached study. The POEM must have exactly the following structure and length, using these exact field labels, one per line, in this order:

Title: No more than 18 words summarizing the main message of the study. Include the primary outcome's NNT (number needed to treat) if relevant. For example, here is a made up title: "Baloxavir reduces hospitalization or unexpected ED visit more than placebo (NNT = 220)"

Reference: The citation for the study in AMA format.

Clinical question: One sentence that presents the clinical question the study is trying to answer.

Allocation: If it is a randomized trial, was allocation either "Concealed", "Unconcealed", or "Uncertain". Acceptable methods of concealment include Web response systems and central randomization and allocation services.

Funding: Which of the following funding sources best describes this study: "Industry", "Government", "Foundation", "Industry + Foundation", "Industry + Government", "Self-funded or unfunded", "Government + Foundation", or "Government + Foundation + Industry".

Study design: Which of the following study designs best describes this study: "Meta-analysis (randomized controlled trials)", "Meta-analysis (cohort or case-control)", "Meta-analysis (diagnostic)", "Meta-analysis (individual patient data)", "Meta-analysis (other)", "Network meta-analysis", "Randomized controlled trial (double-blinded)", "Randomized controlled trial (outcome assessor-blinded)", "Randomized controlled trial (nonblinded)", "Non-randomized controlled trial", "Cross-over trial (randomized)", "Cross-over trial (non-randomized)", "Decision rule (validation)", "Decision rule (development only)", "Diagnostic test evaluation", "Cost-effectiveness analysis", "Decision-analysis", "Descriptive", "Cost analysis", "Ecologic", "Case series", "Time series", "Qualitative", "Practice guideline", "Cohort (prospective)", "Cohort (retrospective)", "Case-Control", "Cross-sectional", or "Other".

Population and setting: Which of the following best describes where the study was performed: "Inpatient (ICU only)", "Inpatient (any location)", "Inpatient (ward only)", "Inpatient (any location) with outpatient follow-up", "Emergency department", "Outpatient (any)", "Outpatient (primary care)", "Outpatient (specialty)", "Nursing home/extended care facility", "Rehab unit", "Various (meta-analysis)", "Various (guideline)", "Uncertain", or "Population-based".

Age group: What was the age group of participants? Classify as "Adults", "Children", or "Both adults and children". Persons 16 years and older can count as adults.

Synopsis: Summarize the study, its design, and the primary results in one or two paragraphs that are about 150 to 300 words in length. The focus should be on patient-oriented outcomes such as mortality, morbidity, symptoms, pain, or function, in other words, outcomes that a patient experiences directly. We are not interested in disease-oriented or surrogate outcomes like blood pressure, blood sugar, flow rates, and the like. When the primary outcome is a composite, tell us which of the individual components were significantly improved. Where appropriate present results as absolute risk increase or reduction and number needed to treat or number needed to harm. The format for summarizing a comparison should be of the form of a parenthetical placed toward the end of the relevant sentence, for example: "(12% vs 7%, p < 0.001, NNT = 20)". Make sure to identify any key flaws, biases, or limitations in the study. If industry funded, note if use of a placebo was appropriate or if the comparator was appropriate. If a result is reported as a change in a numerical symptom or disease score or scale, provide the range of the scale and the MCID (minimal clinically important difference).

Bottom-Line: In 1 to 4 sentences summarize the main take-home message of the study. Include the key NNT if one was reported in the Synopsis.

PubMed ID: Provide the 8-digit PubMed ID (PMID) for the article.

Do not show any bracketed internal background source-tracking tags. Output plain text only, with each field label followed by a colon and its content, nothing else before or after.`;

// The labels the Upload page reads the draft by (public/app.js draftLabelRe), and the ones
// generate.js needs. A prompt without all of them would leave parts of the draft empty.
const REQUIRED_LABELS = ['Title', 'Reference', 'Clinical question', 'Allocation', 'Funding', 'Study design',
  'Population and setting', 'Age group', 'Synopsis', 'Bottom-Line', 'PubMed ID'];

const MAX_LENGTH = 30000;

const latest = db.prepare('SELECT * FROM prompt_versions WHERE name = ? ORDER BY id DESC LIMIT 1');

// { text, custom, savedBy, savedAt }: custom is false while the built-in default is in use.
function current() {
  const row = latest.get(NAME);
  if (!row || row.text === null) return { text: DEFAULT_PROMPT, custom: false, savedBy: row ? row.saved_by : null, savedAt: row ? row.saved_at : null };
  return { text: row.text, custom: true, savedBy: row.saved_by, savedAt: row.saved_at };
}

// The labels missing from a prompt (each must start a line, followed by a colon).
function missingLabels(text) {
  return REQUIRED_LABELS.filter(label => {
    const re = new RegExp(`^\\s*${label.replace('-', '[- ]')}\\s*:`, 'im');
    return !re.test(text);
  });
}

// Saves a new version (text) or goes back to the default (text null). Throws if the text is unusable.
function save(text, username) {
  if (text !== null) {
    text = String(text).replace(/\r\n/g, '\n').trim();
    if (!text) throw new Error('The prompt is empty.');
    if (text.length > MAX_LENGTH) throw new Error(`The prompt is too long (more than ${MAX_LENGTH} characters).`);
    const missing = missingLabels(text);
    if (missing.length) throw new Error(`The prompt must keep these field labels, each at the start of a line and followed by a colon: ${missing.join(', ')}.`);
    if (text === DEFAULT_PROMPT) text = null;
  }
  db.prepare('INSERT INTO prompt_versions (name, text, saved_by, saved_at) VALUES (?, ?, ?, ?)')
    .run(NAME, text, username, new Date().toISOString());
  return current();
}

// The most recent saves, newest first.
function history(limit = 20) {
  return db.prepare('SELECT id, text, saved_by, saved_at FROM prompt_versions WHERE name = ? ORDER BY id DESC LIMIT ?')
    .all(NAME, limit)
    .map(r => ({ id: r.id, text: r.text === null ? DEFAULT_PROMPT : r.text, isDefault: r.text === null, savedBy: r.saved_by, savedAt: r.saved_at }));
}

// ---------- Writing in the POET's own style ----------
// When the switch is on (the default), each draft comes with a few POEMs the signed-in
// POET wrote, so Claude follows their style. Only Published POEMs from before October 2026
// (Mark, 2026-12-02), from the three years before that, preferring the same kind of study.
const STYLE_SETTING = 'poem_style_examples';
const STYLE_BEFORE = '2026-10';   // publication_date earlier than this month
const STYLE_FROM = '2023-10';     // and no earlier than this one
const STYLE_COUNT = 4;

function styleOn() {
  const row = db.prepare('SELECT value FROM app_settings WHERE key = ?').get(STYLE_SETTING);
  return !row || row.value !== 'off';
}
function setStyle(on, username) {
  db.prepare(`INSERT INTO app_settings (key, value, updated_by, updated_at) VALUES (?, ?, ?, ?)
    ON CONFLICT(key) DO UPDATE SET value = excluded.value, updated_by = excluded.updated_by, updated_at = excluded.updated_at`)
    .run(STYLE_SETTING, on ? 'on' : 'off', username, new Date().toISOString());
}

// The kind of study, guessed from the article's text, and the study designs that go with it.
const KINDS = [
  { kind: 'diagnostic', test: t => /\bsensitivity\b/.test(t) && /\bspecificity\b/.test(t) && !/meta-analy/.test(t.slice(0, 3000)),
    designs: d => /diagnos|decision rule/i.test(d) },
  { kind: 'meta-analysis', test: t => /meta-analy|systematic review/.test(t.slice(0, 3000)),
    designs: d => /meta-analy|systematic review/i.test(d) },
  { kind: 'guideline', test: t => /\bguideline/.test(t.slice(0, 1500)), designs: d => /guideline/i.test(d) },
  { kind: 'randomized trial', test: t => /randomi[sz]ed|randomly assigned/.test(t.slice(0, 4000)),
    designs: d => /randomized controlled|cross-over|non-randomized controlled/i.test(d) },
  { kind: 'observational', test: () => true, designs: d => /cohort|case-control|cross-sectional|descriptive|ecologic|case series|time series/i.test(d) }
];

const plain = html => String(html || '')
  .replace(/<\/(p|div|li|tr|h\d)>|<br\s*\/?>/gi, '\n').replace(/<[^>]+>/g, '')
  .replace(/&nbsp;/g, ' ').replace(/&amp;/g, '&').replace(/&lt;/g, '<').replace(/&gt;/g, '>').replace(/&quot;/g, '"').replace(/&#39;/g, "'")
  .replace(/[ \t]+/g, ' ').replace(/\n\s*\n+/g, '\n\n').trim();

// Up to STYLE_COUNT of the POET's POEMs, newest first: the same kind of study first, then any.
function styleExamples(poet, articleText) {
  if (!poet) return { kind: null, poems: [] };
  const lower = String(articleText || '').toLowerCase();
  const k = KINDS.find(x => x.test(lower));
  const rows = db.prepare(`SELECT poem_id, title, clinical_question, study_design, synopsis, bottom_line, publication_date
    FROM poems WHERE poet = ? AND status = 'Published' AND publication_date < ? AND publication_date >= ?
      AND length(synopsis) > 200 AND length(bottom_line) > 20
    ORDER BY publication_date DESC, poem_id DESC LIMIT 200`).all(poet, STYLE_BEFORE, STYLE_FROM);
  const same = rows.filter(r => k.designs(r.study_design || ''));
  const picked = [...same, ...rows.filter(r => !same.includes(r))].slice(0, STYLE_COUNT);
  return { kind: k.kind, poems: picked };
}

// The system prompt for a draft by this POET: the prompt in use, plus their examples when on.
function promptFor(poet, articleText) {
  const base = current().text;
  if (!styleOn()) return { system: base, examples: [] };
  const { poems } = styleExamples(poet, articleText);
  if (!poems.length) return { system: base, examples: [] };
  const blocks = poems.map((p, i) => `<example number="${i + 1}">
Title: ${plain(p.title)}
Clinical question: ${plain(p.clinical_question)}
Study design: ${plain(p.study_design)}
Synopsis: ${plain(p.synopsis)}
Bottom-Line: ${plain(p.bottom_line)}
</example>`).join('\n\n');
  const system = `${base}

Below are ${poems.length} POEMs written by the same author who will edit this draft. Write the new POEM in this author's style: their tone, word choice, sentence length, how they set out results and numbers, how they describe a study's flaws, and how they phrase the Bottom-Line. The examples are about other studies: take nothing from them but the style, never their facts or numbers. Where an example differs from the instructions above (for example, the length or the fields), follow the instructions above.

${blocks}`;
  return { system, examples: poems.map(p => ({ poemId: p.poem_id, title: plain(p.title) })) };
}

module.exports = { DEFAULT_PROMPT, REQUIRED_LABELS, current, save, history, missingLabels,
  styleOn, setStyle, styleExamples, promptFor, STYLE_BEFORE, STYLE_COUNT };
