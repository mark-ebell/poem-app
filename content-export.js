// Content files for a licensed partner's platform (Teton Data Systems, STAT!Ref).
//
//   exportContent(outDir, pick, { sample }) writes
//     chapters/<id>.xml           the live chapter (saved edits included), same format and ids;
//                                 authors' contact details are emptied
//     chapters/images/            the pictures those chapters use
//     chapters/algorithms/<id>-<fig>.html   each algorithm as one self-contained web page
//     poems/poem<ID>.xml          Published POEMs only
//     calculators/calculators.json   the Bayesian calculators, and test-cases.json
//     decision-tools/*.html       each tool as one self-contained web page
//     decision-tools/tool-links.csv   the chapters' eep-rule numbers -> page, or retired
//     manifest.csv                every file, with its checksum and credit line
//   pick: { chapters: [ids], poems: [POEM ids], calculators: test => bool, tools: [ids] }
// Nothing is sent anywhere. The Derm Expert is not exported (photo permissions).
const fs = require('fs');
const path = require('path');
const crypto = require('crypto');
const db = require('./db');
const chapterStore = require('./chapter-store');
const calculatorData = require('./calculator-data');
const { poetFullName } = require('./poem-model');
const { parseXml, convertChapter, loadCalculatorLabels } = require('./chapter-convert');
const { tools } = require('./routes/tools');
const excluded = require('./decision-tools/excluded.json');

const CREDIT = 'Originally published in Essential Evidence Plus by Wiley.';
const LAST_WILEY_MONTH = '2026-12'; // POEMs published after this are the Center's own
const COPYRIGHT = 'Center for Primary Care Evidence Inc.';
const DIR = __dirname;

const xmlText = s => String(s === null || s === undefined ? '' : s)
  .replace(/[\u0000-\u0008\u000b\u000c\u000e-\u001f]/g, '')
  .replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');
const cdata = s => `<![CDATA[${String(s || '').replace(/[\u0000-\u0008\u000b\u000c\u000e-\u001f]/g, '').replace(/]]>/g, ']]]]><![CDATA[>')}]]>`;
const csv = rows => `\ufeff${rows.map(r => r.map(v => { const s = String(v === null || v === undefined ? '' : v); return /[",\r\n]/.test(s) ? `"${s.replace(/"/g, '""')}"` : s; }).join(',')).join('\r\n')}\r\n`;

// ---------- Chapters ----------
// The authors' phone numbers, email and street address are emptied; the elements stay, so
// the file keeps its structure. Everything else is left exactly as it is.
const PRIVATE = ['author_email', 'author_phone_office', 'author_phone_home', 'author_phone_fax', 'author_street1', 'author_street2', 'author_zip'];
const withoutContacts = xml => PRIVATE.reduce((x, tag) => x.replace(new RegExp(`<${tag}>[\\s\\S]*?</${tag}>`, 'g'), `<${tag} />`), xml);
const graphicsOf = xml => [...new Set([...xml.matchAll(/<graphic\b[^>]*\bhref="([^"]+)"/g)].map(m => path.basename(m[1])))];
const rulesOf = xml => [...new Set([...xml.matchAll(/info:(?:wiley\/eep-rule\/(\d+)|poemsanswers\/risk-score\/([\w-]+))/g)].map(m => m[1] || m[2]))];

// ---------- Algorithms ----------
// The chapters' algorithms have no image: they are boxes and arrows (<cell>, <path>) in the
// XML. Each is also written as a web page, drawn by the same code as in the app (cut out of
// public/chapters.js). Links inside the boxes (references, tables, other figures) become text.
const cutFrom = (file, from, to) => {
  const src = fs.readFileSync(path.join(DIR, 'public', file), 'utf8'), a = src.indexOf(from), b = src.indexOf(to, a);
  if (a < 0 || b < 0) throw new Error(`public/${file} has changed: "${from}" or "${to}" not found (content-export.js).`);
  return src.slice(a, b);
};
const FLOW_VIEW = [['function layoutFigure', '// The figure\'s image (a picture'], ['function appendNotes', 'function showFigureImage'],
  ['export function flowBody', '// ---------- Chapter list']].map(([a, b]) => cutFrom('chapters.js', a, b).replace(/^export /, '')).join('\n');
const plainLinks = html => String(html || '')
  .replace(/<button\b[^>]*>[\s\S]*?<\/button>/g, '')
  .replace(/<a\b([^>]*)>([\s\S]*?)<\/a>/g, (m, attrs, words) => {
    if (/\bdata-ref=/.test(attrs)) return ''; // a reference number: the list is in the chapter
    const web = /\bhref="(https?:[^"]*)"/.exec(attrs);
    return web ? `<a href="${web[1]}">${words}</a>` : words;
  });
function algorithmPage(fig, chapterTitle) {
  const data = { title: fig.title, cells: fig.cells.map(c => ({ ...c, html: plainLinks(c.html), paths: c.paths.map(p => ({ ...p, html: plainLinks(p.html) })) })), notes: fig.notes.map(plainLinks) };
  const flow = fs.readFileSync(path.join(DIR, 'public', 'styles.css'), 'utf8').split('\n').filter(l => /^\.flow[ -]/.test(l)).join('\n');
  const script = `(function () {
'use strict';
const el = (tag, cls, text) => { const e = document.createElement(tag); if (cls) e.className = cls; if (text !== undefined) e.textContent = text; return e; };
const tr = (s, v) => s.replace(/\\{(\\w+)\\}/g, (m, k) => (v && k in v ? v[k] : m));
const fig = ${JSON.stringify(data).replace(/</g, '\\u003c')};
${FLOW_VIEW}
document.getElementById('algorithm').appendChild(flowBody(fig));
document.addEventListener('click', onFlowJump);
})();`.replace(/<\/script/gi, '<\\/script');
  return `<!DOCTYPE html>
<html lang="en">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<title>${xmlText(fig.title)}</title>
<style>
${CSS}
h1 { font-size: 1.25rem; max-width: 620px; margin: 0 auto 4px; } h1 + p { max-width: 620px; margin: 0 auto 16px; }
${flow}
</style>
</head>
<body>
<main>
<h1>${xmlText(fig.title)}</h1>
<p class="hint">${xmlText(chapterTitle)}</p>
<div id="algorithm"></div>
<p class="card tool-credit">${xmlText(CREDIT)}</p>
</main>
<script>
${script}
</script>
</body>
</html>
`;
}

// ---------- POEMs ----------
const AGE = { 1: 'Adults', 2: 'Children', 3: 'Both adults and children' };
function poemXml(p) {
  const line = (tag, v) => (v === null || v === undefined || v === '' ? '' : `  <${tag}>${xmlText(v)}</${tag}>\n`);
  return `<?xml version="1.0" encoding="UTF-8"?>\n<poem id="${p.poem_id}">\n` +
    line('title', p.title) + line('author', poetFullName(p.poet)) + line('published', p.publication_date) +
    line('clinical_question', p.clinical_question) +
    `  <bottom_line format="html">${cdata(p.bottom_line)}</bottom_line>\n` +
    line('level_of_evidence', p.loe) + line('reference', p.reference) +
    line('pubmed_id', /^\d+$/.test(p.pubmed_id || '') ? p.pubmed_id : '') + line('source_url', p.pubmed_url) +
    line('study_design', p.study_design) + line('funding', p.funding) + line('allocation', p.allocation) +
    line('setting', p.setting) + line('age_group', AGE[p.age_group]) +
    `  <synopsis format="html">${cdata(p.synopsis)}</synopsis>\n` +
    line('last_updated', String(p.updated_at || '').slice(0, 10)) + line('credit', poemCredit(p)) + '</poem>\n';
}
const poemCredit = p => (p.publication_date <= LAST_WILEY_MONTH ? CREDIT : `Copyright ${p.publication_date.slice(0, 4)}, ${COPYRIGHT}`);

// ---------- Calculators ----------
const finite = x => (typeof x === 'number' && Number.isFinite(x) ? x : null);
// As public/calculator.js: the published likelihood ratio, else worked out from sensitivity and specificity.
function ratios(t) {
  const sens = t.sens / 100, spec = t.spec / 100;
  return {
    plr: finite(t.plr ?? (spec < 1 ? sens / (1 - spec) : null)),
    nlr: finite(t.nlr ?? (spec > 0 ? (1 - sens) / spec : null))
  };
}
const postTest = (pretest, lr) => {
  const p = Math.min(Math.max(pretest / 100, 0.0001), 0.9999), odds = (p / (1 - p)) * lr;
  return (odds / (1 + odds)) * 100;
};
const calcId = (panel, t) => `${panel.key === 'diagnosticTests' ? 'DT' : 'SS'}-${String(t.id).padStart(5, '0')}`;
function calculatorRecord(panel, t) {
  const r = {
    id: calcId(panel, t), type: panel.key === 'diagnosticTests' ? 'Diagnostic test' : 'Sign or symptom', chapterLinkNumber: t.sxdxNum,
    specialty: t.specialty, symptom: t.symptom, disease: t.disease, name: t.name, nameDetail: t.disambig || null,
    kind: t.multi === 1 ? 'multilevel' : 'binary', defaultPretestPercent: t.pretest ?? 50
  };
  if (t.multi === 1) r.levels = t.options.map(o => ({ result: o.range, likelihoodRatio: o.sslr }));
  else {
    const { plr, nlr } = ratios(t);
    Object.assign(r, { sensitivityPercent: t.sens ?? null, specificityPercent: t.spec ?? null, positiveLikelihoodRatio: plr, negativeLikelihoodRatio: nlr });
  }
  return Object.assign(r, { reference: t.reference, pubmedId: t.pmid ?? null, sampleSize: t.number ?? null, setting: t.setting ?? null, comment: t.comment ?? null, levelOfEvidence: t.loe ?? null });
}
function testCases(records) {
  const round = x => (x === null ? null : Number(x.toFixed(4)));
  return records.flatMap(r => [...new Set([r.defaultPretestPercent, 10, 50])].map(pretestPercent => ({
    id: r.id, pretestPercent,
    ...(r.kind === 'multilevel'
      ? { levels: r.levels.map(l => ({ result: l.result, postTestPercent: round(postTest(pretestPercent, l.likelihoodRatio)) })) }
      : { ifPositivePercent: r.positiveLikelihoodRatio === null ? null : round(postTest(pretestPercent, r.positiveLikelihoodRatio)),
        ifNegativePercent: r.negativeLikelihoodRatio === null ? null : round(postTest(pretestPercent, r.negativeLikelihoodRatio)) })
  })));
}

// ---------- Decision support tools ----------
// The page draws a tool with the same code as the Risk Scores tab (cut out of
// public/tools.js) and scores it with the same engine and module as the server.
const VIEW = (() => {
  const src = fs.readFileSync(path.join(DIR, 'public', 'tools.js'), 'utf8');
  const cut = (from, to) => {
    const a = src.indexOf(from), b = src.indexOf(to, a);
    if (a < 0 || b < 0) throw new Error(`public/tools.js has changed: "${from}" or "${to}" not found (content-export.js).`);
    return src.slice(a, b);
  };
  return [cut('const el = (tag', '// ---------- The list'), cut('// Choices start on their default option', 'function closeTool'),
    cut('function choiceButtons', '// For editors: edit the score'), cut('// Shown under the result of every score', '// Find a risk score always')].join('\n');
})();
const CSS = (() => {
  const src = fs.readFileSync(path.join(DIR, 'public', 'styles.css'), 'utf8');
  const root = /:root \{[^}]*\}/.exec(src)[0];
  const rules = src.split('\n').filter(l => /^(@media[^{]*\{ )?\.(card h2)?[ .]?tool-/.test(l) || /^\.card h2\.tool-title/.test(l));
  return `${root}
* { box-sizing: border-box; }
body { margin: 0; padding: 16px; font: 16px/1.45 -apple-system, BlinkMacSystemFont, "Segoe UI", Helvetica, Arial, sans-serif; color: var(--text); background: #fff; }
.card { max-width: 860px; margin: 0 auto; }
.hint { color: var(--muted); font-size: 0.9rem; } .hidden { display: none !important; } a { color: var(--accent); }
button { font: inherit; cursor: pointer; border: 0; border-radius: 8px; padding: 9px 14px; }
button.secondary { background: #eef1f5; color: var(--text); }
input, select { font: inherit; padding: 8px 10px; border: 1px solid var(--border); border-radius: 8px; background: #fff; color: var(--text); }
:focus-visible { outline: 3px solid var(--accent); outline-offset: 2px; }
${rules.join('\n')}
.tool-back { display: none; }
.tool-credit { margin: 18px 0 0; font-size: 0.8rem; color: var(--muted); }`;
})();

// The tool's module, the engine and what they require, as one script.
function bundle(files) {
  const seen = new Map();
  const add = file => {
    if (seen.has(file)) return;
    let src = fs.readFileSync(file, 'utf8');
    seen.set(file, null);
    if (file.endsWith('.json')) src = `module.exports = ${src};`;
    else {
      src = src.replace(/\brequire\(\s*'([^']+)'\s*\)/g, (m, dep) => {
        const full = require.resolve(path.resolve(path.dirname(file), dep));
        if (!full.startsWith(path.join(DIR, 'decision-tools') + path.sep)) throw new Error(`${file} needs ${dep}, which cannot go in a web page.`);
        add(full);
        return `require(${JSON.stringify(path.relative(DIR, full))})`;
      });
      src = src.replace(/,?\s*\bee: '[^']*'/g, '');        // the old site's names for its controls
      src = src.replace(/^\/\/.*\n/gm, '');                // our working notes
    }
    seen.set(file, src);
  };
  files.forEach(add);
  return `const modules = {\n${[...seen].map(([f, s]) => `${JSON.stringify(path.relative(DIR, f))}: function (module, exports, require) {\n${s}\n}`).join(',\n')}\n};
const loaded = {};
function require(id) {
  if (!loaded[id]) { loaded[id] = { exports: {} }; modules[id](loaded[id], loaded[id].exports, require); }
  return loaded[id].exports;
}`;
}
const toolFile = id => {
  const direct = path.join(DIR, 'decision-tools', 'tools', `${id}.js`);
  if (fs.existsSync(direct) && require(direct).id === id) return direct;
  const f = fs.readdirSync(path.dirname(direct)).find(n => require(path.join(path.dirname(direct), n)).id === id);
  return f && path.join(path.dirname(direct), f);
};
const ENGINE = path.join(DIR, 'decision-tools', 'engine.js');
function toolScript(t) {
  if (t.edited) throw new Error(`${t.id} was edited on the site: exporting edited tools is not built yet.`);
  const file = toolFile(t.id);
  return `${bundle([file, ENGINE])}
const definition = Object.assign(require(${JSON.stringify(path.relative(DIR, file))}), ${JSON.stringify({ evidence: t.evidence }).replace(/</g, '\\u003c')});
const engine = require(${JSON.stringify(path.relative(DIR, ENGINE))});`;
}
const toolCredit = t => (t.eeId ? CREDIT : `Copyright 2026, ${COPYRIGHT}`);
function toolPage(t) {
  const script = `(function () {
'use strict';
${toolScript(t)}
const $ = id => document.getElementById(id);
const isEditor = false, viewingDraft = false;
const tr = (s, v) => s.replace(/\\{(\\w+)\\}/g, (m, k) => (v && k in v ? v[k] : m));
const editorBar = () => el('span'), closeTool = () => {};
const api = async (url, options) => ({ result: engine.score(definition, options.body.answers) });
let tool = definition, answers = {}, seq = 0, timer = null;
${VIEW}
answers = defaults();
renderTool();
changed();
})();`.replace(/<\/script/gi, '<\\/script');
  return `<!DOCTYPE html>
<html lang="en">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<title>${xmlText(t.title)}</title>
<style>
${CSS}
</style>
</head>
<body>
<main>
<div id="toolCard" class="card"></div>
<p class="card tool-credit">${xmlText(toolCredit(t))}</p>
</main>
<script>
${script}
</script>
</body>
</html>
`;
}

// ---------- The package ----------
function exportContent(outDir, pick) {
  const files = [];
  const write = (type, id, title, updated, file, body, credit) => {
    const full = path.join(outDir, file);
    fs.mkdirSync(path.dirname(full), { recursive: true });
    fs.writeFileSync(full, body);
    const buf = Buffer.isBuffer(body) ? body : Buffer.from(body);
    files.push([type, id, title, 'new', updated, file, buf.length, crypto.createHash('sha256').update(buf).digest('hex'), credit]);
  };
  const problems = [], rules = new Set(), images = new Map(), calcLabels = loadCalculatorLabels();

  for (const id of pick.chapters) {
    const live = chapterStore.liveXml(id);
    if (!live) { problems.push(`Chapter ${id} not found.`); continue; }
    const xml = withoutContacts(live.xml), info = chapterStore.liveChapter(id);
    parseXml(xml); // throws if it is no longer readable
    write('chapter', id, info.title, info.updated, `chapters/${id}.xml`, xml, CREDIT);
    rulesOf(xml).forEach(r => rules.add(r));
    for (const g of graphicsOf(xml)) images.set(g.toLowerCase(), id);
    for (const fig of convertChapter(xml, calcLabels).chapter.figures.filter(f => f.drawable)) {
      write('algorithm', `${id} ${fig.id}`, fig.title, info.updated, `chapters/algorithms/${id}-${fig.id}.html`, algorithmPage(fig, info.title), CREDIT);
    }
  }
  for (const [g, id] of images) {
    const src = path.join(DIR, 'chapters', 'images', g);
    if (!fs.existsSync(src)) { problems.push(`Image ${g} (${id}) not found.`); continue; }
    write('chapter image', id, '', '', `chapters/images/${g}`, fs.readFileSync(src), CREDIT);
  }

  for (const id of pick.poems) {
    const rows = db.prepare("SELECT * FROM poems WHERE poem_id = ? AND status = 'Published'").all(id);
    if (rows.length !== 1) { problems.push(`POEM ${id}: ${rows.length} published records.`); continue; }
    const p = rows[0], xml = poemXml(p);
    parseXml(xml);
    write('poem', id, p.title, String(p.updated_at || '').slice(0, 10), `poems/poem${id}.xml`, xml, poemCredit(p));
  }

  const records = calculatorData.get().panels.flatMap(panel => panel.tests.filter(t => pick.calculators(t, panel)).map(t => calculatorRecord(panel, t)));
  if (records.length) {
    write('calculators', '', `${records.length} Bayesian calculators`, '', 'calculators/calculators.json', JSON.stringify({ credit: CREDIT, calculators: records }, null, 1), CREDIT);
    write('calculators', '', 'Expected results, for checking', '', 'calculators/test-cases.json', JSON.stringify(testCases(records), null, 1), '');
  }

  const chosen = pick.tools.map(id => tools.get(id) || problems.push(`Tool ${id} not found.`)).filter(t => t.id);
  for (const t of chosen) write('decision tool', t.eeId || '', t.title, '', `decision-tools/${t.id}.html`, toolPage(t), toolCredit(t));
  if (rules.size) {
    const byNumber = new Map([...tools.values()].filter(t => t.eeId).map(t => [String(t.eeId), t]));
    const rows = [...rules].sort((a, b) => a.localeCompare(b, undefined, { numeric: true })).map(r => {
      const t = byNumber.get(r) || tools.get(r);
      if (t) return [r, t.title, chosen.includes(t) ? 'in this package' : 'available, not in this package', `${t.id}.html`];
      return [r, excluded[r] ? excluded[r].title : '', excluded[r] ? 'retired: please remove or hide the link' : 'unknown', ''];
    });
    write('lookup table', '', 'Chapter links to decision tools', '', 'decision-tools/tool-links.csv', csv([['Number or name at the end of the chapter link (info:wiley/eep-rule/N, info:poemsanswers/risk-score/NAME)', 'Decision tool', 'Status', 'File'], ...rows]), '');
  }
  fs.writeFileSync(path.join(outDir, 'manifest.csv'), csv([['Type', 'ID', 'Title', 'Action (new, changed, withdrawn)', 'Last updated', 'File', 'Bytes', 'SHA-256', 'Credit line to display'], ...files]));
  return { files, problems, records };
}

module.exports = { exportContent, toolScript, toolPage, algorithmPage, postTest, ratios, calculatorRecord, tools, graphicsOf, rulesOf };
