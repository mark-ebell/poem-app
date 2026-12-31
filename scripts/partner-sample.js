// Makes the sample package for Teton Data Systems (STAT!Ref) on this computer:
//   node scripts/partner-sample.js "<output folder>"
// Nothing is sent. The folder must not exist yet.
const fs = require('fs');
const path = require('path');
const out = process.argv[2];
if (!out) { console.error('Usage: node scripts/partner-sample.js "<output folder>"'); process.exit(1); }
if (fs.existsSync(out)) { console.error(`${out} already exists.`); process.exit(1); }
const { exportContent } = require('../content-export');
const store = require('../chapter-store');

const chapters = ['eee0001', 'eee0471', 'eee0028', 'eee0427', 'eee0662'];
const links = { diagnosticTests: new Set(), signsSymptoms: new Set() };
for (const id of chapters) {
  const xml = store.liveXml(id).xml;
  for (const m of xml.matchAll(/<Dx_ID>(\d+)|eep-dx\/(\d+)/g)) links.diagnosticTests.add(Number(m[1] || m[2]));
  for (const m of xml.matchAll(/<HP_ID>(\d+)|eep-hp\/(\d+)/g)) links.signsSymptoms.add(Number(m[1] || m[2]));
}
const { files, problems, records } = exportContent(out, {
  chapters,
  poems: [139529, 305723, 369550, 304290, 316478, 373234, 379642, 210520, 160544, 417],
  calculators: (t, panel) => links[panel.key].has(t.sxdxNum),
  tools: ['wells-dvt', 'warfarin-kovacs', 'id-migraine', 'aortic-dissection', 'prevent']
});
const n = {};
files.forEach(f => { n[f[0]] = (n[f[0]] || 0) + 1; });
console.log(n, `${records.length} calculators (${records.filter(r => r.kind === 'multilevel').length} multilevel)`);
console.log(problems.length ? `Problems:\n${problems.join('\n')}` : 'No problems.');

// The cover page for the partner's technical team.
const esc = s => String(s).replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;');
const list = type => files.filter(f => f[0] === type).map(f => `<li><a href="${encodeURI(f[5])}">${esc(f[2] || f[5])}</a>${f[1] ? ` <span>(${esc(f[1])})</span>` : ''}</li>`).join('\n');
fs.writeFileSync(path.join(out, 'Start here.html'), `<!DOCTYPE html>
<html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width, initial-scale=1"><title>InfoRetriever sample content package</title>
<style>body{font:16px/1.5 -apple-system,"Segoe UI",Helvetica,Arial,sans-serif;max-width:820px;margin:32px auto;padding:0 20px;color:#1b1f23}h1{font-size:1.6rem}h2{font-size:1.2rem;margin-top:28px}table{border-collapse:collapse;width:100%}td,th{border-bottom:1px solid #dcdfe4;padding:6px 8px;text-align:left;vertical-align:top}code{background:#f1f3f6;padding:1px 4px}span{color:#59616e}</style></head><body>
<h1>InfoRetriever sample content package</h1>
<p>Center for Primary Care Evidence Inc. This sample shows the proposed format for the content files. It is for evaluation only, not for publication.</p>
<h2>What is in it</h2>
<table><tr><th>Folder</th><th>Contents</th></tr>
<tr><td><code>chapters</code></td><td>One XML file per chapter, in the same format and with the same ID numbers as before. Pictures are in <code>chapters/images</code>; their names are in lower case, although some chapters refer to them in capitals. Algorithms are no longer images: their boxes and arrows are in the XML (<code>&lt;cell&gt;</code> and <code>&lt;path&gt;</code>), and each is also a web page in <code>chapters/algorithms</code>, named by its chapter and figure ID (for example <code>eee0028-fig001.html</code>), that needs nothing else. The authors' phone numbers, email and street addresses have been emptied.</td></tr>
<tr><td><code>poems</code></td><td>One XML file per POEM, named by its ID number. The synopsis and bottom line are HTML.</td></tr>
<tr><td><code>calculators</code></td><td>One JSON file with the ${records.length} calculators the sample chapters link to, and a file of expected results.</td></tr>
<tr><td><code>decision-tools</code></td><td>Each tool is one web page that needs nothing else: no server, database or internet connection. <code>tool-links.csv</code> shows which page each chapter link opens.</td></tr>
<tr><td><code>manifest.csv</code></td><td>Every content file, with its checksum, whether it is new, changed or withdrawn, and the credit line to display.</td></tr></table>
<h2>Links in the chapters</h2>
<table><tr><th>Address or element</th><th>Goes to</th></tr>
<tr><td><code>info:wiley/eep-eee/28</code></td><td>Chapter <code>eee0028</code></td></tr>
<tr><td><code>info:wiley/eep-poem/417</code></td><td>POEM 417</td></tr>
<tr><td><code>info:wiley/eep-dx/72</code>, <code>&lt;Dx_ID&gt;72</code></td><td>The diagnostic test calculators whose <code>chapterLinkNumber</code> is 72 (usually several)</td></tr>
<tr><td><code>info:wiley/eep-hp/64</code>, <code>&lt;HP_ID&gt;64</code></td><td>The sign and symptom calculators whose <code>chapterLinkNumber</code> is 64</td></tr>
<tr><td><code>info:wiley/eep-rule/23</code></td><td>Decision tool 23, in <code>tool-links.csv</code></td></tr>
<tr><td><code>info:poemsanswers/risk-score/stop-bang</code></td><td>A newer decision tool with no number: its name, in <code>tool-links.csv</code></td></tr></table>
<p>Most linked chapters and POEMs are not in this sample. Links to decision tools that have been retired are already taken out of the chapters.</p>
<h2>How the calculators work</h2>
<p>With a pretest probability <i>p</i> (as a fraction) and a likelihood ratio <i>LR</i>:</p>
<p><code>odds = p / (1 - p) &times; LR</code><br><code>post-test probability = odds / (1 + odds)</code></p>
<p>A <code>binary</code> calculator has a positive and a negative likelihood ratio. A <code>multilevel</code> one has a likelihood ratio for each result. The user can change the pretest probability, which starts at <code>defaultPretestPercent</code>. Limit <i>p</i> to between 0.0001 and 0.9999. The IDs beginning DT and SS are placeholders in this sample; the first full delivery will have permanent ones.</p>
<h2>Chapters</h2><ul>${list('chapter')}</ul>
<h2>Algorithms</h2><ul>${list('algorithm')}</ul>
<h2>POEMs</h2><ul>${list('poem')}</ul>
<h2>Decision support tools</h2><ul>${list('decision tool')}</ul>
<h2>Questions for you</h2>
<ol><li>Can you load the chapters in this format, as you did before?</li><li>Do these formats suit you for POEMs and calculators? If not, what did you receive before?</li><li>Can STAT!Ref display the decision tools as these web pages?</li><li>Each month, would you like everything or only the changes?</li><li>Do you support SFTP, and do you limit access by IP address?</li></ol>
</body></html>
`);
