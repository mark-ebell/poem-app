// Fills in the PubMed details (citation, authors, title...) of the sources of the text drafts
// in chapter-text-drafts, from each source's PMID.   node scripts/chapter-draft-sources.js [ids]
const fs = require('fs');
const path = require('path');
const pm = require('../pubmed');
const { formatAuthors } = require('../chapter-xml-write');
const DIR = path.join(__dirname, '..', 'chapter-text-drafts');
(async () => {
  const ids = process.argv.slice(2);
  for (const f of (ids.length ? ids.map(i => `${i}.json`) : fs.readdirSync(DIR).filter(x => x.endsWith('.json')))) {
    const file = path.join(DIR, f), d = JSON.parse(fs.readFileSync(file, 'utf8'));
    const need = d.sources.filter(s => s.pmid);
    const got = new Map((await pm.fetchArticles(need.map(s => s.pmid))).map(a => [a.pmid, a]));
    for (const s of need) {
      const a = got.get(String(s.pmid));
      if (!a) { console.log(`${f}: PMID ${s.pmid} not found`); continue; }
      s.citation = pm.amaRuns(a).map(r => r.text).join('');
      s.meta = { authors: formatAuthors(a.authors), title: a.title, source: a.journal, pubdate: a.year, volume: a.volume, pages: a.pages };
      console.log(`${f} ${s.id}: ${s.citation}`);
    }
    fs.writeFileSync(file, `${JSON.stringify(d, null, 2)}\n`);
  }
})();
