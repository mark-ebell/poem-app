// Editor accounts made on the site (Upload tab, "Administrator: editor accounts"; routes/admin.js):
//   create({ name, username })  a new editor, with a temporary password
//   newPassword(username)       a new temporary password for an existing editor
// Both return the temporary password once; only its hash is saved. The editor must choose
// their own at the next login. The editors listed in seed-users.js are still created there.
const bcrypt = require('bcryptjs');
const db = require('./db');
const { randomPassword } = require('./seed-users');
const { validPoets, poetFullName } = require('./poem-model');

const USERNAME_RE = /^[a-z][a-z0-9._-]{1,29}$/;
const problem = (message, status = 400) => Object.assign(new Error(message), { status });
const clean = v => String(v || '').replace(/\s+/g, ' ').trim();

// "Maria Vlasak, MD" -> the name before the degrees, and its last word.
const withoutDegrees = name => name.split(',')[0].trim();
const surname = name => withoutDegrees(name).split(' ').pop();

const editor = username => db.prepare("SELECT * FROM users WHERE username = ? AND role = 'editor'").get(clean(username).toLowerCase());

function list() {
  return db.prepare("SELECT username, display_name, must_change_password, created_at, last_login_at FROM users WHERE role = 'editor' ORDER BY username").all()
    .map(u => ({ username: u.username, author: u.display_name, name: poetFullName(u.display_name), temporary: !!u.must_change_password, createdAt: u.created_at, lastLoginAt: u.last_login_at }));
}

function create({ name, username }) {
  const fullName = clean(name);
  if (!fullName || fullName.length > 100 || !/\p{L}/u.test(surname(fullName)) || /[<>"&]/.test(fullName)) throw problem('Please enter the full name, such as "Jane Smith, MD".');
  const user = clean(username).toLowerCase();
  if (!USERNAME_RE.test(user)) throw problem('The user name needs 2 to 30 letters or numbers with no spaces, starting with a letter.');
  if (db.prepare('SELECT 1 FROM users WHERE username = ?').get(user)) throw problem(`There is already an account with the user name ${user}.`, 409);
  // POEMs name their author by surname; a second author with the same one goes by the whole name.
  const taken = new Set(validPoets().map(p => p.toLowerCase()));
  const author = [surname(fullName), withoutDegrees(fullName)].find(n => !taken.has(n.toLowerCase()));
  if (!author) throw problem(`There is already an author named ${withoutDegrees(fullName)}. Add a middle initial to tell them apart.`, 409);
  const password = randomPassword();
  db.prepare(`INSERT INTO users (username, display_name, full_name, password_hash, must_change_password, role, created_at)
    VALUES (?, ?, ?, ?, 1, 'editor', ?)`).run(user, author, fullName, bcrypt.hashSync(password, 10), new Date().toISOString());
  return { username: user, name: fullName, password };
}

// Also signs them out everywhere and cancels any emailed reset link.
function newPassword(username) {
  const user = editor(username);
  if (!user) throw problem('There is no editor with that user name.', 404);
  const password = randomPassword();
  db.transaction(() => {
    db.prepare('UPDATE users SET password_hash = ?, must_change_password = 1 WHERE id = ?').run(bcrypt.hashSync(password, 10), user.id);
    db.prepare("DELETE FROM email_tokens WHERE user_id = ? AND purpose = 'reset'").run(user.id);
    db.prepare("DELETE FROM sessions WHERE json_extract(sess, '$.userId') = ?").run(user.id);
  })();
  return { username: user.username, name: list().find(u => u.username === user.username).name, password };
}

module.exports = { list, create, newPassword };
