// Administrator card in the Upload tab: the prompt that writes draft POEMs (routes/admin.js,
// poem-prompt.js). Save keeps a new version (refused if a field label is missing); "Restore
// the built-in prompt" goes back to the one in the code. Earlier versions can be loaded back
// into the box from the list and saved again.
const $ = id => document.getElementById(id);
const esc = s => String(s ?? '').replace(/[&<>"]/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[c]));
const when = iso => (iso ? new Date(iso).toLocaleString([], { dateStyle: 'medium', timeStyle: 'short' }) : '');

let api, started = false, state = null;

export function loadPromptAdmin(apiFn) {
  api = apiFn;
  $('promptAdmin').classList.remove('hidden');
  if (started) return;
  started = true;
  $('promptAdmin').addEventListener('toggle', () => { if ($('promptAdmin').open && !state) refresh(); });
  $('promptAdminSave').addEventListener('click', () => send({ text: $('promptAdminText').value }, 'Saved. The next draft will use this prompt.'));
  $('promptAdminDefault').addEventListener('click', () => {
    if (!state || !state.custom) return status('The built-in prompt is already in use.');
    if (confirm('Go back to the built-in prompt? Your saved version stays in the list below.')) {
      send({ useDefault: true }, 'The built-in prompt is in use again.');
    }
  });
  $('promptAdminStyle').addEventListener('change', async e => {
    const on = e.target.checked;
    try {
      show(await api('/admin/poem-style', { method: 'POST', body: { on } }), false);
      status(on ? "Drafts will be written in each POET's style." : 'Drafts will use the prompt alone, with no example POEMs.');
    } catch (err) {
      e.target.checked = !on;
      status(err.message);
    }
  });
  $('promptAdminRevert').addEventListener('click', () => { if (state) { $('promptAdminText').value = state.text; status(''); } });
  $('promptAdminHistory').addEventListener('click', e => {
    const b = e.target.closest('button[data-version]');
    if (!b) return;
    const v = state.history.find(h => String(h.id) === b.dataset.version);
    if (v) { $('promptAdminText').value = v.text; status(`Version of ${when(v.savedAt)} loaded into the box. Press Save to use it.`); }
  });
}

const status = msg => { $('promptAdminStatus').textContent = msg; };

async function refresh() {
  try { show(await api('/admin/poem-prompt')); }
  catch (err) { status(`Could not load the prompt: ${err.message}`); }
}

async function send(body, done) {
  $('promptAdminSave').disabled = $('promptAdminDefault').disabled = true;
  try {
    show(await api('/admin/poem-prompt', { method: 'POST', body }));
    status(done);
  } catch (err) {
    status(err.message);
  } finally {
    $('promptAdminSave').disabled = $('promptAdminDefault').disabled = false;
  }
}

function show(data, fillBox = true) {
  state = data;
  $('promptAdminStyle').checked = !!data.styleOn;
  if (fillBox) $('promptAdminText').value = data.text;
  $('promptAdminState').innerHTML = data.custom
    ? `In use: <b>your saved version</b>, saved by ${esc(data.savedBy)} on ${esc(when(data.savedAt))}.`
    : 'In use: <b>the built-in prompt</b>.';
  $('promptAdminHistory').innerHTML = data.history.length
    ? `<div class="prompt-admin-history"><b>Earlier versions</b> (newest first)<ul>${data.history.map((h, i) => `
        <li>${esc(when(h.savedAt))}, ${esc(h.savedBy)}: ${h.isDefault ? 'back to the built-in prompt' : 'saved a version'}${i === 0 ? ' (in use)' : ''}
          <button type="button" class="link-btn" data-version="${h.id}">Load into the box</button></li>`).join('')}</ul></div>`
    : '<p class="hint">No changes saved yet.</p>';
}
