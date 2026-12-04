// The items the AI search help works on, and the text it reads for each:
//   poem     Published POEMs (title, clinical question, bottom line, start of the synopsis, MeSH major topics)
//   chapter  chapters (title, overall bottom line, MeSH topics, start of the text)
//   tool     risk scores (title, subtitle, clinical question, categories)
// Each item: { kind, id, title, text, hash }. The hash changes when the text does, which is how
// an item edited since it was enriched or embedded is noticed and done again.
const db = require('./db');
const { htmlToText } = require('./poem-model');
const { hash } = require('./ai-store');

const plain = html => htmlToText(String(html || '')).replace(/\s+/g, ' ').trim();
const cut = (s, n) => (s.length > n ? s.slice(0, n).replace(/\s+\S*$/, '') + '...' : s);

function poemItems() {
  return db.prepare(`SELECT id, title, clinical_question, bottom_line, synopsis, mesh_major FROM poems WHERE status = 'Published'`).all()
    .map(r => {
      const text = [
        `Title: ${r.title || ''}`,
        `Clinical question: ${r.clinical_question || ''}`,
        `Bottom line: ${plain(r.bottom_line)}`,
        r.mesh_major ? `MeSH major topics: ${r.mesh_major}` : '',
        `Synopsis (start): ${cut(plain(r.synopsis), 2500)}`
      ].filter(Boolean).join('\n');
      return { kind: 'poem', id: String(r.id), title: r.title || '', text, hash: hash(text) };
    });
}

function chapterItems() {
  // Loaded here, not at the top: routes/site-search.js uses this module too.
  const search = require('./routes/site-search');
  const store = require('./chapter-store');
  const out = [];
  for (const { id, title } of store.chapterIndex()) {
    const info = search.review.chapterInfo(id);
    if (!info) continue;
    const topics = search.chapterTopics(id);
    const text = [
      `Chapter title: ${title}`,
      info.bottomLine ? `Overall bottom line: ${cut(info.bottomLine, 1500)}` : '',
      topics ? `MeSH topics: ${topics}` : '',
      `Text (start): ${cut(info.text, 3000)}`
    ].filter(Boolean).join('\n');
    out.push({ kind: 'chapter', id: String(id), title, text, hash: hash(text) });
  }
  return out;
}

function toolItems() {
  const { tools } = require('./routes/tools');
  return [...tools.values()].map(t => {
    const text = [
      `Risk score or decision tool: ${t.title}`,
      t.subtitle ? `Subtitle: ${t.subtitle}` : '',
      t.question ? `Clinical question: ${t.question}` : '',
      (t.categories || []).length ? `Categories: ${t.categories.join(', ')}` : ''
    ].filter(Boolean).join('\n');
    return { kind: 'tool', id: String(t.id), title: t.title, text, hash: hash(text) };
  });
}

const KINDS = { poem: poemItems, chapter: chapterItems, tool: toolItems };
const items = kind => KINDS[kind]();

module.exports = { items, KINDS: Object.keys(KINDS), plain, cut };
