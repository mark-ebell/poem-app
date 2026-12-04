// Administrator card in the Upload tab: the prompt that updates chapters with new evidence
// (routes/admin.js, chapter-prompt.js). Works like the POEM prompt card (prompt-admin.js):
// Save keeps a new version (refused if the words the suggestions are read by are missing);
// "Restore the built-in prompt" goes back to the one in the code (chapter-rules.js); earlier
// versions can be loaded back into the box and saved again.
const $ = id => document.getElementById(id);
const esc = s => String(s ?? '').replace(/[&<>"]/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[c]));
const when = iso => (iso ? new Date(iso).toLocaleString([], { dateStyle: 'medium', timeStyle: 'short' }) : '');

let api, started = false, state = null;

export function loadChapterPromptAdmin(apiFn) {
  api = apiFn;
  $('chapterPromptAdmin').classList.remove('hidden');
  if (started) return;
  started = true;
  $('chapterPromptAdmin').addEventListener('toggle', () => { if ($('chapterPromptAdmin').open && !state) refresh(); });
  $('chapterPromptSave').addEventListener('click', () => send({ text: $('chapterPromptText').value }, 'Saved. The next chapter update will use this prompt.'));
  $('chapterPromptDefault').addEventListener('click', () => {
    if (!state || !state.custom) return status('The built-in prompt is already in use.');
    if (confirm('Go back to the built-in prompt? Your saved version stays in the list below.')) {
      send({ useDefault: true }, 'The built-in prompt is in use again.');
    }
  });
  $('chapterPromptRevert').addEventListener('click', () => { if (state) { $('chapterPromptText').value = state.text; status(''); } });
  $('chapterPromptHistory').addEventListener('click', e => {
    const b = e.target.closest('button[data-version]');
    if (!b) return;
    const v = state.history.find(h => String(h.id) === b.dataset.version);
    if (v) { $('chapterPromptText').value = v.text; status(`Version of ${when(v.savedAt)} loaded into the box. Press Save to use it.`); }
  });
}

const status = msg => { $('chapterPromptStatus').textContent = msg; };

async function refresh() {
  try { show(await api('/admin/chapter-prompt')); }
  catch (err) { status(`Could not load the prompt: ${err.message}`); }
}

async function send(body, done) {
  $('chapterPromptSave').disabled = $('chapterPromptDefault').disabled = true;
  try {
    show(await api('/admin/chapter-prompt', { method: 'POST', body }));
    status(done);
  } catch (err) {
    status(err.message);
  } finally {
    $('chapterPromptSave').disabled = $('chapterPromptDefault').disabled = false;
  }
}

function show(data) {
  state = data;
  $('chapterPromptText').value = data.text;
  $('chapterPromptState').innerHTML = data.custom
    ? `In use: <b>your saved version</b>, saved by ${esc(data.savedBy)} on ${esc(when(data.savedAt))}.`
    : 'In use: <b>the built-in prompt</b>.';
  $('chapterPromptHistory').innerHTML = data.history.length
    ? `<div class="prompt-admin-history"><b>Earlier versions</b> (newest first)<ul>${data.history.map((h, i) => `
        <li>${esc(when(h.savedAt))}, ${esc(h.savedBy)}: ${h.isDefault ? 'back to the built-in prompt' : 'saved a version'}${i === 0 ? ' (in use)' : ''}
          <button type="button" class="link-btn" data-version="${h.id}">Load into the box</button></li>`).join('')}</ul></div>`
    : '<p class="hint">No changes saved yet.</p>';
}
