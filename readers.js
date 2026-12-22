// Manage reader accounts from the command line (on Render: the service's Shell tab).
//   npm run readers                    list readers, newest first, with any locked ones marked
//   npm run readers -- approved        list the readers with online access (POEMs+Answers) only
//   npm run readers -- locked          list locked readers only
//   npm run readers -- unlock <email>  unlock an account (and clear its usage history)
//   npm run readers -- lock <email>    lock an account
//   npm run readers -- requests        list requests for full access
//   npm run readers -- full <email>    give a reader full access (emails them)
//   npm run readers -- poems <email>   the POEMs only (also declines a request)
//   npm run readers -- confirm <email> mark the email address as confirmed (no link needed)
//   npm run readers -- editors                       list editors and their reset email addresses
//   npm run readers -- editor-email <user> <email>   set an editor's email for "Forgot password?" ("none" clears it)
const path = require('path');
require('dotenv').config({ path: path.join(__dirname, '.env') });
const db = require('./db');
const { sendAccessGranted } = require('./auth');

const [command, emailArg, thirdArg] = process.argv.slice(2);
const email = String(emailArg || '').trim().toLowerCase();

function list(which) {
  const where = { approved: "AND access = 'full'", locked: "AND status = 'locked'", requests: "AND full_access_requested_at IS NOT NULL AND access <> 'full'" }[which] || '';
  const rows = db.prepare(`
    SELECT username, email_verified, status, locked_reason, created_at, last_login_at, access, full_access_requested_at, access_request_note, daily_email FROM users
    WHERE role = 'reader' ${where} ORDER BY created_at DESC
  `).all();
  if (!rows.length) return console.log({ approved: 'No readers have online access.', locked: 'No locked reader accounts.', requests: 'No requests for POEMs+Answers.' }[which] || 'No reader accounts yet.');
  for (const r of rows) {
    const flags = [r.access === 'full' ? 'POEMs+Answers' : 'POEMs only', r.daily_email ? 'daily POEM' : null,
      r.access !== 'full' && r.full_access_requested_at ? `REQUESTED POEMs+Answers ${r.full_access_requested_at.slice(0, 10)}${r.access_request_note ? ': ' + r.access_request_note : ''}` : null,
      r.email_verified ? null : 'unconfirmed', r.status === 'locked' ? `LOCKED: ${r.locked_reason || ''}` : null].filter(Boolean);
    console.log(`${r.username}  created ${r.created_at.slice(0, 10)}  last login ${r.last_login_at ? r.last_login_at.slice(0, 10) : 'never'}${flags.length ? '  [' + flags.join('; ') + ']' : ''}`);
  }
  console.log(`\n${rows.length} account(s).`);
}

function setStatus(status) {
  const user = db.prepare("SELECT id FROM users WHERE username = ? AND role = 'reader'").get(email);
  if (!user) { console.error(`No reader account for "${email}".`); process.exit(1); }
  db.transaction(() => {
    db.prepare('UPDATE users SET status = ?, locked_reason = ? WHERE id = ?')
      .run(status, status === 'locked' ? 'Locked by an administrator' : null, user.id);
    if (status === 'active') {
      db.prepare('DELETE FROM usage WHERE user_id = ?').run(user.id);
      db.prepare('DELETE FROM limit_hits WHERE user_id = ?').run(user.id);
    }
  })();
  console.log(`${email} is now ${status === 'locked' ? 'locked' : 'unlocked'}.`);
}

function setAccess(access) {
  const user = db.prepare("SELECT * FROM users WHERE username = ? AND role = 'reader'").get(email);
  if (!user) { console.error(`No reader account for "${email}".`); process.exit(1); }
  db.prepare('UPDATE users SET access = ?, full_access_requested_at = NULL, access_request_note = NULL WHERE id = ?').run(access, user.id);
  console.log(`${email} now has ${access === 'full' ? 'POEMs+Answers' : 'the POEMs only'}.`);
  if (access === 'full' && user.access !== 'full') {
    return sendAccessGranted(user).then(() => console.log('Emailed them.'), err => console.error('The email failed:', err.message));
  }
}

function confirmEmail() {
  const r = db.prepare("UPDATE users SET email_verified = 1 WHERE username = ? AND role = 'reader'").run(email);
  if (!r.changes) { console.error(`No reader account for "${email}".`); process.exit(1); }
  db.prepare("DELETE FROM email_tokens WHERE purpose = 'verify' AND user_id = (SELECT id FROM users WHERE username = ?)").run(email);
  console.log(`${email} is confirmed; they can log in now.`);
}

function listEditors() {
  for (const r of db.prepare("SELECT username, display_name, email, last_login_at FROM users WHERE role = 'editor' ORDER BY username").all()) {
    console.log(`${r.username.padEnd(14)} ${(r.email || '(no email)').padEnd(34)} last login ${r.last_login_at ? r.last_login_at.slice(0, 10) : 'never'}`);
  }
}

function setEditorEmail(username, address) {
  const user = db.prepare("SELECT id FROM users WHERE username = ? AND role = 'editor'").get(username);
  if (!user) { console.error(`No editor with the user name "${username}".`); process.exit(1); }
  const value = address === 'none' ? null : address;
  if (value && !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(value)) { console.error(`"${address}" is not an email address.`); process.exit(1); }
  if (value && db.prepare("SELECT 1 FROM users WHERE id <> ? AND (email = ? OR (role = 'reader' AND username = ?))").get(user.id, value, value)) {
    console.error(`${value} is already used by another account.`); process.exit(1);
  }
  db.prepare('UPDATE users SET email = ? WHERE id = ?').run(value, user.id);
  console.log(value ? `${username}: "Forgot password?" now sends the reset link to ${value}.` : `${username}: email cleared.`);
}

if (!command) list();
else if (command === 'editors') listEditors();
else if (command === 'editor-email' && email && thirdArg) setEditorEmail(email, String(thirdArg).trim().toLowerCase());
else if (['approved', 'locked', 'requests'].includes(command)) list(command);
else if ((command === 'full' || command === 'poems') && email) setAccess(command);
else if (command === 'confirm' && email) confirmEmail();
else if (command === 'unlock' && email) setStatus('active');
else if (command === 'lock' && email) setStatus('locked');
else {
  console.error('Usage: npm run readers [-- locked | requests | unlock <email> | lock <email> | full <email> | poems <email> | confirm <email> | editors | editor-email <user> <email>]');
  process.exit(1);
}
