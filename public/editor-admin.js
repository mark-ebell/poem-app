// Administrator card in the Upload tab: make an editor account, or a new temporary password
// for an existing one (routes/admin.js, editor-accounts.js). The password is shown once.
const $ = id => document.getElementById(id);
const esc = s => String(s ?? '').replace(/[&<>"]/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[c]));
const day = iso => (iso ? new Date(iso).toLocaleDateString([], { dateStyle: 'medium' }) : '');
// The suggested user name: the surname in plain letters ("José Núñez, MD" -> nunez).
const suggest = name => (name.split(',')[0].trim().split(/\s+/).pop() || '').normalize('NFD').toLowerCase().replace(/[^a-z0-9]/g, '');

let api, me, addAuthors, editors = [], started = false, typedUser = false;

export function loadEditorAdmin(apiFn, username, addAuthorsFn) {
  api = apiFn;
  me = username;
  addAuthors = addAuthorsFn;
  $('editorAdmin').classList.remove('hidden');
  if (!started) {
    started = true;
    $('editorAdminName').addEventListener('input', () => { if (!typedUser) $('editorAdminUser').value = suggest($('editorAdminName').value); });
    $('editorAdminUser').addEventListener('input', () => { typedUser = !!$('editorAdminUser').value.trim(); });
    $('editorAdminForm').addEventListener('submit', submit);
    $('editorAdminList').addEventListener('click', e => {
      const b = e.target.closest('button[data-user]');
      if (b) reset(b.dataset.user);
    });
    // The password does not stay on the page once the card is closed.
    $('editorAdmin').addEventListener('toggle', () => { if ($('editorAdmin').open) refresh(); else $('editorAdminResult').innerHTML = ''; });
  }
  refresh();
}

async function refresh() {
  try {
    editors = (await api('/admin/editors')).editors;
    addAuthors(editors.map(u => u.author)); // a new editor can be chosen as an author right away
    $('editorAdminList').innerHTML = `<div class="reader-admin-wrap"><table class="reader-admin-table">
      <thead><tr><th>User name</th><th>Name</th><th>Last login</th><th></th></tr></thead>
      <tbody>${editors.map(u => `<tr><td>${esc(u.username)}</td>
        <td>${esc(u.name)}${u.temporary ? '<div class="hint">has a temporary password</div>' : ''}</td>
        <td>${esc(day(u.lastLoginAt)) || 'never'}</td>
        <td class="actions">${u.username === me ? '' : `<button type="button" class="small-btn secondary" data-user="${esc(u.username)}">New password</button>`}</td></tr>`).join('')}</tbody></table></div>`;
  } catch (err) {
    $('editorAdminList').innerHTML = `<p class="error-msg">Could not load the editor accounts: ${esc(err.message)}</p>`;
  }
}

async function send(path, body, done) {
  const out = $('editorAdminResult');
  out.innerHTML = '';
  $('editorAdminCreate').disabled = true;
  try {
    const r = await api(path, { method: 'POST', body });
    out.innerHTML = `<div class="editor-admin-password"><p><b>${esc(done(r))}</b></p>
      <p>User name: <code>${esc(r.username)}</code><br>Temporary password: <code id="editorAdminPassword">${esc(r.password)}</code>
        <button type="button" class="small-btn secondary" id="editorAdminCopy">Copy password</button></p>
      <p class="hint">Copy it now: it is not shown again. They choose their own password when they first log in.</p></div>`;
    $('editorAdminCopy').addEventListener('click', async () => {
      try { await navigator.clipboard.writeText(r.password); $('editorAdminCopy').textContent = 'Copied'; }
      catch { getSelection().selectAllChildren($('editorAdminPassword')); }
    });
    await refresh();
    return true;
  } catch (err) {
    out.innerHTML = `<p class="error-msg">${esc(err.message)}</p>`;
    return false;
  } finally {
    $('editorAdminCreate').disabled = false;
  }
}

async function submit(e) {
  e.preventDefault();
  const name = $('editorAdminName').value.trim(), username = $('editorAdminUser').value.trim().toLowerCase();
  if (editors.some(u => u.username === username)) return reset(username);
  if (await send('/admin/editors', { name, username }, r => `Account created for ${r.name}.`)) {
    $('editorAdminForm').reset();
    typedUser = false;
  }
}

function reset(username) {
  const u = editors.find(x => x.username === username);
  if (username === me) return window.alert('To change your own password, use Change password in the menu at the top right.');
  if (!window.confirm(`${username} is the account of ${u.name}. Make a new password for it? The old password stops working and they are signed out.`)) return;
  return send('/admin/editors/password', { username }, r => `New password for ${r.name}.`);
}
