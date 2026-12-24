// Logins for both kinds of account:
//   editors  the POETs; fixed accounts from seed-users.js, who log in with a username.
//   readers  members of the public, who sign up with their email address (confirmed
//            by an emailed link) and see only the Published POEMs. A reader's access is
//            'poems' (the Daily InfoPOEM email and a search of the POEMs) or 'full' (also
//            the chapters, risk scores and calculators). Everyone signs up with 'poems';
//            full access is asked for (on the sign-up form or later from the menu) and
//            granted by an administrator (routes/admin.js, or npm run readers).
// The reader forms never reveal whether an email address has an account, so they
// cannot be used to collect addresses.
const crypto = require('crypto');
const express = require('express');
const bcrypt = require('bcryptjs');
const rateLimit = require('express-rate-limit');
const db = require('./db');
const { sendMail } = require('./mail');
const { validPoets } = require('./poem-model');
const { verifyHuman, turnstileEnabled } = require('./turnstile');

const router = express.Router();

// Once this app is reachable on the internet, its login page is reachable by
// anyone, not just people on this Mac — these limit password-guessing and sign-up abuse.
const limiter = (minutes, limit, message) => rateLimit({
  windowMs: minutes * 60 * 1000, limit, standardHeaders: true, legacyHeaders: false, message: { error: message }
});
const loginLimiter = limiter(15, 10, 'Too many login attempts. Please wait 15 minutes and try again.');
const signupLimiter = limiter(60, 5, 'Too many new accounts from this network. Please try again in an hour.');
const emailLimiter = limiter(60, 5, 'Too many requests. Please try again in an hour.');

const VERIFY_HOURS = 24;
const RESET_HOURS = 1;
const appUrl = () => (process.env.APP_URL || `http://localhost:${process.env.PORT || 3000}`).replace(/\/+$/, '');
// Where requests for full access are sent.
const adminEmail = () => (process.env.ADMIN_EMAIL || 'ebell@msu.edu').trim();
const NOTE_MAX = 500;

// ---------- Rules ----------
const EMAIL_RE = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;
const normalize = v => String(v || '').trim().toLowerCase();

// Reader passwords: at least 8 characters, with at least one capital letter, two
// numbers and two symbols (anything that is not a letter, number or space). bcrypt
// reads only the first 72 bytes, so longer passwords are refused rather than cut short.
function readerPasswordProblem(pw) {
  const s = String(pw || '');
  const missing = [];
  if (s.length < 8) missing.push('at least 8 characters');
  if (!/[A-Z]/.test(s)) missing.push('an upper case letter');
  if ((s.match(/[0-9]/g) || []).length < 2) missing.push('2 numbers');
  if ((s.match(/[^A-Za-z0-9\s]/g) || []).length < 2) missing.push('2 special symbols');
  if (missing.length) return `The password needs ${missing.join(', ')}.`;
  if (Buffer.byteLength(s) > 72) return 'The password is too long (72 characters at most).';
  return null;
}

// ---------- Emailed links ----------
const hashToken = t => crypto.createHash('sha256').update(String(t)).digest('hex');

function newToken(userId, purpose, hours) {
  const token = crypto.randomBytes(32).toString('base64url');
  // A new password link cancels the old ones. Confirmation links don't: every one sent stays good
  // until it expires, so a later email (from logging in or signing up again) can't break the link
  // the reader is about to click.
  if (purpose === 'verify') db.prepare('DELETE FROM email_tokens WHERE user_id = ? AND purpose = ? AND expires_at < ?').run(userId, purpose, new Date().toISOString());
  else db.prepare('DELETE FROM email_tokens WHERE user_id = ? AND purpose = ?').run(userId, purpose);
  db.prepare('INSERT INTO email_tokens (token_hash, user_id, purpose, expires_at) VALUES (?, ?, ?, ?)')
    .run(hashToken(token), userId, purpose, new Date(Date.now() + hours * 3600e3).toISOString());
  return token;
}

// Returns the user id for a valid, unexpired token and uses it up.
function takeToken(token, purpose) {
  const row = db.prepare('SELECT * FROM email_tokens WHERE token_hash = ? AND purpose = ?').get(hashToken(token), purpose);
  if (!row) return null;
  db.prepare('DELETE FROM email_tokens WHERE token_hash = ?').run(row.token_hash);
  return row.expires_at > new Date().toISOString() ? row.user_id : null;
}

async function sendVerification(user) {
  const link = `${appUrl()}/?verify=${newToken(user.id, 'verify', VERIFY_HOURS)}`;
  await sendMail({
    to: user.username,
    subject: 'Confirm your POEMs+Answers account',
    text: `Welcome to POEMs+Answers.\n\nTo confirm your email address and start using your account, open this link within ${VERIFY_HOURS} hours:\n\n${link}\n\nIf you did not create an account, you can ignore this email.`
  });
}

// Readers' links go to their username (an email address); editors' to the email saved on their account.
async function sendReset(user) {
  const link = `${appUrl()}/?reset=${newToken(user.id, 'reset', RESET_HOURS)}`;
  const editor = user.role === 'editor';
  await sendMail({
    to: editor ? user.email : user.username,
    subject: 'Reset your POEMs+Answers password',
    text: `To choose a new password for your POEMs+Answers account${editor ? ` (user name: ${user.username})` : ''}, open this link within ${RESET_HOURS} hour:\n\n${link}\n\nIf you did not ask to reset your password, you can ignore this email; your password has not changed.`
  });
}

// Email failures are logged, not shown, so the reply is the same either way.
const quietly = promise => promise.catch(err => console.error('Email failed:', err.message));

// Tells the administrator about a request for full access (sent once the address is confirmed).
function notifyAccessRequest(user) {
  return sendMail({
    to: adminEmail(),
    subject: `POEMs+Answers requested by ${user.username}`,
    text: `${user.username} has asked for POEMs+Answers (chapters, risk scores and calculators).\n\n`
      + `What they wrote: ${user.access_request_note || '(nothing)'}\n\n`
      + `To approve or decline, log in at ${appUrl()}/ and open the Upload tab (Administrator: reader accounts), `
      + `or in Render's Shell run: npm run readers -- full ${user.username}`
  });
}

// Tells a reader that full access has been granted.
function sendAccessGranted(user) {
  return sendMail({
    to: user.username,
    subject: 'Your account now has POEMs+Answers',
    text: `Your account (${user.username}) now has POEMs+Answers: as well as the POEMs, you can use the textbook chapters, risk scores and diagnostic calculators.\n\nLog in at ${appUrl()}/ to start. If you have never chosen a password, use "Forgot password?" there to choose one.`
  });
}

// ---------- Sessions and access ----------
// Online access is for the editors and the readers an administrator has approved (access
// 'full'). Everyone else gets the daily POEM email and nothing online (Mark, 2026-12-21):
// they cannot log in, reset a password or create an account here (they sign up for the email
// at /poems). READER_ACCESS_OPEN=on opens sign-up and the POEM search to them again.
const readerAccessOpen = () => String(process.env.READER_ACCESS_OPEN || '').trim().toLowerCase() === 'on';
const mayGoOnline = user => user.role === 'editor' || user.access === 'full' || readerAccessOpen();
const EMAIL_ONLY_MESSAGE = 'This account is for the daily Primary Care POEMs email. It does not include access to this website.';
const LOCKED_MESSAGE = 'This account has been locked because of unusually heavy use. Please contact the POEMs+Answers team if you think this is a mistake.';
const DUMMY_HASH = bcrypt.hashSync(crypto.randomBytes(16).toString('hex'), 10);

function requireAuth(req, res, next) {
  if (!req.session.userId) return res.status(401).json({ error: 'Not logged in.' });
  const user = db.prepare('SELECT role, status, access FROM users WHERE id = ?').get(req.session.userId);
  if (!user || user.status !== 'active' || !mayGoOnline(user)) {
    return req.session.destroy(() => res.status(401).json({ error: 'Not logged in.' }));
  }
  req.session.role = user.role; // always the current role and access, even if they changed after login
  req.session.access = user.role === 'editor' ? 'full' : user.access;
  next();
}

// The chapters, risk scores and calculators: editors and readers with full access.
function requireFullAccess(req, res, next) {
  requireAuth(req, res, () => {
    if (req.session.access !== 'full') return res.status(403).json({ error: 'Your account includes the POEMs only.' });
    next();
  });
}
const poemsOnly = req => req.session.access !== 'full';

// Upload, Edit, the full POEM list and the administrator tools.
function requireEditor(req, res, next) {
  requireAuth(req, res, () => {
    if (req.session.role !== 'editor') return res.status(403).json({ error: 'Only editors can do this.' });
    next();
  });
}

const isReader = req => req.session.role === 'reader';

// The Derm Expert tab (routes/derm.js): editors only until the photos' rights are
// confirmed; DERM_EXPERT_RELEASED=on opens it to readers with full access too.
// Takes a session or a users row (role and access).
const dermExpertOpen = who => who.role === 'editor' || (process.env.DERM_EXPERT_RELEASED === 'on' && who.access === 'full');

// Who sees the "Ask AI" button (routes/site-search.js POST /search/ask): the administrator and
// these editors. Takes a session or a users row.
const ASK_AI_USERS = ['ebell', 'rayala', 'rowland', 'shaughnessy', 'slawson', 'speer', 'barry'];
const askAiOpen = who => who.role === 'editor' && ASK_AI_USERS.includes(who.username);

function publicUser(user) {
  return {
    username: user.username,
    displayName: user.display_name,
    role: user.role,
    access: user.role === 'editor' ? 'full' : user.access,
    accessRequested: !!user.full_access_requested_at,
    dailyEmail: !!user.daily_email,
    mustChangePassword: !!user.must_change_password,
    email: user.role === 'editor' ? user.email || '' : undefined,
    poets: user.role === 'editor' ? validPoets() : undefined, // the authors a POEM can have
    dermExpert: dermExpertOpen(user),
    askAi: askAiOpen(user)
  };
}

function startSession(req, res, user) {
  req.session.regenerate((err) => {
    if (err) return res.status(500).json({ error: 'Login failed. Please try again.' });
    req.session.userId = user.id;
    req.session.username = user.username;
    req.session.role = user.role;
    req.session.access = user.role === 'editor' ? 'full' : user.access;
    db.prepare('UPDATE users SET last_login_at = ? WHERE id = ?').run(new Date().toISOString(), user.id);
    res.json({ user: publicUser(user) });
  });
}

// ---------- Routes ----------
router.get('/config', (req, res) => {
  res.json({ turnstileSiteKey: turnstileEnabled() ? process.env.TURNSTILE_SITE_KEY : null, signupOpen: readerAccessOpen() });
});

// Editors log in with their username, readers with their email address.
router.post('/login', loginLimiter, (req, res) => {
  const { username, password } = req.body || {};
  if (!username || !password) {
    return res.status(400).json({ error: 'Username (or email) and password are required.' });
  }
  const user = db.prepare('SELECT * FROM users WHERE username = ?').get(normalize(username));
  // Checked against a stand-in hash when there is no such account, so the reply takes as long either way.
  const passwordOk = bcrypt.compareSync(String(password), user ? user.password_hash : DUMMY_HASH);
  if (!user || !passwordOk) {
    return res.status(401).json({ error: 'Incorrect username or password.' });
  }
  if (user.status !== 'active') return res.status(403).json({ error: LOCKED_MESSAGE });
  if (user.role === 'reader' && !user.email_verified) {
    quietly(sendVerification(user));
    return res.status(403).json({ error: 'Please confirm your email address first. We have sent you a new confirmation link.' });
  }
  if (!mayGoOnline(user)) return res.status(403).json({ error: EMAIL_ONLY_MESSAGE });
  startSession(req, res, user);
});

router.post('/signup', signupLimiter, async (req, res) => {
  if (!readerAccessOpen()) return res.status(403).json({ error: 'New accounts are closed for now. To get the daily POEM by email, sign up at InfoRetriever.org/poems.' });
  const b = req.body || {};
  const email = normalize(b.email);
  if (!EMAIL_RE.test(email) || email.length > 254) return res.status(400).json({ error: 'Please enter a valid email address.' });
  const problem = readerPasswordProblem(b.password);
  if (problem) return res.status(400).json({ error: problem });
  if (b.acceptTerms !== true) return res.status(400).json({ error: 'Please agree to the Terms of Use to create an account.' });
  // 'daily' (the daily POEM sign-up page) or 'full' (the request for full access).
  const wantsFull = b.plan === 'full';
  const note = String(b.note || '').trim().slice(0, NOTE_MAX) || null;
  if (!(await verifyHuman(b.turnstileToken, req.ip, 'signup'))) {
    return res.status(400).json({ error: 'The "are you human" check did not succeed. Please try again.' });
  }

  const existing = db.prepare('SELECT * FROM users WHERE username = ?').get(email);
  if (existing) {
    // Same reply as for a new account. An unconfirmed reader gets a fresh link; a confirmed one a reminder.
    if (existing.role === 'reader' && !existing.email_verified) quietly(sendVerification(existing));
    else if (existing.role === 'reader') {
      quietly(sendMail({
        to: email,
        subject: 'Your POEMs+Answers account',
        text: `Someone (perhaps you) tried to create a POEMs+Answers account with this email address, but it already has one. You can log in at ${appUrl()}/ or use "Forgot password?" there to choose a new password.`
      }));
    }
  } else {
    const now = new Date().toISOString();
    const info = db.prepare(`
      INSERT INTO users (username, display_name, password_hash, must_change_password, role, terms_accepted_at, created_at,
                         access, daily_email, full_access_requested_at, access_request_note)
      VALUES (?, ?, ?, 0, 'reader', ?, ?, 'poems', 1, ?, ?)
    `).run(email, email, bcrypt.hashSync(String(b.password), 12), now, now, wantsFull ? now : null, wantsFull ? note : null);
    quietly(sendVerification({ id: info.lastInsertRowid, username: email }));
  }
  res.json({ ok: true });
});

router.post('/verify', (req, res) => {
  const userId = takeToken((req.body || {}).token, 'verify');
  if (!userId) return res.status(400).json({ error: 'This confirmation link has already been used or has expired. Log in with your email address and password; if your address still needs confirming, we will email you a new link.' });
  const before = db.prepare('SELECT email_verified FROM users WHERE id = ?').get(userId);
  db.prepare('UPDATE users SET email_verified = 1 WHERE id = ?').run(userId);
  db.prepare("DELETE FROM email_tokens WHERE user_id = ? AND purpose = 'verify'").run(userId); // the other links are no longer needed
  const user = db.prepare('SELECT * FROM users WHERE id = ?').get(userId);
  if (!user || user.status !== 'active') return res.status(403).json({ error: LOCKED_MESSAGE });
  // A request for full access made on the sign-up form reaches the administrator now that the address is real.
  if (before && !before.email_verified && user.full_access_requested_at && user.access !== 'full') quietly(notifyAccessRequest(user));
  if (!mayGoOnline(user)) return res.json({ message: 'Thank you: your email address is confirmed for the daily Primary Care POEMs.' });
  startSession(req, res, user);
});

// A reader by their username (an email address); an editor by the email saved on their
// account (an editor with none is reset by an administrator).
router.post('/forgot', emailLimiter, (req, res) => {
  const email = normalize((req.body || {}).email);
  // Both, if a reader later signed up with an editor's address.
  const users = email ? db.prepare("SELECT * FROM users WHERE (role = 'reader' AND username = ?) OR (role = 'editor' AND email = ?)").all(email, email) : [];
  for (const user of users) if (user.status === 'active' && mayGoOnline(user)) quietly(sendReset(user));
  res.json({ ok: true });
});

router.post('/reset', emailLimiter, (req, res) => {
  const b = req.body || {};
  const problem = readerPasswordProblem(b.password);
  if (problem) return res.status(400).json({ error: problem });
  const userId = takeToken(b.token, 'reset');
  if (!userId) return res.status(400).json({ error: 'This reset link is invalid or has expired. Please ask for a new one.' });
  const owner = db.prepare('SELECT role, access FROM users WHERE id = ?').get(userId);
  if (!owner || !mayGoOnline(owner)) return res.status(403).json({ error: EMAIL_ONLY_MESSAGE });
  // Following the emailed link also confirms the address.
  db.prepare('UPDATE users SET password_hash = ?, email_verified = 1, must_change_password = 0 WHERE id = ?').run(bcrypt.hashSync(String(b.password), 12), userId);
  const user = db.prepare('SELECT * FROM users WHERE id = ?').get(userId);
  if (!user || user.status !== 'active') return res.status(403).json({ error: LOCKED_MESSAGE });
  startSession(req, res, user);
});

router.post('/logout', (req, res) => {
  req.session.destroy(() => {
    res.clearCookie('connect.sid');
    res.json({ ok: true });
  });
});

router.get('/me', requireAuth, (req, res) => {
  const user = db.prepare('SELECT * FROM users WHERE id = ?').get(req.session.userId);
  res.json({ user: publicUser(user) });
});

router.post('/change-password', requireAuth, loginLimiter, (req, res) => {
  const { currentPassword, newPassword } = req.body || {};
  if (!currentPassword || !newPassword) {
    return res.status(400).json({ error: 'Current and new password are required.' });
  }
  const user = db.prepare('SELECT * FROM users WHERE id = ?').get(req.session.userId);
  if (!user || !bcrypt.compareSync(String(currentPassword), user.password_hash)) {
    // 400, not 401: the page treats any 401 as a signed-out session and returns to the login
    // screen, which hid this message and made it look as if the new password had been ignored.
    return res.status(400).json({ error: 'Your current password is incorrect. Please enter the password you just logged in with.' });
  }
  const problem = user.role === 'reader'
    ? readerPasswordProblem(newPassword)
    : (String(newPassword).length < 8 ? 'New password must be at least 8 characters.' : null);
  if (problem) return res.status(400).json({ error: problem });
  const hash = bcrypt.hashSync(String(newPassword), user.role === 'reader' ? 12 : 10);
  db.prepare('UPDATE users SET password_hash = ?, must_change_password = 0 WHERE id = ?').run(hash, user.id);
  res.json({ ok: true });
});

// An editor saves (or clears) the email address that "Forgot password?" sends their reset link to. Body: { email }.
router.post('/editor-email', requireAuth, (req, res) => {
  const user = db.prepare('SELECT * FROM users WHERE id = ?').get(req.session.userId);
  if (user.role !== 'editor') return res.status(400).json({ error: 'Your email address is your user name.' });
  const email = normalize((req.body || {}).email);
  if (email && !EMAIL_RE.test(email)) return res.status(400).json({ error: 'Please enter a valid email address.' });
  if (email && db.prepare("SELECT 1 FROM users WHERE id <> ? AND (email = ? OR (role = 'reader' AND username = ?))").get(user.id, email, email)) {
    return res.status(400).json({ error: 'That email address is already used by another POEMs+Answers account.' });
  }
  db.prepare('UPDATE users SET email = ? WHERE id = ?').run(email || null, user.id);
  res.json({ user: publicUser(db.prepare('SELECT * FROM users WHERE id = ?').get(user.id)) });
});

// A reader with the POEMs only asks for full access. Body: { note }.
router.post('/request-full-access', requireAuth, emailLimiter, (req, res) => {
  const user = db.prepare('SELECT * FROM users WHERE id = ?').get(req.session.userId);
  if (user.role !== 'reader' || user.access === 'full') return res.status(400).json({ error: 'This account already has POEMs+Answers.' });
  if (!user.full_access_requested_at) {
    const note = String((req.body || {}).note || '').trim().slice(0, NOTE_MAX) || null;
    db.prepare('UPDATE users SET full_access_requested_at = ?, access_request_note = ? WHERE id = ?').run(new Date().toISOString(), note, user.id);
    quietly(notifyAccessRequest({ ...user, access_request_note: note }));
  }
  res.json({ user: publicUser(db.prepare('SELECT * FROM users WHERE id = ?').get(user.id)) });
});

// Readers turn the Daily InfoPOEM email on or off. Body: { on: true|false }.
router.post('/daily-email', requireAuth, (req, res) => {
  if (req.session.role !== 'reader') return res.status(400).json({ error: 'Only reader accounts receive Primary Care POEMs.' });
  db.prepare('UPDATE users SET daily_email = ? WHERE id = ?').run((req.body || {}).on ? 1 : 0, req.session.userId);
  res.json({ user: publicUser(db.prepare('SELECT * FROM users WHERE id = ?').get(req.session.userId)) });
});

module.exports = { router, requireAuth, requireEditor, requireFullAccess, isReader, poemsOnly, sendAccessGranted, readerAccessOpen, dermExpertOpen, askAiOpen };
