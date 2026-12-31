// Takes the links to retired decision tools out of a chapter's XML. The words stay; only
// the link goes. A tool is retired when decision-tools/excluded.json lists its EE+ number
// and no tool here has that number. chapter-store.js runs this each time it reads a
// chapter, so it also covers chapters saved in the Edit Chapter tab, chapters in a new
// export, and tools retired later.
const fs = require('fs');
const path = require('path');
const DIR = path.join(__dirname, 'decision-tools');
const live = new Set(fs.readdirSync(path.join(DIR, 'tools')).filter(f => f.endsWith('.js')).map(f => String(require(path.join(DIR, 'tools', f)).eeId)));
const retired = new Set(Object.entries(require('./decision-tools/excluded.json'))
  .filter(([n, e]) => e.decision === 'retired' && !live.has(n)).map(([n]) => n));

// The tool's number in a link: info:wiley/eep-rule/24, or a page of the old EE+ website
// (Decision_Support_Tools?id=24, where the number may be written in base64).
function pageNumber(href, page) {
  const m = new RegExp(`essentialevidenceplus\\.com/Home/${page}\\?id=([\\w+/=]+)`, 'i').exec(href);
  if (!m) return null;
  return /^\d+$/.test(m[1]) ? m[1] : Buffer.from(m[1], 'base64').toString('latin1').match(/^\d+$/)?.[0] || null;
}
const toolNumber = href => (/^info:wiley\/eep-rule\/(\d+)/.exec(href) || [])[1] || pageNumber(href, 'Decision_Support_Tools');
const isRetired = href => retired.has(toolNumber(href));

// Links to pages of the old EE+ website (closed 2026-12-31) in the form the chapters use for
// links within the app, which chapter-convert.js turns into links to the risk score, the
// chapter or the calculator. An address with no page here loses its link; the words stay.
let chapterIds = null;
const isChapter = n => {
  chapterIds = chapterIds || new Set(JSON.parse(fs.readFileSync(path.join(__dirname, 'chapters', 'index.json'), 'utf8')).map(c => c.id));
  return chapterIds.has(`eee${n.padStart(4, '0')}`);
};
function appAddress(href) {
  let n;
  if ((n = pageNumber(href, 'Decision_Support_Tools'))) return `info:wiley/eep-rule/${n}`;
  if ((n = pageNumber(href, 'Essential_Evidence_Topics')) && isChapter(n)) return `info:wiley/eep-topic/${n}`;
  if ((n = pageNumber(href, 'Diagnostic_Test_Calculators'))) return `info:wiley/eep-dx/${n}`;
  return null;
}
const withAppLinks = xml => xml.replace(/<resourceLink\b[^>]*\bhref="([^"]*essentialevidenceplus\.com[^"]*)"[^>]*>((?:(?!<\/?resourceLink\b)[\s\S])*)<\/resourceLink>/gi,
  (all, href, words) => { const to = appAddress(href); return to ? `<resourceLink href="${to}">${words}</resourceLink>` : words; });

function withoutRetiredLinks(xml) {
  return withAppLinks(xml)
    .replace(/<resourceLink\b[^>]*\bhref="([^"]*)"[^>]*>((?:(?!<\/?resourceLink\b)[\s\S])*)<\/resourceLink>/g, (all, href, words) => (isRetired(href) ? words : all))
    // A reference keeps its number and its citations: only the address goes.
    .replace(/(<accessionId\b[^>]*?)\s+href="([^"]*)"/g, (all, start, href) => (isRetired(href) ? start : all));
}

module.exports = { withoutRetiredLinks, retired };
