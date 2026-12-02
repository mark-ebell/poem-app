// The waiting list for the daily POEM (inforetriever.org/poems): people leave their email
// address so we can write to them when the daily POEM email begins. It gives no account and
// no access; the administrator downloads the list on the Upload tab (routes/admin.js).
// The reply is the same whether or not the address was already on the list.
const express = require('express');
const rateLimit = require('express-rate-limit');
const db = require('../db');
const { verifyHuman } = require('../turnstile');
const { sendMail } = require('../mail');
const inquirySheet = require('../inquiry-sheet');

const router = express.Router();
const EMAIL_RE = /^[^\s@<>()[\]\\,;:"]+@[^\s@<>()[\]\\,;:"]+\.[^\s@<>()[\]\\,;:"]{2,}$/;
const limiter = rateLimit({
  windowMs: 60 * 60 * 1000, limit: 10, standardHeaders: true, legacyHeaders: false,
  message: { error: 'Too many requests from this network. Please try again in an hour.' }
});

router.post('/', limiter, async (req, res) => {
  const b = req.body || {};
  if (b.website) return res.json({ ok: true }); // a hidden field only robots fill in
  const email = String(b.email || '').trim().toLowerCase();
  if (!EMAIL_RE.test(email) || email.length > 254) return res.status(400).json({ error: 'Please enter a valid email address.' });
  if (!(await verifyHuman(b.turnstileToken, req.ip, 'interest'))) {
    return res.status(400).json({ error: 'The "are you human" check did not succeed. Please try it again.' });
  }
  db.prepare('INSERT OR IGNORE INTO poem_interest (email, created_at) VALUES (?, ?)').run(email, new Date().toISOString());
  res.json({ ok: true });
});

// Institutional subscriptions: the form on the same page emails the inquiry to the
// administrator (INQUIRY_EMAIL on Render, or the default below), with Reply-To set to the
// sender. The address is never shown on the page. Each inquiry is also kept (poem_inquiries),
// so it is not lost if the email fails; the administrator downloads them on the Upload tab,
// and each is copied to the administrator's Google Sheet when that is set up (inquiry-sheet.js).
const INQUIRY_TO = () => process.env.INQUIRY_EMAIL || 'ebell.mark@gmail.com';
const inquiryLimiter = rateLimit({
  windowMs: 60 * 60 * 1000, limit: 5, standardHeaders: true, legacyHeaders: false,
  message: { error: 'Too many messages from this network. Please try again in an hour.' }
});
const ROLES = ['Medical librarian', 'Faculty member', 'Resident', 'Student', 'Other'];
const field = (v, max) => String(v || '').replace(/[\r\n\t]+/g, ' ').trim().slice(0, max);

router.post('/institution', inquiryLimiter, async (req, res) => {
  const b = req.body || {};
  if (b.website) return res.json({ ok: true }); // a hidden field only robots fill in
  const name = field(b.name, 120);
  const organization = field(b.organization, 200);
  const size = field(b.size, 60);
  const role = ROLES.includes(b.role) ? b.role : '';
  const email = String(b.email || '').trim().toLowerCase();
  const message = String(b.message || '').replace(/\r\n?/g, '\n').trim().slice(0, 4000);
  if (!name || !organization) return res.status(400).json({ error: 'Please enter your name and organization.' });
  if (!EMAIL_RE.test(email) || email.length > 254) return res.status(400).json({ error: 'Please enter a valid email address.' });
  if (!(await verifyHuman(b.turnstileToken, req.ip, 'inquiry'))) {
    return res.status(400).json({ error: 'The "are you human" check did not succeed. Please try it again.' });
  }
  const saved = db.prepare('INSERT INTO poem_inquiries (name, organization, email, role, size, message, created_at) VALUES (?, ?, ?, ?, ?, ?, ?)')
    .run(name, organization, email, role || null, size || null, message || null, new Date().toISOString());
  inquirySheet.sync(); // copy it to the administrator's Google Sheet, if set up; never blocks the reply
  try {
    await sendMail({
      to: INQUIRY_TO(),
      subject: `Institutional subscription inquiry: ${organization}`,
      text: `An inquiry about an institutional subscription to Primary Care POEMs, from inforetriever.org/poems.\n\n`
        + `Name: ${name}\nOrganization: ${organization}\nEmail: ${email}\nRole: ${role || '(not given)'}\nNumber of people: ${size || '(not given)'}\n\n`
        + `Message:\n${message || '(none)'}\n\nReply to this email to answer ${name}.`,
      headers: { 'Reply-To': email }
    });
  } catch (err) {
    // Kept in the database, so the administrator still sees it; the sender need not resend.
    console.error('Inquiry email failed (the inquiry is saved):', err.message);
    return res.json({ ok: true });
  }
  db.prepare('UPDATE poem_inquiries SET emailed = 1 WHERE id = ?').run(saved.lastInsertRowid);
  res.json({ ok: true });
});

module.exports = router;
