// Builds the Evidence Summary Word document for a topic: first the POEMs that
// match the search (grouped by supertype, newest first), then PubMed articles
// from the strategy in pubmed.js, organised by content area.
const {
  Document, Packer, Paragraph, TextRun, ExternalHyperlink, Header, Footer, PageNumber, AlignmentType,
  HeadingLevel, TabStopType, InternalHyperlink, Bookmark
} = require('docx');
const { poemsForSummary, cutoffMonth, compileQuery } = require('./search');
const { htmlToParagraphs, isTable, docxTable, DISCLAIMER } = require('./export-poems');
const pm = require('./pubmed');
const { numberOf } = require('./decision-tools/numbers');

// Supertype code, the name shown in the document, and (below) the section it falls in
// by the first letters of its code: Dx = diagnosis, Tx (and TCAM) = treatment, Sc = screening
// and prevention, Px = prognosis; everything else is miscellaneous.
const SUPERTYPES = [
  ['Ad', 'Practice Administration or Health Systems'], ['DxHP', 'Diagnosis by History, Signs, Symptoms, Exam'],
  ['DxTe', 'Diagnosis by a Test'], ['DxDf', 'Differential Diagnosis'],
  ['DxRl', 'Risk Score or Clinical Decision Rule'], ['DxZA', 'Diagnosis: Signs/Symptoms Plus Tests'],
  ['EdMD', 'Medical Education'], ['EdPt', 'Patient Education'], ['EtCs', 'Causation and Etiology'],
  ['EtEp', 'Incidence or Prevalence'], ['Etrk', 'Risk Factors'], ['Px', 'Prognosis or Natural History'],
  ['PxFU', 'Follow-Up Tests and Monitoring'], ['Sc', 'Screening'], ['ScPv', 'Primary Prevention'],
  ['TxCt', 'Cost-Effectiveness or Decision Analysis'], ['TxGd', 'Treatment Guideline'],
  ['TxRx', 'Drug Therapy'], ['TxSx', 'Surgical or Procedural Therapy'],
  ['TCAM', 'Complementary/Alternative Medicine'], ['TxDt', 'Dietary Therapy, Vitamins, Supplements'],
  ['TxZA', 'Comparing Therapy Categories, Counseling, Exercise'], ['TxHm', 'Harms of Treatment']
];
// Codes are matched ignoring case (the archive has a few "TxZa" / "EtRk").
const SUPERTYPE_INDEX = new Map(SUPERTYPES.map(([code], i) => [code.toLowerCase(), i]));
const UNSPECIFIED = 9999;

const SECTIONS = ['DIAGNOSIS', 'TREATMENT', 'SCREENING AND PREVENTION', 'PROGNOSIS', 'MISCELLANEOUS'];
function sectionOf(code) {
  const c = String(code || '').toLowerCase();
  if (c.startsWith('dx')) return 'DIAGNOSIS';
  if (c.startsWith('tx') || c === 'tcam') return 'TREATMENT'; // TCAM = complementary/alternative therapy
  if (c.startsWith('sc')) return 'SCREENING AND PREVENTION';
  if (c.startsWith('px')) return 'PROGNOSIS';
  return 'MISCELLANEOUS';
}

const MONTHS = ['January', 'February', 'March', 'April', 'May', 'June', 'July', 'August', 'September',
  'October', 'November', 'December'];
const monthYear = v => {
  const m = /^(\d{4})-(\d{2})$/.exec(v || '');
  return m ? `${MONTHS[Number(m[2]) - 1]} ${m[1]}` : '';
};

// POEMs arranged as [{ heading: 'DIAGNOSIS', groups: [{ heading: 'Differential Diagnosis', items }] }]:
// sections in the order above (empty ones left out), supertypes in list order within a
// section (empty or unrecognised ones last, in MISCELLANEOUS). Within a supertype the
// POEMs stay newest first, as they arrive.
function groupBySupertype(poems) {
  const buckets = new Map(); // index in SUPERTYPES (or UNSPECIFIED) -> items
  for (const p of poems) {
    const key = String(p.supertype || '').toLowerCase();
    const idx = SUPERTYPE_INDEX.has(key) ? SUPERTYPE_INDEX.get(key) : UNSPECIFIED;
    if (!buckets.has(idx)) buckets.set(idx, []);
    buckets.get(idx).push(p);
  }
  const sections = new Map(SECTIONS.map(name => [name, []]));
  [...buckets.entries()].sort((a, b) => a[0] - b[0]).forEach(([idx, items]) => {
    const unspecified = idx === UNSPECIFIED;
    sections.get(unspecified ? 'MISCELLANEOUS' : sectionOf(SUPERTYPES[idx][0])).push({
      heading: unspecified ? 'Category Not Specified' : SUPERTYPES[idx][1],
      items
    });
  });
  return SECTIONS.filter(name => sections.get(name).length).map(name => ({ heading: name, groups: sections.get(name) }));
}

// ---------- docx helpers ----------
const link = (text, url, size) => new ExternalHyperlink({
  link: url, children: [new TextRun({ text, size, color: '0563C1', underline: {} })]
});
const para = (children, opts = {}) => new Paragraph({ spacing: { after: 100 }, ...opts, children });

const POEM_SIZE = 18; // 9 point

function richRuns(runs, size) {
  return runs.map(r => {
    if (r.br) return new TextRun({ break: 1 });
    const props = {
      text: r.text, bold: r.bold, italics: r.italic, superScript: r.sup, subScript: r.sub, size,
      underline: r.underline ? {} : undefined
    };
    return r.href
      ? new ExternalHyperlink({ link: r.href, children: [new TextRun({ ...props, color: '0563C1', underline: {} })] })
      : new TextRun(props);
  });
}

// One POEM in 9 point type: bold title, then Reference (with a PubMed link),
// Clinical question, Study design, Population and setting, Synopsis, Bottom-Line.
function poemEntry(p) {
  const out = [];
  const t = (text, bold) => new TextRun({ text, bold, size: POEM_SIZE });
  const field = (label, runs, extra = []) => para([t(`${label}: `, true), ...runs, ...extra],
    { spacing: { after: 60 } });
  const plainText = v => {
    const s = v === null || v === undefined ? '' : String(v).trim();
    return s ? [t(s)] : null;
  };

  const head = [t(p.title || 'Untitled POEM', true)];
  const when = monthYear(p.publication_date);
  if (when) head.push(t(`  (${when})`));
  out.push(para(head, { keepNext: true, spacing: { before: 160, after: 60 } }));

  const ref = plainText(p.reference);
  if (ref) out.push(field('Reference', ref));
  // The IDs: POEM ID, and the PubMed ID as a link to the abstract.
  const pmid = String(p.pubmed_id || '').trim();
  const hasLink = p.pubmed_url && /^https?:\/\//i.test(p.pubmed_url);
  const ids = [];
  if (p.poem_id) ids.push(t('POEM ID: ', true), t(String(p.poem_id)));
  if (pmid || hasLink) {
    if (ids.length) ids.push(t('     '));
    ids.push(t('PubMed ID: ', true), hasLink ? link(pmid || 'PubMed', p.pubmed_url, POEM_SIZE) : t(pmid));
  }
  if (ids.length) out.push(para(ids, { spacing: { after: 60 } }));
  const question = plainText(p.clinical_question);
  if (question) out.push(field('Clinical question', question));
  const design = String(p.study_design || '').trim();
  const loe = String(p.loe || '').trim();
  if (design) out.push(field('Study design', [t(loe ? `${design} (LOE ${loe})` : design)]));
  const setting = plainText(p.setting);
  if (setting) out.push(field('Population and setting', setting));

  for (const [label, html] of [['Synopsis', p.synopsis], ['Bottom-Line', p.bottom_line]]) {
    htmlToParagraphs(html).forEach((runs, i) => {
      const lead = i === 0 ? [t(`${label}: `, true)] : [];
      if (isTable(runs)) { // a Synopsis table, across the page (7.5 inches between half-inch margins)
        if (lead.length) out.push(para(lead, { spacing: { after: 40 } }));
        out.push(docxTable(runs.table, (cellRuns, { bold }) => richRuns(cellRuns.map(r => ({ ...r, bold: r.bold || bold })), POEM_SIZE), 10800),
          para([], { spacing: { after: 60 } }));
        return;
      }
      out.push(para([...lead, ...richRuns(runs, POEM_SIZE)], { spacing: { after: 60 } }));
    });
  }
  out.push(para([new TextRun({ text: DISCLAIMER, italics: true, size: POEM_SIZE })], { spacing: { before: 60, after: 60 } }));
  return out;
}

// PubMed IDs as links, separated by commas, after a "PubMed ID:" label.
function pmidRuns(pmids) {
  const list = [...new Set(pmids.map(x => String(x || '').trim()).filter(x => /^\d+$/.test(x) && Number(x)))];
  if (!list.length) return [];
  const out = [new TextRun({ text: list.length > 1 ? 'PubMed IDs: ' : 'PubMed ID: ', bold: true })];
  list.forEach((p, i) => { if (i) out.push(new TextRun({ text: ', ' })); out.push(link(p, pm.pubmedUrl(p))); });
  return out;
}
// A risk score or calculator: its name, then its ID and the PubMed IDs of its studies.
const itemEntry = (name, idLabel, id, pmids) => {
  const refs = pmidRuns(pmids);
  return [
    para([new TextRun({ text: name, bold: true })], { keepNext: true, keepLines: true, spacing: { before: 80, after: 20 } }),
    para([new TextRun({ text: `${idLabel}: `, bold: true }), new TextRun({ text: id }), ...(refs.length ? [new TextRun({ text: '     ' }), ...refs] : [])],
      { spacing: { after: 60 }, indent: { left: 360 } })
  ];
};
// The ID of a risk score: its Essential Evidence Plus number, or one of ours (decision-tools/numbers.js).
const toolEntry = found => {
  const tool = require('./routes/tools').tools.get(found.id) || { id: found.id };
  return itemEntry(found.title, 'Risk score ID', String(numberOf(tool)), [tool.evidence && tool.evidence.pmid]);
};
// A calculator is one presentation and disease; the PubMed IDs are those of its matching tests or findings.
const calculatorEntry = tests => {
  const byId = new Map(tests.map(x => [x.id, x]));
  return pair => {
    const all = pair.items.map(i => byId.get(i.id)).filter(Boolean);
    const nums = [...new Set(all.map(x => x.sxdxNum).filter(x => x !== null && x !== undefined))];
    return itemEntry(`${pair.symptom} \u2192 ${pair.disease}`, 'SxDxNum', nums.join(', ') || 'none',
      pair.items.filter(i => i.match).map(i => (byId.get(i.id) || {}).pmid));
  };
};

function articleEntry(a, n) {
  const refRuns = pm.amaRuns(a).map(r => new TextRun({ text: r.text, italics: r.italic }));
  const links = [new TextRun({ text: `PubMed ID: ${a.pmid}   ` }), link('Abstract', pm.pubmedUrl(a.pmid))];
  if (a.pmcid) links.push(new TextRun({ text: '   ' }), link('Full text', pm.pmcUrl(a.pmcid)));
  return [
    new Paragraph({
      spacing: { before: 100, after: 20 }, keepNext: true, indent: { left: 360, hanging: 360 },
      tabStops: [{ type: TabStopType.LEFT, position: 360 }],
      children: [new TextRun({ text: `${n}.\t` }), ...refRuns]
    }),
    new Paragraph({ spacing: { after: 100 }, indent: { left: 360 }, children: links })
  ];
}

// ---------- main ----------
// Readers get the PubMed part for these content areas only, from at most the last
// READER_MAX_PUBMED_YEARS years ("all" means all three), and Published POEMs only.
const READER_CONTENT_AREAS = ['guidelines', 'cochrane', 'systematic'];
const READER_MAX_PUBMED_YEARS = 10;

// params: { q, years (number or null), age (key), content ('all' or a content-area key), journals (boolean), reader }
async function generateEvidenceSummary({ q, years, pubmedYears, pubmed = true, age, content, journals, reader = false }) {
  const ageGroup = pm.findBy(pm.AGE_GROUPS, age) || pm.AGE_GROUPS[0];
  const poemResult = poemsForSummary({ q, years, ageCodes: ageGroup.poemCodes }, { reader });
  if (poemResult.error) return { error: poemResult.error };

  const allowed = reader ? pm.CONTENT_AREAS.filter(a => READER_CONTENT_AREAS.includes(a.key)) : pm.CONTENT_AREAS;
  const areas = !pubmed ? [] : content === 'all' ? allowed : [pm.findBy(allowed, content)].filter(Boolean);
  if (pubmed && !areas.length) return { error: 'Choose a content area.' };
  if (reader && (!pubmedYears || pubmedYears > READER_MAX_PUBMED_YEARS)) pubmedYears = READER_MAX_PUBMED_YEARS;
  const allAreasLabel = reader ? 'practice guidelines, Cochrane reviews and systematic reviews' : 'all content areas';
  const since = cutoffMonth(pubmedYears);

  const sections = [];
  for (const area of areas) {
    const term = pm.buildQuery(q, ageGroup.key, area, !!journals);
    const section = { area, term, count: 0, articles: [], error: null };
    try {
      const found = await pm.searchPubMed(term, since);
      section.count = found.count;
      section.articles = await pm.fetchArticles(found.ids);
    } catch (err) {
      section.error = err.message;
    }
    sections.push(section);
  }

  const children = [];
  const topic = String(q).replace(/\s+/g, ' ').trim();
  const span = n => (n ? `last ${n === 1 ? 'year' : n + ' years'}` : 'no limit');
  children.push(new Paragraph({ heading: HeadingLevel.TITLE,
    children: [new TextRun({ text: `Evidence Summary: ${topic}`, bold: true })] }));
  children.push(para([new TextRun({ text: 'Prepared: ', bold: true }),
    new TextRun({ text: new Date().toLocaleDateString('en-US', { year: 'numeric', month: 'long', day: 'numeric' }) })]));
  children.push(para([new TextRun({ text: 'POEMs limits: ', bold: true }),
    new TextRun({ text: `time span: ${span(years)}; age group: ${ageGroup.label}${ageGroup.poemCodes ? ' (includes POEMs with no age restriction)' : ''}` })]));
  children.push(para([
    new TextRun({ text: 'PubMed limits: ', bold: true }),
    new TextRun({ text: !pubmed ? 'PubMed was not searched' : `${ageGroup.label}; ${content === 'all' ? allAreasLabel : areas[0].label}; time span: ${span(pubmedYears)}; ${journals ? 'high yield journals only' : 'all journals'}` })
  ], { spacing: { after: 160 } }));

  // What was found: POEMs, the calculators and risk scores (matched as on the
  // Search tab; a calculator is one presentation and disease), and the PubMed articles.
  const n = x => x.toLocaleString();
  const calcQuery = compileQuery(q, true);
  const site = require('./routes/site-search');
  const calcFound = key => (calcQuery.error ? [] : site.searchCalculator(key, calcQuery, q));
  const riskFound = calcQuery.error ? [] : site.searchTools(calcQuery, q);
  const testFound = calcFound('diagnosticTests'), hpFound = calcFound('signsSymptoms');
  const riskScores = riskFound.length, testCalcs = testFound.length, hpCalcs = hpFound.length;
  const listed = sections.reduce((t, s) => t + s.articles.length, 0);
  const matched = sections.reduce((t, s) => t + (s.error ? 0 : s.count), 0);
  const line = (label, text, extra = []) => para([new TextRun({ text: `${label}: `, bold: true }), new TextRun({ text }), ...extra], { spacing: { after: 40 } });
  children.push(new Paragraph({ heading: HeadingLevel.HEADING_2, children: [new TextRun({ text: 'Summary', bold: true })] }));
  children.push(line('POEMs', poemResult.total > poemResult.poems.length
    ? `${n(poemResult.total)} (the ${n(poemResult.poems.length)} most recent are included)` : n(poemResult.total)));
  children.push(line('Risk scores', n(riskScores)));
  children.push(line('Diagnostic test calculators', n(testCalcs)));
  children.push(line('History & physical calculators', n(hpCalcs)));
  if (pubmed) children.push(line('PubMed articles', `${n(listed)} listed${matched > listed ? ` (${n(matched)} matched the searches)` : ''}   `,
    [new InternalHyperlink({ anchor: 'pubmed-results', children: [new TextRun({ text: 'Go to the PubMed results', color: '0563C1', underline: {} })] })]));
  if (riskScores || testCalcs || hpCalcs) {
    children.push(para([new TextRun({ text: `Search POEMs+Answers for “${topic}” to open the risk scores and calculators.`, italics: true })], { spacing: { after: 240 } }));
  } else {
    children.push(para([], { spacing: { after: 200 } }));
  }

  // 1. POEMs
  const poems = poemResult.poems;
  children.push(new Paragraph({ heading: HeadingLevel.HEADING_1,
    children: [new TextRun({ text: `POEMs (${poemResult.total.toLocaleString()})`, bold: true })] }));
  if (!poems.length) {
    children.push(para([new TextRun({ text: 'No POEMs matched this search.', italics: true })]));
  } else {
    if (poemResult.total > poems.length) {
      children.push(para([new TextRun({ text: `Showing the ${poems.length} most recent of ${poemResult.total.toLocaleString()} matching POEMs.`, italics: true })]));
    }
    for (const section of groupBySupertype(poems)) {
      children.push(new Paragraph({ heading: HeadingLevel.HEADING_2, children: [new TextRun({ text: section.heading, bold: true })] }));
      for (const group of section.groups) {
        children.push(new Paragraph({ heading: HeadingLevel.HEADING_3,
          children: [new TextRun({ text: `${group.heading} (${group.items.length})`, bold: true })] }));
        group.items.forEach(p => children.push(...poemEntry(p)));
      }
    }
  }

  // 2. Risk scores and calculators, best match first, with their IDs
  const panels = require('./calculator-data').get().panels;
  const testsOf = key => (panels.find(p => p.key === key) || { tests: [] }).tests;
  for (const [heading, found, entry] of [
    ['Risk scores', riskFound, toolEntry],
    ['Diagnostic test calculators', testFound, calculatorEntry(testsOf('diagnosticTests'))],
    ['History & physical calculators', hpFound, calculatorEntry(testsOf('signsSymptoms'))]
  ]) {
    if (!found.length) continue;
    children.push(new Paragraph({ heading: HeadingLevel.HEADING_1, children: [new TextRun({ text: `${heading} (${n(found.length)})`, bold: true })] }));
    found.forEach(x => children.push(...entry(x)));
  }

  // 3. PubMed (unless it was not searched)
  if (pubmed) {
    const yearsSearched = pubmedYears ? `last ${pubmedYears} year${pubmedYears === 1 ? '' : 's'}` : 'no time limit';
    children.push(new Paragraph({ heading: HeadingLevel.HEADING_1, pageBreakBefore: true,
      children: [new Bookmark({ id: 'pubmed-results', children: [new TextRun({ text: `PubMed literature (${yearsSearched})`, bold: true })] })] }));
    const limits = [];
    if (ageGroup.key !== 'all') limits.push(`Age group: ${ageGroup.label}`);
    if (content !== 'all') limits.push(`Content area: ${areas[0].label}`);
    if (journals) limits.push('High yield journals only');
    if (limits.length) children.push(para([new TextRun({ text: limits.join('; '), bold: true })]));
    children.push(para([new TextRun({ text: `Articles from PubMed, most recent first (up to ${pm.MAX_PER_CATEGORY} per content area).`, italics: true })]));
    for (const s of sections) {
      const shown = s.articles.length;
      const counts = s.error ? '' : ` (${shown === s.count ? shown : `${shown} of ${s.count.toLocaleString()}`})`;
      children.push(new Paragraph({ heading: HeadingLevel.HEADING_2, children: [new TextRun({ text: `${s.area.label}${counts}`, bold: true })] }));
      if (journals && s.area.ignoreJournalLimit) {
        children.push(para([new TextRun({ text: 'The high yield journal limit does not apply to this search.', italics: true })]));
      }
      if (s.error) {
        children.push(para([new TextRun({ text: `This search could not be completed: ${s.error}`, italics: true })]));
        continue;
      }
      if (!shown) {
        children.push(para([new TextRun({ text: 'No articles found.', italics: true })]));
      } else {
        s.articles.forEach((a, i) => children.push(...articleEntry(a, i + 1)));
      }
      children.push(para([link('View this search in PubMed', pm.pubmedSearchUrl(s.term))], { spacing: { before: 60, after: 160 } }));
    }
  }

  const doc = new Document({
    creator: 'POEMs+Answers',
    title: `Evidence Summary: ${topic}`,
    styles: {
      default: { document: { run: { font: 'Arial', size: 18 } } }, // 9 point body text
      paragraphStyles: [
        { id: 'Title', name: 'Title', basedOn: 'Normal', next: 'Normal', quickFormat: true,
          run: { font: 'Arial', size: 32, bold: true, color: '000000' }, paragraph: { spacing: { after: 160 } } },
        { id: 'Heading1', name: 'Heading 1', basedOn: 'Normal', next: 'Normal', quickFormat: true,
          run: { font: 'Arial', size: 26, bold: true, color: '000000' },
          paragraph: { spacing: { before: 240, after: 120 }, keepNext: true, outlineLevel: 0 } },
        { id: 'Heading2', name: 'Heading 2', basedOn: 'Normal', next: 'Normal', quickFormat: true,
          run: { font: 'Arial', size: 22, bold: true, color: '000000' },
          paragraph: { spacing: { before: 200, after: 80 }, keepNext: true, outlineLevel: 1 } },
        { id: 'Heading3', name: 'Heading 3', basedOn: 'Normal', next: 'Normal', quickFormat: true,
          run: { font: 'Arial', size: 20, bold: true, color: '000000' },
          paragraph: { spacing: { before: 160, after: 40 }, keepNext: true, outlineLevel: 2 } }
      ]
    },
    sections: [{
      properties: { page: { size: { width: 12240, height: 15840 }, margin: { top: 720, right: 720, bottom: 720, left: 720, header: 360, footer: 360 } } }, // half-inch margins; header and footer a quarter inch from the edge
      headers: { default: new Header({ children: [new Paragraph({ children: [new TextRun({
        text: `Evidence Summary — ${topic.length > 90 ? topic.slice(0, 90) + '…' : topic}`, size: 16, color: '666666' })] })] }) },
      footers: { default: new Footer({ children: [new Paragraph({ alignment: AlignmentType.CENTER, children: [
        new TextRun({ text: 'Page ', size: 16, color: '666666' }),
        new TextRun({ children: [PageNumber.CURRENT], size: 16, color: '666666' }),
        new TextRun({ text: ' of ', size: 16, color: '666666' }),
        new TextRun({ children: [PageNumber.TOTAL_PAGES], size: 16, color: '666666' })
      ] })] }) },
      children
    }]
  });
  return { buffer: await Packer.toBuffer(doc), sections, poemTotal: poemResult.total };
}

module.exports = { generateEvidenceSummary, groupBySupertype, SUPERTYPES, SECTIONS };
