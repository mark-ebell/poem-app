// Checks a chapter's references: does each cited paper fit the statement that cites it?
// It only reports; it never changes a chapter.
//
//   1. No Claude: each reference's title is compared with the PubMed title for its PubMed ID.
//   2. Claude reads every cited statement with the titles of its references and judges
//      each citation, one by one.
//   3. For those only, Claude reads the PubMed abstract, with the chapter's reference list
//      (the right paper may be there under another number), and decides.
//   4. For those still wrong, PubMed is searched for the paper the statement describes, and
//      Claude picks one only if its abstract matches.
//
//   npm run check-refs -- eee0345 [eee0028 ...]     prints a report for each chapter
//   npm run check-refs -- --json out.json eee0345   also writes the results to a file
//   npm run check-refs -- --file old.xml            checks a chapter file instead
const fs = require('fs');
const Anthropic = require('@anthropic-ai/sdk');
const pm = require('./pubmed');
const { titleMatch, words } = require('./pmid-check');
const { htmlToTree, treeText } = require('./html-tree');

const MODEL = 'claude-sonnet-5-6';
const PRICE = { in: 2, out: 10 };  // dollars per million tokens, for the cost shown
const STATEMENTS_PER_CALL = 25;
const SUSPECTS_PER_CALL = 8;
const ABSTRACT_CHARS = 3000;

const str = { type: 'string' }, int = { type: 'integer' };
const listOf = (name, properties) => ({
  type: 'object', additionalProperties: false, required: [name],
  properties: { [name]: { type: 'array', items: { type: 'object', additionalProperties: false, required: Object.keys(properties), properties } } }
});

const TITLES_SYSTEM = `You check the references of a chapter of Essential Evidence, a clinical reference for primary care. You are given statements from the chapter, with reference numbers in square brackets, each followed by the references it cites. Judge every citation, one at a time: read the reference's title first, note what that paper is about, then decide from the reference's title, journal and year whether that paper could plausibly be the source for the statement it is attached to. A citation belongs to the text just before it.

Answer "no" when the paper appears to be about something else: another disease, population, intervention or test, or a kind of study that could not give the information (for example a laboratory study cited for a clinical trial's results), or when the year or organization stated in the text contradicts the reference.

Answer "doubtful" when the title is on a neighbouring topic and you cannot tell.

Answer "yes" otherwise. Do not mark a citation down merely because the title is general, does not mention the detail, or is a review or guideline that could well contain it. Titles are short; a broad title on the right topic fits. Errors are uncommon but real: a wrong PubMed ID can put a completely unrelated paper in the list.

Return one entry for every statement and reference pair listed. "why" is one plain sentence for "no" and "doubtful", and an empty string for "yes".`;

const ABSTRACT_SYSTEM = `You check possibly wrong references in a chapter of Essential Evidence, a clinical reference for primary care. For each item you are given the statement, the cited paper with its PubMed abstract (if it has one), and why its title looked wrong. You also have the chapter's whole reference list.

Give a verdict for each item:
- "fits": the paper could reasonably be the source (it is on the topic, even if the abstract does not give the detail; the full text may).
- "wrong": the paper is not the source: it is about something else, or its results plainly contradict what the statement attributes to it.
- "unsure": it cannot be told from what is given.

If the verdict is "wrong" and another reference in the chapter's list is clearly the paper meant, give its number in "otherRef" (else 0). Otherwise give in "search" a short PubMed query (4 to 8 plain words, no field tags) likely to find the paper the statement describes, or an empty string if the statement describes no particular paper. "why" is one plain sentence for the editor.`;

const FIND_SYSTEM = `A chapter of a clinical reference cites the wrong paper. For each statement you are given candidate papers from PubMed. Choose the candidate that is the statement's source, only if its abstract matches the specifics in the statement (its numbers, study design, population, or the organization and year). "match" is "certain" when specific numbers or details agree, "likely" when it clearly describes the same study or guideline but no numbers can be compared, and "none" otherwise, with an empty pmid. A paper merely on the same topic is "none". "why" is one plain sentence.`;

const plain = h => treeText(htmlToTree(h || '')).replace(/\s+/g, ' ').trim();

// The chapter's statements that cite something: { id, where, text ("... [12]"), refs: [12] }.
function citedStatements(chapter) {
  const out = [];
  const read = t => {
    if (t.text !== undefined) return t.text;
    if (t.tag === 'a' && t.data && t.data.ref) return ` [${t.data.ref}] `;
    const inner = (t.children || []).map(read).join('');
    return t.tag === 'td' || t.tag === 'th' ? `${inner} | ` : inner;
  };
  const add = (where, node) => {
    const text = read(node).replace(/\s+/g, ' ').trim();
    const refs = [...new Set([...text.matchAll(/\[(\d+)\]/g)].map(m => Number(m[1])))];
    if (refs.length) out.push({ id: `S${out.length + 1}`, where, text, refs });
  };
  // A list item, table row or paragraph is a statement; so is any text left outside them.
  const BLOCK = new Set(['li', 'tr', 'p']);
  const hasBlock = n => (n.children || []).some(c => BLOCK.has(c.tag) || hasBlock(c));
  const walk = (where, n) => {
    if (n.text !== undefined) return;
    if (!hasBlock(n)) return add(where, n);
    const loose = [];
    const flush = () => { if (loose.length) add(where, { tag: 'span', children: loose.splice(0) }); };
    for (const c of n.children) {
      if (c.text !== undefined || (!BLOCK.has(c.tag) && !hasBlock(c))) loose.push(c);
      else { if (n.tag !== 'li') flush(); walk(where, c); }
    }
    flush();
  };
  if (chapter.overallBottomLine) walk('Overall Bottom Line', htmlToTree(chapter.overallBottomLine));
  for (const s of chapter.sections) for (const p of s.parts) walk(`${s.label} > ${p.label}`, htmlToTree(p.html || ''));
  return out;
}

const ask = (...args) => slot(() => askNow(...args));
async function askNow(client, usage, system, content, schema, effort = 'medium') {
  const stream = client.messages.stream({
    model: MODEL, max_tokens: 32000, system,
    thinking: { type: 'adaptive' },
    output_config: { effort, format: { type: 'json_schema', schema } },
    messages: [{ role: 'user', content }]
  });
  const m = await stream.finalMessage();
  usage.in += m.usage.input_tokens; usage.out += m.usage.output_tokens; usage.calls++;
  if (m.stop_reason !== 'end_turn') throw new Error(`Claude's answer was not complete (${m.stop_reason}).`);
  return JSON.parse(m.content.filter(b => b.type === 'text').map(b => b.text).join(''));
}

// At most this many requests to Claude at once, over all chapters being checked.
const AT_ONCE = 8;
const CHAPTERS_AT_ONCE = 5;
let running = 0;
const waiting = [];
async function slot(fn) {
  if (running >= AT_ONCE) await new Promise(go => waiting.push(go)); else running++;
  try { return await fn(); } finally { const go = waiting.shift(); if (go) go(); else running--; }
}

const chunks = (a, n) => Array.from({ length: Math.ceil(a.length / n) }, (_, i) => a.slice(i * n, i * n + n));

async function checkReferences(chapter, progress = () => {}) {
  const client = new Anthropic();
  const usage = { in: 0, out: 0, calls: 0 };
  const statements = citedStatements(chapter);
  const refs = chapter.references.map(r => ({
    n: r.n, text: plain(String(r.html).replace(/<a\b[^>]*>[\s\S]*?<\/a>/g, ' ')).trim(), // without its links (PubMed, POEM)
    pmid: (r.links || []).map(l => (/pubmed\.ncbi\.nlm\.nih\.gov\/(\d+)/.exec(l.href) || [])[1]).find(Boolean) || null
  }));
  const refByN = new Map(refs.map(r => [r.n, r]));
  const refList = refs.map(r => `[${r.n}] ${r.text}`).join('\n');

  // 1. Does the PubMed ID lead to the paper named?
  progress('Comparing titles with PubMed');
  const withId = refs.filter(r => r.pmid);
  const articles = new Map();
  for (const group of chunks(withId.map(r => r.pmid), 150)) for (const a of await pm.fetchArticles(group)) articles.set(a.pmid, a);
  const wrongIds = [];
  for (const r of withId) {
    const a = articles.get(r.pmid);
    if (!a || !a.title) { wrongIds.push({ ref: r.n, reference: r.text, pmid: r.pmid, pubmedTitle: null }); continue; }
    if (words(a.title).length > 3 && titleMatch(a.title, new Set(words(r.text))) < 0.5) {
      wrongIds.push({ ref: r.n, reference: r.text, pmid: r.pmid, pubmedTitle: a.title, pubmedCitation: pm.amaRuns(a).map(x => x.text).join('') });
    }
  }

  // 2. Titles against statements.
  progress(`Reading ${statements.length} cited statements`);
  const suspects = [];
  let unjudged = 0;
  await Promise.all(chunks(statements, STATEMENTS_PER_CALL).map(async group => {
    let todo = group.flatMap(s => s.refs.filter(n => refByN.has(n)).map(ref => ({ s, ref })));
    // Every citation must get an answer; any left out are asked again.
    for (let tries = 0; todo.length && tries < 3; tries++) {
      const by = new Map();
      for (const x of todo) by.set(x.s, [...(by.get(x.s) || []), x.ref]);
      const user = `<chapter title="${chapter.title}">\n${[...by].map(([s, ns]) => `${s.id} (${s.where}): ${s.text}\n${ns.map(n => `   ${s.id} cites [${n}] ${refByN.get(n).text}`).join('\n')}`).join('\n\n')}\n</chapter>\n\nJudge all ${todo.length} citations.`;
      const { citations } = await ask(client, usage, TITLES_SYSTEM, user, listOf('citations', { statement: str, ref: int, fits: { type: 'string', enum: ['yes', 'doubtful', 'no'] }, why: str }));
      const got = new Map(citations.map(c => [`${c.statement}/${c.ref}`, c]));
      for (const x of todo) {
        const c = got.get(`${x.s.id}/${x.ref}`);
        if (c && c.fits !== 'yes') suspects.push({ ...x, titleWhy: c.why });
      }
      todo = todo.filter(x => !got.has(`${x.s.id}/${x.ref}`));
    }
    unjudged += todo.length;
  }));
  const order = new Map(statements.map((s, i) => [s, i]));
  suspects.sort((a, b) => order.get(a.s) - order.get(b.s) || a.ref - b.ref);

  // 3. Abstracts of those.
  progress(`Reading the abstracts of ${suspects.length} possible errors`);
  const abstracts = await pm.fetchAbstracts([...new Set(suspects.map(x => refByN.get(x.ref).pmid).filter(Boolean))]);
  await Promise.all(chunks(suspects, SUSPECTS_PER_CALL).map(async group => {
    const items = group.map((x, i) => {
      const r = refByN.get(x.ref), a = r.pmid && abstracts.get(r.pmid);
      return `<item number="${i + 1}">\nStatement (${x.s.where}): ${x.s.text}\nCitation to check: [${r.n}] ${r.text}\nWhy the title looked wrong: ${x.titleWhy}\nAbstract: ${(a && a.abstract.slice(0, ABSTRACT_CHARS)) || (r.pmid ? '(none in PubMed)' : '(no PubMed ID)')}\n</item>`;
    }).join('\n\n');
    const { verdicts } = await ask(client, usage, ABSTRACT_SYSTEM, `<references>\n${refList}\n</references>\n\n${items}`,
      listOf('verdicts', { item: int, verdict: { type: 'string', enum: ['fits', 'wrong', 'unsure'] }, otherRef: int, search: str, why: str }));
    for (const v of verdicts) if (group[v.item - 1]) Object.assign(group[v.item - 1], { verdict: v.verdict, otherRef: refByN.has(v.otherRef) ? v.otherRef : 0, search: v.search, why: v.why });
  }));

  // 4. The right paper, for those that are wrong.
  const wrong = suspects.filter(x => x.verdict === 'wrong' && !x.otherRef && x.search);
  progress(`Searching PubMed for ${wrong.length} replacement papers`);
  for (const x of wrong) {
    try {
      const find = async term => ((await pm.eutils('esearch', { db: 'pubmed', term, retmax: '8', sort: 'relevance' })).esearchresult || {}).idlist || [];
      let ids = await find(x.search);
      const fewer = x.search.split(/\s+/).slice(0, 4).join(' ');
      if (ids.length < 3 && fewer !== x.search) ids = [...new Set([...ids, ...await find(fewer)])];
      ids = ids.filter(id => id !== refByN.get(x.ref).pmid);
      const arts = await pm.fetchArticles(ids), abs = await pm.fetchAbstracts(ids);
      x.candidates = arts.map(a => ({ pmid: a.pmid, citation: pm.amaRuns(a).map(r => r.text).join(''), abstract: (abs.get(a.pmid) || {}).abstract || '' }));
    } catch (err) { x.searchError = err.message; }
  }
  await Promise.all(chunks(wrong.filter(x => (x.candidates || []).length), 4).map(async group => {
    const items = group.map((x, i) => `<item number="${i + 1}">\nStatement: ${x.s.text}\nThe citation to replace: [${x.ref}]\n${x.candidates.map(c => `PMID ${c.pmid}: ${c.citation}\n${c.abstract.slice(0, 2000) || '(no abstract)'}`).join('\n\n')}\n</item>`).join('\n\n');
    const { choices } = await ask(client, usage, FIND_SYSTEM, items, listOf('choices', { item: int, match: { type: 'string', enum: ['certain', 'likely', 'none'] }, pmid: str, why: str }));
    for (const c of choices) {
      const x = group[c.item - 1], hit = x && c.match !== 'none' && x.candidates.find(k => k.pmid === c.pmid);
      if (hit) x.replacement = { pmid: hit.pmid, citation: hit.citation, match: c.match, why: c.why };
    }
  }));

  const out = x => ({ ref: x.ref, reference: refByN.get(x.ref).text, pmid: refByN.get(x.ref).pmid, where: x.s.where, statement: x.s.text, titleWhy: x.titleWhy, verdict: x.verdict || 'unsure', why: x.why || '', search: x.search || '',
    otherRef: x.otherRef ? { ref: x.otherRef, reference: refByN.get(x.otherRef).text } : null, replacement: x.replacement || null, searchError: x.searchError || null });
  return {
    id: chapter.id, title: chapter.title, updated: chapter.updated, model: MODEL, references: refs.length, noPubmedId: refs.length - withId.length,
    statements: statements.length, citations: statements.reduce((n, s) => n + s.refs.length, 0),
    unjudged, wrongIds, flagged: suspects.filter(x => x.verdict !== 'fits').map(out), cleared: suspects.filter(x => x.verdict === 'fits').map(out),
    usage: { ...usage, dollars: (usage.in * PRICE.in + usage.out * PRICE.out) / 1e6 }
  };
}

async function main() {
  require('dotenv').config({ path: require('path').join(__dirname, '.env') });
  const { convertChapter, loadCalculatorLabels } = require('./chapter-convert');
  const args = process.argv.slice(2);
  const opt = name => { const i = args.indexOf(name); return i < 0 ? null : args.splice(i, 2)[1]; };
  const json = opt('--json'), file = opt('--file');
  const chapters = [];
  if (file) chapters.push(convertChapter(fs.readFileSync(file, 'utf8'), loadCalculatorLabels()).chapter);
  // The live chapter: the version saved in Edit Chapters if there is one, else its file.
  for (const id of args) {
    const c = require('./chapter-store').liveChapter(id.toLowerCase());
    if (!c) { console.error(`No chapter ${id}`); process.exitCode = 1; } else chapters.push(c);
  }
  const results = [];
  const queue = [...chapters];
  await Promise.all(Array.from({ length: CHAPTERS_AT_ONCE }, async () => { while (queue.length) await one(queue.shift()); }));
  async function one(c) {
    let r;
    try { r = await checkReferences(c, m => console.error(`${c.title}: ${m}...`)); }
    catch (err) { console.error(`${c.title}: failed: ${err.message}`); process.exitCode = 1; return; }
    results.push(r);
    if (json) fs.writeFileSync(json, JSON.stringify(results, null, 1)); // kept as it goes
    console.log(`\n${r.title} (${r.id}): ${r.references} references, ${r.citations} citations${r.unjudged ? ` (${r.unjudged} NOT judged)` : ''}, ${r.usage.calls} calls, $${r.usage.dollars.toFixed(3)}`);
    for (const w of r.wrongIds) console.log(`  PubMed ID: [${w.ref}] ${w.reference}\n    ${w.pmid} is ${w.pubmedTitle || 'not in PubMed'}`);
    for (const f of r.flagged) {
      console.log(`  ${f.verdict.toUpperCase()}: [${f.ref}] ${f.reference}\n    ${f.where}: ${f.statement}\n    ${f.why}`);
      if (f.otherRef) console.log(`    Meant: [${f.otherRef.ref}] ${f.otherRef.reference}`);
      if (f.replacement) console.log(`    ${f.replacement.match}: ${f.replacement.citation} PMID ${f.replacement.pmid}`);
    }
    if (r.cleared.length) console.log(`  (${r.cleared.length} more looked wrong by title but fit their abstract)`);
  }
}

if (require.main === module) main().catch(err => { console.error(err.message); process.exitCode = 1; });

module.exports = { checkReferences, citedStatements, MODEL };
