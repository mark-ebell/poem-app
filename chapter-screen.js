// Screening of the PubMed abstracts found for a chapter update, before Claude Opus reads them
// (chapter-update.js gatherEvidence). Claude Haiku 5.5, the least expensive model, reads each
// abstract with the chapter's title and search terms and keeps only those that could matter for
// the chapter in primary care; Opus then reviews the chapter against far fewer abstracts, which
// costs much less (and leaves it less to wade through). POEMs are not screened: they are already
// chosen for primary care.
//
// About a cent per chapter. Systematic reviews of diagnostic accuracy on the chapter's topic are
// always kept (Mark, 2026-12-04). If screening fails for any reason, every abstract is kept, so
// an update never loses evidence because of it. CHAPTER_SCREEN=off on Render turns it off.
const Anthropic = require('@anthropic-ai/sdk');

const MODEL = 'claude-haiku-5-5';
const PER_CALL = 25;     // abstracts per request
const AT_ONCE = 3;       // requests at the same time
const ABSTRACT_CHARS = 2000;

const SYSTEM = `You screen newly published research for the editors of Essential Evidence, an evidence-based clinical reference for primary care clinicians. You are given the title and search terms of one chapter and a numbered list of PubMed abstracts found by searching for the chapter's topic. Decide for each abstract whether a senior physician editor updating this chapter should read it.

Keep an abstract when it is about this chapter's topic AND could change or add to what a primary care clinician needs to know:
- practice guidelines and consensus statements from recognized organizations;
- systematic reviews and meta-analyses, including Cochrane reviews;
- randomized trials with patient-oriented outcomes (death, illness, symptoms, function, quality of life, harms);
- studies of diagnosis: diagnostic accuracy (sensitivity, specificity, likelihood ratios), clinical decision rules and risk scores, and their validation;
- studies of prognosis, natural history, risk factors and screening that would inform patient care.

Systematic reviews, meta-analyses and practice guidelines: keep every one whose main subject is this chapter's condition, whatever its age group, setting or conclusion (even one that finds little evidence or calls for more research), and leave one out only if its main subject is something else. In particular, always keep a systematic review or meta-analysis of diagnostic accuracy for this chapter's condition, even if the test is mainly used outside primary care.

Primary care includes children, adolescents, pregnant patients and older adults: a study in any of these groups counts.

Leave out:
- abstracts not really about this chapter's topic (they only mention it in passing, or match a search word by chance);
- laboratory, animal, genetic, imaging-technique or other basic research;
- study protocols, case reports, small case series, editorials, commentaries and narrative reviews;
- studies with only disease-oriented or surrogate outcomes (blood levels, imaging findings, biomarkers) and no patient-oriented outcome or diagnostic accuracy;
- procedures and treatments used only by specialists in hospital, unless they change referral, diagnosis or follow-up in primary care;
- very small or clearly low-quality studies.

When unsure whether an on-topic study could matter, keep it. Return a decision for every number given.`;

const SCHEMA = {
  type: 'object',
  additionalProperties: false,
  required: ['decisions'],
  properties: {
    decisions: {
      type: 'array',
      items: {
        type: 'object',
        additionalProperties: false,
        required: ['n', 'keep'],
        properties: { n: { type: 'integer' }, keep: { type: 'boolean' } }
      }
    }
  }
};

const enabled = () => process.env.CHAPTER_SCREEN !== 'off' && !!process.env.ANTHROPIC_API_KEY;

// Screens one group of abstracts; returns the set of their indexes to keep (all of them if the
// answer can't be had or read).
async function screenGroup(client, header, group) {
  const list = group.map((e, i) => `[${i + 1}] (${e.kind}) ${e.citation}\n${String(e.abstract).slice(0, ABSTRACT_CHARS)}`).join('\n\n');
  try {
    const resp = await client.messages.create({
      model: MODEL,
      max_tokens: 2000,
      thinking: { type: 'disabled' },
      system: SYSTEM,
      messages: [{ role: 'user', content: `${header}\n\n<abstracts>\n${list}\n</abstracts>` }],
      output_config: { format: { type: 'json_schema', schema: SCHEMA } }
    }, { timeout: 60000, maxRetries: 2 });
    if (resp.stop_reason === 'refusal' || resp.stop_reason === 'max_tokens') return { keep: new Set(group.map((_, i) => i)), usage: resp.usage, ok: false };
    const { decisions } = JSON.parse(resp.content.filter(c => c.type === 'text').map(c => c.text).join(''));
    const dropped = new Set(decisions.filter(d => d.keep === false).map(d => d.n - 1));
    // Anything Haiku gave no decision for is kept.
    return { keep: new Set(group.map((_, i) => i).filter(i => !dropped.has(i))), usage: resp.usage, ok: true };
  } catch (err) {
    console.warn(`Chapter screening: a group was kept unscreened (${err.message})`);
    return { keep: new Set(group.map((_, i) => i)), usage: null, ok: false };
  }
}

// evidence: [{ kind, citation, abstract, ... }] from PubMed. Returns { kept, dropped, screened }:
// screened is false when screening is off or could not run at all.
async function screenEvidence(evidence, title, terms) {
  if (!enabled() || evidence.length === 0) return { kept: evidence, dropped: [], screened: false };
  const client = new Anthropic();
  const header = `<chapter title="${String(title).replace(/"/g, "'")}">\nSearch terms: ${terms}\n</chapter>`;
  const groups = [];
  for (let i = 0; i < evidence.length; i += PER_CALL) groups.push(evidence.slice(i, i + PER_CALL));
  const results = new Array(groups.length);
  let next = 0;
  await Promise.all(Array.from({ length: Math.min(AT_ONCE, groups.length) }, async () => {
    while (next < groups.length) {
      const g = next++;
      results[g] = await screenGroup(client, header, groups[g]);
    }
  }));
  const kept = [], dropped = [];
  let tokensIn = 0, tokensOut = 0;
  groups.forEach((group, g) => {
    group.forEach((e, i) => (results[g].keep.has(i) ? kept : dropped).push(e));
    if (results[g].usage) { tokensIn += results[g].usage.input_tokens; tokensOut += results[g].usage.output_tokens; }
  });
  console.log(`Chapter screening "${title}": kept ${kept.length} of ${evidence.length} abstracts; Haiku tokens in ${tokensIn}, out ${tokensOut}`);
  return { kept, dropped, screened: results.some(r => r.ok) };
}

module.exports = { screenEvidence, enabled, MODEL, SYSTEM };
