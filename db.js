const path = require('path');
const fs = require('fs');
const Database = require('better-sqlite3');

// On Render, DATA_DIR points at the mounted persistent disk so the database
// survives restarts/redeploys; locally it defaults to ./data.
const dataDir = process.env.DATA_DIR || path.join(__dirname, 'data');
if (!fs.existsSync(dataDir)) fs.mkdirSync(dataDir, { recursive: true });

const db = new Database(path.join(dataDir, 'poems.db'));
db.pragma('journal_mode = WAL');

db.exec(`
  CREATE TABLE IF NOT EXISTS users (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    username TEXT UNIQUE NOT NULL,
    display_name TEXT NOT NULL,
    password_hash TEXT NOT NULL,
    must_change_password INTEGER NOT NULL DEFAULT 1,
    created_at TEXT NOT NULL
  );
`);

// Account roles. 'editor' accounts are the POETs (created by seed-users.js); 'reader'
// accounts are created by the public through the sign-up forms, use their email address
// as the username, and see only the Published POEMs. status is 'active' or 'locked'
// (readers who exceed the usage limits).
// A reader's access is 'poems' (the daily POEM email and a search of the POEMs only) or
// 'full' (also the chapters, risk scores and calculators), which only an administrator
// grants: full_access_requested_at and access_request_note hold a pending request.
// Readers from before the two kinds existed (and editors) are 'full'. daily_email = 1
// sends the Daily InfoPOEM to the reader (on for new readers, off for earlier ones).
const userColumns = db.prepare("PRAGMA table_info('users')").all().map(c => c.name);
const addUserColumn = (name, def) => { if (!userColumns.includes(name)) db.exec(`ALTER TABLE users ADD COLUMN ${name} ${def}`); };
addUserColumn('role', "TEXT NOT NULL DEFAULT 'editor'");
addUserColumn('email_verified', 'INTEGER NOT NULL DEFAULT 0');
addUserColumn('status', "TEXT NOT NULL DEFAULT 'active'");
addUserColumn('locked_reason', 'TEXT');
addUserColumn('terms_accepted_at', 'TEXT');
addUserColumn('last_login_at', 'TEXT');
addUserColumn('access', "TEXT NOT NULL DEFAULT 'full'");
addUserColumn('full_access_requested_at', 'TEXT');
addUserColumn('access_request_note', 'TEXT');
addUserColumn('daily_email', 'INTEGER NOT NULL DEFAULT 0');
// Editors only (a reader's email is the username): where "Forgot password?" sends the reset link.
addUserColumn('email', 'TEXT');
// Editors made on the site (editor-accounts.js): full name and degrees, as POEMs show their author.
addUserColumn('full_name', 'TEXT');
db.exec('CREATE UNIQUE INDEX IF NOT EXISTS idx_users_email ON users(email) WHERE email IS NOT NULL');

db.exec(`
  -- One-time links emailed to readers ('verify' or 'reset'). Only a hash of the token is kept.
  CREATE TABLE IF NOT EXISTS email_tokens (
    token_hash TEXT PRIMARY KEY,
    user_id INTEGER NOT NULL,
    purpose TEXT NOT NULL,
    expires_at TEXT NOT NULL
  );

  -- Each POEM opened, search run and download made by a reader, for the usage limits.
  CREATE TABLE IF NOT EXISTS usage (
    user_id INTEGER NOT NULL,
    kind TEXT NOT NULL,
    at TEXT NOT NULL
  );
  CREATE INDEX IF NOT EXISTS idx_usage ON usage(user_id, kind, at);

  -- Days on which a reader ran into a daily limit (repeat offenders are locked).
  CREATE TABLE IF NOT EXISTS limit_hits (
    user_id INTEGER NOT NULL,
    kind TEXT NOT NULL,
    at TEXT NOT NULL
  );
`);

// One row per POEM, with each element of the POEM in its own column.
//   id               app-generated UUID (primary key)
//   poem_id          historical POEM number from the 25-year repository. NOT unique
//                    (a few historical rows have no number, and one is duplicated).
//   poet             author as shown in the app (a full last name for current POETs;
//                    historical initials where no full name is known)
//   poet_initials    the initials exactly as they appear in the repository spreadsheet
//   publication_date 'YYYY-MM' issue month; pub_date_exact the original full date,
//                    which only older repository rows have
//   age_group        1 = adults, 2 = children, 3 = both, 0 = not specified
//   synopsis / bottom_line   sanitized HTML (bold, italics, sub/superscript, links)
//   pubmed_id        8-digit PMID, the literal 'NA' (checked, none exists), or NULL
//   pubmed_url       derived from pubmed_id (kept as-is for 'NA' rows that have a source link)
//   status           editorial stage: 'Initial authoring', 'Ready for review',
//                    'Ready for final edit' or 'Published'
//   source           'app' (written here) or 'import' (loaded from the spreadsheet)
//   legacy_html      the whole-POEM HTML blob from before the structured fields existed
const POEMS_COLUMNS = `
  id TEXT PRIMARY KEY,
  poem_id INTEGER,
  title TEXT NOT NULL,
  poet TEXT NOT NULL,
  poet_initials TEXT,
  publication_date TEXT NOT NULL,
  pub_date_exact TEXT,
  reference TEXT NOT NULL DEFAULT '',
  clinical_question TEXT NOT NULL DEFAULT '',
  allocation TEXT,
  funding TEXT,
  study_design TEXT,
  loe TEXT,
  setting TEXT,
  age_group INTEGER,
  supertype TEXT,
  category TEXT,
  synopsis TEXT NOT NULL DEFAULT '',
  bottom_line TEXT NOT NULL DEFAULT '',
  pubmed_id TEXT,
  pubmed_url TEXT,
  status TEXT NOT NULL DEFAULT 'Initial authoring',
  source TEXT NOT NULL DEFAULT 'app',
  legacy_html TEXT,
  search_text TEXT,
  created_by TEXT NOT NULL,
  updated_by TEXT NOT NULL,
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL
`;

function createIndexes() {
  db.exec(`
    CREATE INDEX IF NOT EXISTS idx_poems_poem_id ON poems(poem_id);
    CREATE INDEX IF NOT EXISTS idx_poems_pubmed_id ON poems(pubmed_id);
    CREATE INDEX IF NOT EXISTS idx_poems_publication_date ON poems(publication_date);
    CREATE INDEX IF NOT EXISTS idx_poems_source ON poems(source);
    CREATE INDEX IF NOT EXISTS idx_poems_status ON poems(status);
  `);
}

const existingColumns = db.prepare("PRAGMA table_info('poems')").all().map(c => c.name);

if (existingColumns.length === 0) {
  db.exec(`CREATE TABLE poems (${POEMS_COLUMNS});`);
} else if (!existingColumns.includes('reference')) {
  // Upgrade from the original layout (one HTML blob per POEM). The old HTML is
  // kept in legacy_html, and migrate-legacy.js (run from server.js at startup)
  // splits it into the new columns. The whole swap is one transaction, so a
  // failure leaves the old table untouched.
  db.transaction(() => {
    db.exec(`CREATE TABLE poems_new (${POEMS_COLUMNS});`);
    db.exec(`
      INSERT INTO poems_new (id, title, poet, publication_date, legacy_html, source,
                             created_by, updated_by, created_at, updated_at)
      SELECT id, title, poet, publication_date, html, 'app',
             created_by, updated_by, created_at, updated_at
      FROM poems;
      DROP TABLE poems;
      ALTER TABLE poems_new RENAME TO poems;
    `);
  })();
}
if (!db.prepare("PRAGMA table_info('poems')").all().some(c => c.name === 'search_text')) {
  db.exec('ALTER TABLE poems ADD COLUMN search_text TEXT');
}
// One-time upgrade: add the POEM status. Everything published through September 2026 is
// marked Published; anything later is still with its author.
if (!db.prepare("PRAGMA table_info('poems')").all().some(c => c.name === 'status')) {
  db.transaction(() => {
    db.exec("ALTER TABLE poems ADD COLUMN status TEXT NOT NULL DEFAULT 'Initial authoring'");
    db.exec("UPDATE poems SET status = 'Published' WHERE publication_date <= '2026-09'");
  })();
}
// Two statuses were renamed (11/2026): Being edited -> Initial authoring, Ready for copy
// edit -> Ready for final edit. Runs at every start; does nothing once they are renamed.
db.exec("UPDATE poems SET status = 'Initial authoring' WHERE status = 'Being edited'");
db.exec("UPDATE poems SET status = 'Ready for final edit' WHERE status = 'Ready for copy edit'");
// Track changes in Edit POEMs: the Synopsis and Bottom-line as they were before the changes not
// yet accepted or rejected (NULL when there are none). The synopsis and bottom_line columns hold
// the edited text, without marks; the editor compares the two to show the changes again.
for (const col of ['synopsis_base', 'bottom_line_base']) {
  if (!db.prepare("PRAGMA table_info('poems')").all().some(c => c.name === col)) db.exec(`ALTER TABLE poems ADD COLUMN ${col} TEXT`);
}
// MeSH headings of the article each POEM summarizes, from PubMed (mesh.js): all of them, the
// major topics, and when they were last looked up. They are searched with the POEM's text.
for (const col of ['mesh_terms', 'mesh_major', 'mesh_checked_at']) {
  if (!db.prepare("PRAGMA table_info('poems')").all().some(c => c.name === col)) db.exec(`ALTER TABLE poems ADD COLUMN ${col} TEXT`);
}
// MeSH major topics of the studies behind the calculators and risk scores, by PubMed ID (mesh.js).
db.exec(`CREATE TABLE IF NOT EXISTS pmid_mesh (pmid TEXT PRIMARY KEY, terms TEXT, major TEXT, checked_at TEXT NOT NULL)`);
// Daily InfoPOEM (daily-poem.js): the weekday a Published POEM is emailed to subscribers,
// and a record of each day's send so a restart never sends the same day twice.
if (!db.prepare("PRAGMA table_info('poems')").all().some(c => c.name === 'daily_date')) {
  db.exec('ALTER TABLE poems ADD COLUMN daily_date TEXT');
}
db.exec(`
  CREATE TABLE IF NOT EXISTS daily_sends (
    send_date TEXT PRIMARY KEY,
    poem_id TEXT NOT NULL,
    recipients TEXT NOT NULL,
    sent_at TEXT NOT NULL
  );
  -- Sends of the other Daily InfoPOEM editions (e.g. Virtual Hallway); the AAFP edition uses daily_sends.
  CREATE TABLE IF NOT EXISTS daily_edition_sends (
    edition TEXT NOT NULL,
    send_date TEXT NOT NULL,
    poem_id TEXT NOT NULL,
    recipients TEXT NOT NULL,
    sent_at TEXT NOT NULL,
    PRIMARY KEY (edition, send_date)
  );
  -- Each reader a day's POEM has gone to, so a send interrupted part way through carries
  -- on with the rest (daily_sends gets the day's row once everyone has been sent it).
  CREATE TABLE IF NOT EXISTS daily_recipient_sends (
    send_date TEXT NOT NULL,
    user_id INTEGER NOT NULL,
    PRIMARY KEY (send_date, user_id)
  );
`);
createIndexes();
db.exec('CREATE INDEX IF NOT EXISTS idx_poems_daily_date ON poems(daily_date)');

// Best bets (best-bets.js): results the editors have chosen for a search, always shown near
// the top for it. term is the search as typed, lower case; kind is chapters, tools, tests or
// signs; item_key the chapter or risk score id, or a calculator's [specialty, symptom, disease].
db.exec(`
  CREATE TABLE IF NOT EXISTS best_bets (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    term TEXT NOT NULL,
    kind TEXT NOT NULL,
    item_key TEXT NOT NULL,
    title TEXT,
    position INTEGER, -- order among the best bets (seeded ones); null: after them, by score
    created_by TEXT,
    created_at TEXT NOT NULL,
    UNIQUE (term, kind, item_key)
  );
  -- Seed files already loaded (each once, so best bets an editor removes stay removed).
  CREATE TABLE IF NOT EXISTS best_bet_seeds (name TEXT PRIMARY KEY, applied_at TEXT NOT NULL);
`);
if (!db.prepare('PRAGMA table_info(best_bets)').all().some(c => c.name === 'position')) db.exec('ALTER TABLE best_bets ADD COLUMN position INTEGER');

// The waiting list for the daily POEM from 2027 (inforetriever.org/poems; routes/interest.js):
// email addresses, which become accounts once their owner presses "Start my daily POEM". email is lower case.
db.exec(`CREATE TABLE IF NOT EXISTS poem_interest (email TEXT PRIMARY KEY, created_at TEXT NOT NULL)`);
// Each address's private "Start my daily POEM" link (start-daily.js), when the link was emailed,
// when they started the daily POEM or asked to be taken off the list, and when they were last reminded.
for (const col of ['token', 'link_sent_at', 'started_at', 'removed_at', 'reminded_at']) {
  if (!db.prepare('PRAGMA table_info(poem_interest)').all().some(c => c.name === col)) db.exec(`ALTER TABLE poem_interest ADD COLUMN ${col} TEXT`);
}
db.exec('CREATE UNIQUE INDEX IF NOT EXISTS idx_poem_interest_token ON poem_interest(token)');

// Institutional subscription inquiries from inforetriever.org/poems (routes/interest.js),
// kept as well as emailed. emailed is 1 once the email to the administrator went out.
db.exec(`CREATE TABLE IF NOT EXISTS poem_inquiries (
  id INTEGER PRIMARY KEY AUTOINCREMENT, name TEXT NOT NULL, organization TEXT NOT NULL, email TEXT NOT NULL,
  size TEXT, message TEXT, emailed INTEGER NOT NULL DEFAULT 0, created_at TEXT NOT NULL
)`);
if (!db.prepare('PRAGMA table_info(poem_inquiries)').all().some(c => c.name === 'role')) db.exec('ALTER TABLE poem_inquiries ADD COLUMN role TEXT');

// Small settings an administrator changes in the app (key -> value), e.g. poem_style_examples.
db.exec(`CREATE TABLE IF NOT EXISTS app_settings (key TEXT PRIMARY KEY, value TEXT, updated_by TEXT, updated_at TEXT)`);

// Versions of the prompt that writes draft POEMs on the Upload tab (poem-prompt.js): the newest
// row is the one in use; text NULL means "back to the built-in default". Kept as a record.
db.exec(`CREATE TABLE IF NOT EXISTS prompt_versions (
  id INTEGER PRIMARY KEY AUTOINCREMENT, name TEXT NOT NULL, text TEXT, saved_by TEXT NOT NULL, saved_at TEXT NOT NULL
)`);

module.exports = db;
module.exports.dataDir = dataDir;
