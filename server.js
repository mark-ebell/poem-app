const path = require('path');
require('dotenv').config({ path: path.join(__dirname, '.env') });
const crypto = require('crypto');
const express = require('express');
const helmet = require('helmet');
const rateLimit = require('express-rate-limit');
const session = require('express-session');
const SqliteStore = require('better-sqlite3-session-store')(session);

const db = require('./db');
const { seedDefaultUsers } = require('./seed-users');
const { migrateLegacyPoems, remapAuthorInitials } = require('./migrate-legacy');
const { router: authRouter, readerAccessOpen } = require('./auth');
const poemsRouter = require('./routes/poems');
const generateRouter = require('./routes/generate');
const { pruneUsage } = require('./limits');
const { assignMissingDailyDates, startDailyPoemSchedule } = require('./daily-poem');
const { turnstileEnabled } = require('./turnstile');

const app = express();
const PORT = process.env.PORT || 3000;
const isProduction = app.get('env') === 'production';

if (!process.env.ANTHROPIC_API_KEY) {
  console.warn('Warning: ANTHROPIC_API_KEY is not set (see .env.example). Generating drafts will fail until it is.');
}
if (isProduction) {
  if (!process.env.RESEND_API_KEY) console.warn('Warning: RESEND_API_KEY is not set; reader sign-up emails are only written to the log.');
  if (!turnstileEnabled()) console.warn('Warning: Turnstile keys are not set; the sign-up form has no "are you human" check.');
  if (!process.env.APP_URL) console.warn('Warning: APP_URL is not set; links in reader emails will point to localhost.');
}
setInterval(pruneUsage, 60 * 60 * 1000).unref();
const dailyAssigned = assignMissingDailyDates();
if (dailyAssigned) console.log(`Daily InfoPOEM: gave ${dailyAssigned} Published POEM(s) a day.`);
startDailyPoemSchedule();
require('./chapter-batch').startChapterBatchSchedule();
require('./mesh').startMeshSchedule(); // MeSH headings for POEMs, from PubMed

const migratedPoems = migrateLegacyPoems();
if (migratedPoems) console.log(`Converted ${migratedPoems} saved POEM(s) to separate database fields.`);
const remappedAuthors = remapAuthorInitials();
if (remappedAuthors) console.log(`Relabelled ${remappedAuthors} POEM(s) from author initials to names.`);
const indexedPoems = require('./search').backfillSearchText();
if (indexedPoems) console.log(`Built the search index for ${indexedPoems} POEM(s).`);

// On every boot, create any POET accounts from seed-users.js that don't
// already exist (e.g. a fresh database, or a newly added POET) and print
// their one-time passwords to the log so there's no need for shell access.
const createdAccounts = seedDefaultUsers();
if (createdAccounts.length) {
  console.log('Created POET accounts with these initial passwords (share each securely; not shown again):');
  for (const c of createdAccounts) console.log(`  ${c.username}: ${c.password}`);
}

// Needed so secure cookies and req.secure work correctly behind Render's
// (or any) reverse proxy, which terminates HTTPS and forwards plain HTTP.
app.set('trust proxy', 1);

// ---------- Protection for a site open to the public ----------
app.use(helmet({
  contentSecurityPolicy: {
    directives: {
      defaultSrc: ["'self'"],
      // pdf.js (Upload tab) comes from cdnjs; Turnstile (sign-up) from Cloudflare.
      scriptSrc: ["'self'", 'https://cdnjs.cloudflare.com', 'https://challenges.cloudflare.com'],
      workerSrc: ["'self'", 'blob:', 'https://cdnjs.cloudflare.com'],
      connectSrc: ["'self'", 'https://cdnjs.cloudflare.com', 'https://challenges.cloudflare.com'],
      frameSrc: ["'self'", 'https://challenges.cloudflare.com'],
      // The editor's font styling and the print pages use inline styles.
      styleSrc: ["'self'", "'unsafe-inline'"],
      imgSrc: ["'self'", 'data:', 'blob:'],
      frameAncestors: ["'none'"]
    }
  },
  crossOriginEmbedderPolicy: false
}));

// The images in the Daily InfoPOEM email (public/email/) are loaded by mail programs from
// other origins, often through image proxies, so they are exempt from the same-origin
// resource policy above and from the crawler filter below.
const isEmailImage = req => req.path.startsWith('/email/');
// Mail programs' one-click unsubscribe (unsubscribe.js) comes from their servers, which may
// not send a browser's user agent, so it is also exempt from the crawler filter.
const isUnsubscribe = req => req.path === '/unsubscribe' || req.path === '/start/remove';
app.use((req, res, next) => {
  if (isEmailImage(req)) res.set('Cross-Origin-Resource-Policy', 'cross-origin');
  next();
});

// Ask search engines and AI crawlers not to index or train on anything here.
app.use((req, res, next) => {
  res.set('X-Robots-Tag', 'noindex, nofollow, noarchive, nosnippet, noai, noimageai');
  next();
});

// Known AI and bulk crawlers, and common scraping tools, are turned away outright
// (robots.txt asks them to stay out; this catches the ones that don't ask).
const BLOCKED_AGENTS = /GPTBot|ChatGPT-User|OAI-SearchBot|ClaudeBot|Claude-Web|anthropic-ai|CCBot|Google-Extended|GoogleOther|PerplexityBot|Perplexity-User|Bytespider|Amazonbot|Applebot-Extended|meta-externalagent|FacebookBot|Diffbot|ImagesiftBot|Omgili|cohere-ai|YouBot|Timpibot|DataForSeoBot|AI2Bot|Scrapy|python-requests|python-urllib|aiohttp|httpx|Go-http-client|curl\/|Wget|HeadlessChrome|PhantomJS/i;
app.use((req, res, next) => {
  if (req.path === '/robots.txt' || isEmailImage(req) || isUnsubscribe(req)) return next();
  const ua = req.get('user-agent') || '';
  if (!ua || BLOCKED_AGENTS.test(ua)) return res.status(403).type('text').send('Automated access is not permitted.');
  next();
});

// An overall ceiling per network address, on top of the per-account limits for readers.
app.use('/api', rateLimit({
  windowMs: 15 * 60 * 1000, limit: 1000, standardHeaders: true, legacyHeaders: false,
  // A Derm Expert condition can have 40 photos; the study library is uploaded a few hundred PDFs at a time (editors only).
  skip: req => req.path.startsWith('/derm/images/') || (req.path.startsWith('/chapter-library/files') && req.method !== 'GET'),
  message: { error: 'Too many requests. Please wait a few minutes and try again.' }
}));

app.use(express.json({ limit: '15mb' })); // article text can be long
app.use(session({
  store: new SqliteStore({
    client: db,
    expired: { clear: true, intervalMs: 1000 * 60 * 15 }
  }),
  secret: process.env.SESSION_SECRET || crypto.randomBytes(32).toString('hex'),
  resave: false,
  saveUninitialized: false,
  cookie: {
    httpOnly: true,
    sameSite: 'lax',
    secure: isProduction, // only over HTTPS once deployed; localhost stays http
    maxAge: 1000 * 60 * 60 * 24 * 14 // 14 days
  }
}));

app.use('/api', (req, res, next) => { res.set('Cache-Control', 'no-store'); next(); });
app.use('/api', authRouter);
app.use('/api/poems', poemsRouter);
app.use('/api/generate', generateRouter);
app.use('/api/pdf-copy', require('./routes/pdf-copy'));
app.use('/api/admin', require('./routes/admin'));
app.use('/api/evidence', require('./routes/evidence'));
app.use('/api/calculator', require('./routes/calculator'));
app.use('/api/chapters', require('./routes/chapters'));
app.use('/api/tools', require('./routes/tools'));
app.use('/api/derm', require('./routes/derm'));
app.use('/api/search', require('./routes/site-search'));
app.use('/api/chapter-edit', require('./routes/chapter-edit'));
app.use('/api/chapter-library', require('./routes/chapter-library'));
app.use('/api/interest', require('./routes/interest'));
app.use(require('./unsubscribe').router);
app.use(require('./start-daily').router); // the "Start my daily POEM" links
// The daily POEM sign-up page (the shareable address): the login screen's daily POEM form.
// ?lang=it is passed on, so a link can open it in that language. While new accounts are closed
// (READER_ACCESS_OPEN, auth.js) it goes to the email-only sign-up, /poems.
app.get('/daily', (req, res) => res.redirect(!readerAccessOpen() ? '/poems' : '/?join=daily' + (/^[a-z]{2}$/.test(String(req.query.lang || '')) ? `&lang=${req.query.lang}` : '')));

// Signing up for the daily POEM from 2027 with just an email address (routes/interest.js, start-daily.js).
app.get('/poems', (req, res) => res.sendFile(path.join(__dirname, 'public', 'poems.html')));

// The DIAFEVER calculator on its own, for readers of the American Family Physician article: public,
// no login (public/diafever.html is self-contained; the same file is kept in the Diagnostic App folder).
app.get('/diafever', (req, res) => res.sendFile(path.join(__dirname, 'public', 'diafever.html')));

app.use(express.static(path.join(__dirname, 'public')));

try { require('./remove-duplicate-poems').removeDuplicatePoems(); } catch (err) { console.error('Removing duplicate POEMs failed', err); }
try { require('./poem-corrections').correctPoems(); } catch (err) { console.error('Correcting POEMs failed', err); }

// Chapter reviews in progress follow chapter files whose read-only parts changed in this deploy.
try {
  const { moveDrafts, fixSuggestions } = require('./chapter-draft-moves');
  const moved = [...new Set([...moveDrafts(), ...fixSuggestions()])];
  if (moved.length) console.log(`Chapter reviews brought up to date with the new files: ${moved.join(', ')}`);
} catch (err) { console.warn(`Chapter reviews could not be moved to the new files: ${err.message}`); }

app.listen(PORT, () => {
  console.log(`InfoRetriever running at http://localhost:${PORT}`);
  // AI help with searching: collect enrichment batches (and send new items daily, once a first
  // run has been made); embed anything not yet embedded a few minutes after starting.
  require('./ai-enrich').startTimer();
  setTimeout(() => require('./ai-semantic').embedPending().catch(err => console.error('Embedding failed:', err.message)), 3 * 60 * 1000).unref();
});
