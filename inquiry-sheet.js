// Copies each institutional inquiry (poem_inquiries, from inforetriever.org/poems) to the
// administrator's Google Sheet, so contacts and follow-up can be tracked there.
//
// Turned on by two settings on Render:
//   INQUIRY_SHEET_ID             the sheet's id (the long part of its link, between /d/ and /edit)
//   GOOGLE_SERVICE_ACCOUNT_KEY   the whole JSON key file of a Google service account; the sheet
//                                must be shared with that account's email address as an Editor.
// Without them nothing is sent. Rows go to the sheet's FIRST tab. If cell A1 is empty, a header
// row is written first. The app fills only the first seven columns; the follow-up columns after
// them are the administrator's, and the app never changes a row once it is added.
//
// An inquiry is marked sheet_added = 1 once it is in the sheet. Any not yet added (Google was
// down, or the sheet was not set up yet) are sent the next time someone sends an inquiry, and
// when the app starts. That is also how inquiries from before this was set up reach the sheet.
const crypto = require('crypto');
const db = require('./db');

const HEADER = ['Date received', 'Name', 'Organization', 'Email', 'Role', 'Number of people', 'Message',
  'Status', 'Next step', 'Follow-up date', 'Notes'];
const API = 'https://sheets.googleapis.com/v4/spreadsheets/';

let cachedToken = null;
let running = null;
let lastError = null;

function settings() {
  const sheetId = (process.env.INQUIRY_SHEET_ID || '').trim();
  const raw = (process.env.GOOGLE_SERVICE_ACCOUNT_KEY || '').trim();
  if (!sheetId || !raw) return null;
  let key;
  try { key = JSON.parse(raw); } catch { throw new Error('GOOGLE_SERVICE_ACCOUNT_KEY is not valid JSON (paste the whole key file).'); }
  if (!key.client_email || !key.private_key) throw new Error('GOOGLE_SERVICE_ACCOUNT_KEY has no client_email or private_key.');
  key.private_key = key.private_key.replace(/\\n/g, '\n');
  return { sheetId, key };
}

async function accessToken(key) {
  if (cachedToken && cachedToken.email === key.client_email && cachedToken.expires > Date.now() + 60000) return cachedToken.token;
  const now = Math.floor(Date.now() / 1000);
  const part = obj => Buffer.from(JSON.stringify(obj)).toString('base64url');
  const unsigned = part({ alg: 'RS256', typ: 'JWT' }) + '.' + part({
    iss: key.client_email, scope: 'https://www.googleapis.com/auth/spreadsheets',
    aud: 'https://oauth2.googleapis.com/token', iat: now, exp: now + 3600
  });
  const signature = crypto.sign('RSA-SHA256', Buffer.from(unsigned), key.private_key).toString('base64url');
  const resp = await fetch('https://oauth2.googleapis.com/token', {
    method: 'POST',
    headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
    body: new URLSearchParams({ grant_type: 'urn:ietf:params:oauth:grant-type:jwt-bearer', assertion: `${unsigned}.${signature}` })
  });
  const data = await resp.json().catch(() => ({}));
  if (!resp.ok || !data.access_token) throw new Error(`Google sign-in failed: ${data.error_description || data.error || resp.status}`);
  cachedToken = { email: key.client_email, token: data.access_token, expires: Date.now() + (data.expires_in || 3600) * 1000 };
  return cachedToken.token;
}

async function sheets(sheetId, token, pathAndQuery, options = {}) {
  const resp = await fetch(API + encodeURIComponent(sheetId) + pathAndQuery, {
    ...options, headers: { Authorization: `Bearer ${token}`, 'Content-Type': 'application/json' }
  });
  const data = await resp.json().catch(() => ({}));
  if (!resp.ok) {
    const why = data.error && data.error.message ? data.error.message : `HTTP ${resp.status}`;
    throw new Error(resp.status === 403 || resp.status === 404
      ? `Google Sheet not reachable (${why}). Is it shared with the service account as an Editor?` : `Google Sheets: ${why}`);
  }
  return data;
}

// "2026-12-02 14:05" in Michigan time.
function michiganTime(iso) {
  const p = Object.fromEntries(new Intl.DateTimeFormat('en-CA', {
    timeZone: 'America/Detroit', year: 'numeric', month: '2-digit', day: '2-digit', hour: '2-digit', minute: '2-digit', hourCycle: 'h23'
  }).formatToParts(new Date(iso)).map(x => [x.type, x.value]));
  return `${p.year}-${p.month}-${p.day} ${p.hour}:${p.minute}`;
}

async function sendPending() {
  const s = settings();
  if (!s) return { sent: 0 };
  const rows = db.prepare('SELECT * FROM poem_inquiries WHERE sheet_added = 0 ORDER BY id').all();
  if (!rows.length) return { sent: 0 };
  const token = await accessToken(s.key);
  // A1 with no tab name is the first tab. Write the header row if the sheet is empty.
  const top = await sheets(s.sheetId, token, '/values/A1:A1');
  if (!top.values || !top.values.length) {
    await sheets(s.sheetId, token, '/values/A1:K1?valueInputOption=RAW', { method: 'PUT', body: JSON.stringify({ values: [HEADER] }) });
  }
  // RAW keeps what people typed as plain text (a name starting with "=" is not run as a formula).
  const values = rows.map(r => [michiganTime(r.created_at), r.name, r.organization, r.email, r.role || '', r.size || '', r.message || '']);
  await sheets(s.sheetId, token, '/values/A1:append?valueInputOption=RAW&insertDataOption=INSERT_ROWS',
    { method: 'POST', body: JSON.stringify({ values }) });
  const mark = db.prepare('UPDATE poem_inquiries SET sheet_added = 1 WHERE id = ?');
  db.transaction(() => rows.forEach(r => mark.run(r.id)))();
  return { sent: rows.length };
}

// Never throws; one run at a time (a second call waits for the first, then runs again).
async function sync() {
  const previous = running;
  const run = (async () => {
    if (previous) await previous.catch(() => {});
    try {
      const result = await sendPending();
      lastError = null;
      if (result.sent) console.log(`Added ${result.sent} inquir${result.sent === 1 ? 'y' : 'ies'} to the Google Sheet.`);
      return result;
    } catch (err) {
      lastError = { message: err.message, at: new Date().toISOString() };
      console.error('Could not add inquiries to the Google Sheet (will try again later):', err.message);
      return { sent: 0, error: err.message };
    }
  })();
  running = run;
  return run;
}

function status() {
  let configured = false, problem = null;
  try { configured = !!settings(); } catch (err) { problem = err.message; }
  const pending = db.prepare('SELECT COUNT(*) AS n FROM poem_inquiries WHERE sheet_added = 0').get().n;
  return { configured, pending, error: problem || (lastError && lastError.message) || null, errorAt: lastError && lastError.at };
}

module.exports = { sync, status, HEADER };
