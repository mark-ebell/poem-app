// Two uses of Claude while searching:
//
// rewrite(q)  When a search finds little (it is often a typed question: "does vitamin D prevent
//             falls in older adults", whose every word must appear), Claude Haiku 5.5 turns it
//             into a keyword search ("vitamin D" falls), plus a broader one for when that finds
//             nothing; the first that finds more is run instead and shown as such. About $0.0001 a time; each search is rewritten once (ai_cache), and
//             AI_REWRITE_DAILY_MAX (default 3,000) caps new rewrites per day. AI_REWRITE=off
//             (or AI_SEARCH=off) turns it off.
//
// ask(q)      "Ask AI", for the administrator only: finds the POEMs, chapters and risk scores
//             that best match a question (by meaning and by keywords) and has Claude Opus 5.5
//             write a short answer from them, citing each. About 3-6 cents a question.
const Anthropic = require('@anthropic-ai/sdk');
const store = require('./ai-store');
const semantic = require('./ai-semantic');
const { plain, cut } = require('./ai-items');

const REWRITE_MODEL = 'claude-haiku-5-5';
const ANSWER_MODEL = 'claude-opus-5-5';

const rewriteOn = () => !!process.env.ANTHROPIC_API_KEY && process.env.AI_SEARCH !== 'off' && process.env.AI_REWRITE !== 'off';

// A search written with the site's own search words only (no AND/OR/NOT, quotes, brackets or
// wildcards), so it is worth helping: an expert's precise search is left alone.
const isPlainSearch = q => !/["()*]|\b(AND|OR|NOT)\b/.test(String(q || ''));

const REWRITE_SYSTEM = `You turn what a clinician typed into a search of InfoRetriever (synopses of research studies called POEMs, chapters and risk scores) into a better keyword search.

The search engine's rules:
- Words separated by spaces must ALL appear (AND), so use only the 2 to 4 key concepts. Leave out question words and filler ("does", "what is", "in patients with", "best", "evidence").
- Put a phrase of several words in double quotes: "atrial fibrillation".
- Join alternative words for one concept with OR inside brackets: (statin OR atorvastatin).
- Plurals and standard medical synonyms (MeSH) are matched automatically, so do not list those.
- Prefer standard medical terms to lay words, and keep drug, test and condition names.

Return the search in the query field, and in the broader field a looser version keeping only the 1 or 2 most essential concepts, for when the first finds nothing. If what was typed is already a good keyword search, return it unchanged in query.`;

const REWRITE_SCHEMA = { type: 'object', properties: { query: { type: 'string' }, broader: { type: 'string' } }, required: ['query', 'broader'], additionalProperties: false };

// The rewritten searches to try, best first ([] if off, over the cap, failed, or nothing
// better): Claude's search, then a broader one with only the essential concepts.
async function rewrite(q, compileQuery) {
  if (!rewriteOn() || !isPlainSearch(q)) return [];
  const typed = String(q).trim();
  if (typed.split(/\s+/).length < 2) return [];
  const key = `rw2:${REWRITE_MODEL}:${semantic.normQuery(typed)}`;
  const kept = store.cacheGet(key);
  if (kept !== null) { try { return JSON.parse(String(kept)); } catch { return []; } }
  if (!store.underDailyCap('rewrite', Number(process.env.AI_REWRITE_DAILY_MAX) || 3000)) return [];
  const out = [];
  try {
    const resp = await new Anthropic().messages.create({
      model: REWRITE_MODEL,
      max_tokens: 300,
      thinking: { type: 'disabled' },
      system: REWRITE_SYSTEM,
      messages: [{ role: 'user', content: typed }],
      output_config: { format: { type: 'json_schema', schema: REWRITE_SCHEMA } }
    }, { timeout: 8000, maxRetries: 1 });
    if (resp.stop_reason !== 'refusal') {
      const parsed = JSON.parse(resp.content.filter(c => c.type === 'text').map(c => c.text).join(''));
      for (const v of [parsed.query, parsed.broader]) {
        const query = String(v || '').replace(/\s+/g, ' ').trim();
        if (query && query.toLowerCase() !== typed.toLowerCase() && !out.includes(query) && !compileQuery(query).error) out.push(query);
      }
    }
  } catch (err) {
    console.error('Search rewrite skipped:', err.message);
    return []; // not cached: try again next time
  }
  store.cacheSet(key, JSON.stringify(out));
  return out;
}

// ---------- Ask AI (administrator only) ----------
const ANSWER_SYSTEM = `You answer clinicians' questions using only the InfoRetriever sources provided: POEMs (synopses of research studies, with their bottom lines), chapters and risk scores.

Write a short answer for a busy primary care clinician:
- Start with a bottom line of one or two sentences.
- Then up to 5 brief bullet points ("- ") with the key evidence: kind of study, who was studied, and the main results with numbers where the sources give them.
- Cite the sources in square brackets by number after each statement, like [2] or [1, 3].
- If the sources do not answer the question, say so plainly and say what they do cover. Do not fill gaps from outside knowledge.
- Under 250 words, plain text: no headings and no Markdown (no **, # or other formatting marks).`;

async function ask(question, { runSearch, compileQuery, searchChapters, searchTools }) {
  if (!process.env.ANTHROPIC_API_KEY) throw new Error('The server has no Anthropic API key (ANTHROPIC_API_KEY).');
  const q = String(question || '').trim().slice(0, 500);
  if (q.length < 3) throw new Error('Type a question.');
  const db = store.db;

  // Candidates by meaning and by keywords (the rewritten search if the typed one finds little).
  const qv = await semantic.queryVector(q);
  const byMeaning = kind => (qv ? semantic.nearest(kind, qv, 12).filter(x => x.score > 0.3).map(x => x.id) : []);
  let keywordQuery = q;
  let kw = runSearch({ q: keywordQuery, whole: true, publishedOnly: true });
  if (kw.error || kw.hits.length < 3) {
    for (const better of await rewrite(q, compileQuery)) {
      const r = runSearch({ q: better, whole: true, publishedOnly: true });
      if (!r.error && r.hits.length > (kw.error ? 0 : kw.hits.length)) { keywordQuery = better; kw = r; }
      if (kw.hits && kw.hits.length >= 3) break;
    }
  }
  const byKeyword = kw.error ? [] : kw.hits.slice(0, 12).map(h => String(h.row.id));
  const merge = (a, b, n) => { const out = []; for (let i = 0; out.length < n && (i < a.length || i < b.length); i++) { for (const x of [a[i], b[i]]) if (x && !out.includes(x) && out.length < n) out.push(x); } return out; };

  const sources = [];
  const getPoem = db.prepare(`SELECT id, title, publication_date, clinical_question, bottom_line, synopsis FROM poems WHERE id = ? AND status = 'Published'`);
  for (const id of merge(byMeaning('poem'), byKeyword, 8)) {
    const p = getPoem.get(id);
    if (!p) continue;
    sources.push({ kind: 'poem', id: p.id, title: p.title, date: p.publication_date,
      text: `POEM: ${p.title} (${p.publication_date || 'date unknown'})\nClinical question: ${p.clinical_question || ''}\nBottom line: ${plain(p.bottom_line)}\nSynopsis: ${cut(plain(p.synopsis), 1800)}` });
  }
  const cq = compileQuery(keywordQuery);
  const chapterKw = cq.error ? [] : searchChapters(cq, keywordQuery).slice(0, 4).map(c => String(c.id));
  const search = require('./routes/site-search');
  const store2 = require('./chapter-store');
  const titles = new Map(store2.chapterIndex().map(c => [String(c.id), c.title]));
  for (const id of merge(byMeaning('chapter'), chapterKw, 2)) {
    const info = search.review.chapterInfo(id);
    if (!info || !titles.has(id)) continue;
    sources.push({ kind: 'chapter', id, title: titles.get(id),
      text: `Chapter: ${titles.get(id)}\nOverall bottom line: ${cut(info.bottomLine || '', 1500)}` });
  }
  const { tools } = require('./routes/tools');
  const toolKw = cq.error ? [] : searchTools(cq, keywordQuery).slice(0, 4).map(t => String(t.id));
  for (const id of merge(byMeaning('tool'), toolKw, 2)) {
    const t = tools.get(id) || [...tools.values()].find(x => String(x.id) === id);
    if (!t) continue;
    sources.push({ kind: 'tool', id: t.id, title: t.title, text: `Risk score: ${t.title}${t.subtitle ? ` (${t.subtitle})` : ''}\nClinical question: ${t.question || ''}` });
  }
  if (!sources.length) return { answer: 'No POEMs, chapters or risk scores in InfoRetriever match this question.', sources: [] };

  const block = sources.map((s, i) => `<source number="${i + 1}">\n${s.text}\n</source>`).join('\n\n');
  const client = new Anthropic();
  const resp = await client.beta.messages.create({
    model: ANSWER_MODEL,
    max_tokens: 4000,
    betas: ['server-side-fallback-2026-07-01'],
    fallbacks: 'default', // if Opus declines (a safety false alarm), another model answers
    output_config: { effort: 'medium' },
    system: ANSWER_SYSTEM,
    messages: [{ role: 'user', content: `${block}\n\nQuestion: ${q}` }]
  }, { timeout: 90000 });
  if (resp.stop_reason === 'refusal') throw new Error('Claude declined to answer this question.');
  const answer = resp.content.filter(c => c.type === 'text').map(c => c.text).join('').trim();
  const u = resp.usage || {};
  console.log(`Ask AI: ${u.input_tokens || 0} in, ${u.output_tokens || 0} out (${resp.model}).`);
  return {
    answer,
    keywordQuery: keywordQuery !== q ? keywordQuery : null,
    sources: sources.map((s, i) => ({ n: i + 1, kind: s.kind, id: s.id, title: s.title, date: s.date || null }))
  };
}

module.exports = { rewrite, ask, isPlainSearch, rewriteOn, REWRITE_MODEL, ANSWER_MODEL };
