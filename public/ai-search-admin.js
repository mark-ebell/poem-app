// Administrator card in the Upload tab: the AI help with searching (routes/admin.js;
// ai-enrich.js, ai-semantic.js, ai-query.js). Shows how far each part has got, and starts
// the enrichment batch or the embeddings.
const $ = id => document.getElementById(id);
const esc = s => String(s ?? '').replace(/[&<>"]/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[c]));
const when = iso => (iso ? new Date(iso).toLocaleString([], { dateStyle: 'medium', timeStyle: 'short' }) : '');
const NAMES = { poem: 'POEMs', chapter: 'Chapters', tool: 'Risk scores' };

let api, started = false;

export function loadAiSearchAdmin(apiFn) {
  api = apiFn;
  $('aiSearchAdmin').classList.remove('hidden');
  if (started) return;
  started = true;
  $('aiSearchAdmin').addEventListener('toggle', () => { if ($('aiSearchAdmin').open) refresh(); });
  $('aiSearchEnrich').addEventListener('click', async () => {
    if (!confirm('Send every item without extra search terms to Claude now? The first time this is about 9,500 items and costs roughly $1-2; results usually arrive within an hour.')) return;
    run('/admin/ai-search/enrich', d => (d.started.submitted
      ? `Sent ${d.started.submitted.toLocaleString()} items. Results are collected automatically, usually within an hour.`
      : 'Every item already has extra search terms.'));
  });
  $('aiSearchCheck').addEventListener('click', () => run('/admin/ai-search/check', d => (d.checked.enriched
    ? `Collected extra search terms for ${d.checked.enriched.toLocaleString()} items.` : 'No batch has finished since the last check.')));
  $('aiSearchEmbed').addEventListener('click', () => run('/admin/ai-search/embed',
    () => 'Describing the items in the background; this can take several minutes. Open this card again later to see the counts.'));
}

async function run(path, message) {
  status('Working...');
  document.querySelectorAll('#aiSearchAdmin button').forEach(b => { b.disabled = true; });
  try {
    const data = await api(path, { method: 'POST', body: {} });
    show(data);
    status(message(data));
  } catch (err) {
    status(err.message);
  } finally {
    document.querySelectorAll('#aiSearchAdmin button').forEach(b => { b.disabled = false; });
  }
}

async function refresh() {
  try { show(await api('/admin/ai-search')); } catch (err) { $('aiSearchAdminBody').innerHTML = `<p class="error-msg">${esc(err.message)}</p>`; }
}

function show({ enrich, semantic, rewrite, anthropicKey }) {
  const rows = Object.entries(enrich.kinds).map(([kind, k]) => `<tr><td>${NAMES[kind] || kind}</td>
    <td>${k.total.toLocaleString()}</td><td>${k.enriched.toLocaleString()}</td>
    <td>${semantic.enabled ? (semantic.kinds[kind] || 0).toLocaleString() : '-'}</td></tr>`).join('');
  const batches = enrich.batches.length ? `<p class="hint">Recent batches: ${enrich.batches.map(b =>
    `${esc(when(b.submitted_at))}, ${b.job === 'summary' ? 'summaries' : 'search terms'} for ${b.n.toLocaleString()} items, ${b.status === 'submitted' ? '<b>in progress</b>' : `finished ${esc(when(b.finished_at))}`}${b.note ? ` (${esc(b.note)})` : ''}`).join('; ')}.</p>` : '';
  $('aiSearchAdminBody').innerHTML = `
    <div class="reader-admin-wrap"><table class="reader-admin-table">
      <thead><tr><th></th><th>Items</th><th>With extra search terms</th><th>Described for search by meaning</th></tr></thead>
      <tbody>${rows}</tbody></table></div>
    ${batches}
    <p class="hint">Extra search terms: ${anthropicKey ? `model ${esc(enrich.model)}; new and changed items are sent daily ${enrich.auto ? 'once a first run has finished' : '<b>is off</b> (AI_ENRICH_AUTO=off)'}.` : '<b>no Anthropic API key on Render.</b>'}
      Search by meaning: ${semantic.enabled ? `on (${esc(semantic.model)}); ${semantic.searchesToday.toLocaleString()} new searches described today.` : '<b>off</b>: add VOYAGE_API_KEY on Render.'}
      Short POEM summaries (the down arrow in the search results): ${enrich.summaries.done.toLocaleString()} of ${enrich.summaries.total.toLocaleString()} POEMs${enrich.summaries.auto ? '; new and changed POEMs are sent daily' : ' (<b>off</b>: AI_SUMMARY=off)'}.
      Rewriting searches that find little: ${rewrite.on ? `on; ${rewrite.today.toLocaleString()} rewritten today.` : '<b>off</b>.'}</p>`;
}

function status(text) { $('aiSearchStatus').textContent = text; }
