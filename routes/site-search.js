// The Search tab: one search across POEMs, textbook chapters (full text), the History and
// Physical and Diagnostic Tests calculators, and the Risk Scores, with the same AND / OR /
// NOT rules as the POEM search (search.js). Readers with the POEMs only (auth.js) get POEMs only. ?q=…&type=all|poems|chapters|signs|tests|tools
// and, for POEMs, &years=…&age=…&supertype=…&sort=relevance|date&main=1 (main topic only). One search counts once toward a reader's limits.
const path = require('path');
const fs = require('fs');
const express = require('express');
const { requireAuth, requireEditor, isReader, poemsOnly, askAiOpen } = require('../auth');
const { quota } = require('../limits');
const { searchPoems, compileQuery, parseSort, meshGroup, runSearch } = require('../search');
const { enrichmentText, underDailyCap, getSummary, db: aiDb } = require('../ai-store');
const semantic = require('../ai-semantic');
const aiQuery = require('../ai-query');
const { diagnosesFor, isDiagnosis } = require('../differential-match');
const bestBets = require('../best-bets');
const { namesFor } = require('../calculator-i18n');
if (process.env.NODE_ENV !== 'test') {
  try { const n = bestBets.loadSeed(); if (n) console.log(`Best bets: loaded ${n} from best-bets-seed.json.`); } catch (err) { console.error(`Best bets: seed not loaded (${err.message}).`); }
}
const { htmlToText } = require('../poem-model');
const store = require('../chapter-store');
const { tools } = require('./tools');
const { majorMeshFor, meshVersion } = require('../mesh'); // the major topics (MeSH) of each item's study

const router = express.Router();
router.use(requireAuth);

const TYPES = ['poems', 'chapters', 'signs', 'tests', 'tools'];
const MAX_ITEMS = 300; // per kind of item, other than POEMs (which have their own limits)

const parseYears = v => ([1, 2, 3, 5, 10].includes(Number(v)) ? Number(v) : null);
const poemFilters = src => ({
  ageCodes: /^[123]$/.test(String(src.age || '')) ? [Number(src.age)] : null,
  supertypeGroup: ['dx', 'tx', 'sc', 'px', 'other'].includes(src.supertype) ? src.supertype : null
});

const oneLine = s => String(s || '').replace(/\s+/g, ' ').trim();

// ---------- Relevance (as for POEMs, search.js) ----------
// Each word or phrase searched for (with its MeSH synonyms) scores for appearing in the
// title (most), the item's MeSH major topics, its summary (a chapter's overall bottom line,
// a risk score's clinical question), and for each time it appears (up to a limit).
const RELEVANCE = { title: 10, meshMajor: 8, summary: 4, perMatch: 1, maxMatches: 20 };
// relevanceParts gives the score in parts (for reviewing the weights); relevance, the total.
function relevanceParts(q, { title = '', mesh = '', summary = '', text = '' }) {
  const parts = { title: 0, mesh: 0, summary: 0, matches: 0 };
  for (const t of q.scoreTerms) {
    const re = q.regexFor(t);
    if (re.test(title)) parts.title += RELEVANCE.title;
    if (mesh && re.test(mesh)) parts.mesh += RELEVANCE.meshMajor;
    if (summary && re.test(summary)) parts.summary += RELEVANCE.summary;
    if (text) parts.matches += RELEVANCE.perMatch * Math.min((text.match(new RegExp(re.source, 'giu')) || []).length, RELEVANCE.maxMatches);
  }
  return parts;
}
const relevance = (q, fields) => Object.values(relevanceParts(q, fields)).reduce((a, b) => a + b, 0);
// A title "matches" unless every place the search is found is part of a different condition:
// "Pulmonary hypertension" for hypertension, "Respiratory depression" for depression (the word
// before it makes a MeSH term of its own, in another group of synonyms). For one-word or
// one-term searches only. Also used for MeSH topics and reference citations.
function titleMatches(q, title, query) {
  if (!q.test(title)) return false;
  const text = String(query || '').trim();
  const group = meshGroup(text);
  if (!group || /\s(AND|OR|NOT)\s|"/.test(text)) return true;
  const whole = meshGroup(String(title).trim()); // a MeSH topic such as "Hypertension, Pulmonary"
  if (whole && whole !== group) return false;
  const terms = [...new Set([text, ...group])];
  let found = false;
  for (const t of terms) {
    const re = new RegExp(q.regexFor(t).source, 'giu');
    for (const m of String(title).matchAll(re)) {
      found = true;
      const before = (title.slice(0, m.index).match(/([\p{L}\p{N}-]+)\s+$/u) || [])[1];
      const longer = before ? meshGroup(`${before} ${m[0]}`) : null;
      if (!longer || longer === group) return true;
    }
  }
  return !found; // matched only through synonyms not in the title as such
}
const byScore = name => (a, b) => (b.score - a.score) || name(a).localeCompare(name(b));

// ---------- Chapters: the plain text of each chapter, kept until the chapter changes ----------
// (Converting all the chapters takes seconds, so it is done once, and again only for a
// chapter that has a newly saved version; the texts are about 13 MB in all.)
const chapterText = new Map(); // id -> { key, text, bottomLine, pmids, topics, topicsFor }
function chapterInfo(id) {
  const key = store.liveKey(id);
  const kept = chapterText.get(id);
  if (kept && kept.key === key) return kept;
  let chapter;
  try { chapter = store.liveChapter(id); } catch { return null; }
  if (!chapter) return null;
  const parts = [];
  const walk = v => {
    if (typeof v === 'string') parts.push(v);
    else if (Array.isArray(v)) v.forEach(walk);
    else if (v && typeof v === 'object') Object.values(v).forEach(walk);
  };
  walk([chapter.overallBottomLine, chapter.sections, chapter.figures]);
  const plain = html => oneLine(htmlToText(String(html).replace(/<\/(li|p|div|td|th|h\d|tr)>/gi, ' $&')).replace(/<[^>]*>/g, ' ')); // keep list items and cells apart
  const blParts = [];
  const walkBl = v => {
    if (typeof v === 'string') blParts.push(v);
    else if (Array.isArray(v)) v.forEach(walkBl);
    else if (v && typeof v === 'object') Object.values(v).forEach(walkBl);
  };
  walkBl(chapter.overallBottomLine);
  const pmids = [...new Set((chapter.references || []).map(r => (/^pubmed(\d+)$/.exec(r.id || '') || [])[1]).filter(Boolean))];
  const refs = (chapter.references || []).map(r => String(r.short || '')).filter(Boolean);
  const info = { key, text: plain(parts.join('\n')), bottomLine: plain(blParts.join('\n')), pmids, refs, topics: '', topicsFor: -1 };
  chapterText.set(id, info);
  return info;
}

// A chapter's MeSH topics: the major topics (MeSH) of its references that are shared by at
// least 2 of them, and by at least a tenth of them; the 12 most frequent.
const TOPICS = { minRefs: 2, minShare: 0.1, max: 12 };
function chapterTopics(info) {
  if (info.topicsFor === meshVersion()) return info.topics;
  const count = new Map();
  for (const pmid of info.pmids) {
    for (const h of majorMeshFor(pmid).split('; ')) if (h) count.set(h, (count.get(h) || 0) + 1);
  }
  const min = Math.max(TOPICS.minRefs, Math.ceil(info.pmids.length * TOPICS.minShare));
  info.topics = [...count].filter(([, n]) => n >= min).sort((a, b) => b[1] - a[1] || a[0].localeCompare(b[0]))
    .slice(0, TOPICS.max).map(([h]) => h).join('; ');
  info.topicsFor = meshVersion();
  return info.topics;
}

// Prepare the texts soon after the app starts, a few chapters at a time, so that the
// first search does not wait for all of them (and the app keeps answering meanwhile).
function warmChapterTexts() {
  const ids = store.chapterIndex().map(c => c.id);
  const step = () => {
    for (let n = 0; n < 10 && ids.length; n++) chapterInfo(ids.shift());
    if (ids.length) setImmediate(step);
  };
  setTimeout(step, 5000).unref();
}
if (process.env.NODE_ENV !== 'test') warmChapterTexts();

// The PubMed IDs of all the chapters' references (for their MeSH headings, mesh.js).
function chapterPmids() {
  const ids = new Set();
  for (const { id } of store.chapterIndex()) {
    const info = chapterInfo(id);
    if (info) info.pmids.forEach(p => ids.add(p));
  }
  return [...ids];
}

// Chapters are ranked by what the chapter is about, more than by how often it mentions the
// search (tuned on an editor's review of 40 searches, November 2026). Each is scored for:
const CHAPTER_WEIGHTS = {
  titleAll: 30,     // the title has the whole search (all its words, or a synonym)
  titleTerm: 10,    // each search word or phrase (or synonym) in the title
  topic: 20,        // one of the chapter's MeSH topics is the whole search
  topTopic: 10,     // ... and is one of its first three topics
  diagnosis: 50,    // the chapter is a diagnosis on the differential of the symptom searched for
  diagnosisMin: 3,  //   (if it mentions the search at least this often: words, up to 20 each)
  refShare: 100,    // times the share of its references whose citation has the whole search
  bottomLine: 5,    // the overall bottom line has the whole search
  mentions: 4,      // times ln(1 + mentions of the search as typed, as a phrase, or a synonym)
  perWord: 0.1      // each mention of each search word (up to 20 per word)
};
function chapterScore(q, query, diagnoses, title, info, topics) {
  const W = CHAPTER_WEIGHTS, typed = String(query || '').trim();
  const multi = /\s/.test(typed);
  const typedWords = new Set(typed.toLowerCase().split(/\s+/));
  const parts = { title: 0, topics: 0, diagnosis: 0, references: 0, bottomLine: 0, mentions: 0 };
  const titleOk = titleMatches(q, title, typed);
  if (titleOk) parts.title += W.titleAll;
  let words = 0, phrase = 0;
  for (const t of q.scoreTerms) {
    const re = q.regexFor(t);
    if ((titleOk || multi) && re.test(title)) parts.title += W.titleTerm; // ("Sepsis (child)" for fever in children)
    const n = (info.text.match(new RegExp(re.source, 'giu')) || []).length;
    words += Math.min(n, 20);
    if (!multi || !typedWords.has(t.toLowerCase())) phrase += n; // the phrase and synonyms, not single words of it
  }
  const list = topics ? topics.split('; ') : [];
  const topicOk = h => titleMatches(q, h, typed);
  if (list.some(topicOk)) parts.topics += W.topic;
  if (list.slice(0, 3).some(topicOk)) parts.topics += W.topTopic;
  if (words >= W.diagnosisMin && isDiagnosis(title, topics, diagnoses)) parts.diagnosis = W.diagnosis;
  if (info.refs.length) parts.references = Math.round(W.refShare * info.refs.filter(r => titleMatches(q, r, typed)).length / info.refs.length);
  if (q.test(info.bottomLine)) parts.bottomLine = W.bottomLine;
  parts.mentions = Math.round(W.mentions * Math.log1p(phrase) + W.perWord * words);
  return parts;
}

function searchChapters(q, query = '') {
  const diagnoses = diagnosesFor(query);
  const out = [];
  for (const { id, title } of store.chapterIndex()) {
    const info = chapterInfo(id);
    if (!info) continue;
    const mesh = chapterTopics(info);
    // The AI enrichment (ai-enrich.js) helps find a chapter but does not change how it ranks.
    if (!q.test(`${title}\n${mesh}\n${info.text}`) && !q.test(enrichmentText('chapter', id))) continue;
    const parts = chapterScore(q, query, diagnoses, title, info, mesh);
    out.push({ id, title, score: Object.values(parts).reduce((a, b) => a + b, 0), parts });
  }
  return out.sort(byScore(c => c.title));
}

// ---------- Calculators ----------
const calculatorData = require('../calculator-data');
let calc = calculatorData.get();
calculatorData.onChange(d => { calc = d; });
const panelOf = key => calc.panels.find(p => p.key === key) || { tests: [] };

// Results by symptom / disease pair (a topic such as chest pain has hundreds of findings):
// each pair that has a matching entry, with all of its entries, matching ones flagged.
// Pairs are ranked by the presentation and disease (as the title), the major topics of the
// matching entries' studies, and how many entries match.
// A presentation that starts with the search ("Dementia", "Pneumonia suspected") adds 20.
const STARTS_WITH = 20;
function startsWith(q, text, query) {
  const typed = String(query || '').trim();
  if (!typed) return false;
  const terms = [typed, ...(meshGroup(typed) || [])];
  return terms.some(t => new RegExp('^\\s*' + q.regexFor(t).source, 'iu').test(text));
}
function searchCalculator(key, q, query = '') {
  const pairs = new Map();
  for (const t of panelOf(key).tests) {
    const k = JSON.stringify([t.specialty, t.symptom, t.disease]);
    if (!pairs.has(k)) pairs.set(k, { specialty: t.specialty, symptom: t.symptom, disease: t.disease, items: [], hits: 0, mesh: new Set() });
    const pair = pairs.get(k);
    const mesh = majorMeshFor(t.pmid);
    const match = q.test(`${t.name}\n${t.disambig || ''}\n${t.symptom}\n${t.disease}\n${t.specialty}\n${mesh}`);
    if (match) { pair.hits++; if (mesh) pair.mesh.add(mesh); }
    pair.items.push({ id: t.id, name: t.name, match });
  }
  return [...pairs.values()]
    .filter(p => p.hits)
    .map(p => {
      const items = p.items.sort((a, b) => (b.match - a.match) || a.name.localeCompare(b.name));
      const titleOk = titleMatches(q, p.symptom, query) || titleMatches(q, p.disease, query);
      const score = relevance(q, { title: titleOk ? `${p.symptom}\n${p.disease}` : '', mesh: [...p.mesh].join('; ') }) + Math.min(p.hits, RELEVANCE.maxMatches)
        + (startsWith(q, p.symptom, query) ? STARTS_WITH : 0);
      return { specialty: p.specialty, symptom: p.symptom, disease: p.disease, items, score };
    })
    .sort((a, b) => (b.score - a.score) || a.symptom.localeCompare(b.symptom) || a.disease.localeCompare(b.disease) || a.specialty.localeCompare(b.specialty));
}

// ---------- Risk scores: name, subtitle, clinical question, categories and the study's MeSH major topics ----------
function searchTools(q, query = '') {
  const out = [];
  for (const t of tools.values()) {
    const mesh = majorMeshFor(t.evidence && t.evidence.pmid);
    const text = `${t.title}\n${t.subtitle || ''}\n${t.question || ''}\n${(t.categories || []).join('\n')}`;
    if (!q.test(`${text}\n${mesh}`) && !q.test(enrichmentText('tool', t.id))) continue;
    out.push({ id: t.id, title: t.title, subtitle: t.subtitle || '',
      score: relevance(q, { title: titleMatches(q, t.title, query) ? `${t.title}\n${t.subtitle || ''}` : '', mesh, summary: t.question || '', text }) });
  }
  return out.sort(byScore(t => t.title));
}

const capped = list => ({ total: list.length, items: list.slice(0, MAX_ITEMS).map(({ score, parts, ...rest }) => rest), truncated: list.length > MAX_ITEMS });

// One run of the search over every kind of item asked for (the keyword search, with the
// editors' best bets). meaning: POEM id -> closeness in meaning (ai-semantic.js), or null;
// extra: ids of POEMs close enough in meaning to be added to the POEMs found.
function searchAll(req, type, typed, q, meaning, extra = null) {
  const want = k => type === 'all' || type === k;
  const out = { type, terms: q.terms, whole: true };
  if (want('poems')) {
    const poems = searchPoems({ q: typed, whole: true, years: parseYears(req.query.years), sort: parseSort(req.query.sort), mainOnly: req.query.main === '1', phone: req.query.phone === '1', meaning, extra, extraMax: RELATED.poems, ...poemFilters(req.query) }, { reader: isReader(req) });
    if (poems.error) return { error: poems.error };
    out.poems = poems;
  }
  // Best bets (best-bets.js): the editors' choices for this search are always near the top.
  const bets = bestBets.betsFor(typed);
  const pairKey = p => JSON.stringify([p.specialty, p.symptom, p.disease]);
  if (want('chapters')) out.chapters = capped(bestBets.promote(searchChapters(q, typed), 'chapters', bets, c => c.id));
  if (want('signs')) out.signs = capped(bestBets.promote(searchCalculator('signsSymptoms', q, typed), 'signs', bets, pairKey));
  if (want('tests')) out.tests = capped(bestBets.promote(searchCalculator('diagnosticTests', q, typed), 'tests', bets, pairKey));
  if (want('tools')) out.tools = capped(bestBets.promote(searchTools(q, typed), 'tools', bets, t => t.id));
  return out;
}
// How many items the words found (POEMs added by meaning not counted).
const found = out => ['poems', 'chapters', 'signs', 'tests', 'tools'].reduce((n, k) => n + ((out[k] && (k === 'poems' ? out[k].keywordTotal ?? out[k].total : out[k].total)) || 0), 0);

// How close in meaning an item must be to be listed as "related" when the keywords missed it:
// at least AI_RELATED_MIN (default 0.5), and within 0.12 of the closest item of its kind.
const RELATED = { min: () => Number(process.env.AI_RELATED_MIN) || 0.5, band: 0.12, poems: 10, others: 3 };
const relatedOf = list => {
  if (!list.length) return [];
  const floor = Math.max(RELATED.min(), list[0].score - RELATED.band);
  return list.filter(x => x.score >= floor);
};

// The search. Besides the keywords (unless the search uses AND/OR/NOT, quotes, brackets or *,
// or &exact=1 asks for the words exactly):
// - search by meaning (ai-semantic.js, when Voyage is set up): POEMs found by the keywords that
//   are close in meaning rank higher, and close POEMs the keywords missed are added to the
//   results (in their categories); close chapters and risk scores are listed as related;
// - when the search finds fewer than 3 items, Claude rewrites it as a keyword search
//   (ai-query.js) and that is shown instead if it finds more ("rewritten": { from, to }).
router.get('/', quota('search'), async (req, res, next) => {
  try {
    // Readers with the POEMs only search the POEMs, whatever was asked for.
    const type = poemsOnly(req) ? 'poems' : TYPES.includes(req.query.type) ? req.query.type : 'all';
    const typed = String(req.query.q || '');
    const q = compileQuery(typed, true);
    if (q.error) return res.status(400).json({ error: q.error });
    const ai = req.query.exact !== '1' && aiQuery.isPlainSearch(typed);

    const qv = ai ? await semantic.queryVector(typed) : null;
    const near = kind => (qv ? semantic.nearest(kind, qv, kind === 'poem' ? 200 : 20) : []);
    const poemNear = type === 'all' || type === 'poems' ? near('poem') : [];
    const meaning = poemNear.length ? new Map(poemNear.map(x => [x.id, x.score])) : null;
    const extra = relatedOf(poemNear).map(x => x.id); // the closest RELATED.poems that pass the filters are added

    let out = searchAll(req, type, typed, q, meaning, extra);
    if (out.error) return res.status(400).json({ error: out.error });
    if (ai && found(out) < 3) {
      for (const better of await aiQuery.rewrite(typed, compileQuery)) {
        const again = searchAll(req, type, better, compileQuery(better, true), meaning, extra);
        if (!again.error && found(again) > found(out)) { out = { ...again, rewritten: { from: typed, to: better } }; break; }
      }
    }

    if (qv) {
      const titles = { chapter: new Map(store.chapterIndex().map(c => [String(c.id), c.title])) };
      for (const [key, kind] of [['chapters', 'chapter'], ['tools', 'tool']]) {
        if (!out[key]) continue;
        const shown = new Set(out[key].items.map(i => String(i.id)));
        out[key].related = relatedOf(near(kind)).filter(x => !shown.has(x.id)).slice(0, RELATED.others).map(x => {
          if (kind === 'chapter') return titles.chapter.has(x.id) ? { id: x.id, title: titles.chapter.get(x.id) } : null;
          const t = tools.get(x.id);
          return t ? { id: t.id, title: t.title, subtitle: t.subtitle || '' } : null;
        }).filter(Boolean);
      }
    }

    // Chapters with no overall bottom line get no "BL" toggle on the page.
    if (out.chapters) for (const c of [...out.chapters.items, ...(out.chapters.related || [])]) {
      const info = chapterInfo(c.id);
      c.hasBottomLine = !!(info && info.bottomLine);
    }

    // The calculators' names in the reader's language (?lang=it; calculator-i18n.js).
    const names = namesFor(req, [out.signs, out.tests].filter(Boolean).flatMap(l => l.items.flatMap(p => [p.symptom, p.disease, ...(p.items || []).map(i => i.name)])));
    if (names) out.names = names;
    res.json(out);
  } catch (err) {
    next(err);
  }
});

// A chapter's overall bottom line as plain bullets (the "BL" toggle after a chapter's title in
// the search results): citation numbers dropped, SORT ratings kept as text. Not for readers
// with the POEMs only (they get no chapters).
function chapterBullets(id) {
  let chapter;
  try { chapter = store.liveChapter(id); } catch { return null; }
  if (!chapter) return null;
  const html = [];
  const walk = v => {
    if (typeof v === 'string') html.push(v);
    else if (Array.isArray(v)) v.forEach(walk);
    else if (v && typeof v === 'object') Object.values(v).forEach(walk);
  };
  walk(chapter.overallBottomLine);
  const all = html.join('\n').replace(/<a\b[^>]*class="cite"[^>]*>.*?<\/a>/gis, '');
  const items = [...all.matchAll(/<li\b[^>]*>([\s\S]*?)<\/li>/gi)].map(m => m[1]);
  const pieces = items.length ? items : all.split(/<\/p>|<br\s*\/?>/i);
  const entities = t => t.replace(/&#x([0-9a-f]+);/gi, (_, h) => String.fromCodePoint(parseInt(h, 16)))
    .replace(/&#(\d+);/g, (_, d) => String.fromCodePoint(Number(d)));
  return pieces.map(h => oneLine(entities(htmlToText(h).replace(/<[^>]*>/g, ' ')))).filter(Boolean);
}
router.get('/chapter-bottom-line/:id', (req, res) => {
  if (poemsOnly(req)) return res.status(403).json({ error: 'Not available.' });
  const bullets = chapterBullets(String(req.params.id));
  if (!bullets) return res.status(404).json({ error: 'Chapter not found.' });
  res.json({ bullets });
});

// A POEM's short summary written by Claude (ai-enrich.js, job 'summary'), shown under its title
// in the search results when its down arrow is clicked. Readers: Published POEMs only.
router.get('/summary/:id', (req, res) => {
  const id = String(req.params.id);
  if (isReader(req) && !aiDb.prepare("SELECT 1 FROM poems WHERE id = ? AND status = 'Published'").get(id)) return res.status(404).json({ error: 'Not found.' });
  res.json({ summary: getSummary(id) });
});

// "Ask AI" (ai-query.js): an answer written by Claude from the best-matching POEMs, chapters
// and risk scores. For the administrator and the editors in auth.js ASK_AI_USERS; about 5 cents
// a question, and ASK_AI_DAILY_MAX (default 300) caps questions per day for everyone together.
router.post('/ask', async (req, res) => {
  if (!askAiOpen(req.session)) return res.status(403).json({ error: 'Not available.' });
  if (!underDailyCap('ask', Number(process.env.ASK_AI_DAILY_MAX) || 300)) return res.status(429).json({ error: 'Ask AI has reached its limit for today. Please try again tomorrow.' });
  try {
    res.json(await aiQuery.ask((req.body || {}).q, { runSearch, compileQuery, searchChapters, searchTools }));
  } catch (err) {
    console.error('Ask AI failed:', err.message);
    res.status(502).json({ error: err.message });
  }
});

// Editors choose or remove a best bet for the search being shown (the star beside a result).
// { q, kind: chapters|tools|tests|signs, key, title, on }
router.post('/best-bets', requireEditor, (req, res) => {
  const { q, kind, key, title, on } = req.body || {};
  try {
    bestBets.setBet({ query: q, kind, key, title, on: !!on, by: req.session.username || null });
  } catch (err) {
    return res.status(400).json({ error: err.message });
  }
  res.json({ ok: true, on: !!on });
});

module.exports = router;
// Also used by the Evidence Summary (evidence-summary.js) to count matching calculators and risk scores.
module.exports.searchCalculator = searchCalculator;
module.exports.searchTools = searchTools;
module.exports.searchChapters = searchChapters;
module.exports.chapterPmids = chapterPmids;
// For reviewing the relevance weights (scripts): a chapter's text and topics, and the score parts.
module.exports.review = { chapterInfo, chapterTopics, relevanceParts, RELEVANCE, CHAPTER_WEIGHTS };
module.exports.chapterTopics = id => { const i = chapterInfo(id); return i ? chapterTopics(i) : ''; };
