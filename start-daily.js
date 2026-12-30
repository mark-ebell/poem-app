// Starting the daily POEM with one click, no password needed.
//
// Everyone who leaves an address at inforetriever.org/poems (poem_interest) has a private
// link, /start?t=<token>, emailed to them when they sign up there, or in the announcement to
// the people who were on the list before this existed. Opening the link shows a page with a
// "Start my daily POEM" button (mail programs and virus scanners open links by themselves, so
// opening one changes nothing); pressing it makes a POEMs-only reader account with the email
// on. The link reached the address, so the address counts as confirmed. The account has no
// usable password, and the pages don't offer online access for now (Mark, 2026-12-21). /start/remove?t=<token> takes the address off the list.
//
// The announcement, from the command line (on Render: the service's Shell tab):
//   npm run announce                    how many it would go to, and its text (sends nothing)
//   npm run announce -- test <address>  send one copy, marked [Test]
//   npm run announce -- send            send it to everyone on the list not yet sent a link
// The reminder, to those who have not pressed the button (nobody gets one within a day of
// their last link, or within a week of their last reminder):
//   npm run announce -- remind                 how many, and its text (sends nothing)
//   npm run announce -- remind test <address>  send one copy, marked [Test]
//   npm run announce -- remind send            send it
if (require.main === module) require('dotenv').config({ path: require('path').join(__dirname, '.env') });
const crypto = require('crypto');
const express = require('express');
const bcrypt = require('bcryptjs');
const rateLimit = require('express-rate-limit');
const db = require('./db');
const { sendMail, sendBatch, BATCH_SIZE } = require('./mail');
const { page } = require('./unsubscribe');
const { FIRST_DAY, easternNow, postalAddress, emailLogo, TEXT_HEADING } = require('./daily-poem');
const { escapeHtml } = require('./poem-model');

const siteUrl = () => (process.env.APP_URL || `http://localhost:${process.env.PORT || 3000}`).replace(/\/+$/, '');
const startUrl = token => `${siteUrl()}/start?t=${token}`;
const removeUrl = token => `${siteUrl()}/start/remove?t=${token}`;
const begun = () => easternNow().date >= FIRST_DAY;
const PRICE = 'The daily POEMs are free to begin with. We will begin charging for a subscription once our nonprofit status is secured.';

// The address's private token, made the first time it is needed.
function tokenOf(email) {
  db.prepare('UPDATE poem_interest SET token = ? WHERE email = ? AND token IS NULL').run(crypto.randomBytes(24).toString('base64url'), email);
  return db.prepare('SELECT token FROM poem_interest WHERE email = ?').get(email).token;
}
const personFor = token => (/^[\w-]{32}$/.test(String(token || '')) ? db.prepare('SELECT * FROM poem_interest WHERE token = ?').get(String(token)) : null) || null;

// ---------- The emails ----------
const headersFor = token => ({ 'List-Unsubscribe': `<${removeUrl(token)}>`, 'List-Unsubscribe-Post': 'List-Unsubscribe=One-Click' });

function buildStartEmail({ to, token, subject, paragraphs, after }) {
  const font = 'font-family: Arial, Helvetica, sans-serif;';
  const p = t => `<p style="${font} font-size: 15px; line-height: 1.5; color: #1b1f23; margin: 0 0 14px;">${escapeHtml(t)}</p>`;
  const small = `${font} font-size: 12px; line-height: 1.5; color: #6b7280; margin: 0 0 4px;`;
  const why = 'You are receiving this email because this address was entered at InfoRetriever.org/poems.';
  const html = `<!DOCTYPE html>
<html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width, initial-scale=1"><title>${escapeHtml(subject)}</title></head>
<body style="margin: 0; padding: 0; background: #f5f6f8;">
<table role="presentation" width="100%" cellpadding="0" cellspacing="0" style="background: #f5f6f8;"><tr><td align="center" style="padding: 16px 8px;">
<table role="presentation" width="100%" cellpadding="0" cellspacing="0" style="max-width: 640px; background: #ffffff; border: 1px solid #dcdfe4; border-radius: 8px;">
  <tr><td style="padding: 16px 20px 12px; border-bottom: 1px solid #dcdfe4;">${emailLogo()}</td></tr>
  <tr><td style="padding: 18px 20px 6px;">
    ${paragraphs.map(p).join('\n    ')}
    <table role="presentation" cellpadding="0" cellspacing="0" style="margin: 4px 0 18px;"><tr><td style="background: #1f4b6e; border-radius: 6px;"><a href="${escapeHtml(startUrl(token))}" style="${font} display: inline-block; padding: 12px 22px; font-size: 16px; font-weight: bold; color: #ffffff; text-decoration: none;">Start my daily POEM</a></td></tr></table>
    ${after.map(p).join('\n    ')}
  </td></tr>
  <tr><td style="padding: 12px 20px 18px; border-top: 1px solid #dcdfe4;">
    <p style="${small}">${escapeHtml(why)} <a href="${escapeHtml(removeUrl(token))}" style="color: #6b7280;">Take me off this list</a></p>
    <p style="${small}">${escapeHtml(postalAddress())}</p>
  </td></tr>
</table></td></tr></table>
</body></html>`;
  const text = [...TEXT_HEADING, '', ...paragraphs.flatMap(t => [t, '']),
    `Start my daily POEM: ${startUrl(token)}`, '', ...after.flatMap(t => [t, '']),
    why, `Take me off this list: ${removeUrl(token)}`, postalAddress()].join('\n');
  return { to, subject, html, text, headers: headersFor(token) };
}

// To someone who has just signed up at /poems: the link also confirms the address is theirs.
const confirmationEmail = (email, token) => buildStartEmail({
  to: email, token, subject: 'Confirm your daily Primary Care POEMs',
  paragraphs: [
    'Thank you for signing up for daily Primary Care POEMs.',
    `Please press the button to confirm your email address. ${begun() ? 'Your POEMs will then begin with the next one we send.' : 'Your POEMs will begin on January 1, 2027.'}`
  ],
  after: [PRICE, 'If you did not sign up, you can ignore this email.']
});

// To the people who asked to be told when the daily POEM begins.
const announcementEmail = (email, token) => buildStartEmail({
  to: email, token, subject: begun() ? 'Daily Primary Care POEMs have begun: start yours' : 'Daily Primary Care POEMs begin January 1: start yours',
  paragraphs: [
    'You asked us to let you know when daily Primary Care POEMs would begin.',
    begun() ? 'They have begun. Press the button to start receiving them. There is no password to choose and no form to fill in.'
      : 'The first one goes out on January 1, 2027. Press the button to start yours. There is no password to choose and no form to fill in.'
  ],
  after: [
    'POEMs (Patient Oriented Evidence that Matters) are short, critical summaries of new research that matters to primary care clinicians and their patients, with the same POETs, the same peer review and the same standards as before.',
    PRICE,
    'We will never share or sell your email addresses. They are only used to send the POEMs and news about your subscription.',
    'If you do not press the button, you will not receive the daily POEMs.'
  ]
});

// To the people who have the link but have not pressed the button.
const reminderEmail = (email, token) => buildStartEmail({
  to: email, token, subject: begun() ? 'Reminder: confirm your daily Primary Care POEMs' : 'Reminder: confirm your daily Primary Care POEMs, beginning January 1',
  paragraphs: [
    'You gave us your email address to receive daily Primary Care POEMs, but you have not confirmed yet that you want them.',
    begun() ? 'The daily POEMs have begun. Press the button to start receiving them. There is no password to choose and no form to fill in.'
      : 'The first one goes out on January 1, 2027. Press the button to start yours. There is no password to choose and no form to fill in.'
  ],
  after: [
    'POEMs (Patient Oriented Evidence that Matters) are short, critical summaries of new research that matters to primary care clinicians and their patients.',
    PRICE,
    'We will never share or sell your email addresses. They are only used to send the POEMs and news about your subscription.',
    'If you do not press the button, you will not receive the daily POEMs. If you no longer want them, you can ignore this email or use the link below to leave the list.'
  ]
});

// Emails the link to someone who has just entered their address at /poems (at most every
// 10 minutes, so the form can't be used to flood an address).
async function sendConfirmation(email) {
  const row = db.prepare('SELECT * FROM poem_interest WHERE email = ?').get(email);
  if (!row || (row.link_sent_at && Date.now() - Date.parse(row.link_sent_at) < 10 * 60 * 1000)) return;
  const token = tokenOf(email);
  db.prepare('UPDATE poem_interest SET link_sent_at = ? WHERE email = ?').run(new Date().toISOString(), email);
  try {
    await sendMail(confirmationEmail(email, token));
  } catch (err) {
    db.prepare('UPDATE poem_interest SET link_sent_at = ? WHERE email = ?').run(row.link_sent_at, email);
    throw err;
  }
}

// ---------- Starting ----------
// Turns the daily POEM on for an address, making its account if there is none. Returns
// false if the account is locked.
function start(person) {
  const now = new Date().toISOString();
  return db.transaction(() => {
    const user = db.prepare('SELECT * FROM users WHERE username = ?').get(person.email);
    if (user && (user.role !== 'reader' || user.status !== 'active')) return false;
    if (user) db.prepare('UPDATE users SET daily_email = 1, email_verified = 1 WHERE id = ?').run(user.id);
    else {
      db.prepare(`INSERT INTO users (username, display_name, password_hash, must_change_password, role, terms_accepted_at, created_at, access, daily_email, email_verified)
        VALUES (?, ?, ?, 0, 'reader', ?, ?, 'poems', 1, 1)`)
        .run(person.email, person.email, bcrypt.hashSync(crypto.randomBytes(32).toString('base64url'), 10), now, now);
    }
    db.prepare('UPDATE poem_interest SET started_at = ?, removed_at = NULL WHERE email = ?').run(now, person.email);
    return true;
  })();
}

const router = express.Router();
const limiter = rateLimit({ windowMs: 15 * 60 * 1000, limit: 100, standardHeaders: true, legacyHeaders: false, message: 'Too many requests. Please try again in 15 minutes.' });
router.use('/start', limiter, (req, res, next) => { res.set({ 'Cache-Control': 'no-store', 'Referrer-Policy': 'no-referrer' }); next(); });
const badLink = () => page('Link not recognised', `<p>This link is not complete. Please use the whole link from the email, or enter your address again at <a href="${siteUrl()}/poems">InfoRetriever.org/poems</a>.</p>`);
const testPage = () => page('Test email', '<p>This link came from a test email, so nothing has changed.</p>');

router.get('/start', (req, res) => {
  if (req.query.t === 'test') return res.send(testPage());
  const person = personFor(req.query.t);
  if (!person) return res.status(400).send(badLink());
  res.send(page('Start my daily POEM', `
    <p>Send daily Primary Care POEMs to <b>${escapeHtml(person.email)}</b>${begun() ? '' : ', beginning January 1, 2027'}.</p>
    <form method="post"><button type="submit">Start my daily POEM</button></form>
    <p style="font-size: 13px; color: #6b7280;">${escapeHtml(PRICE)} You can unsubscribe at any time. By starting, you agree to the <a href="${siteUrl()}/terms.html">Terms of Use</a>.</p>`));
});

router.post('/start', (req, res) => {
  const person = personFor(req.query.t);
  if (!person) return res.status(400).send(badLink());
  if (!start(person)) return res.status(403).send(page('We could not start your daily POEM', '<p>There is a problem with the account for this address. Please contact the POEMs+Answers team.</p>'));
  res.send(page('You are signed up', `
    <p>Daily Primary Care POEMs will go to <b>${escapeHtml(person.email)}</b>${begun() ? ', starting with the next one we send' : ', beginning January 1, 2027'}.</p>`));
});

router.get('/start/remove', (req, res) => {
  if (req.query.t === 'test') return res.send(testPage());
  const person = personFor(req.query.t);
  if (!person) return res.status(400).send(badLink());
  res.send(page('Take me off the list', `
    <p>Take <b>${escapeHtml(person.email)}</b> off the Primary Care POEMs list?</p>
    <form method="post"><button type="submit">Take me off the list</button></form>`));
});

// Also a mail program's one-click unsubscribe (RFC 8058). Stops the daily POEM too, if it was started.
router.post('/start/remove', (req, res) => {
  const person = personFor(req.query.t);
  if (!person) return res.status(400).send(badLink());
  db.transaction(() => {
    db.prepare('UPDATE poem_interest SET removed_at = ? WHERE email = ?').run(new Date().toISOString(), person.email);
    db.prepare("UPDATE users SET daily_email = 0 WHERE username = ? AND role = 'reader'").run(person.email);
  })();
  res.send(page('You are off the list', `<p>We will not send Primary Care POEMs to ${escapeHtml(person.email)}.</p>`));
});

// ---------- The announcement ----------
// Everyone on the list who has not been sent a link, asked to be removed, or already gets the POEMs.
const toAnnounce = () => db.prepare(`SELECT email FROM poem_interest i WHERE link_sent_at IS NULL AND removed_at IS NULL AND started_at IS NULL
  AND NOT EXISTS (SELECT 1 FROM users u WHERE u.username = i.email AND u.role = 'reader' AND u.email_verified = 1 AND u.daily_email = 1)
  ORDER BY created_at, email`).all().map(r => r.email);

// Everyone who has not started or asked to be removed, except those emailed a link in the last
// day or reminded in the last week (so a stopped run can be run again without repeats).
const toRemind = () => db.prepare(`SELECT email FROM poem_interest i WHERE removed_at IS NULL AND started_at IS NULL
  AND created_at < @day AND (link_sent_at IS NULL OR link_sent_at < @day) AND (reminded_at IS NULL OR reminded_at < @week)
  AND NOT EXISTS (SELECT 1 FROM users u WHERE u.username = i.email AND u.role = 'reader' AND u.email_verified = 1 AND u.daily_email = 1)
  ORDER BY created_at, email`).all({ day: new Date(Date.now() - 864e5).toISOString(), week: new Date(Date.now() - 7 * 864e5).toISOString() }).map(r => r.email);

const MAILINGS = {
  announce: { name: 'announcement', args: '', email: announcementEmail, list: toAnnounce, mark: 'UPDATE poem_interest SET link_sent_at = @now WHERE email = @email' },
  remind: { name: 'reminder', args: 'remind ', email: reminderEmail, list: toRemind, mark: 'UPDATE poem_interest SET reminded_at = @now, link_sent_at = @now WHERE email = @email' }
};

async function sendMailing(kind) {
  const list = MAILINGS[kind].list();
  const stmt = db.prepare(MAILINGS[kind].mark);
  const mark = email => stmt.run({ now: new Date().toISOString(), email });
  const sleep = ms => new Promise(r => setTimeout(r, ms));
  const failed = [];
  let sent = 0;
  for (let i = 0; i < list.length; i += BATCH_SIZE) {
    const chunk = list.slice(i, i + BATCH_SIZE);
    const emails = chunk.map(email => MAILINGS[kind].email(email, tokenOf(email)));
    const key = `${kind}-` + crypto.createHash('sha256').update(chunk.join(',')).digest('hex').slice(0, 32);
    try {
      await sendBatch(emails, { idempotencyKey: key });
      db.transaction(() => chunk.forEach(mark))();
      sent += chunk.length;
    } catch (err) {
      // Resend refuses a whole batch for one bad address: send that batch one at a time. Anything else stops.
      if (!/answered (400|422)/.test(err.message)) throw new Error(`Stopped after ${sent}: ${err.message}. Run it again to carry on with the rest.`);
      for (const email of emails) {
        await sleep(300);
        try { await sendMail(email); } catch (e) {
          if (!/answered (400|422)/.test(e.message)) throw new Error(`Stopped after ${sent}: ${e.message}. Run it again to carry on with the rest.`);
          failed.push(email.to);
          continue;
        }
        mark(email.to);
        sent++;
      }
    }
    console.log(`Sent ${sent} of ${list.length}`);
    await sleep(600);
  }
  return { sent, failed };
}

module.exports = { router, sendConfirmation, sendMailing, toRemind };

if (require.main === module) {
  const args = process.argv.slice(2);
  const kind = args[0] === 'remind' ? 'remind' : 'announce';
  if (kind === 'remind') args.shift();
  const [cmd, address] = args;
  const mailing = MAILINGS[kind];
  (async () => {
    if (cmd === 'test' && /@/.test(address || '')) {
      const m = mailing.email(address, 'test');
      await sendMail({ ...m, subject: `[Test] ${m.subject}` });
      console.log(`Sent a test ${mailing.name} to ${address}`);
    } else if (cmd === 'send') {
      const { sent, failed } = await sendMailing(kind);
      console.log(`Done: the ${mailing.name} went to ${sent} address(es).`);
      if (failed.length) console.log(`Not accepted (probably mistyped): ${failed.join(', ')}`);
    } else if (!cmd) {
      const m = mailing.email('name@example.org', 'test');
      const run = `npm run announce -- ${mailing.args}`;
      console.log(`Subject: ${m.subject}\n\n${m.text}\n\n---\nIt would go to ${mailing.list().length} address(es). Nothing has been sent.\nTo send a test: ${run}test you@example.org\nTo send it to everyone: ${run}send`);
    } else {
      console.log('Usage: npm run announce | npm run announce -- test <address> | npm run announce -- send (or: remind, remind test <address>, remind send)');
      process.exit(1);
    }
  })().catch(err => { console.error(err.message); process.exit(1); });
}
