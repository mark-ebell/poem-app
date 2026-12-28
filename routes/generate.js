const express = require('express');
const { requireEditor } = require('../auth');
const { checkPmid, doisIn } = require('../pmid-check');
const poemPrompt = require('../poem-prompt');
const db = require('../db');

// The prompt is in poem-prompt.js (an administrator can change it on the Upload tab).
const router = express.Router();
const MAX_TOKENS = Number(process.env.DRAFT_MAX_TOKENS) || 16000;

// The citation with any DOI Claude wrote replaced by the full link at the end.
function withDoi(ref, doi) {
  const bare = String(ref).replace(/\s*(?:doi:\s*|https?:\/\/(?:dx\.)?doi\.org\/)10\.\d{4,9}\/\S+/gi, '').trim();
  return `${bare}${/[.?!]$/.test(bare) ? '' : '.'} https://doi.org/${doi}`;
}

router.post('/', requireEditor, async (req, res) => {
  const apiKey = process.env.ANTHROPIC_API_KEY;
  if (!apiKey) {
    return res.status(500).json({ error: 'The server is not configured with an Anthropic API key. Ask the app administrator to set ANTHROPIC_API_KEY.' });
  }
  const text = (req.body && req.body.text) || '';
  if (!text.trim()) {
    return res.status(400).json({ error: 'No article text was provided.' });
  }

  // The POET writing (the signed-in editor): their own POEMs show Claude their style (poem-prompt.js).
  const me = db.prepare('SELECT display_name FROM users WHERE username = ?').get(req.session.username);
  const poet = me ? me.display_name : null;
  const { system, examples } = poemPrompt.promptFor(poet, text);

  try {
    // Claude thinks before it writes, and the thinking counts toward max_tokens: a dense article
    // can use several thousand tokens before the draft starts, so the limit leaves room for both.
    // If a draft is cut off anyway, it is tried once more with less thinking.
    let data;
    for (const effort of ['high', 'low']) {
      const resp = await fetch('https://api.anthropic.com/v1/messages', {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          'x-api-key': apiKey,
          'anthropic-version': '2023-06-01'
        },
        body: JSON.stringify({
          model: 'claude-sonnet-5',
          max_tokens: MAX_TOKENS,
          output_config: { effort },
          system,
          messages: [{ role: 'user', content: `Here is the full text of the research article:\n\n${text}` }]
        })
      });

      if (!resp.ok) {
        const errBody = await resp.text();
        console.error('Anthropic API error', resp.status, errBody);
        return res.status(502).json({ error: `Anthropic API error (${resp.status}). Check the server logs for details.` });
      }

      data = await resp.json();
      console.log(`Draft POEM: effort ${effort}, article ${text.length} characters, ${data.usage && data.usage.output_tokens} output tokens, ${data.stop_reason}`);
      if (data.stop_reason !== 'max_tokens') break;
    }
    const draft = data.content.map(block => block.text || '').join('').trim();
    if (data.stop_reason === 'max_tokens') {
      return res.status(502).json({ error: 'The draft was cut off twice because it ran too long. Trying again is unlikely to help: please send the PDF to the app administrator.' });
    }
    // The PubMed ID is looked up in PubMed and checked against the article (pmid-check.js).
    const line = label => (new RegExp(`^${label}:\\s*(.*)$`, 'im').exec(draft) || [])[1] || '';
    const pmidCheck = await checkPmid({ text, claudeId: line('PubMed ID'), reference: line('Reference') });
    let fixed = /^PubMed ID:.*$/im.test(draft)
      ? draft.replace(/^PubMed ID:.*$/im, `PubMed ID: ${pmidCheck.pmid}`)
      : `${draft}\n\nPubMed ID: ${pmidCheck.pmid}`;
    const a = pmidCheck.article;
    // The Reference ends with the article's DOI as a link (Mark, 2026-11-27): from PubMed when
    // the article was found there, otherwise the first DOI printed in the PDF.
    const doi = (a && a.doi) || doisIn(text)[0] || '';
    if (doi) fixed = fixed.replace(/^(Reference:[ \t]*)(.*)$/im, (m, label, ref) => `${label}${withDoi(ref, doi)}`);
    res.json({
      draft: fixed,
      style: examples.length ? { poet, count: examples.length } : null,
      pmidCheck: { status: pmidCheck.status, pmid: pmidCheck.pmid, claudeId: pmidCheck.claudeId,
        article: a ? { title: a.title, journal: a.journal, year: a.year } : null }
    });
  } catch (err) {
    console.error('Generate request failed', err);
    res.status(502).json({ error: 'Could not reach the Anthropic API.' });
  }
});

module.exports = router;
module.exports.withDoi = withDoi;
