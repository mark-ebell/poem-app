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
function toolNumber(href) {
  let m = /^info:wiley\/eep-rule\/(\d+)/.exec(href);
  if (m) return m[1];
  m = /essentialevidenceplus\.com\/Home\/Decision_Support_Tools\?id=([\w+/=]+)/i.exec(href);
  if (!m) return null;
  return /^\d+$/.test(m[1]) ? m[1] : Buffer.from(m[1], 'base64').toString('latin1').match(/^\d+$/)?.[0] || null;
}
const isRetired = href => retired.has(toolNumber(href));

function withoutRetiredLinks(xml) {
  return xml
    .replace(/<resourceLink\b[^>]*\bhref="([^"]*)"[^>]*>((?:(?!<\/?resourceLink\b)[\s\S])*)<\/resourceLink>/g, (all, href, words) => (isRetired(href) ? words : all))
    // A reference keeps its number and its citations: only the address goes.
    .replace(/(<accessionId\b[^>]*?)\s+href="([^"]*)"/g, (all, start, href) => (isRetired(href) ? start : all));
}

module.exports = { withoutRetiredLinks, retired };
