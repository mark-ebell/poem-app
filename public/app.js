import * as pdfjsLib from 'https://cdnjs.cloudflare.com/ajax/libs/pdf.js/6.2.108/pdf.min.mjs';
pdfjsLib.GlobalWorkerOptions.workerSrc = 'https://cdnjs.cloudflare.com/ajax/libs/pdf.js/6.2.108/pdf.worker.min.mjs';
import { loadCalculators, openCalculatorTab, openCalculatorAt, openCalculatorItem } from './calculator.js';
import { loadChapters, openChapter } from './chapters.js';
import { loadChapterEditor } from './chapter-editor.js';
import { loadTools, openTool, closeTool } from './tools.js';
import { loadDerm } from './derm.js';
import { loadCalculatorUpload } from './calculator-upload.js';
import { loadReaderAdmin } from './reader-admin.js';
import { loadEditorAdmin } from './editor-admin.js';
import { loadPromptAdmin } from './prompt-admin.js';
import { loadChapterPromptAdmin } from './chapter-prompt-admin.js';
import { loadAiSearchAdmin } from './ai-search-admin.js';
import { t as tr, lang, dateLocale, languagePicker, nm, withLang, learnNames } from './i18n.js';

const els = {};
[
  'loginScreen', 'loginForm', 'loginUsername', 'loginPassword', 'loginError', 'authNotice',
  'loginView', 'signupView', 'forgotView', 'resetView', 'showForgot', 'showSignup', 'showLoginFromSignup', 'showLoginFromForgot',
  'signupForm', 'signupEmail', 'signupPassword', 'signupRules', 'signupConfirm', 'signupTerms', 'turnstileBox', 'signupBtn', 'signupError',
  'forgotForm', 'forgotEmail', 'forgotError', 'resetForm', 'resetPassword', 'resetRules', 'resetConfirm', 'resetError',
  'newPasswordRule', 'signupNote', 'switchToDaily', 'signupSignedIn', 'signupSignedInName', 'signupContinue',
  'dailyEmailRow', 'dailyEmailToggle', 'requestFullBtn', 'fullRequested',
  'requestFullPanel', 'requestFullForm', 'requestFullNote', 'requestFullCancel', 'requestFullError', 'requestFullDone',
  'appRoot', 'whoAmI', 'menuBtn', 'userMenu', 'searchHelpBtn', 'searchHelp', 'aboutModal', 'aboutModalBody', 'aboutModalClose', 'settingsToggle', 'logoutBtn',
  'settingsPanel', 'changePasswordForm', 'currentPassword', 'newPassword', 'settingsSaved', 'settingsError',
  'editorEmailForm', 'editorEmail', 'editorEmailSaved', 'editorEmailError',
  'tabBtnTools', 'tabTools', 'tabBtnDerm', 'tabDerm', 'tabBtnUpload', 'tabBtnBrowse', 'tabBtnSearch', 'tabBtnEdit', 'tabBtnDdx', 'tabBtnSigns', 'tabBtnTests', 'tabCalc', 'tabDdx', 'tabBtnChapters', 'tabChapters', 'tabBtnChapterEdit', 'tabChapterEdit', 'tabUpload', 'tabBrowse', 'tabSearch', 'tabEdit',
  'searchForm', 'searchInput', 'searchType', 'searchYears', 'searchAge', 'searchSupertype', 'searchBtn', 'searchCount', 'searchResults',
  'tabBtnEvidence', 'tabEvidence', 'evidenceForm', 'evidenceTopic', 'evidencePoemYears', 'evidenceAge', 'evidenceContent', 'evidencePubmedYears', 'evidenceJournals', 'evidenceGenerateBtn', 'evidenceStatus',
  'poemModal', 'poemModalBody', 'poemModalClose',
  'wordImport', 'wordFile', 'importMonth', 'importYear', 'wordReadBtn', 'wordStatus', 'wordPreview',
  'browseYear', 'browseMonth', 'browseAuthor', 'browseAge', 'browseStatus', 'browseCount', 'browseResults', 'browsePrintBtn', 'browseDriveBtn', 'browsePrintStatus',
  'pdfInput', 'fileStatus', 'driveStatus', 'generateBtn', 'generateStatus', 'poetSelect', 'pubDateSelect',
  'statusSelect', 'titleInput', 'poemNumberInput', 'referenceInput', 'questionInput', 'allocationSelect', 'fundingSelect',
  'studyDesignSelect', 'settingSelect', 'ageGroupSelect', 'supertypeSelect', 'loeSelect', 'loeHelpBtn', 'loeModal', 'loeModalClose', 'pubmedIdInput', 'pubmedUrlDisplay',
  'synopsisEditor', 'bottomLineEditor', 'btnUndo', 'btnRedo', 'fontNameSelect', 'fontSizeSelect', 'btnBold', 'btnItalic', 'btnUnderline', 'btnSuper', 'btnSub', 'btnLink', 'btnPastePlain', 'poemLinkInput', 'btnPoemLink',
  'btnTable', 'tableTools', 'btnRowAdd', 'btnColAdd', 'btnRowDel', 'btnColDel', 'btnTableDel', 'btnAlignLeft', 'btnAlignCenter', 'btnAlignRight',
  'trackChangesToggle', 'reviewBtn', 'acceptBtn', 'rejectBtn', 'trackHint',
  'newBtn', 'saveBtn', 'saveExitBtn', 'saveStatus', 'library'
].forEach(id => { els[id] = document.getElementById(id); });

// ---------- Footer ----------
document.getElementById('siteFooter').textContent = 'Copyright 2026, Center for Primary Care Evidence Inc.';

// ---------- Language (i18n.js): a picker on the login screen and in the menu ----------
{
  const login = document.createElement('div');
  login.className = 'lang-pick lang-pick-login';
  login.appendChild(languagePicker());
  document.getElementById('loginScreen').prepend(login);
  const menu = document.createElement('label');
  menu.className = 'lang-pick lang-pick-menu';
  menu.append(tr('Language'), ' ', languagePicker());
  document.getElementById('logoutBtn').before(menu);
}

// ---------- API helper ----------
async function api(path, options = {}) {
  const resp = await fetch(`/api${path}`, {
    method: options.method || 'GET',
    headers: options.body ? { 'Content-Type': 'application/json' } : undefined,
    body: options.body ? JSON.stringify(options.body) : undefined
  });
  if (resp.status === 401) {
    showLogin();
    throw new Error('Not logged in.');
  }
  const data = await resp.json().catch(() => ({}));
  if (!resp.ok) throw new Error(tr(data.error || `Request failed (${resp.status}).`));
  return data;
}

// ---------- Auth ----------
// The login screen has four views: log in, create an account (shown first on a
// browser that has never had an account here), forgotten password, and the new
// password form reached from the emailed link.
const HAS_ACCOUNT_KEY = 'inforetriever.hasAccount';
const remember = () => { try { localStorage.setItem(HAS_ACCOUNT_KEY, '1'); } catch { /* private window */ } };
const hasAccountHere = () => { try { return localStorage.getItem(HAS_ACCOUNT_KEY) === '1'; } catch { return false; } };
let resetToken = null;
let signupOpen = false; // whether the public can create an account here (/api/config)

// Two sign-up forms in one: 'daily' (the daily POEM and a POEM search; the /daily address
// opens it) and 'full' (a request for full access, which an administrator approves).
let signupPlan = 'daily';
let joinPlan = (() => {
  const join = new URLSearchParams(location.search).get('join');
  if (join) history.replaceState(null, '', location.pathname);
  return join === 'full' || join === 'daily' ? join : null;
})();
function setSignupPlan(plan) {
  signupPlan = plan;
  els.signupView.querySelectorAll('.signup-daily').forEach(e => e.classList.toggle('hidden', plan !== 'daily'));
  els.signupView.querySelectorAll('.signup-full').forEach(e => e.classList.toggle('hidden', plan !== 'full'));
}
function showSignup(plan, notice) {
  setSignupPlan(plan);
  showAuthView('signup', notice);
}

function showAuthView(name, notice) {
  if (name !== 'signup') joinPlan = null;
  for (const [key, view] of Object.entries({ login: els.loginView, signup: els.signupView, forgot: els.forgotView, reset: els.resetView, verify: document.getElementById('verifyView') })) {
    view.classList.toggle('hidden', key !== name);
  }
  [els.loginError, els.signupError, els.forgotError, els.resetError].forEach(e => e.classList.add('hidden'));
  els.authNotice.textContent = notice || '';
  els.authNotice.classList.toggle('hidden', !notice);
  if (name === 'signup') renderTurnstile();
  // The free daily POEM sign-up (/daily) shows the Primary Care POEMs logo; the rest POEMs+Answers.
  const daily = name === 'signup' && signupPlan === 'daily';
  const logo = document.getElementById('loginLogo');
  logo.src = daily ? 'logo-poems.png' : 'logo-poems-answers.png';
  logo.alt = daily ? 'Primary Care POEMs' : 'Primary Care POEMs+Answers';
  logo.width = daily ? 858 : 1010;
  logo.height = daily ? 222 : 282;
}

function showLogin(notice) {
  els.loginScreen.classList.remove('hidden');
  els.appRoot.classList.add('hidden');
  // Kept until the reader moves on: the start-up check can show the login screen twice.
  if (!signupOpen) { showAuthView('login', notice); return; } // new accounts are closed (auth.js)
  if (joinPlan && !notice) { showSignup(joinPlan); return; }
  if (hasAccountHere()) showAuthView('login', notice);
  else showSignup('daily', notice);
}

function showError(el, message) {
  el.textContent = message;
  el.classList.remove('hidden');
}

// POSTs to the API without the 401 handling of api() (these forms are used while logged out).
async function postJson(path, body) {
  const resp = await fetch(`/api${path}`, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body) });
  const data = await resp.json().catch(() => ({}));
  if (!resp.ok) throw new Error(tr(data.error || `Request failed (${resp.status}).`));
  return data;
}

// Reader passwords: 8+ characters, an upper case letter, 2 numbers, 2 special symbols.
const PASSWORD_RULES = [
  ['At least 8 characters', s => s.length >= 8],
  ['An upper case letter', s => /[A-Z]/.test(s)],
  ['2 numbers', s => (s.match(/[0-9]/g) || []).length >= 2],
  ['2 special symbols (such as ! # $ %)', s => (s.match(/[^A-Za-z0-9\s]/g) || []).length >= 2]
];
const passwordOk = s => PASSWORD_RULES.every(([, test]) => test(s));
function renderRules(list, value) {
  list.textContent = '';
  for (const [label, test] of PASSWORD_RULES) {
    const li = document.createElement('li');
    const met = test(value);
    li.className = met ? 'met' : '';
    li.textContent = `${met ? '✓' : '•'} ${tr(label)}`;
    list.appendChild(li);
  }
}
renderRules(els.signupRules, '');
renderRules(els.resetRules, '');
els.signupPassword.addEventListener('input', () => renderRules(els.signupRules, els.signupPassword.value));
els.resetPassword.addEventListener('input', () => renderRules(els.resetRules, els.resetPassword.value));

// Cloudflare Turnstile ("are you human" check), when the server has keys for it.
let turnstileSiteKey = null;
let turnstileWidget = null;
let turnstileLoading = null;
function loadTurnstile() {
  turnstileLoading = turnstileLoading || new Promise((resolve, reject) => {
    const s = document.createElement('script');
    s.src = 'https://challenges.cloudflare.com/turnstile/v0/api.js?render=explicit';
    s.async = true;
    s.onload = resolve;
    s.onerror = reject;
    document.head.appendChild(s);
  });
  return turnstileLoading;
}
async function renderTurnstile() {
  if (!turnstileSiteKey) return;
  try {
    await loadTurnstile();
    if (turnstileWidget === null) turnstileWidget = window.turnstile.render(els.turnstileBox, { sitekey: turnstileSiteKey, action: 'signup' });
    else window.turnstile.reset(turnstileWidget);
  } catch {
    showError(els.signupError, 'The "are you human" check could not be loaded. Please reload the page.');
  }
}
const configLoaded = fetch('/api/config').then(r => r.json()).then(c => {
  turnstileSiteKey = c.turnstileSiteKey || null;
  signupOpen = !!c.signupOpen;
  document.getElementById('signupLink').classList.toggle('hidden', !signupOpen);
  document.getElementById('emailOnlyLink').classList.toggle('hidden', signupOpen);
  if (!els.signupView.classList.contains('hidden')) renderTurnstile();
}).catch(() => {});

els.showSignup.addEventListener('click', () => showSignup('daily'));
els.switchToDaily.addEventListener('click', () => showSignup('daily'));
els.showForgot.addEventListener('click', () => {
  if (els.loginUsername.value.includes('@')) els.forgotEmail.value = els.loginUsername.value.trim();
  showAuthView('forgot');
});
els.showLoginFromSignup.addEventListener('click', () => showAuthView('login'));
els.showLoginFromForgot.addEventListener('click', () => showAuthView('login'));

els.signupForm.addEventListener('submit', async (e) => {
  e.preventDefault();
  els.signupError.classList.add('hidden');
  const email = els.signupEmail.value.trim();
  const password = els.signupPassword.value;
  if (!passwordOk(password)) return showError(els.signupError, 'Please choose a password that meets all of the rules above.');
  if (password !== els.signupConfirm.value) return showError(els.signupError, 'The two passwords do not match.');
  if (!els.signupTerms.checked) return showError(els.signupError, 'Please agree to the Terms of Use to create an account.');
  const turnstileToken = turnstileWidget !== null ? window.turnstile.getResponse(turnstileWidget) : undefined;
  if (turnstileSiteKey && !turnstileToken) return showError(els.signupError, 'Please complete the "are you human" check.');
  els.signupBtn.disabled = true;
  try {
    await postJson('/signup', { email, password, acceptTerms: true, turnstileToken, plan: signupPlan, note: signupPlan === 'full' ? els.signupNote.value.trim() : '' });
    if (turnstileWidget !== null) window.turnstile.reset(turnstileWidget); // each token works once
    remember();
    els.signupForm.reset();
    renderRules(els.signupRules, '');
    els.loginUsername.value = email;
    showAuthView('login', signupPlan === 'full'
      ? tr('Almost done: we have sent a confirmation link to {email}. Open it to start using POEMs+Answers; your request for POEMs+Answers goes to the POEMs+Answers team once your address is confirmed. (Check your spam folder if it does not arrive within a few minutes.)', { email })
      : tr('Almost done: we have sent a confirmation link to {email}. Open it to start using POEMs+Answers. (Check your spam folder if it does not arrive within a few minutes.)', { email }));
  } catch (err) {
    showError(els.signupError, err.message);
    renderTurnstile();
  } finally {
    els.signupBtn.disabled = false;
  }
});

els.forgotForm.addEventListener('submit', async (e) => {
  e.preventDefault();
  els.forgotError.classList.add('hidden');
  const email = els.forgotEmail.value.trim();
  try {
    await postJson('/forgot', { email });
    showAuthView('login', tr('If {email} has a POEMs+Answers account, we have sent it a link to choose a new password. The link works for one hour.', { email }));
  } catch (err) {
    showError(els.forgotError, err.message);
  }
});

els.resetForm.addEventListener('submit', async (e) => {
  e.preventDefault();
  els.resetError.classList.add('hidden');
  const password = els.resetPassword.value;
  if (!passwordOk(password)) return showError(els.resetError, 'Please choose a password that meets all of the rules above.');
  if (password !== els.resetConfirm.value) return showError(els.resetError, 'The two passwords do not match.');
  try {
    const data = await postJson('/reset', { token: resetToken, password });
    resetToken = null;
    remember();
    els.resetForm.reset();
    await init(data.user);
  } catch (err) {
    showError(els.resetError, err.message);
  }
});

function showApp(user) {
  els.loginScreen.classList.add('hidden');
  els.appRoot.classList.remove('hidden');
  els.whoAmI.textContent = tr('Signed in as {name}', { name: user.displayName });
  if (user.mustChangePassword) {
    els.settingsPanel.classList.remove('hidden');
    els.settingsError.textContent = 'Please set your own password before continuing.';
    els.settingsError.classList.remove('hidden');
  }
}

els.loginForm.addEventListener('submit', async (e) => {
  e.preventDefault();
  els.loginError.classList.add('hidden');
  try {
    const resp = await fetch('/api/login', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ username: els.loginUsername.value.trim(), password: els.loginPassword.value })
    });
    const data = await resp.json().catch(() => ({}));
    if (!resp.ok) throw new Error(data.error || 'Login failed.');
    els.loginPassword.value = '';
    remember();
    await init(data.user);
  } catch (err) {
    els.loginError.textContent = err.message;
    els.loginError.classList.remove('hidden');
  }
});

els.logoutBtn.addEventListener('click', async () => {
  await fetch('/api/logout', { method: 'POST' });
  location.reload(); // starts the next person (or the next login) from a clean page
});

els.changePasswordForm.addEventListener('submit', async (e) => {
  e.preventDefault();
  els.settingsError.classList.add('hidden');
  try {
    await api('/change-password', {
      method: 'POST',
      body: { currentPassword: els.currentPassword.value, newPassword: els.newPassword.value }
    });
    els.currentPassword.value = '';
    els.newPassword.value = '';
    els.settingsError.classList.add('hidden');
    els.settingsSaved.classList.remove('hidden');
    setTimeout(() => {
      els.settingsSaved.classList.add('hidden');
      els.settingsPanel.classList.add('hidden');
    }, 1500);
  } catch (err) {
    els.settingsError.textContent = err.message;
    els.settingsError.classList.remove('hidden');
  }
});

// ---------- The menu at the top right ----------
function setMenuOpen(open) {
  els.userMenu.classList.toggle('hidden', !open);
  els.menuBtn.setAttribute('aria-expanded', String(open));
}
els.menuBtn.addEventListener('click', (e) => {
  e.stopPropagation();
  setMenuOpen(els.userMenu.classList.contains('hidden'));
});
els.userMenu.addEventListener('click', (e) => { if (e.target.closest('button, a')) setMenuOpen(false); });
document.addEventListener('click', (e) => { if (!els.userMenu.contains(e.target) && e.target !== els.menuBtn) setMenuOpen(false); });
document.addEventListener('keydown', (e) => {
  if (e.key === 'Escape' && !els.userMenu.classList.contains('hidden')) { setMenuOpen(false); els.menuBtn.focus(); }
});

els.settingsToggle.addEventListener('click', () => els.settingsPanel.classList.toggle('hidden'));

// Editors: the email address "Forgot password?" sends their reset link to.
els.editorEmailForm.addEventListener('submit', async (e) => {
  e.preventDefault();
  els.editorEmailError.classList.add('hidden');
  try {
    const data = await api('/editor-email', { method: 'POST', body: { email: els.editorEmail.value.trim() } });
    currentUser = data.user;
    els.editorEmail.value = currentUser.email || '';
    els.editorEmailSaved.classList.remove('hidden');
    setTimeout(() => els.editorEmailSaved.classList.add('hidden'), 2000);
  } catch (err) {
    els.editorEmailError.textContent = err.message;
    els.editorEmailError.classList.remove('hidden');
  }
});

// ---------- Readers: the daily POEM email, and asking for POEMs+Answers ----------
els.dailyEmailToggle.addEventListener('change', async () => {
  const on = els.dailyEmailToggle.checked;
  try {
    const data = await api('/daily-email', { method: 'POST', body: { on } });
    currentUser = data.user;
  } catch (err) {
    els.dailyEmailToggle.checked = !on;
    window.alert(err.message);
  }
});
els.requestFullBtn.addEventListener('click', () => {
  els.requestFullForm.classList.remove('hidden');
  els.requestFullDone.classList.add('hidden');
  els.requestFullError.classList.add('hidden');
  els.requestFullPanel.classList.remove('hidden');
  els.requestFullNote.focus();
});
els.requestFullCancel.addEventListener('click', () => els.requestFullPanel.classList.add('hidden'));
els.requestFullForm.addEventListener('submit', async (e) => {
  e.preventDefault();
  els.requestFullError.classList.add('hidden');
  try {
    const data = await api('/request-full-access', { method: 'POST', body: { note: els.requestFullNote.value.trim() } });
    currentUser = data.user;
    applyRole();
    els.requestFullForm.classList.add('hidden');
    els.requestFullDone.classList.remove('hidden');
    setTimeout(() => els.requestFullPanel.classList.add('hidden'), 5000);
  } catch (err) {
    showError(els.requestFullError, err.message);
  }
});

// ---------- About POEMs+Answers / About POEMs: the pages' text in a pop-up ----------
// Links marked data-about (in the menu and on the login screen) open it, and so do the links
// between the two pages inside it. The type is the POEM pop-up's (larger for readers).
const ABOUT_PAGES = ['about.html', 'about-poems.html', 'disclaimer.html'];
async function showAbout(page) {
  let doc;
  try {
    const resp = await fetch(page);
    if (!resp.ok) throw new Error(`Request failed (${resp.status}).`);
    doc = new DOMParser().parseFromString(await resp.text(), 'text/html');
  } catch (err) {
    alert(tr('Could not open this page: {msg}', { msg: err.message }));
    return;
  }
  const section = doc.querySelector('section.terms');
  if (!section) return;
  // Leave out "Back to POEMs+Answers" (and the " · " before it), and its line if nothing else is on it.
  section.querySelectorAll('a[href="/"]').forEach(a => {
    const p = a.parentElement;
    const before = a.previousSibling;
    if (before && before.nodeType === Node.TEXT_NODE) before.textContent = before.textContent.replace(/\s*·\s*$/, '');
    a.remove();
    if (p && p.tagName === 'P' && !p.textContent.trim()) p.remove();
  });
  // A page whose title is above the box (About Primary Care POEMs) gets it inside the pop-up.
  const heading = doc.querySelector('header h1');
  if (!section.querySelector('h2') && heading) {
    const h2 = document.createElement('h2');
    h2.textContent = heading.textContent;
    section.prepend(h2);
  }
  const view = document.createElement('article');
  view.className = 'poem-view about-view' + (!currentUser || isReader() ? ' reader-view' : '');
  view.append(...section.childNodes);
  view.querySelectorAll('a[href]').forEach(a => {
    if (ABOUT_PAGES.includes(a.getAttribute('href'))) a.dataset.about = '';
    else { a.target = '_blank'; a.rel = 'noopener'; }
  });
  showInfo(view);
}
// Shows an article (with an h2 title) in the pop-up.
function showInfo(view) {
  els.aboutModalBody.textContent = '';
  els.aboutModalBody.appendChild(view);
  els.aboutModalBody.scrollTop = 0;
  els.aboutModal.setAttribute('aria-label', (view.querySelector('h2') || {}).textContent || 'About');
  els.aboutModal.classList.remove('hidden');
  document.body.classList.add('modal-open');
  els.aboutModalClose.focus();
}
function closeAbout() {
  els.aboutModal.classList.add('hidden');
  document.body.classList.remove('modal-open');
  els.aboutModalBody.textContent = '';
}
document.addEventListener('click', (e) => {
  const link = e.target.closest('a[data-about]');
  if (!link) return;
  e.preventDefault();
  showAbout(link.getAttribute('href'));
});
els.aboutModalClose.addEventListener('click', closeAbout);
// The searching instructions, from the menu.
els.searchHelpBtn.addEventListener('click', () => {
  const view = document.createElement('article');
  view.className = 'poem-view about-view' + (isReader() ? ' reader-view' : '');
  view.appendChild(els.searchHelp.content.cloneNode(true));
  showInfo(view);
});
els.aboutModal.addEventListener('mousedown', (e) => { if (e.target === els.aboutModal) closeAbout(); });
document.addEventListener('keydown', (e) => { if (e.key === 'Escape' && !els.aboutModal.classList.contains('hidden')) closeAbout(); });

// ---------- Risk scores and calculators opened from a chapter ----------
// They open over the chapter, so the reader keeps their place: the tab's own page is moved
// into the pop-up, and back when it closes.
const toolPop = document.getElementById('toolPop');
let popped = null; // { panel, home (marks where it goes back), from (what had the focus) }
function openToolPop(panel) {
  closeToolPop();
  popped = { panel, home: document.createComment('in the pop-up'), from: document.activeElement };
  panel.replaceWith(popped.home);
  document.getElementById('toolPopBody').replaceChildren(panel);
  panel.classList.remove('hidden');
  toolPop.classList.remove('hidden');
  document.body.classList.add('modal-open');
  document.getElementById('toolPopBody').scrollTop = 0;
  document.getElementById('toolPopClose').focus();
}
function closeToolPop() {
  if (!popped) return;
  const { panel, home, from } = popped;
  popped = null;
  panel.classList.add('hidden');
  home.replaceWith(panel);
  toolPop.classList.add('hidden');
  document.body.classList.remove('modal-open');
  if (panel === els.tabTools) closeTool();
  if (from && from.isConnected) from.focus({ preventScroll: true });
}
document.getElementById('toolPopClose').addEventListener('click', closeToolPop);
toolPop.addEventListener('mousedown', (e) => { if (e.target === toolPop) closeToolPop(); });
document.addEventListener('keydown', (e) => { if (e.key === 'Escape' && !document.querySelector('.picker-overlay')) closeToolPop(); });

// ---------- Back to the top ----------
// The button shows once the page is scrolled down, on every tab. A double click on a section
// heading in Edit Chapters does the same (in Chapters, headings open and close on a click).
const toTop = document.getElementById('toTop');
const showToTop = () => toTop.classList.toggle('hidden', window.scrollY < 500);
window.addEventListener('scroll', showToTop, { passive: true });
toTop.addEventListener('mousedown', (e) => e.preventDefault()); // keep the cursor where it is in an editor
toTop.addEventListener('click', () => window.scrollTo(0, 0));
document.addEventListener('dblclick', (e) => {
  if (!e.target.closest('.ce-section-title')) return;
  window.getSelection().removeAllRanges();
  window.scrollTo(0, 0);
});

// ---------- Tabs ----------
// Signs and Symptoms and Diagnostic Tests share one panel (the same calculator, different data).
function switchTab(name) {
  closeToolPop();
  const panels = {
    upload: els.tabUpload, browse: els.tabBrowse, search: els.tabSearch, evidence: els.tabEvidence,
    chapters: els.tabChapters, chapteredit: els.tabChapterEdit, ddx: els.tabDdx, signs: els.tabCalc, tests: els.tabCalc, tools: els.tabTools, derm: els.tabDerm, edit: els.tabEdit
  };
  const buttons = {
    upload: els.tabBtnUpload, browse: els.tabBtnBrowse, search: els.tabBtnSearch, evidence: els.tabBtnEvidence,
    chapters: els.tabBtnChapters, chapteredit: els.tabBtnChapterEdit, ddx: els.tabBtnDdx, signs: els.tabBtnSigns, tests: els.tabBtnTests, tools: els.tabBtnTools, derm: els.tabBtnDerm, edit: els.tabBtnEdit
  };
  for (const panel of new Set(Object.values(panels))) panel.classList.toggle('hidden', panel !== panels[name]);
  for (const [key, button] of Object.entries(buttons)) button.classList.toggle('active', key === name);
  window.scrollTo(0, 0); // show the tab headings, not wherever the previous tab was scrolled to
  if (name === 'ddx' || name === 'signs' || name === 'tests') openCalculatorTab(name);
}

els.tabBtnUpload.addEventListener('click', () => switchTab('upload'));
els.tabBtnBrowse.addEventListener('click', () => switchTab('browse'));
els.tabBtnSearch.addEventListener('click', () => { switchTab('search'); els.searchInput.focus(); });
els.tabBtnEvidence.addEventListener('click', () => {
  switchTab('evidence');
  // Start from the words already typed on the Search tab.
  if (!els.evidenceTopic.value.trim() && els.searchInput.value.trim()) els.evidenceTopic.value = els.searchInput.value.trim();
  els.evidenceTopic.focus();
});
els.tabBtnEdit.addEventListener('click', () => switchTab('edit'));
els.tabBtnChapters.addEventListener('click', () => switchTab('chapters'));
els.tabBtnChapterEdit.addEventListener('click', () => switchTab('chapteredit'));
els.tabBtnDdx.addEventListener('click', () => switchTab('ddx'));
els.tabBtnSigns.addEventListener('click', () => switchTab('signs'));
els.tabBtnTests.addEventListener('click', () => switchTab('tests'));
els.tabBtnTools.addEventListener('click', () => switchTab('tools'));
els.tabBtnDerm.addEventListener('click', () => switchTab('derm'));

let extractedText = '';
let currentDocId = null;
const TRACK_DEBOUNCE_MS = 900;
let sortColumn = 'publicationDate'; // 'poet' | 'publicationDate' | 'title'
let sortDir = 'desc'; // 'asc' | 'desc' (newest first by default)
let poemsCache = [];
let currentUser = null;
let currentPubmedUrl = null; // saved PubMed URL of the open POEM (shown when the ID is "NA")

// The two long-text fields are rich-text editors. Each keeps its own snapshot
// (baseline) for track changes; baseline is null while tracking is off.
const richEditors = [
  { el: els.synopsisEditor, baseline: null, timer: null },
  { el: els.bottomLineEditor, baseline: null, timer: null }
];

// ---------- Publication date options ----------
const MONTH_NAMES = ['January', 'February', 'March', 'April', 'May', 'June',
  'July', 'August', 'September', 'October', 'November', 'December'];

function monthValue(date) {
  return `${date.getFullYear()}-${String(date.getMonth() + 1).padStart(2, '0')}`;
}

// Short form for the Browse list: "Dec 26".
// Month names in the interface language (English as before).
const monthName = (m, style) => lang === 'en'
  ? (style === 'short' ? MONTH_NAMES[m - 1].slice(0, 3) : MONTH_NAMES[m - 1])
  : new Date(Date.UTC(2000, m - 1, 15)).toLocaleDateString(dateLocale, { month: style, timeZone: 'UTC' }).replace(/\.$/, '');

function formatShortMonthYear(value) {
  const m = /^(\d{4})-(\d{2})$/.exec(value || '');
  return m ? `${monthName(Number(m[2]), 'short')} ${m[1].slice(2)}` : '';
}

function formatMonthYear(value) {
  if (!value) return '';
  const [y, m] = value.split('-').map(Number);
  return `${monthName(m, 'long')} ${y}`;
}

function populatePubDateOptions() {
  const now = new Date();
  for (let i = 0; i <= 12; i++) {
    const d = new Date(now.getFullYear(), now.getMonth() + i, 1);
    const opt = document.createElement('option');
    opt.value = monthValue(d);
    opt.textContent = formatMonthYear(monthValue(d));
    els.pubDateSelect.appendChild(opt);
  }
}
populatePubDateOptions();

// ---------- Dropdown options for the structured fields ----------
const ALLOCATION_OPTIONS = ['Concealed', 'Unconcealed', 'Uncertain', 'Not applicable'];
const FUNDING_OPTIONS = ['Industry', 'Government', 'Foundation', 'Industry + Foundation', 'Industry + Government',
  'Self-funded or unfunded', 'Government + Foundation', 'Government + Foundation + Industry', 'Unknown/not stated', 'Other'];
const STUDY_DESIGN_OPTIONS = ['Meta-analysis (randomized controlled trials)', 'Meta-analysis (cohort or case-control)',
  'Meta-analysis (diagnostic)', 'Meta-analysis (individual patient data)', 'Meta-analysis (other)', 'Network meta-analysis', 'Systematic review',
  'Randomized controlled trial (double-blinded)', 'Randomized controlled trial (single-blinded)',
  'Randomized controlled trial (outcome assessor-blinded)', 'Randomized controlled trial (nonblinded)',
  'Non-randomized controlled trial', 'Cross-over trial (randomized)', 'Cross-over trial (non-randomized)',
  'Decision rule (validation)', 'Decision rule (development only)', 'Diagnostic test evaluation',
  'Cost-effectiveness analysis', 'Decision analysis', 'Descriptive', 'Cost analysis', 'Ecologic', 'Case series',
  'Time series', 'Qualitative', 'Practice guideline', 'Cohort (prospective)', 'Cohort (retrospective)',
  'Case-control', 'Cross-sectional', 'Other', 'Not applicable'];
const SETTING_OPTIONS = ['Inpatient (ICU only)', 'Inpatient (any location)', 'Inpatient (ward only)',
  'Inpatient (any location) with outpatient follow-up', 'Emergency department', 'Outpatient (any)',
  'Outpatient (primary care)', 'Outpatient (specialty)', 'Nursing home/extended care facility', 'Rehab unit',
  'Various (meta-analysis)', 'Various (guideline)', 'Uncertain', 'Population-based', 'Other', 'Not applicable'];
const AGE_GROUP_OPTIONS = [['1', 'Adults'], ['2', 'Children'], ['3', 'Both adults and children'], ['0', 'Not specified']];
const SUPERTYPE_OPTIONS = [
  ['Ad', 'Ad — Practice administration or health systems'], ['DxHP', 'DxHP — Diagnosis by history, signs, symptoms, exam'],
  ['DxTe', 'DxTe — Diagnosis by a test'], ['DxDf', 'DxDf — Differential diagnosis'],
  ['DxRl', 'DxRl — Risk score or clinical decision rule'], ['DxZA', 'DxZA — Diagnosis: signs/symptoms plus tests'],
  ['EdMD', 'EdMD — Medical education'], ['EdPt', 'EdPt — Patient education'], ['EtCs', 'EtCs — Causation and etiology'],
  ['EtEp', 'EtEp — Incidence or prevalence'], ['Etrk', 'Etrk — Risk factors'], ['Px', 'Px — Prognosis or natural history'],
  ['PxFU', 'PxFU — Follow-up tests and monitoring'], ['Sc', 'Sc — Screening'], ['ScPv', 'ScPv — Primary prevention'],
  ['TxCt', 'TxCt — Cost-effectiveness or decision analysis'], ['TxGd', 'TxGd — Treatment guideline'],
  ['TxRx', 'TxRx — Drug therapy'], ['TxSx', 'TxSx — Surgical or procedural therapy'],
  ['TCAM', 'TCAM — Complementary/alternative medicine'], ['TxDt', 'TxDt — Dietary therapy, vitamins, supplements'],
  ['TxZA', 'TxZA — Comparing therapy categories, counseling, exercise'], ['TxHm', 'TxHm — Harms of treatment']];
const LOE_OPTIONS = ['1a', '1a-', '1b', '1b-', '1c', '1c-', '2a', '2a-', '2b', '2b-', '2c', '2c-', '3a', '3a-', '3b', '3b-', '4', '4-', '5'];

function fillSelect(select, options, blankLabel) {
  select.textContent = '';
  const blank = document.createElement('option');
  blank.value = '';
  blank.textContent = blankLabel;
  select.appendChild(blank);
  options.forEach(o => {
    const [value, label] = Array.isArray(o) ? o : [o, o];
    const opt = document.createElement('option');
    opt.value = value;
    opt.textContent = label;
    select.appendChild(opt);
  });
}

// Sets a dropdown to an exact stored value. Older records can hold values that
// are not in the standard list, so those are added as an extra option rather
// than being silently changed.
function setSelectValue(select, value, label) {
  const v = value === null || value === undefined ? '' : String(value);
  if (v && ![...select.options].some(o => o.value === v)) {
    const opt = document.createElement('option');
    opt.value = v;
    opt.textContent = label || v;
    select.appendChild(opt);
  }
  select.value = v;
}

// Matches text from a Claude draft to a standard option, ignoring case,
// hyphens and spacing (so "Decision-analysis" finds "Decision analysis").
const optionKey = (s) => String(s).toLowerCase().replace(/[^a-z0-9]/g, '');
function setSelectFromDraft(select, text) {
  const t = (text || '').trim();
  if (!t) { select.value = ''; return; }
  const match = [...select.options].find(o => o.value && optionKey(o.value) === optionKey(t));
  setSelectValue(select, match ? match.value : t);
}

fillSelect(els.allocationSelect, ALLOCATION_OPTIONS, 'Not specified');
fillSelect(els.fundingSelect, FUNDING_OPTIONS, 'Not specified');
fillSelect(els.studyDesignSelect, STUDY_DESIGN_OPTIONS, 'Not specified');
fillSelect(els.settingSelect, SETTING_OPTIONS, 'Not specified');
fillSelect(els.ageGroupSelect, AGE_GROUP_OPTIONS, 'Not specified');
fillSelect(els.supertypeSelect, SUPERTYPE_OPTIONS, 'Not specified');
fillSelect(els.loeSelect, LOE_OPTIONS, 'Not specified');
// Edit POEMs: fields still empty are tinted (CSS .flag-empty), so missing details stand out.
[els.referenceInput, els.questionInput, els.allocationSelect, els.fundingSelect, els.studyDesignSelect,
  els.settingSelect, els.ageGroupSelect, els.supertypeSelect, els.loeSelect, els.pubmedIdInput]
  .forEach(el => el.classList.add('flag-empty'));

function applyNewDocumentDefaults() {
  if (currentUser && [...els.poetSelect.options].some(o => o.value === currentUser.displayName)) {
    els.poetSelect.value = currentUser.displayName;
  }
  const now = new Date();
  const defaultDate = new Date(now.getFullYear(), now.getMonth() + 2, 1);
  els.pubDateSelect.value = monthValue(defaultDate);
  els.statusSelect.value = 'Initial authoring';
}

// ---------- PDF copy to Google Drive ----------
// When the server is set up for it (routes/pdf-copy.js), each PDF read here is also saved to
// Google Drive, in the folder for the new POEM's default publication month (two months ahead).
let driveEnabled = null;
async function copyPdfToDrive(file) {
  els.driveStatus.textContent = '';
  try {
    if (driveEnabled === null) driveEnabled = (await api('/pdf-copy')).enabled;
    if (!driveEnabled) return;
    const now = new Date();
    const month = monthValue(new Date(now.getFullYear(), now.getMonth() + 2, 1));
    els.driveStatus.textContent = 'Saving a copy to Google Drive...';
    const resp = await fetch(`/api/pdf-copy?name=${encodeURIComponent(file.name)}&month=${month}`, {
      method: 'POST', headers: { 'Content-Type': 'application/pdf' }, body: file
    });
    const data = await resp.json().catch(() => ({}));
    if (!resp.ok) throw new Error(data.error || `Request failed (${resp.status}).`);
    els.driveStatus.textContent = `Copy saved to Google Drive: ${data.folder} / ${data.fileName}`;
  } catch (err) {
    els.driveStatus.textContent = `The copy to Google Drive was not saved: ${err.message}`;
  }
}

// ---------- PDF extraction ----------
els.pdfInput.addEventListener('change', async (e) => {
  const file = e.target.files[0];
  extractedText = '';
  els.generateBtn.disabled = true;
  els.driveStatus.textContent = '';
  if (!file) { els.fileStatus.textContent = ''; return; }

  els.fileStatus.textContent = `Reading ${file.name}...`;
  try {
    const buf = await file.arrayBuffer();
    const pdf = await pdfjsLib.getDocument({ data: buf }).promise;
    let text = '';
    for (let i = 1; i <= pdf.numPages; i++) {
      const page = await pdf.getPage(i);
      const content = await page.getTextContent();
      text += content.items.map(it => it.str).join(' ') + '\n\n';
      els.fileStatus.textContent = `Reading ${file.name}... (page ${i} of ${pdf.numPages})`;
    }
    extractedText = text.trim();
    if (!extractedText) {
      els.fileStatus.textContent = 'Could not extract any text from this PDF (it may be a scanned image without OCR).';
      return;
    }
    els.fileStatus.textContent = `Extracted ${extractedText.length.toLocaleString()} characters from ${pdf.numPages} page(s).`;
    els.generateBtn.disabled = false;
    copyPdfToDrive(file);
  } catch (err) {
    console.error(err);
    els.fileStatus.textContent = `Error reading PDF: ${err.message}`;
  }
});

// ---------- Claude call (proxied through our server) ----------
function escapeHtml(s) {
  return s.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;');
}

// Draft labels (as written by the prompt) -> form field.
const DRAFT_LABELS = {
  'title': 'title', 'reference': 'reference', 'clinical question': 'clinicalQuestion', 'allocation': 'allocation',
  'funding': 'funding', 'study design': 'studyDesign', 'population and setting': 'setting', 'age group': 'ageGroup',
  'synopsis': 'synopsis', 'bottom-line': 'bottomLine', 'bottom line': 'bottomLine', 'pubmed id': 'pubmedId'
};
const draftLabelRe = /^(Title|Reference|Clinical question|Allocation|Funding|Study design|Population and setting|Age group|Synopsis|Bottom[- ]Line|PubMed ID):\s*(.*)$/i;

function paragraphsToHtml(text) {
  return text.split(/\n\s*\n/).map(p => p.trim()).filter(Boolean)
    .map(p => `<p>${escapeHtml(p).replace(/\n/g, '<br>')}</p>`).join('');
}

// Splits the plain-text draft into one value per form field.
function parseDraft(text) {
  const fields = {};
  let key = null;
  let lines = [];
  const flush = () => { if (key) fields[key] = lines.join('\n').trim(); };
  for (const line of text.split(/\r?\n/)) {
    const m = line.match(draftLabelRe);
    if (m) { flush(); key = DRAFT_LABELS[m[1].toLowerCase()]; lines = [m[2]]; }
    else if (key) lines.push(line);
  }
  flush();
  return fields;
}

function setField(key, value) {
  switch (key) {
    case 'title': els.titleInput.value = value; break;
    case 'reference': els.referenceInput.value = value.replace(/\s*\n\s*/g, ' '); break;
    case 'clinicalQuestion': els.questionInput.value = value.replace(/\s*\n\s*/g, ' '); break;
    case 'allocation': setSelectFromDraft(els.allocationSelect, value); break;
    case 'funding': setSelectFromDraft(els.fundingSelect, value); break;
    case 'studyDesign': setSelectFromDraft(els.studyDesignSelect, value); break;
    case 'setting': setSelectFromDraft(els.settingSelect, value); break;
    case 'ageGroup': {
      const code = { adults: '1', children: '2', 'both adults and children': '3' }[value.trim().toLowerCase()];
      els.ageGroupSelect.value = code || '';
      break;
    }
    case 'synopsis': els.synopsisEditor.innerHTML = paragraphsToHtml(value); break;
    case 'bottomLine': els.bottomLineEditor.innerHTML = paragraphsToHtml(value); break;
    case 'pubmedId': {
      const m = value.match(/\d{6,9}/);
      els.pubmedIdInput.value = m ? m[0] : '';
      updatePubmedUrlDisplay();
      break;
    }
  }
}

els.generateBtn.addEventListener('click', async () => {
  if (!extractedText) {
    alert('Please upload a PDF first.');
    return;
  }

  els.generateBtn.disabled = true;
  els.generateStatus.textContent = 'Generating draft with Claude... this can take a few minutes for a long article.';

  try {
    const { draft, pmidCheck, style } = await api('/generate', { method: 'POST', body: { text: extractedText } });

    startNewDocument();
    const fields = parseDraft(draft);
    if (!Object.keys(fields).length) {
      // Unexpected layout: keep the whole text in the Synopsis so nothing is lost.
      setField('synopsis', draft);
    } else {
      Object.entries(fields).forEach(([key, value]) => setField(key, value));
    }
    formHistory.reset();
    els.generateStatus.textContent = `Draft generated${style ? ` in ${style.poet}'s style (from ${style.count} of their POEMs)` : ''}. ${pmidMessage(pmidCheck)}Review and edit below, then save.`;
    switchTab('edit');
  } catch (err) {
    console.error(err);
    els.generateStatus.textContent = `Error: ${err.message}`;
  } finally {
    els.generateBtn.disabled = false;
  }
});

// What the PubMed ID check found (pmid-check.js on the server).
function pmidMessage(c) {
  if (!c) return '';
  const art = c.article ? ` ("${c.article.title.replace(/\.$/, '')}", ${c.article.journal} ${c.article.year})` : '';
  if (c.status === 'confirmed') return `PubMed ID ${c.pmid} checked against PubMed${art}. `;
  if (c.status === 'corrected') return `PubMed ID found in PubMed: ${c.pmid}${art}${c.claudeId ? `; Claude's ${c.claudeId} was a different article` : ''}. `;
  if (c.status === 'not-found') return 'This article was not found in PubMed, so the PubMed ID is blank: enter it if the article is there. ';
  return 'PubMed could not be reached to check the PubMed ID: please check it. ';
}

// ---------- PubMed URL (built from the PubMed ID) ----------
function updatePubmedUrlDisplay() {
  const box = els.pubmedUrlDisplay;
  const id = els.pubmedIdInput.value.trim().replace(/^pmid:?\s*/i, '');
  box.textContent = '';
  let url = null;
  if (/^\d{1,9}$/.test(id)) url = `https://pubmed.ncbi.nlm.nih.gov/${id}`;
  else if (/^na$/i.test(id) && currentPubmedUrl) url = currentPubmedUrl;
  if (url) {
    const a = document.createElement('a');
    a.href = url;
    a.target = '_blank';
    a.rel = 'noopener';
    a.textContent = url;
    box.appendChild(a);
  } else {
    box.textContent = /^na$/i.test(id) ? 'No PubMed entry (NA)' : 'Filled in from the PubMed ID';
  }
}
els.pubmedIdInput.addEventListener('input', updatePubmedUrlDisplay);

// ---------- Formatting toolbar ----------
[els.btnBold, els.btnItalic, els.btnUnderline, els.btnSuper, els.btnSub, els.btnLink, els.btnPastePlain, els.btnPoemLink,
  els.btnTable, els.btnRowAdd, els.btnColAdd, els.btnRowDel, els.btnColDel, els.btnTableDel,
  els.btnAlignLeft, els.btnAlignCenter, els.btnAlignRight,
  els.reviewBtn, els.acceptBtn, els.rejectBtn].forEach(btn => {
  btn.addEventListener('mousedown', (e) => e.preventDefault()); // keep focus/selection in editor
});

els.btnBold.addEventListener('click', () => formHistory.action(() => document.execCommand('bold')));
els.btnItalic.addEventListener('click', () => formHistory.action(() => document.execCommand('italic')));
els.btnUnderline.addEventListener('click', () => formHistory.action(() => document.execCommand('underline')));
els.btnSuper.addEventListener('click', () => formHistory.action(() => document.execCommand('superscript')));
els.btnSub.addEventListener('click', () => formHistory.action(() => document.execCommand('subscript')));

els.btnLink.addEventListener('click', () => {
  const url = prompt('Link URL (must start with http://, https://, or mailto:)');
  if (!url) return;
  const trimmed = url.trim();
  if (!/^(https?:|mailto:)/i.test(trimmed)) {
    alert('Please enter a URL starting with http://, https://, or mailto:');
    return;
  }
  formHistory.action(() => document.execCommand('createLink', false, trimmed));
});

// ---------- Paste plain text (Synopsis and Bottom-line) ----------
// The button, or ⇧⌘V / Ctrl+Shift+V, pastes the clipboard's text without its fonts, colours or links.
function insertPlainText(text) {
  text = String(text || '').replace(/\r\n?/g, '\n');
  if (!text) return;
  formHistory.action(() => document.execCommand('insertText', false, text));
}
els.btnPastePlain.addEventListener('click', async () => {
  const sel = window.getSelection();
  if (!sel.rangeCount || !editorContaining(sel.anchorNode)) {
    alert('Click in the Synopsis or Bottom-line where the text should go, then click Paste plain text.');
    return;
  }
  try {
    insertPlainText(await navigator.clipboard.readText());
  } catch {
    alert('The browser did not allow reading the clipboard. Use ⇧⌘V (Mac) or Ctrl+Shift+V (Windows) instead.');
  }
});
let plainPasteKey = false;
richEditors.forEach(ed => {
  ed.el.addEventListener('keydown', e => {
    plainPasteKey = (e.metaKey || e.ctrlKey) && e.shiftKey && e.key.toLowerCase() === 'v';
  });
  ed.el.addEventListener('paste', e => {
    if (!plainPasteKey) return;
    plainPasteKey = false;
    e.preventDefault();
    insertPlainText(e.clipboardData.getData('text/plain'));
  });
});

// ---------- Tables (Synopsis only) ----------
// ▦ Table puts a table below the paragraph the cursor is in; its first row is the heading row.
// While the cursor is in a table, + Row, + Column, − Row, − Column and Delete table appear,
// and Tab moves to the next cell (Shift+Tab to the one before; Tab in the last cell adds a row).
// The Bottom-line has no tables: one pasted there becomes a line of text for each row.
function selectionElement() {
  const sel = window.getSelection();
  if (!sel.rangeCount) return null;
  const n = sel.anchorNode;
  return n && (n.nodeType === Node.ELEMENT_NODE ? n : n.parentElement);
}
function currentCell() {
  const el = selectionElement();
  const cell = el && el.closest('td, th');
  return cell && els.synopsisEditor.contains(cell) && !cell.closest('table.tc-del-table') ? cell : null;
}
function placeCaret(node, atEnd = false) {
  const range = document.createRange();
  range.selectNodeContents(node);
  range.collapse(!atEnd);
  const sel = window.getSelection();
  sel.removeAllRanges();
  sel.addRange(range);
}
// A table needs a paragraph after it, or there is nowhere to click to type below it.
function ensureParagraphAfterTables(root) {
  // (A table marked as deleted is followed by its replacement, which needs none between them.)
  root.querySelectorAll(':scope > table:not(.tc-del-table)').forEach(t => {
    const next = t.nextElementSibling;
    if (!next || next.tagName === 'TABLE') t.after(Object.assign(document.createElement('p'), { innerHTML: '<br>' }));
  });
}
// Marks a table change for track changes, as typing would.
function tableEdited() {
  const ed = richEditors[0];
  if (ed.baseline === null) return;
  clearTimeout(ed.timer);
  ed.timer = setTimeout(() => renderTrackedDiff(ed), TRACK_DEBOUNCE_MS);
}
// A new cell takes the alignment of its column (copied from like, a cell next to it).
function newCell(tag, like) {
  const c = document.createElement(tag);
  c.innerHTML = '<br>';
  const align = like && like.getAttribute('align');
  if (align === 'left' || align === 'right') c.setAttribute('align', align);
  return c;
}
const cellAlignment = cell => (cell && ['left', 'right'].includes(cell.getAttribute('align')) ? cell.getAttribute('align') : 'center');
function updateTableTools() {
  const cell = currentCell();
  els.tableTools.classList.toggle('hidden', !cell);
  const align = cellAlignment(cell);
  [['left', els.btnAlignLeft], ['center', els.btnAlignCenter], ['right', els.btnAlignRight]]
    .forEach(([a, b]) => b.classList.toggle('active', !!cell && a === align));
}
document.addEventListener('selectionchange', updateTableTools);

els.btnTable.addEventListener('click', () => {
  const el = selectionElement();
  if (!el || !els.synopsisEditor.contains(el)) {
    alert('Click in the Synopsis where the table should go, then click Table. (Tables can go in the Synopsis only.)');
    return;
  }
  if (el.closest('td, th')) { alert('The cursor is in a table. Click in the text below it first.'); return; }
  const answer = prompt('How many rows and columns? For example, 4 x 3 is 4 rows (the first is the heading row) and 3 columns.', '3 x 3');
  if (answer === null) return;
  const m = /^\s*(\d+)\s*(?:x|×|\*|,|by|\s)\s*(\d+)\s*$/i.exec(answer);
  const rows = m ? Number(m[1]) : 0, cols = m ? Number(m[2]) : 0;
  if (!(rows >= 1 && rows <= 40 && cols >= 1 && cols <= 10)) {
    alert('Please type the rows and columns like 4 x 3 (up to 40 rows and 10 columns).');
    return;
  }
  formHistory.action(() => {
    const ed = els.synopsisEditor;
    const table = document.createElement('table');
    for (let r = 0; r < rows; r++) {
      const tr = table.insertRow();
      for (let c = 0; c < cols; c++) tr.appendChild(newCell(r === 0 ? 'th' : 'td'));
    }
    // The paragraph (or line) the cursor is in: the table goes below it, or replaces it if it is empty.
    let block = el === ed ? null : el;
    while (block && block.parentElement !== ed) block = block.parentElement;
    if (block && block.nodeType === Node.ELEMENT_NODE && !block.textContent.trim() && block.tagName !== 'TABLE') block.replaceWith(table);
    else if (block) block.after(table);
    else ed.appendChild(table);
    ensureParagraphAfterTables(ed);
    placeCaret(table.rows[0].cells[0]);
  });
  tableEdited();
});

// Runs a change to the table the cursor is in: fn(cell, row, table) returns the cell to put the cursor in.
function tableAction(fn) {
  const cell = currentCell();
  if (!cell) return;
  formHistory.action(() => {
    const target = fn(cell, cell.parentElement, cell.closest('table'));
    if (target) placeCaret(target);
    ensureParagraphAfterTables(els.synopsisEditor);
  });
  tableEdited();
  updateTableTools();
}
function addRowBelow(cell, row) {
  const tr = document.createElement('tr');
  for (const c of row.cells) tr.appendChild(newCell('td', c));
  row.after(tr);
  return tr.cells[Math.min(cell.cellIndex, tr.cells.length - 1)];
}
// After a row or the table goes: the paragraph below the table gets the cursor.
function paragraphAfter(table) {
  ensureParagraphAfterTables(els.synopsisEditor);
  return table.nextElementSibling;
}
els.btnRowAdd.addEventListener('click', () => tableAction(addRowBelow));
els.btnColAdd.addEventListener('click', () => tableAction((cell, row, table) => {
  const at = cell.cellIndex;
  for (const tr of table.rows) {
    const ref = tr.cells[Math.min(at, tr.cells.length - 1)];
    const added = newCell(ref && ref.tagName === 'TH' ? 'th' : 'td', ref);
    if (ref) ref.after(added); else tr.appendChild(added);
  }
  return row.cells[at + 1];
}));
els.btnRowDel.addEventListener('click', () => tableAction((cell, row, table) => {
  const next = row.nextElementSibling || row.previousElementSibling;
  if (!next) { const after = paragraphAfter(table); table.remove(); return after; }
  row.remove();
  return next.cells[Math.min(cell.cellIndex, next.cells.length - 1)];
}));
els.btnColDel.addEventListener('click', () => tableAction((cell, row, table) => {
  const at = cell.cellIndex;
  if (Array.from(table.rows).every(tr => tr.cells.length <= 1)) { const after = paragraphAfter(table); table.remove(); return after; }
  for (const tr of Array.from(table.rows)) if (tr.cells[at]) tr.cells[at].remove();
  return row.cells[Math.min(at, row.cells.length - 1)];
}));
els.btnTableDel.addEventListener('click', () => tableAction((cell, row, table) => {
  const after = paragraphAfter(table);
  table.remove();
  return after;
}));

// Left, Center and Right align the whole column the cursor is in (centred is the default).
function alignColumn(align) {
  tableAction((cell, row, table) => {
    const at = cell.cellIndex;
    for (const tr of table.rows) {
      const c = tr.cells[at];
      if (!c) continue;
      if (align === 'center') c.removeAttribute('align'); else c.setAttribute('align', align);
    }
    return cell;
  });
}
els.btnAlignLeft.addEventListener('click', () => alignColumn('left'));
els.btnAlignCenter.addEventListener('click', () => alignColumn('center'));
els.btnAlignRight.addEventListener('click', () => alignColumn('right'));

// Up and down arrows in a table move to the cell above or below in the same column (from the
// cell's first or last line; within a cell of several lines they move between its lines first).
// From the top or bottom row they go to the text above or below the table.
function onCellEdgeLine(cell, down) {
  const sel = window.getSelection();
  if (!sel.rangeCount) return true;
  const range = document.createRange();
  range.selectNodeContents(cell);
  if (down) range.setStart(sel.focusNode, sel.focusOffset); else range.setEnd(sel.focusNode, sel.focusOffset);
  const frag = range.cloneContents();
  const brs = Array.from(frag.querySelectorAll('br'));
  if (!brs.length) return true;
  // A line break with text beyond it means there is another line in that direction.
  const probe = document.createElement('div');
  probe.appendChild(frag);
  const parts = probe.innerHTML.split(/<br\s*\/?>/i).map(p => p.replace(/<[^>]*>/g, '').trim());
  return down ? !parts.slice(1).some(Boolean) : !parts.slice(0, -1).some(Boolean);
}
els.synopsisEditor.addEventListener('keydown', e => {
  if ((e.key !== 'ArrowDown' && e.key !== 'ArrowUp') || e.shiftKey || e.metaKey || e.ctrlKey || e.altKey) return;
  const cell = currentCell();
  if (!cell) return;
  const down = e.key === 'ArrowDown';
  if (!onCellEdgeLine(cell, down)) return;
  const row = cell.parentElement;
  const table = cell.closest('table');
  const rows = Array.from(table.rows);
  const next = rows[rows.indexOf(row) + (down ? 1 : -1)];
  e.preventDefault();
  if (next) {
    const target = next.cells[Math.min(cell.cellIndex, next.cells.length - 1)];
    if (target) placeCaret(target, true);
    return;
  }
  const outside = down ? table.nextElementSibling : table.previousElementSibling;
  if (outside && outside.tagName !== 'TABLE') placeCaret(outside, !down);
});

els.synopsisEditor.addEventListener('keydown', e => {
  if (e.key !== 'Tab' || e.metaKey || e.ctrlKey || e.altKey) return;
  const cell = currentCell();
  if (!cell) return;
  e.preventDefault();
  const cells = Array.from(cell.closest('table').querySelectorAll('th, td'));
  const i = cells.indexOf(cell) + (e.shiftKey ? -1 : 1);
  if (i >= 0 && i < cells.length) placeCaret(cells[i], true);
  else if (i >= cells.length) tableAction(addRowBelow);
});

// A table pasted into the Bottom-line: a paragraph for each row, its cells separated by spaces.
els.bottomLineEditor.addEventListener('input', () => {
  const tables = els.bottomLineEditor.querySelectorAll('table');
  if (!tables.length) return;
  tables.forEach(t => {
    const paras = Array.from(t.rows).map(tr => {
      const p = document.createElement('p');
      p.textContent = Array.from(tr.cells).map(c => c.textContent.trim()).filter(Boolean).join('   ');
      return p;
    }).filter(p => p.textContent);
    t.replaceWith(...paras);
  });
});

// ---------- Font name / size ----------
// Clicking a <select> moves focus away from the editor, which would normally
// collapse the text selection before "change" fires — so track the last
// non-collapsed selection made inside the editor and restore it on demand.
let savedEditorRange = null;
const editorContaining = (node) => richEditors.find(ed => ed.el.contains(node));
document.addEventListener('selectionchange', () => {
  const sel = window.getSelection();
  if (!sel.rangeCount || sel.isCollapsed) return;
  const range = sel.getRangeAt(0);
  if (editorContaining(range.commonAncestorContainer)) savedEditorRange = range.cloneRange();
});

function clearDescendantFontStyles(container) {
  container.querySelectorAll('*').forEach(el => {
    el.style.removeProperty('font-family');
    el.style.removeProperty('font-size');
    if (el.tagName === 'FONT') {
      el.removeAttribute('face');
      el.removeAttribute('size');
    }
  });
}

function applyFontStyle(styleProp, cssValue) {
  if (!savedEditorRange || savedEditorRange.collapsed) {
    alert('Select some text in the Synopsis or Bottom-line first.');
    return;
  }
  const sel = window.getSelection();
  sel.removeAllRanges();
  sel.addRange(savedEditorRange);
  const range = savedEditorRange;

  const span = document.createElement('span');
  span.style[styleProp] = cssValue;
  try {
    range.surroundContents(span);
  } catch {
    const frag = range.extractContents();
    span.appendChild(frag);
    range.insertNode(span);
  }
  clearDescendantFontStyles(span); // override any font styling carried in from pasted content

  const newRange = document.createRange();
  newRange.selectNodeContents(span);
  sel.removeAllRanges();
  sel.addRange(newRange);
  savedEditorRange = newRange.cloneRange();
  const owner = editorContaining(span);
  if (owner) owner.el.dispatchEvent(new Event('input', { bubbles: true }));
}

// Choosing the font or size the list already shows is not a "change" to the browser, so opening a
// list blanks it for the moment (a hidden empty option): any choice, the same one too, then applies.
// Closing the list without choosing puts the shown value back.
[[els.fontNameSelect, v => applyFontStyle('fontFamily', v)], [els.fontSizeSelect, v => applyFontStyle('fontSize', `${v}pt`)]].forEach(([select, apply]) => {
  let shown = select.value;
  const blank = () => { if (select.value) { shown = select.value; select.value = ''; } };
  select.addEventListener('mousedown', blank);
  select.addEventListener('focus', blank);
  select.addEventListener('change', () => {
    if (!select.value) return;
    shown = select.value;
    apply(select.value);
  });
  select.addEventListener('blur', () => { if (!select.value) select.value = shown; });
});

// ---------- Link to another POEM ----------
// Select text in the Synopsis or Bottom-line, type a 6-digit POEM ID and click Link to POEM (or
// press Return). The link is a full inforetriever.org address, so it also works in the Word
// documents and the daily email; in the app it opens that POEM in the pop-up.
const POEM_LINK_BASE = 'https://inforetriever.org/?poem=';
const poemNumberInLink = href => {
  try {
    const u = new URL(href, location.href);
    if (u.host !== 'inforetriever.org' && u.host !== 'www.inforetriever.org' && u.host !== location.host) return null;
    const num = u.searchParams.get('poem');
    return /^\d{6}$/.test(num || '') ? num : null;
  } catch { return null; }
};
async function insertPoemLink() {
  const num = els.poemLinkInput.value.trim();
  if (!/^\d{6}$/.test(num)) {
    alert('Type a 6-digit POEM ID.');
    els.poemLinkInput.focus();
    return;
  }
  const range = savedEditorRange && !savedEditorRange.collapsed ? savedEditorRange.cloneRange() : null;
  const owner = range && editorContaining(range.commonAncestorContainer);
  if (!owner) {
    alert('First select the text in the Synopsis or Bottom-line that should become the link.');
    return;
  }
  els.btnPoemLink.disabled = true;
  try {
    await api(`/poems/number/${num}/view`);
  } catch {
    alert(`There is no POEM with the ID ${num}.`);
    els.poemLinkInput.focus();
    return;
  } finally {
    els.btnPoemLink.disabled = false;
  }
  owner.el.focus();
  const sel = window.getSelection();
  sel.removeAllRanges();
  sel.addRange(range);
  formHistory.action(() => document.execCommand('createLink', false, POEM_LINK_BASE + num));
  els.poemLinkInput.value = '';
}
els.btnPoemLink.addEventListener('click', insertPoemLink);
els.poemLinkInput.addEventListener('keydown', e => { if (e.key === 'Enter') { e.preventDefault(); insertPoemLink(); } });
els.poemLinkInput.addEventListener('input', () => {
  const digits = els.poemLinkInput.value.replace(/\D/g, '').slice(0, 6);
  if (digits !== els.poemLinkInput.value) els.poemLinkInput.value = digits;
});

// ---------- Track changes: tokenize / diff / render ----------
function getStyleFlags(node, root) {
  let bold = false, italic = false, underline = false, sup = false, sub = false, href = null;
  let fontFamily = null, fontSize = null;
  let el = node.nodeType === Node.TEXT_NODE ? node.parentElement : node;
  while (el && el !== root) {
    const tag = el.tagName;
    if (tag === 'B' || tag === 'STRONG') bold = true;
    if (tag === 'I' || tag === 'EM') italic = true;
    if (tag === 'U') underline = true;
    if (tag === 'SUP') sup = true;
    if (tag === 'SUB') sub = true;
    if (tag === 'A' && !href) href = el.getAttribute('href');
    if (!fontFamily && el.style && el.style.fontFamily) fontFamily = el.style.fontFamily;
    if (!fontSize && el.style && el.style.fontSize) fontSize = el.style.fontSize;
    el = el.parentElement;
  }
  return { bold, italic, underline, sup, sub, href, fontFamily, fontSize };
}

// Text already marked as a tracked deletion is kept in the DOM only for display;
// it must not count as "live" content, or a second diff pass would see it as
// still-present and silently un-mark the deletion.
function isInsideTrackedDeletion(el, root) {
  while (el && el !== root) {
    if (el.classList && (el.classList.contains('tc-del') || el.classList.contains('tc-del-table'))) return true;
    el = el.parentElement;
  }
  return false;
}

function tokenizeParagraph(pEl) {
  const tokens = [];
  const walker = document.createTreeWalker(pEl, NodeFilter.SHOW_TEXT, {
    acceptNode(node) {
      return isInsideTrackedDeletion(node.parentElement, pEl)
        ? NodeFilter.FILTER_SKIP : NodeFilter.FILTER_ACCEPT;
    }
  });
  let n;
  while ((n = walker.nextNode())) {
    const style = getStyleFlags(n, pEl);
    const parts = n.textContent.split(/(\s+)/).filter(p => p.length > 0);
    for (const part of parts) tokens.push({ text: part, ...style });
  }
  return tokens;
}

// A table is one token. Two tables with the same rows and columns count as the same table,
// and their cells are compared one by one; a table whose shape changed is shown as the old
// table deleted and the new one inserted. A table already marked as deleted is not live content.
function tokenizeTable(tableEl) {
  const rows = Array.from(tableEl.rows).map(tr => Array.from(tr.cells).map(cell => ({
    header: cell.tagName === 'TH', align: cellAlignment(cell), tokens: tokenizeParagraph(cell)
  })));
  return { isTable: true, rows, text: `\u0000table ${rows.map(r => r.length).join(',')}` };
}

function tokenizeDoc(rootEl) {
  const blocks = (rootEl.children.length ? Array.from(rootEl.children) : [rootEl])
    .filter(b => !(b.classList && b.classList.contains('tc-del-table')));
  const tokens = [];
  blocks.forEach((b, i) => {
    if (i > 0) tokens.push({ text: '', isBreak: true });
    if (b.tagName === 'TABLE') tokens.push(tokenizeTable(b));
    else tokens.push(...tokenizeParagraph(b));
  });
  return tokens;
}

function diffTokens(a, b) {
  const n = a.length, m = b.length;
  const key = t => (t.isBreak ? ' BREAK ' : t.text);
  const dp = Array.from({ length: n + 1 }, () => new Uint32Array(m + 1));
  for (let i = n - 1; i >= 0; i--) {
    for (let j = m - 1; j >= 0; j--) {
      dp[i][j] = key(a[i]) === key(b[j]) ? dp[i + 1][j + 1] + 1 : Math.max(dp[i + 1][j], dp[i][j + 1]);
    }
  }
  const chunks = [];
  const push = (type, tok) => {
    const last = chunks[chunks.length - 1];
    if (last && last.type === type) last.tokens.push(tok);
    else chunks.push({ type, tokens: [tok] });
  };
  let i = 0, j = 0;
  while (i < n && j < m) {
    if (key(a[i]) === key(b[j])) { push('equal', b[j].isTable ? { ...b[j], base: a[i] } : b[j]); i++; j++; }
    else if (dp[i + 1][j] >= dp[i][j + 1]) { push('delete', a[i]); i++; }
    else { push('insert', b[j]); j++; }
  }
  while (i < n) { push('delete', a[i]); i++; }
  while (j < m) { push('insert', b[j]); j++; }
  return chunks;
}

function escapeAttr(s) {
  return s.replace(/&/g, '&amp;').replace(/"/g, '&quot;').replace(/</g, '&lt;').replace(/>/g, '&gt;');
}

function renderToken(tok) {
  let html = escapeHtml(tok.text);
  if (tok.href) html = `<a href="${escapeAttr(tok.href)}">${html}</a>`;
  if (tok.sup) html = `<sup>${html}</sup>`;
  if (tok.sub) html = `<sub>${html}</sub>`;
  if (tok.underline) html = `<u>${html}</u>`;
  if (tok.italic) html = `<i>${html}</i>`;
  if (tok.bold) html = `<b>${html}</b>`;
  if (tok.fontFamily || tok.fontSize) {
    const style = [
      tok.fontFamily ? `font-family:${tok.fontFamily}` : '',
      tok.fontSize ? `font-size:${tok.fontSize}` : ''
    ].filter(Boolean).join(';');
    html = `<span style="${escapeAttr(style)}">${html}</span>`;
  }
  return html;
}

const wrapChange = (type, inner) => {
  if (!inner) return '';
  if (type === 'insert') return `<ins class="tc-ins">${inner}</ins>`;
  if (type === 'delete') return `<del class="tc-del">${inner}</del>`;
  return inner;
};

// A table token as HTML. type 'equal': each cell compared with the same cell before;
// 'insert' and 'delete': the whole table marked.
function renderTableToken(tok, type) {
  const cls = type === 'insert' ? ' class="tc-ins-table"' : type === 'delete' ? ' class="tc-del-table"' : '';
  const rows = tok.rows.map((row, r) => '<tr>' + row.map((cell, c) => {
    const tag = cell.header ? 'th' : 'td';
    let inner;
    if (type === 'equal' && tok.base) {
      const before = tok.base.rows[r][c].tokens;
      inner = diffTokens(before, cell.tokens).map(ch => wrapChange(ch.type, ch.tokens.map(renderToken).join(''))).join('');
    } else inner = cell.tokens.map(renderToken).join('');
    const align = cell.align === 'center' ? '' : ` align="${cell.align}"`;
    return `<${tag}${align}>${inner || '<br>'}</${tag}>`;
  }).join('') + '</tr>').join('');
  return `<table${cls}>${rows}</table>`;
}

function renderChunks(chunks) {
  // blocks: the HTML of each paragraph and table. current: the paragraph being built (null
  // straight after a table, as the break that follows a table starts no paragraph of its own).
  const blocks = [];
  let current = [];
  let pending = null; // { type, html: [] }: changed text waiting to be wrapped
  const flushPending = () => {
    if (pending && pending.html.length) (current || (current = [])).push(wrapChange(pending.type, pending.html.join('')));
    pending = null;
  };
  const endParagraph = () => {
    flushPending();
    if (current !== null) blocks.push(`<p>${current.join('') || '<br>'}</p>`);
    current = [];
  };
  chunks.forEach(chunk => {
    chunk.tokens.forEach(t => {
      if (t.isBreak) return endParagraph();
      if (t.isTable) {
        flushPending();
        if (current && current.length) blocks.push(`<p>${current.join('')}</p>`);
        blocks.push(renderTableToken(t, chunk.type));
        current = null;
        return;
      }
      if (current === null) current = [];
      if (chunk.type === 'equal') { flushPending(); current.push(renderToken(t)); return; }
      if (!pending || pending.type !== chunk.type) { flushPending(); pending = { type: chunk.type, html: [] }; }
      pending.html.push(renderToken(t));
    });
  });
  flushPending();
  if (current !== null) blocks.push(`<p>${current.join('') || '<br>'}</p>`);
  return blocks.join('');
}

// ---------- Track changes: controls ----------
// Caret position is tracked as a character offset over "live" text only
// (i.e. excluding text inside tracked-deletion spans), so it survives the
// innerHTML replacement that happens every time we re-render the diff.
function getCaretOffset(root) {
  const sel = window.getSelection();
  if (!sel.rangeCount) return null;
  const range = sel.getRangeAt(0);
  if (!root.contains(range.startContainer)) return null;
  let offset = 0;
  const walker = document.createTreeWalker(root, NodeFilter.SHOW_TEXT, {
    acceptNode(node) {
      return isInsideTrackedDeletion(node.parentElement, root)
        ? NodeFilter.FILTER_SKIP : NodeFilter.FILTER_ACCEPT;
    }
  });
  let n;
  while ((n = walker.nextNode())) {
    if (n === range.startContainer) return offset + range.startOffset;
    offset += n.textContent.length;
  }
  return offset;
}

function setCaretOffset(root, target) {
  if (target === null) return;
  let offset = 0;
  let last = null;
  const walker = document.createTreeWalker(root, NodeFilter.SHOW_TEXT, {
    acceptNode(node) {
      return isInsideTrackedDeletion(node.parentElement, root)
        ? NodeFilter.FILTER_SKIP : NodeFilter.FILTER_ACCEPT;
    }
  });
  let n;
  while ((n = walker.nextNode())) {
    last = n;
    const len = n.textContent.length;
    if (offset + len >= target) {
      const range = document.createRange();
      range.setStart(n, Math.max(0, target - offset));
      range.collapse(true);
      const sel = window.getSelection();
      sel.removeAllRanges();
      sel.addRange(range);
      return;
    }
    offset += len;
  }
  const range = document.createRange();
  if (last) range.setStart(last, last.textContent.length);
  else range.selectNodeContents(root);
  range.collapse(true);
  const sel = window.getSelection();
  sel.removeAllRanges();
  sel.addRange(range);
}

function hasPendingTrackedMarks(ed) {
  const marks = (e) => !!e.el.querySelector('ins.tc-ins, del.tc-del, table.tc-ins-table, table.tc-del-table');
  return ed ? marks(ed) : richEditors.some(marks);
}

function updateTrackButtonsState() {
  const on = els.trackChangesToggle.checked;
  els.reviewBtn.classList.toggle('hidden', !on);
  els.acceptBtn.classList.toggle('hidden', !on);
  els.rejectBtn.classList.toggle('hidden', !on);
  els.trackHint.classList.toggle('hidden', !on);
  const pending = hasPendingTrackedMarks();
  els.acceptBtn.disabled = !pending;
  els.rejectBtn.disabled = !pending;
}

function renderTrackedDiff(ed) {
  if (ed.baseline === null) return;
  const caret = getCaretOffset(ed.el);
  const baselineDoc = document.createElement('div');
  baselineDoc.innerHTML = ed.baseline;
  const a = tokenizeDoc(baselineDoc);
  const b = tokenizeDoc(ed.el);
  const chunks = diffTokens(a, b);
  ed.el.innerHTML = renderChunks(chunks);
  // Deleted text is shown for reference only; it must not be directly editable
  // (typing "inside" it would otherwise be silently discarded on Accept).
  ed.el.querySelectorAll('del.tc-del, table.tc-del-table').forEach(d => { d.contentEditable = 'false'; });
  ensureParagraphAfterTables(ed.el);
  setCaretOffset(ed.el, caret);
  updateTrackButtonsState();
  formHistory.refresh();
}

// HTML of an editor with every tracked change accepted (deletions removed,
// insertions kept as normal text). Used for accepting and for saving.
function acceptedHtml(ed) {
  const clone = ed.el.cloneNode(true);
  clone.querySelectorAll('del.tc-del, table.tc-del-table').forEach(el => el.remove());
  clone.querySelectorAll('ins.tc-ins').forEach(el => el.replaceWith(...el.childNodes));
  clone.querySelectorAll('table.tc-ins-table').forEach(el => el.removeAttribute('class'));
  return clone.innerHTML;
}

function acceptAllChanges(ed) {
  ed.el.innerHTML = acceptedHtml(ed);
  if (ed.baseline !== null) ed.baseline = ed.el.innerHTML;
  updateTrackButtonsState();
}

function rejectAllChanges(ed) {
  if (ed.baseline === null) return;
  ed.el.innerHTML = ed.baseline;
  updateTrackButtonsState();
}

els.trackChangesToggle.addEventListener('change', () => {
  richEditors.forEach(ed => {
    clearTimeout(ed.timer);
    if (els.trackChangesToggle.checked) {
      ed.baseline = ed.el.innerHTML;
    } else {
      if (hasPendingTrackedMarks(ed)) acceptAllChanges(ed);
      ed.baseline = null;
    }
  });
  updateTrackButtonsState();
});

richEditors.forEach(ed => {
  // Marks new edits automatically a short pause after typing stops, and
  // immediately if focus leaves the editor (e.g. clicking Save) beforehand.
  ed.el.addEventListener('input', () => {
    if (ed.baseline === null) return;
    clearTimeout(ed.timer);
    ed.timer = setTimeout(() => renderTrackedDiff(ed), TRACK_DEBOUNCE_MS);
  });
  ed.el.addEventListener('blur', () => {
    if (ed.baseline === null) return;
    clearTimeout(ed.timer);
    renderTrackedDiff(ed);
  });
});

els.reviewBtn.addEventListener('click', () => {
  richEditors.forEach(ed => { clearTimeout(ed.timer); renderTrackedDiff(ed); });
});

els.acceptBtn.addEventListener('click', () => formHistory.action(() => richEditors.forEach(acceptAllChanges)));
els.rejectBtn.addEventListener('click', () => formHistory.action(() => richEditors.forEach(rejectAllChanges)));

// ---------- Undo and Redo (Edit POEMs) ----------
// The whole form is one history: each step is a copy of every field, both editors' contents
// and their track-changes state. Typing in one field is one step until a pause of a second;
// choosing from a list, the formatting buttons and Accept/Reject all are a step each.
const FORM_FIELDS = ['titleInput', 'poetSelect', 'pubDateSelect', 'statusSelect', 'referenceInput', 'questionInput',
  'allocationSelect', 'fundingSelect', 'studyDesignSelect', 'settingSelect', 'ageGroupSelect', 'supertypeSelect',
  'loeSelect', 'pubmedIdInput'];
const formHistory = (() => {
  let undoSteps = [], redoSteps = [], last = null, burst = null, typingIn = null, quiet = false;
  const capture = () => JSON.stringify({
    v: FORM_FIELDS.map(k => els[k].value),
    h: richEditors.map(ed => ed.el.innerHTML),
    b: richEditors.map(ed => ed.baseline),
    t: els.trackChangesToggle.checked
  });
  const restore = json => {
    const st = JSON.parse(json);
    FORM_FIELDS.forEach((k, i) => { els[k].value = st.v[i]; });
    richEditors.forEach((ed, i) => {
      clearTimeout(ed.timer);
      ed.el.innerHTML = st.h[i];
      ed.baseline = st.b[i];
      ed.el.querySelectorAll('del.tc-del, table.tc-del-table').forEach(d => { d.contentEditable = 'false'; });
    });
    els.trackChangesToggle.checked = st.t;
    updatePubmedUrlDisplay();
    updateTrackButtonsState();
  };
  const buttons = () => {
    els.btnUndo.disabled = !undoSteps.length && burst === null;
    els.btnRedo.disabled = !redoSteps.length;
  };
  const push = state => {
    if (state === null || state === undoSteps[undoSteps.length - 1]) return;
    undoSteps.push(state);
    if (undoSteps.length > 200) undoSteps.shift();
    redoSteps = [];
  };
  // Ends a burst of typing: the form as it is now is what the next step starts from.
  const settle = () => { clearTimeout(burst); burst = null; typingIn = null; last = capture(); buttons(); };
  const changing = (field, typing) => {
    if (quiet) return;
    if (burst === null || !typing || field !== typingIn) {
      if (burst !== null) { clearTimeout(burst); burst = null; } // straight after other typing: the same step
      else push(last);
    }
    redoSteps = [];
    typingIn = typing ? field : null;
    clearTimeout(burst);
    burst = setTimeout(settle, typing ? 1000 : 0);
    buttons();
  };
  const step = (from, to) => {
    if (burst !== null) settle();
    const now = capture();
    while (from.length && from[from.length - 1] === now) from.pop();
    if (!from.length) return buttons();
    to.push(now);
    restore(from.pop());
    last = capture();
    buttons();
  };
  els.tabEdit.addEventListener('input', e => {
    const t = e.target;
    if (t === els.fontNameSelect || t === els.fontSizeSelect) return; // their change event is the step
    const typing = !(e.inputType || '').startsWith('format') && t.tagName !== 'SELECT';
    changing(t.closest('[contenteditable="true"]') || t, typing);
  }, true);
  els.tabEdit.addEventListener('change', e => {
    if (e.target.tagName === 'SELECT' || e.target.type === 'checkbox') changing(e.target, false);
  }, true);
  els.tabEdit.addEventListener('keydown', e => {
    if (!(e.metaKey || e.ctrlKey) || e.altKey) return;
    const key = e.key.toLowerCase();
    if (key === 'z' && !e.shiftKey) { e.preventDefault(); step(undoSteps, redoSteps); }
    else if ((key === 'z' && e.shiftKey) || key === 'y') { e.preventDefault(); step(redoSteps, undoSteps); }
  }, true);
  // The program also fills the form (lists loading, defaults): start from what is there when someone begins.
  els.tabEdit.addEventListener('focusin', () => { if (burst === null) last = capture(); });
  [els.btnUndo, els.btnRedo].forEach(b => b.addEventListener('mousedown', e => e.preventDefault()));
  els.btnUndo.addEventListener('click', () => step(undoSteps, redoSteps));
  els.btnRedo.addEventListener('click', () => step(redoSteps, undoSteps));
  return {
    // A change made by a button rather than by typing: one step.
    action(fn) {
      if (burst !== null) settle();
      push(capture());
      quiet = true;
      try { fn(); } finally { quiet = false; }
      settle();
    },
    // The form was changed by the program (track-changes marks, saving): no step, but later steps start here.
    refresh() { if (burst === null) last = capture(); },
    // A different POEM (or a new one) is open: forget the history.
    reset() { clearTimeout(burst); burst = null; typingIn = null; undoSteps = []; redoSteps = []; last = capture(); buttons(); }
  };
})();

// ---------- Library (server-backed) ----------
function formatDate(iso) {
  return new Date(iso).toLocaleString(undefined, {
    year: 'numeric', month: 'short', day: 'numeric', hour: 'numeric', minute: '2-digit'
  });
}

const LIBRARY_COLUMNS = [
  { key: 'poet', label: 'POET' },
  { key: 'publicationDate', label: 'Publication Date' },
  { key: 'title', label: 'Title' },
  { key: 'status', label: 'Status' },
  { key: 'emailDate', label: 'Email date' }
];

// The Daily InfoPOEM day, e.g. "Mon, Nov 17" (stored as 'YYYY-MM-DD').
function formatEmailDate(d) {
  if (!d) return '—';
  return new Date(`${d}T12:00:00Z`).toLocaleDateString('en-US', { weekday: 'short', month: 'short', day: 'numeric', timeZone: 'UTC' });
}

// Status sorts in workflow order (Initial authoring first, Published last).
const STATUS_ORDER = ['Initial authoring', 'Ready for review', 'Ready for final edit', 'Published'];

function sortValue(doc, key) {
  if (key === 'title') return (doc.title || '').toLowerCase();
  if (key === 'status') { const i = STATUS_ORDER.indexOf(doc.status); return i === -1 ? STATUS_ORDER.length : i; }
  if (key === 'emailDate') return doc.emailDate || '9999'; // POEMs with no day last
  if (key === 'poet') return (doc.poet || '').toLowerCase();
  return doc.publicationDate || ''; // 'YYYY-MM' sorts correctly as a string
}

// Two-step inline delete (rather than a native confirm() dialog, which some
// browsers can end up silently suppressing after "don't show more dialogs").
function buildDeleteControl(doc) {
  const container = document.createElement('div');
  container.className = 'delete-control';

  function showButton() {
    container.textContent = '';
    const btn = document.createElement('button');
    btn.className = 'library-item-delete';
    btn.textContent = 'Delete';
    btn.addEventListener('click', showConfirm);
    container.appendChild(btn);
  }

  function showConfirm() {
    container.textContent = '';
    const label = document.createElement('span');
    label.className = 'delete-confirm-label';
    label.textContent = 'Are you sure?';
    const yesBtn = document.createElement('button');
    yesBtn.className = 'library-item-delete-confirm';
    yesBtn.textContent = 'Yes';
    yesBtn.addEventListener('click', async () => {
      yesBtn.disabled = true;
      try {
        await api(`/poems/${doc.id}`, { method: 'DELETE' });
        if (currentDocId === doc.id) startNewDocument();
        await refreshLibrary();
      } catch (err) {
        alert(`Could not delete: ${err.message}`);
        showButton();
      }
    });
    const noBtn = document.createElement('button');
    noBtn.className = 'library-item-delete-cancel';
    noBtn.textContent = 'No';
    noBtn.addEventListener('click', showButton);
    container.appendChild(label);
    container.appendChild(yesBtn);
    container.appendChild(noBtn);
  }

  showButton();
  return container;
}

function renderLibrary() {
  els.library.textContent = '';

  // The historical archive (thousands of POEMs) is browsed on the Browse tab.
  const appPoems = poemsCache.filter(p => p.source === 'app');

  if (!appPoems.length) {
    const p = document.createElement('p');
    p.className = 'library-empty';
    p.textContent = 'No POEMs have been added yet.';
    els.library.appendChild(p);
    return;
  }

  // Only the 50 most recent POEMs are listed (newest publication date first, then most
  // recently added); the column sort below arranges those 50.
  const RECENT_MAX = 50;
  const recent = [...appPoems].sort((a, b) =>
    (b.publicationDate || '').localeCompare(a.publicationDate || '') ||
    (b.createdAt || '').localeCompare(a.createdAt || '')).slice(0, RECENT_MAX);

  const sorted = recent.sort((a, b) => {
    const av = sortValue(a, sortColumn), bv = sortValue(b, sortColumn);
    const cmp = av < bv ? -1 : av > bv ? 1 : 0;
    if (cmp) return sortDir === 'asc' ? cmp : -cmp;
    // POEMs with the same value: the one added most recently first.
    return (b.createdAt || '').localeCompare(a.createdAt || '');
  });

  const wrap = document.createElement('div');
  wrap.className = 'library-table-wrap';
  const table = document.createElement('table');
  table.className = 'library-table';

  const thead = document.createElement('thead');
  const headRow = document.createElement('tr');
  LIBRARY_COLUMNS.forEach(col => {
    const th = document.createElement('th');
    th.className = 'sortable';
    th.textContent = col.label;
    if (sortColumn === col.key) {
      const arrow = document.createElement('span');
      arrow.className = 'sort-arrow';
      arrow.textContent = sortDir === 'asc' ? '▲' : '▼';
      th.appendChild(arrow);
    }
    th.addEventListener('click', () => {
      if (sortColumn === col.key) {
        sortDir = sortDir === 'asc' ? 'desc' : 'asc';
      } else {
        sortColumn = col.key;
        sortDir = 'asc';
      }
      renderLibrary();
    });
    headRow.appendChild(th);
  });
  headRow.appendChild(document.createElement('th')); // delete column
  thead.appendChild(headRow);
  table.appendChild(thead);

  const tbody = document.createElement('tbody');
  sorted.forEach(doc => {
    const row = document.createElement('tr');
    row.title = `Created by ${doc.createdBy} on ${formatDate(doc.createdAt)}`;

    const poetCell = document.createElement('td');
    poetCell.textContent = doc.poet || '—';
    row.appendChild(poetCell);

    const dateCell = document.createElement('td');
    dateCell.textContent = formatMonthYear(doc.publicationDate) || '—';
    row.appendChild(dateCell);

    const titleCell = document.createElement('td');
    const titleLink = document.createElement('span');
    titleLink.className = 'library-title-link';
    titleLink.textContent = doc.title || 'Untitled POEM';
    titleLink.addEventListener('click', () => openDoc(doc.id));
    titleCell.appendChild(titleLink);
    row.appendChild(titleCell);

    const statusCell = document.createElement('td');
    statusCell.className = 'library-status';
    statusCell.textContent = doc.status || '—';
    row.appendChild(statusCell);

    const emailCell = document.createElement('td');
    emailCell.className = 'library-status';
    emailCell.textContent = formatEmailDate(doc.emailDate);
    row.appendChild(emailCell);

    const delCell = document.createElement('td');
    delCell.appendChild(buildDeleteControl(doc));
    row.appendChild(delCell);

    tbody.appendChild(row);
  });
  table.appendChild(tbody);
  wrap.appendChild(table);
  els.library.appendChild(wrap);

  if (appPoems.length > RECENT_MAX) {
    const note = document.createElement('p');
    note.className = 'hint';
    note.textContent = `Showing the ${RECENT_MAX} most recent of ${appPoems.length.toLocaleString()} POEMs added here. Use Browse or Search to find the others.`;
    els.library.appendChild(note);
  }
}

async function refreshLibrary() {
  try {
    const { poems } = await api('/poems');
    poemsCache = poems;
    renderLibrary();
    updateBrowseFilters();
  } catch (err) {
    console.error(err);
    els.library.textContent = '';
    const p = document.createElement('p');
    p.className = 'library-empty';
    p.textContent = `Could not load POEMs: ${err.message}`;
    els.library.appendChild(p);
  }
}

function resetTrackingState() {
  richEditors.forEach(ed => { clearTimeout(ed.timer); ed.baseline = null; });
  els.trackChangesToggle.checked = false;
  updateTrackButtonsState();
}

// A POEM saved with tracked changes still pending: shows them again, with tracking on.
function restoreTrackedChanges(doc) {
  const bases = [doc.synopsisBase, doc.bottomLineBase];
  if (bases.every(b => b === null || b === undefined)) return;
  els.trackChangesToggle.checked = true;
  richEditors.forEach((ed, i) => {
    ed.baseline = bases[i] ?? ed.el.innerHTML;
    renderTrackedDiff(ed);
  });
}

function clearForm() {
  currentDocId = null;
  currentPubmedUrl = null;
  [els.titleInput, els.poemNumberInput, els.referenceInput, els.questionInput, els.pubmedIdInput].forEach(i => { i.value = ''; });
  [els.allocationSelect, els.fundingSelect, els.studyDesignSelect, els.settingSelect,
    els.ageGroupSelect, els.supertypeSelect, els.loeSelect].forEach(sel => { sel.value = ''; });
  els.synopsisEditor.innerHTML = '';
  els.bottomLineEditor.innerHTML = '';
  updatePubmedUrlDisplay();
}

async function openDoc(id) {
  let doc;
  try {
    ({ poem: doc } = await api(`/poems/${id}`));
  } catch (err) {
    alert(tr('Could not open this POEM: {msg}', { msg: err.message }));
    return;
  }
  clearForm();
  currentDocId = doc.id;
  currentPubmedUrl = doc.pubmedUrl || null;
  els.titleInput.value = doc.title || '';
  setSelectValue(els.poetSelect, doc.poet);
  setSelectValue(els.pubDateSelect, doc.publicationDate, formatMonthYear(doc.publicationDate));
  els.poemNumberInput.value = doc.poemId || '';
  setSelectValue(els.statusSelect, doc.status);
  els.referenceInput.value = doc.reference || '';
  els.questionInput.value = doc.clinicalQuestion || '';
  setSelectValue(els.allocationSelect, doc.allocation);
  setSelectValue(els.fundingSelect, doc.funding);
  setSelectValue(els.studyDesignSelect, doc.studyDesign);
  setSelectValue(els.settingSelect, doc.setting);
  setSelectValue(els.ageGroupSelect, doc.ageGroup);
  setSelectValue(els.supertypeSelect, doc.supertype);
  setSelectValue(els.loeSelect, doc.loe);
  els.pubmedIdInput.value = doc.pubmedId || '';
  els.synopsisEditor.innerHTML = doc.synopsis || '';
  ensureParagraphAfterTables(els.synopsisEditor);
  els.bottomLineEditor.innerHTML = doc.bottomLine || '';
  updatePubmedUrlDisplay();
  resetTrackingState();
  restoreTrackedChanges(doc);
  els.saveStatus.textContent = '';
  formHistory.reset();
  switchTab('edit');
}

function startNewDocument() {
  clearForm();
  resetTrackingState();
  els.saveStatus.textContent = '';
  applyNewDocumentDefaults();
  formHistory.reset();
}

function formHasContent() {
  return !!(els.titleInput.value.trim() || els.referenceInput.value.trim() ||
    els.synopsisEditor.textContent.trim() || els.bottomLineEditor.textContent.trim());
}

els.newBtn.addEventListener('click', () => {
  if (formHasContent() && !confirm('Start a new POEM? Unsaved changes will be lost.')) return;
  startNewDocument();
});

async function saveCurrentDoc() {
  const poet = els.poetSelect.value;
  const publicationDate = els.pubDateSelect.value;
  if (!poet || !publicationDate) {
    alert('Please select a POET and a publication date before saving.');
    return false;
  }
  const title = els.titleInput.value.trim();
  if (!title) {
    alert('Please enter a title before saving.');
    return false;
  }

  // Tracked changes stay pending: the edited text is saved with the text before the changes,
  // and both stay marked here and when the POEM is next opened.
  const [synopsisEd, bottomEd] = richEditors;
  richEditors.forEach(ed => { clearTimeout(ed.timer); renderTrackedDiff(ed); });
  const hadPending = hasPendingTrackedMarks();
  const body = {
    title, poet, publicationDate,
    status: els.statusSelect.value,
    reference: els.referenceInput.value,
    clinicalQuestion: els.questionInput.value,
    allocation: els.allocationSelect.value,
    funding: els.fundingSelect.value,
    studyDesign: els.studyDesignSelect.value,
    setting: els.settingSelect.value,
    ageGroup: els.ageGroupSelect.value,
    supertype: els.supertypeSelect.value,
    loe: els.loeSelect.value,
    pubmedId: els.pubmedIdInput.value,
    synopsis: acceptedHtml(synopsisEd),
    bottomLine: acceptedHtml(bottomEd),
    synopsisBase: hadPending ? synopsisEd.baseline : null,
    bottomLineBase: hadPending ? bottomEd.baseline : null
  };

  try {
    let saved;
    if (currentDocId) {
      ({ poem: saved } = await api(`/poems/${currentDocId}`, { method: 'PUT', body }));
    } else {
      ({ poem: saved } = await api('/poems', { method: 'POST', body }));
    }
    currentDocId = saved.id;
    currentPubmedUrl = saved.pubmedUrl || null;
    els.poemNumberInput.value = saved.poemId || '';
    els.pubmedIdInput.value = saved.pubmedId || '';
    updatePubmedUrlDisplay();
    formHistory.refresh();
    els.saveStatus.textContent = hadPending ? 'Saved. Your tracked changes are still marked.' : 'Saved.';
    setTimeout(() => { els.saveStatus.textContent = ''; }, 3000);
    await refreshLibrary();
    return true;
  } catch (err) {
    alert(`Could not save: ${err.message}`);
    return false;
  }
}

els.saveBtn.addEventListener('click', () => {
  saveCurrentDoc();
});

els.saveExitBtn.addEventListener('click', async () => {
  if (await saveCurrentDoc()) switchTab('browse');
});

// ---------- Browse ----------
const ALL = '';

function setOptions(select, options, keep) {
  select.textContent = '';
  for (const [value, label] of options) {
    const opt = document.createElement('option');
    opt.value = value;
    opt.textContent = label;
    select.appendChild(opt);
  }
  select.value = options.some(([v]) => v === keep) ? keep : options[0][0];
}

// Rebuilds the Year / Month / Author choices from what is in the repository.
// On the first load it selects the most recent month; afterwards it keeps
// whatever the user had chosen.
const MAIN_AUTHORS = ['Barry', 'Ebell', 'Shaughnessy', 'Slawson', 'Speer', 'Shrikant'];
const NEWER_AUTHORS = ['Rowland', 'Rayala', 'Ferenchick', 'Kurotschka', 'Sexton', 'Lin', 'Tunink', 'LeFevre', 'Trahearn', 'Wilkes', 'Vlasak'];
const NAMED_AUTHORS = new Set([...MAIN_AUTHORS, ...NEWER_AUTHORS]);
const OTHER_AUTHORS = '__other__';
// Editors added on the site (Upload tab, editor accounts) join the author lists here.
function addAuthors(poets) {
  for (const name of poets || []) {
    if (!NAMED_AUTHORS.has(name)) { NAMED_AUTHORS.add(name); NEWER_AUTHORS.push(name); }
    if (![...els.poetSelect.options].some(o => o.value === name)) els.poetSelect.add(new Option(name, name));
  }
}
let browseInitialized = false;
function updateBrowseFilters() {
  const dated = poemsCache.filter(p => /^\d{4}-\d{2}$/.test(p.publicationDate || ''));
  const years = [...new Set(dated.map(p => p.publicationDate.slice(0, 4)))].sort().reverse();
  // The author choices are the named POETs (not every set of initials in the archive); anyone
  // else is under "Other authors". Newer POETs are listed once they have a POEM.
  const present = new Set(poemsCache.map(p => p.poet));
  const authors = [...MAIN_AUTHORS, ...NEWER_AUTHORS.filter(a => present.has(a))]
    .sort((a, b) => a.localeCompare(b, undefined, { sensitivity: 'base' }));
  if (poemsCache.some(p => p.poet && !NAMED_AUTHORS.has(p.poet))) authors.push(OTHER_AUTHORS);

  let year = els.browseYear.value, month = els.browseMonth.value;
  if (!browseInitialized && dated.length) {
    const latest = dated.reduce((m, p) => (p.publicationDate > m ? p.publicationDate : m), '0000-00');
    year = latest.slice(0, 4);
    month = latest.slice(5, 7);
    browseInitialized = true;
  }

  setOptions(els.browseYear, [[ALL, 'All years'], ...years.map(y => [y, y])], year);
  setOptions(els.browseMonth, [[ALL, 'All months'], ...MONTH_NAMES.map((n, i) => [String(i + 1).padStart(2, '0'), n])], month);
  setOptions(els.browseAuthor, [[ALL, 'All authors'], ...authors.map(a => [a, a === OTHER_AUTHORS ? 'Other authors' : a])], els.browseAuthor.value);
  renderBrowse();
}

let browseSort = { key: 'publicationDate', dir: 'desc' }; // newest first
let browseMatches = []; // the POEMs listed, in the order shown (for Print Word doc)

// The Author column: for the 7 POETs, a POEM still in 'Initial authoring' shows a list of the
// POETs in which only their own name can be chosen, to take the POEM over as its author
// (routes/poems.js reassign-to-me). Everyone else, and every other POEM, shows the name.
const REASSIGN_POETS = { ebell: 'Ebell', slawson: 'Slawson', speer: 'Speer', barry: 'Barry', rowland: 'Rowland', rayala: 'Rayala', shaughnessy: 'Shaughnessy' };
function authorChooser(doc) {
  const me = currentUser && REASSIGN_POETS[currentUser.username];
  if (!me || doc.status !== 'Initial authoring') return document.createTextNode(doc.poet || '—');
  const select = document.createElement('select');
  select.className = 'browse-author-select';
  select.setAttribute('aria-label', 'Author');
  select.title = 'Choose your own name to take this POEM over as its author';
  const names = Object.values(REASSIGN_POETS);
  if (!doc.poet) names.unshift('');
  else if (!names.includes(doc.poet)) names.unshift(doc.poet);
  for (const name of names) {
    const opt = document.createElement('option');
    opt.value = name;
    opt.textContent = name || '—';
    opt.disabled = name !== me && name !== doc.poet; // only your own name can be chosen
    select.appendChild(opt);
  }
  select.value = doc.poet || '';
  select.addEventListener('change', async () => {
    if (select.value !== me) { select.value = doc.poet || ''; return; }
    if (!confirm('Are you sure you want to reassign this POEM to yourself as author?')) { select.value = doc.poet || ''; return; }
    select.disabled = true;
    try {
      const { poem } = await api(`/poems/${doc.id}/reassign-to-me`, { method: 'POST' });
      Object.assign(doc, poem); // doc is the POEM's entry in poemsCache
      // The same POEM open in the editor: its POET follows, so saving it does not undo this.
      if (currentDocId === doc.id) els.poetSelect.value = poem.poet;
      renderLibrary();
      renderBrowse();
    } catch (err) {
      alert(err.message);
      await refreshLibrary(); // e.g. someone moved it to Ready for review meanwhile
    }
  });
  return select;
}

function renderBrowse() {
  const year = els.browseYear.value, month = els.browseMonth.value, author = els.browseAuthor.value;
  const age = els.browseAge.value, status = els.browseStatus.value;
  const ageMatches = p => !age || String(p.ageGroup) === age;
  const matches = poemsCache.filter(p => {
    const d = p.publicationDate || '';
    return (!year || d.slice(0, 4) === year) && (!month || d.slice(5, 7) === month) && (!author || (author === OTHER_AUTHORS ? !NAMED_AUTHORS.has(p.poet) : p.poet === author)) && ageMatches(p) && (!status || p.status === status);
  }).sort((a, b) => {
    // The chosen column (as on the Upload tab's list), then newest first, POET, title.
    if (browseSort.key !== 'publicationDate' || browseSort.dir !== 'desc') {
      const av = sortValue(a, browseSort.key), bv = sortValue(b, browseSort.key);
      const cmp = av < bv ? -1 : av > bv ? 1 : 0;
      if (cmp) return browseSort.dir === 'asc' ? cmp : -cmp;
    }
    return (b.publicationDate || '').localeCompare(a.publicationDate || '') ||
      (a.poet || '').localeCompare(b.poet || '') ||
      (a.title || '').localeCompare(b.title || '');
  });

  els.browseCount.textContent = `${matches.length.toLocaleString()} POEM${matches.length === 1 ? '' : 's'}`;
  browseMatches = matches;
  // Print Word doc works for one month at a time: a year and a month chosen, and some POEMs listed.
  els.browsePrintBtn.disabled = !(year && month && matches.length);
  els.browseDriveBtn.disabled = els.browsePrintBtn.disabled;
  checkDriveButton();
  els.browsePrintStatus.textContent = '';
  els.browseResults.textContent = '';
  if (!matches.length) {
    const p = document.createElement('p');
    p.className = 'library-empty';
    p.textContent = 'No POEMs match these filters.';
    els.browseResults.appendChild(p);
    return;
  }

  const SHOW_MAX = 500;
  const table = document.createElement('table');
  table.className = 'library-table';
  const headRow = document.createElement('tr');
  [['publicationDate', 'Date'], ['title', 'Title'], ['poet', 'Author'], ['status', 'Status'], ['emailDate', 'Email date']].forEach(([key, label]) => {
    const th = document.createElement('th');
    th.className = 'sortable';
    th.textContent = label;
    if (browseSort.key === key) {
      const arrow = document.createElement('span');
      arrow.className = 'sort-arrow';
      arrow.textContent = browseSort.dir === 'asc' ? '▲' : '▼';
      th.appendChild(arrow);
    }
    th.addEventListener('click', () => {
      browseSort = browseSort.key === key
        ? { key, dir: browseSort.dir === 'asc' ? 'desc' : 'asc' }
        : { key, dir: key === 'publicationDate' ? 'desc' : 'asc' };
      renderBrowse();
    });
    headRow.appendChild(th);
  });
  const thead = document.createElement('thead');
  thead.appendChild(headRow);
  table.appendChild(thead);

  const tbody = document.createElement('tbody');
  matches.slice(0, SHOW_MAX).forEach(doc => {
    const row = document.createElement('tr');
    const dateCell = document.createElement('td');
    dateCell.className = 'browse-date';
    dateCell.textContent = formatShortMonthYear(doc.publicationDate) || '—';
    const titleCell = document.createElement('td');
    const link = document.createElement('span');
    link.className = 'library-title-link';
    link.textContent = doc.title || 'Untitled POEM';
    link.addEventListener('click', () => {
      if (doc.status === 'Published' && !confirm('Are you sure you want to edit this POEM? It has already been published.')) return;
      openDoc(doc.id);
    });
    titleCell.appendChild(link);
    const authorCell = document.createElement('td');
    authorCell.className = 'library-status';
    authorCell.appendChild(authorChooser(doc));
    const statusCell = document.createElement('td');
    statusCell.className = 'library-status';
    statusCell.textContent = doc.status || '—';
    const emailCell = document.createElement('td');
    emailCell.className = 'library-status';
    emailCell.textContent = formatEmailDate(doc.emailDate);
    row.append(dateCell, titleCell, authorCell, statusCell, emailCell);
    tbody.appendChild(row);
  });
  table.appendChild(tbody);
  const wrap = document.createElement('div');
  wrap.className = 'library-table-wrap';
  wrap.appendChild(table);
  els.browseResults.appendChild(wrap);

  if (matches.length > SHOW_MAX) {
    const note = document.createElement('p');
    note.className = 'hint';
    note.textContent = `Showing the first ${SHOW_MAX} of ${matches.length.toLocaleString()}. Narrow the filters to see the rest.`;
    els.browseResults.appendChild(note);
  }
}

[els.browseYear, els.browseMonth, els.browseAuthor, els.browseAge, els.browseStatus].forEach(sel => sel.addEventListener('change', renderBrowse));

// Print Word doc: every POEM listed (with the filters chosen), in the order shown, for one month.
els.browsePrintBtn.addEventListener('click', async () => {
  const year = els.browseYear.value, month = els.browseMonth.value;
  if (!year || !month || !browseMatches.length) return;
  const monthName = MONTH_NAMES[Number(month) - 1];
  els.browsePrintBtn.disabled = true;
  els.browsePrintStatus.textContent = 'Creating the Word document...';
  try {
    const resp = await fetch('/api/poems/export-month', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ ids: browseMatches.map(p => p.id), month: `${year}-${month}` })
    });
    if (resp.status === 401) { showLogin(); throw new Error('Not logged in.'); }
    if (!resp.ok) {
      const data = await resp.json().catch(() => ({}));
      throw new Error(data.error || `Request failed (${resp.status}).`);
    }
    const url = URL.createObjectURL(await resp.blob());
    const a = document.createElement('a');
    a.href = url;
    a.download = `POEMs for ${monthName} ${year}.docx`;
    document.body.appendChild(a);
    a.click();
    a.remove();
    setTimeout(() => URL.revokeObjectURL(url), 10000);
    els.browsePrintStatus.textContent = `Downloaded ${browseMatches.length} POEM${browseMatches.length === 1 ? '' : 's'}.`;
  } catch (err) {
    els.browsePrintStatus.textContent = `Could not create the Word document: ${err.message}`;
  } finally {
    els.browsePrintBtn.disabled = false;
  }
});

// Save Word doc to Google Drive: the same document, in the month's PDF folder (shown only when
// saving to Drive is set up).
// Asked once, the first time an editor's Browse list is drawn (not at page load, before login).
let driveChecked = false;
function checkDriveButton() {
  if (driveChecked || !currentUser || currentUser.role !== 'editor') return;
  driveChecked = true;
  api('/pdf-copy').then(r => { if (r && r.enabled) els.browseDriveBtn.classList.remove('hidden'); }).catch(() => { driveChecked = false; });
}
els.browseDriveBtn.addEventListener('click', async () => {
  const year = els.browseYear.value, month = els.browseMonth.value;
  if (!year || !month || !browseMatches.length) return;
  els.browseDriveBtn.disabled = true;
  els.browsePrintStatus.textContent = 'Saving the Word document to Google Drive...';
  try {
    const r = await api('/poems/export-month/drive', { method: 'POST', body: { ids: browseMatches.map(p => p.id), month: `${year}-${month}` } });
    els.browsePrintStatus.textContent = `Saved ${browseMatches.length} POEM${browseMatches.length === 1 ? '' : 's'} to Google Drive as "${r.fileName}" in "${r.folder}". `;
    if (r.url) {
      const a = document.createElement('a');
      a.href = r.url; a.target = '_blank'; a.rel = 'noopener'; a.textContent = 'Open it';
      els.browsePrintStatus.appendChild(a);
    }
  } catch (err) {
    els.browsePrintStatus.textContent = `Could not save to Google Drive: ${err.message}`;
  } finally {
    els.browseDriveBtn.disabled = false;
  }
});

// ---------- Search ----------
let searchSeq = 0; // ignores the response to a search that has since been superseded

// ---------- POEM pop-up (opened from a search result or a chapter) ----------

// path: where to fetch the POEM (by default by its record id; chapters link by POEM number).
async function showPoemPopup(id, { path = `/poems/${id}/view` } = {}) {
  let html;
  try {
    ({ html } = await api(path));
  } catch (err) {
    alert(tr('Could not open this POEM: {msg}', { msg: err.message }));
    return;
  }
  els.poemModalBody.innerHTML = html; // built by the server from escaped text
  els.poemModalBody.querySelectorAll('a[href]').forEach(a => { a.target = '_blank'; a.rel = 'noopener'; });
  linkLevelsOfEvidence(els.poemModalBody);
  els.poemModalBody.scrollTop = 0;
  els.poemModal.classList.remove('hidden');
  document.body.classList.add('modal-open');
  els.poemModalClose.focus();
}

function closePoemPopup() {
  els.poemModal.classList.add('hidden');
  document.body.classList.remove('modal-open');
  els.poemModalBody.textContent = '';
}

els.poemModalClose.addEventListener('click', closePoemPopup);

// The Oxford CEBM levels of evidence table: from the Levels of evidence button on Edit POEMs,
// and from the level of evidence in a POEM pop-up (for readers too). It opens over the pop-up.
let loeOpener = null;
function openLoe(opener) {
  loeOpener = opener;
  els.loeModal.classList.remove('hidden');
  document.body.classList.add('modal-open');
  els.loeModalClose.focus();
}
function closeLoe() {
  els.loeModal.classList.add('hidden');
  if (els.poemModal.classList.contains('hidden')) document.body.classList.remove('modal-open');
  if (loeOpener && loeOpener.isConnected) loeOpener.focus();
  loeOpener = null;
}
els.loeHelpBtn.addEventListener('click', (e) => { e.preventDefault(); openLoe(els.loeHelpBtn); });
els.loeModalClose.addEventListener('click', closeLoe);
els.loeModal.addEventListener('mousedown', (e) => { if (e.target === els.loeModal) closeLoe(); });
// Capture, so Escape closes only the table and not the POEM pop-up under it.
document.addEventListener('keydown', (e) => {
  if (e.key === 'Escape' && !els.loeModal.classList.contains('hidden')) { e.stopImmediatePropagation(); closeLoe(); }
}, true);

// In a POEM pop-up, "LOE 1b" after the study design (or the "Level of evidence" label, when there is
// no study design) becomes a button that opens the table.
function loeButton(text) {
  const b = document.createElement('button');
  b.type = 'button';
  b.className = 'loe-link';
  b.textContent = text;
  b.title = tr('What the levels of evidence mean');
  return b;
}
function linkLevelsOfEvidence(root) {
  const walker = document.createTreeWalker(root, NodeFilter.SHOW_TEXT);
  const hits = [];
  for (let n = walker.nextNode(); n; n = walker.nextNode()) {
    if (/\bLOE [1-5][abc]?-?(?=\))/.test(n.nodeValue)) hits.push(n);
  }
  hits.forEach(n => {
    const m = /\bLOE [1-5][abc]?-?(?=\))/.exec(n.nodeValue);
    const after = n.splitText(m.index);
    after.splitText(m[0].length);
    after.replaceWith(loeButton(m[0]));
  });
  root.querySelectorAll('b, strong').forEach(el => {
    if (/^Level of evidence:?$/.test(el.textContent.trim())) {
      const btn = loeButton(el.textContent);
      el.textContent = '';
      el.appendChild(btn);
    }
  });
}
els.poemModalBody.addEventListener('click', (e) => {
  const loe = e.target.closest('button.loe-link');
  if (loe) { openLoe(loe); return; }
  const a = e.target.closest('a[href]');
  const num = a && poemNumberInLink(a.getAttribute('href'));
  if (!num) return;
  e.preventDefault();
  showPoemPopup(null, { path: `/poems/number/${num}/view` });
});
els.poemModal.addEventListener('mousedown', (e) => { if (e.target === els.poemModal) closePoemPopup(); });
document.addEventListener('keydown', (e) => { if (e.key === 'Escape' && !els.poemModal.classList.contains('hidden')) closePoemPopup(); });

let lastQuery = null; // { q, years, age, supertype, main } of the search being shown
let poemSort = 'relevance'; // how found POEMs are listed: 'relevance' (most relevant first) or 'date' (newest first)
let lastResults = null; // the whole search being shown
const openGroups = new Set(); // result groups the user has opened (kept open when the results are redrawn)

// The table of one category's POEMs, a page at a time (20 POEMs, 10 on a phone), with page
// numbers under it.
const poemsPerPage = () => (phoneQuery.matches ? 10 : 20);
// The down arrow after a POEM's title in the search results: shows (or hides) its short
// summary written by Claude (routes/site-search.js GET /search/summary/:id), fetched once.
const poemSummaries = new Map();
function summaryToggle(id, cell) {
  const btn = document.createElement('button');
  btn.type = 'button';
  btn.className = 'summary-toggle';
  btn.textContent = '▾';
  btn.title = tr('Show a short summary');
  btn.setAttribute('aria-label', tr('Show a short summary'));
  btn.setAttribute('aria-expanded', 'false');
  let box = null;
  btn.addEventListener('click', async () => {
    if (box) {
      box.remove();
      box = null;
      btn.textContent = '▾';
      btn.setAttribute('aria-expanded', 'false');
      return;
    }
    box = document.createElement('div');
    box.className = 'search-snippet poem-summary';
    box.textContent = tr('Loading...');
    cell.appendChild(box);
    btn.textContent = '▴';
    btn.setAttribute('aria-expanded', 'true');
    const mine = box;
    try {
      if (!poemSummaries.has(id)) poemSummaries.set(id, (await api(`/search/summary/${encodeURIComponent(id)}`)).summary || '');
      mine.textContent = poemSummaries.get(id) || tr('No short summary yet. Click the title to read the POEM.');
    } catch (err) {
      poemSummaries.delete(id);
      mine.textContent = err.message;
    }
  });
  return btn;
}

function poemTable(group, sort) {
  const table = document.createElement('table');
  table.className = 'library-table search-table';
  const headRow = document.createElement('tr');
  [['date', 'Date'], ['relevance', 'Title (relevance)']].forEach(([key, label]) => {
    const th = document.createElement('th');
    th.className = 'sortable';
    th.tabIndex = 0;
    th.textContent = label;
    if (sort === key) {
      th.setAttribute('aria-sort', 'descending');
      const arrow = document.createElement('span');
      arrow.className = 'sort-arrow';
      arrow.textContent = '▼';
      th.appendChild(arrow);
    }
    th.title = key === 'date' ? 'List newest first' : 'List most relevant first';
    th.addEventListener('click', () => sortPoems(key));
    th.addEventListener('keydown', e => { if (e.key === 'Enter') sortPoems(key); });
    headRow.appendChild(th);
  });
  const thead = document.createElement('thead');
  thead.appendChild(headRow);
  table.appendChild(thead);
  const tbody = document.createElement('tbody');
  const addRow = doc => {
    const row = document.createElement('tr');
    const dateCell = document.createElement('td');
    dateCell.textContent = formatShortMonthYear(doc.publicationDate) || '—'; // as on the Browse tab
    dateCell.className = 'search-date';
    const titleCell = document.createElement('td');
    const link = document.createElement('span');
    link.className = 'library-title-link';
    link.textContent = doc.title || 'Untitled POEM';
    link.addEventListener('click', () => showPoemPopup(doc.id));
    titleCell.append(link, summaryToggle(doc.id, titleCell));
    const statusCell = document.createElement('td');
    statusCell.className = 'library-status';
    statusCell.textContent = doc.status || '—';
    row.append(dateCell, titleCell, statusCell);
    tbody.appendChild(row);
  };
  table.appendChild(tbody);
  const wrap = document.createElement('div');
  wrap.className = 'library-table-wrap';
  wrap.appendChild(table);

  const perPage = poemsPerPage();
  const pages = Math.max(1, Math.ceil(group.poems.length / perPage));
  const pager = document.createElement('nav');
  pager.className = 'search-pager';
  pager.setAttribute('aria-label', tr('Pages of {group} POEMs', { group: tr(group.label) }));
  const note = document.createElement('p');
  note.className = 'hint';
  if (group.truncated) note.textContent = tr('These are the first {n} of {total}. Make the search more specific to narrow it.', { n: group.poems.length.toLocaleString(), total: group.total.toLocaleString() });

  const showPage = (page, scroll) => {
    tbody.textContent = '';
    group.poems.slice((page - 1) * perPage, page * perPage).forEach(addRow);
    pager.textContent = '';
    if (pages > 1) {
      const button = (label, target, { current = false, aria } = {}) => {
        const b = document.createElement('button');
        b.type = 'button';
        b.className = 'pager-btn' + (current ? ' current' : '');
        b.textContent = label;
        if (aria) b.setAttribute('aria-label', aria);
        if (current) b.setAttribute('aria-current', 'page');
        if (target < 1 || target > pages || current) b.disabled = true;
        else b.addEventListener('click', () => showPage(target, true));
        pager.appendChild(b);
      };
      button('‹', page - 1, { aria: 'Previous page' });
      // Page numbers: the first, the last, and those next to this one, with … for the gaps.
      const near = phoneQuery.matches ? 1 : 2;
      let gap = false;
      for (let n = 1; n <= pages; n++) {
        if (n === 1 || n === pages || Math.abs(n - page) <= near) {
          button(String(n), n, { current: n === page, aria: tr('Page {n}', { n }) });
          gap = false;
        } else if (!gap) {
          const dots = document.createElement('span');
          dots.className = 'pager-gap';
          dots.textContent = '…';
          pager.appendChild(dots);
          gap = true;
        }
      }
      button('›', page + 1, { aria: 'Next page' });
      const range = document.createElement('span');
      range.className = 'pager-range';
      const first = (page - 1) * perPage + 1, last = Math.min(page * perPage, group.poems.length);
      range.textContent = tr('{range} of {total}', { range: first === last ? first.toLocaleString() : `${first.toLocaleString()}–${last.toLocaleString()}`, total: group.poems.length.toLocaleString() });
      pager.appendChild(range);
    }
    if (scroll && wrap.getBoundingClientRect().top < 0) wrap.scrollIntoView({ block: 'start' });
  };
  showPage(1, false);
  wrap.append(pager, note);
  return wrap;
}

// Re-lists the POEMs found by the search being shown, newest first or most relevant first.
// The server sorts them, since a long list shows only the first few hundred.
async function sortPoems(sort) {
  if (!lastQuery || !lastResults || !lastResults.poems || lastResults.poems.sort === sort) return;
  poemSort = sort;
  const seq = ++searchSeq;
  try {
    const data = await api(`/search?${new URLSearchParams({ ...lastQuery, type: 'poems', sort, phone: phoneQuery.matches ? '1' : '' })}`);
    if (seq !== searchSeq) return;
    renderSearchResults({ ...lastResults, poems: data.poems });
  } catch (err) {
    if (seq === searchSeq) els.searchCount.textContent = `Could not sort the POEMs: ${err.message}`;
  }
}

// A list of found items (chapters, calculator entries, risk scores): a title that opens the
// item, and a line of detail under it.
// Best bets (best-bets.js): a star before each result the editors chose for this search;
// editors get a button to choose or remove one for the search being shown.
const isEditor = () => !!currentUser && currentUser.role === 'editor';
function bestBetMark(li, kind, key, title, on) {
  if (!isEditor()) {
    if (on) {
      const star = document.createElement('span');
      star.className = 'best-bet-star';
      star.textContent = '★';
      star.title = tr("Editors' choice for this search");
      star.setAttribute('aria-label', tr("Editors' choice for this search"));
      li.prepend(star);
    }
    return;
  }
  const btn = document.createElement('button');
  btn.type = 'button';
  btn.className = 'best-bet-btn';
  const show = state => {
    btn.dataset.on = state ? '1' : '';
    btn.textContent = state ? '★' : '☆';
    btn.title = state ? 'Best bet for this search (click to remove)' : 'Make this a best bet for this search (shown first)';
    btn.setAttribute('aria-pressed', String(!!state));
  };
  show(on);
  btn.addEventListener('click', async () => {
    const next = !btn.dataset.on;
    btn.disabled = true;
    try {
      await api('/search/best-bets', { method: 'POST', body: { q: lastQuery ? lastQuery.q : els.searchInput.value.trim(), kind, key, title, on: next } });
      show(next);
    } catch (err) {
      window.alert(`Could not save the best bet: ${err.message}`);
    } finally {
      btn.disabled = false;
    }
  });
  li.prepend(btn);
}

// The "BL ▾" toggle after a chapter's title in the search results: shows (or hides) the
// chapter's overall bottom line as a bulleted list under the title (routes/site-search.js
// GET /search/chapter-bottom-line/:id), fetched once.
const chapterBottomLines = new Map();
function bottomLineToggle(id, li) {
  const btn = document.createElement('button');
  btn.type = 'button';
  btn.className = 'summary-toggle bl-toggle';
  const label = open => { btn.textContent = open ? 'BL ▴' : 'BL ▾'; btn.setAttribute('aria-expanded', String(open)); };
  label(false);
  btn.title = tr('Show the bottom line');
  btn.setAttribute('aria-label', tr('Show the bottom line'));
  let box = null;
  btn.addEventListener('click', async () => {
    if (box) { box.remove(); box = null; label(false); return; }
    box = document.createElement('div');
    box.className = 'chapter-bl';
    box.textContent = tr('Loading...');
    li.appendChild(box);
    label(true);
    const mine = box;
    try {
      if (!chapterBottomLines.has(id)) chapterBottomLines.set(id, (await api(`/search/chapter-bottom-line/${encodeURIComponent(id)}`)).bullets || []);
      const bullets = chapterBottomLines.get(id);
      mine.textContent = '';
      if (!bullets.length) { mine.textContent = tr('This chapter has no bottom line yet.'); return; }
      const ul = document.createElement('ul');
      for (const b of bullets) { const item = document.createElement('li'); item.textContent = b; ul.appendChild(item); }
      mine.appendChild(ul);
    } catch (err) {
      chapterBottomLines.delete(id);
      mine.textContent = err.message;
    }
  });
  return btn;
}

function itemList(items, terms, titleOf, detailOf, open, kind) {
  const ul = document.createElement('ul');
  ul.className = 'search-item-list';
  for (const item of items) {
    const li = document.createElement('li');
    const link = document.createElement('span');
    link.className = 'library-title-link';
    link.tabIndex = 0;
    link.setAttribute('role', 'link');
    link.textContent = titleOf(item);
    link.addEventListener('click', () => open(item));
    link.addEventListener('keydown', e => { if (e.key === 'Enter') open(item); });
    li.appendChild(link);
    if (kind === 'chapters' && item.hasBottomLine !== false) li.appendChild(bottomLineToggle(item.id, li));
    const detail = detailOf(item);
    if (detail) {
      const d = document.createElement('div');
      d.className = 'search-snippet';
      d.textContent = detail;
      li.appendChild(d);
    }
    if (kind) bestBetMark(li, kind, item.id, titleOf(item), item.bestBet);
    ul.appendChild(li);
  }
  return ul;
}

const ALL_ITEMS = '__all__';

// Calculator results by symptom / disease pair: the pair opens the calculator at that pair,
// and its dropdown opens it at a finding or test (those matching the search listed first).
function pairList(pairs, which) {
  const ul = document.createElement('ul');
  ul.className = 'search-item-list';
  const noun = which === 'signs' ? 'sign/symptom' : 'test';
  for (const pair of pairs) {
    const li = document.createElement('li');
    li.className = 'search-pair';
    const text = document.createElement('div');
    const link = document.createElement('span');
    link.className = 'library-title-link';
    link.tabIndex = 0;
    link.setAttribute('role', 'link');
    link.textContent = `${nm(pair.symptom)} → ${nm(pair.disease)}`;
    const openPair = () => { switchTab(which); openCalculatorItem(which, pair); };
    link.addEventListener('click', openPair);
    link.addEventListener('keydown', e => { if (e.key === 'Enter') openPair(); });
    text.appendChild(link);

    const select = document.createElement('select');
    select.setAttribute('aria-label', tr(which === 'signs' ? 'Choose a sign/symptom for {pair}' : 'Choose a test for {pair}', { pair: `${nm(pair.symptom)} → ${nm(pair.disease)}` }));
    const first = document.createElement('option');
    first.value = '';
    first.textContent = tr(which === 'signs' ? 'Choose a sign/symptom ({n})…' : 'Choose a test ({n})…', { n: pair.items.length });
    select.appendChild(first);
    // With 2 or more, a choice that opens the pair's Compare all panel.
    if (pair.items.length >= 2) {
      const all = document.createElement('option');
      all.value = ALL_ITEMS;
      all.textContent = tr(which === 'signs' ? 'All signs or symptoms' : 'All tests');
      select.appendChild(all);
    }
    const matching = pair.items.filter(i => i.match), others = pair.items.filter(i => !i.match);
    const addTo = (parent, items) => items.forEach(i => {
      const o = document.createElement('option');
      o.value = i.id;
      o.textContent = nm(i.name);
      parent.appendChild(o);
    });
    if (matching.length && others.length) {
      for (const [label, items] of [['Matching your search', matching], [which === 'signs' ? 'Other signs or symptoms' : 'Other tests', others]]) {
        const group = document.createElement('optgroup');
        group.label = tr(label);
        addTo(group, items);
        select.appendChild(group);
      }
    } else addTo(select, pair.items);
    select.addEventListener('change', () => {
      if (select.value === '') return;
      const id = select.value;
      select.value = '';
      switchTab(which);
      openCalculatorItem(which, id === ALL_ITEMS ? { ...pair, compare: true } : { ...pair, id });
    });
    li.append(text, select);
    bestBetMark(text, which === 'signs' ? 'signs' : 'tests', JSON.stringify([pair.specialty, pair.symptom, pair.disease]), `${pair.symptom} → ${pair.disease}`, pair.bestBet);
    ul.appendChild(li);
  }
  return ul;
}

// The kinds of result, in the order shown.
const RESULT_GROUPS = [
  { key: 'chapters', label: 'Chapters',
    list: (g, terms) => itemList(g.items, terms, c => c.title, () => '', c => { switchTab('chapters'); openChapter(c.id); }, 'chapters') },
  { key: 'tools', label: 'Risk Scores',
    list: (g, terms) => itemList(g.items, terms, t => t.title, t => t.subtitle, t => { switchTab('tools'); openTool(t.id); }, 'tools') },
  { key: 'poems', label: 'POEMs Research Summaries' },
  { key: 'tests', label: 'Diagnostic Test Calculators',
    list: g => pairList(g.items, 'tests') },
  { key: 'signs', label: 'History & Physical Calculators',
    list: g => pairList(g.items, 'signs') }
];

// Chapters and risk scores close in meaning to the search that its words did not find
// (ai-semantic.js on the server) are listed after the others in their panel; such POEMs are
// already among the POEMs found.
function relatedList(key, items, terms) {
  const wrap = document.createElement('div');
  wrap.className = 'search-related';
  const head = document.createElement('p');
  head.className = 'hint';
  head.textContent = tr('Related, found by meaning:');
  const list = RESULT_GROUPS.find(g => g.key === key).list({ items }, terms);
  list.querySelectorAll('.best-bet-btn, .best-bet-star').forEach(el => el.remove()); // best bets are for the main list
  wrap.append(head, list);
  return wrap;
}

// A search that found little was rewritten by Claude as a keyword search (ai-query.js), and
// that is what is shown; the reader can search for their own words exactly instead.
function rewrittenNote({ from, to }) {
  const note = document.createElement('span');
  note.className = 'search-rewritten-note';
  const b = document.createElement('b');
  b.textContent = to;
  note.append(`${tr('Showing results for')} `, b, ` ${tr('(few items match the words as typed).')} `);
  const exact = document.createElement('button');
  exact.type = 'button';
  exact.className = 'link-btn';
  exact.textContent = tr('Search for “{q}” exactly', { q: from });
  exact.addEventListener('click', () => { exactNext = true; els.searchForm.requestSubmit(); });
  note.appendChild(exact);
  return note;
}
let exactNext = false;

function renderSearchResults(all) {
  lastResults = all;
  els.searchResults.textContent = '';
  let anyFound = false;
  for (const g of RESULT_GROUPS) {
    const data = all[g.key];
    if (!data) continue;
    const related = data.related || [];
    if (!data.total && !related.length) continue;
    anyFound = true;

    const panel = document.createElement('details');
    panel.className = 'chapter-section search-group';
    panel.open = openGroups.has(g.key);
    panel.addEventListener('toggle', () => { if (panel.open) openGroups.add(g.key); else openGroups.delete(g.key); });
    const summary = document.createElement('summary');
    summary.textContent = `${tr(g.label)} (${data.total.toLocaleString()})${related.length ? ` ${tr('+ {n} related', { n: related.length })}` : ''}`;
    panel.appendChild(summary);
    const body = document.createElement('div');
    body.className = 'chapter-section-body';
    if (data.truncated) {
      const p = document.createElement('p');
      p.className = 'hint';
      p.textContent = tr('Showing the first {n}. Make the search more specific to narrow it.', { n: (g.key === 'poems' ? data.poems : data.items).length.toLocaleString() });
      body.appendChild(p);
    }
    if (g.key === 'poems') {
      // A closed panel for each category (opened at once when there is only one).
      for (const group of data.groups) {
        const key = `poems-${group.key}`;
        const sub = document.createElement('details');
        sub.className = 'chapter-section search-subgroup';
        sub.open = data.groups.length === 1 || openGroups.has(key);
        sub.addEventListener('toggle', () => { if (sub.open) openGroups.add(key); else openGroups.delete(key); });
        const subSummary = document.createElement('summary');
        subSummary.textContent = `${tr(group.label)} (${group.total.toLocaleString()})`;
        const subBody = document.createElement('div');
        subBody.className = 'chapter-section-body';
        subBody.appendChild(poemTable(group, data.sort));
        sub.append(subSummary, subBody);
        body.appendChild(sub);
      }
    } else if (data.total) {
      body.appendChild(g.list(data, all.terms));
    }
    if (related.length) body.appendChild(relatedList(g.key, related, all.terms));
    panel.appendChild(body);
    els.searchResults.appendChild(panel);
  }
  els.searchCount.textContent = anyFound ? '' : 'Nothing matches that search.';
  if (all.rewritten) els.searchCount.appendChild(rewrittenNote(all.rewritten));
  // POEMs are searched over the last 10 years unless another span is chosen: say so, with a
  // link to search them all.
  const years = lastQuery && lastQuery.years;
  if (all.poems && years && years !== 'all') {
    const note = document.createElement('span');
    note.className = 'search-years-note';
    note.append(`${anyFound ? '' : ' '}${years === '1' ? tr('POEMs from the last year.') : tr('POEMs from the last {n} years.', { n: years })} `);
    const link = document.createElement('button');
    link.type = 'button';
    link.className = 'link-btn';
    link.textContent = 'Search all years';
    link.addEventListener('click', () => {
      els.searchYears.value = 'all';
      els.searchYears.dispatchEvent(new Event('change'));
    });
    note.appendChild(link);
    els.searchCount.appendChild(note);
  }
}

// The time span, age group and category apply to POEMs only.
function updatePoemFilters() {
  const poems = els.searchType.value === 'all' || els.searchType.value === 'poems';
  els.tabSearch.querySelectorAll('.poem-filter').forEach(f => f.classList.toggle('hidden', !poems));
}

// "Ask AI" (the administrator and some editors: auth.js ASK_AI_USERS; routes/site-search.js POST /search/ask): Claude writes a short
// answer from the best-matching POEMs, chapters and risk scores, citing them by number; each
// number opens its source.
const askAiBtn = document.getElementById('askAiBtn');
const askAiAnswer = document.getElementById('askAiAnswer');
let askSeq = 0; // ignores an answer that arrives after a newer search or question
function openSource(src) {
  if (src.kind === 'poem') showPoemPopup(src.id);
  else if (src.kind === 'chapter') { switchTab('chapters'); openChapter(src.id); }
  else if (src.kind === 'tool') { switchTab('tools'); openTool(src.id); }
}
function showAnswer({ answer, sources, keywordQuery }) {
  askAiAnswer.textContent = '';
  const byN = new Map(sources.map(s => [s.n, s]));
  const head = document.createElement('p');
  head.className = 'hint';
  head.textContent = 'Answer written by Claude from the POEMs+Answers sources below. Check the sources before relying on it.';
  askAiAnswer.appendChild(head);
  for (const para of answer.split(/\n+/)) {
    if (!para.trim()) continue;
    const p = document.createElement(/^\s*[-*•] /.test(para) ? 'li' : 'p');
    // Markdown marks: "# " headings and **bold** show as bold type; citations like [2] or
    // [1, 3] become links to their sources.
    let text = para.replace(/^\s*[-*•] /, '');
    const heading = /^\s*#+\s*/.test(text);
    text = text.replace(/^\s*#+\s*/, '');
    const target = heading ? p.appendChild(document.createElement('strong')) : p;
    for (const part of text.split(/(\[[\d,\s]+\]|\*\*[^*]+\*\*)/)) {
      const bold = /^\*\*([^*]+)\*\*$/.exec(part);
      if (bold) { const b = document.createElement('strong'); b.textContent = bold[1]; target.appendChild(b); continue; }
      const m = /^\[([\d,\s]+)\]$/.exec(part);
      if (!m) { target.append(part.replace(/\*\*/g, '')); continue; }
      target.append('[');
      m[1].split(',').map(x => Number(x.trim())).forEach((n, i) => {
        if (i) target.append(', ');
        const src = byN.get(n);
        if (!src) { target.append(String(n)); return; }
        const a = document.createElement('button');
        a.type = 'button';
        a.className = 'link-btn';
        a.textContent = String(n);
        a.title = src.title;
        a.addEventListener('click', () => openSource(src));
        target.appendChild(a);
      });
      target.append(']');
    }
    if (p.tagName === 'LI') {
      let ul = askAiAnswer.lastElementChild;
      if (!ul || ul.tagName !== 'UL') { ul = document.createElement('ul'); askAiAnswer.appendChild(ul); }
      ul.appendChild(p);
    } else askAiAnswer.appendChild(p);
  }
  if (sources.length) {
    const refs = document.createElement('p');
    refs.className = 'ask-ai-refs';
    refs.appendChild(document.createElement('strong')).textContent = 'References';
    askAiAnswer.appendChild(refs);
    const list = document.createElement('ol');
    list.className = 'ask-ai-sources';
    for (const src of sources) {
      const li = document.createElement('li');
      // A link rather than a button, so a long title wraps straight after "POEM:".
      const link = document.createElement('a');
      link.href = '#';
      link.textContent = src.title;
      link.addEventListener('click', e => { e.preventDefault(); openSource(src); });
      li.append(`${{ poem: 'POEM', chapter: 'Chapter', tool: 'Risk score' }[src.kind]}: `, link, src.date ? ` (${src.date})` : '');
      list.appendChild(li);
    }
    askAiAnswer.appendChild(list);
  }
  if (keywordQuery) {
    const p = document.createElement('p');
    p.className = 'hint';
    p.textContent = `Keyword search used for finding sources: ${keywordQuery}`;
    askAiAnswer.appendChild(p);
  }
  const legal = document.createElement('p');
  legal.className = 'ask-ai-disclaimer';
  legal.append(tr(ASK_AI_DISCLAIMER), ' ');
  const more = document.createElement('a');
  more.href = 'disclaimer.html';
  more.dataset.about = '';
  more.textContent = tr('Legal disclaimer');
  legal.appendChild(more);
  askAiAnswer.appendChild(legal);
}
const ASK_AI_DISCLAIMER = 'This answer was written by artificial intelligence (Claude, from Anthropic) from a selection of POEMs+Answers sources. ' +
  'It may be incomplete or wrong, may misstate the sources it cites, and does not consider all published research or the circumstances of any individual patient. ' +
  'It is for licensed health care professionals, as an aid to clinical judgment and not a substitute for it. It is not medical advice, a diagnosis or a treatment recommendation, and not for use by patients to make their own care decisions. ' +
  'Check the cited sources, and other references where needed, before acting on it. The user is responsible for all clinical decisions.';
askAiBtn.addEventListener('click', async () => {
  const q = els.searchInput.value.trim();
  if (q.length < 3) { els.searchCount.textContent = 'Type a question first.'; return; }
  const mine = ++askSeq;
  askAiBtn.disabled = true;
  // The answer replaces any search results shown (and Search replaces the answer).
  searchSeq++;
  lastQuery = null;
  els.searchResults.textContent = '';
  els.searchCount.textContent = '';
  askAiAnswer.classList.remove('hidden');
  askAiAnswer.textContent = 'Finding sources and writing an answer (about 10-30 seconds)...';
  try {
    const data = await api('/search/ask', { method: 'POST', body: { q } });
    if (mine === askSeq) showAnswer(data);
  } catch (err) {
    if (mine === askSeq) askAiAnswer.textContent = `Ask AI failed: ${err.message}`;
  } finally {
    askAiBtn.disabled = false;
  }
});

els.searchForm.addEventListener('submit', async (e) => {
  e.preventDefault();
  const q = els.searchInput.value.trim();
  if (q.length < 2) {
    els.searchCount.textContent = 'Enter at least two characters to search for.';
    els.searchResults.textContent = '';
    return;
  }
  const seq = ++searchSeq;
  askSeq++;
  askAiAnswer.classList.add('hidden');
  askAiAnswer.textContent = '';
  els.searchBtn.disabled = true;
  els.searchCount.textContent = 'Searching...';
  try {
    const query = { q, years: els.searchYears.value, age: els.searchAge.value, supertype: els.searchSupertype.value };
    if (exactNext) query.exact = '1';
    exactNext = false;
    const data = await api(withLang(`/search?${new URLSearchParams({ ...query, type: els.searchType.value, sort: poemSort, phone: phoneQuery.matches ? '1' : '' })}`));
    learnNames(data.names);
    if (seq === searchSeq) {
      lastQuery = query;
      renderSearchResults(data);
    }
  } catch (err) {
    if (seq === searchSeq) {
      els.searchResults.textContent = '';
      els.searchCount.textContent = tr('Search failed: {msg}', { msg: err.message });
    }
  } finally {
    els.searchBtn.disabled = false;
  }
});

// Phones: shorter wording in the Search tab's dropdowns (data-short), so all four fit on one row.
const phoneQuery = window.matchMedia('(max-width: 600px)');
function useShortOptions() {
  for (const opt of els.tabSearch.querySelectorAll('option[data-short]')) {
    if (!opt.dataset.long) opt.dataset.long = opt.textContent;
    opt.textContent = phoneQuery.matches ? opt.dataset.short : opt.dataset.long;
  }
}
phoneQuery.addEventListener('change', useShortOptions);
useShortOptions();

// Changing what to search in, or a POEM filter, re-runs the search being shown.
[els.searchType, els.searchYears, els.searchAge, els.searchSupertype].forEach(sel => sel.addEventListener('change', () => {
  updatePoemFilters();
  if (lastQuery && els.searchInput.value.trim().length >= 2) els.searchForm.requestSubmit();
}));

// ---------- Evidence Summary (editors only) ----------
// With "Do not search PubMed", the choices that are only for PubMed are switched off.
els.evidencePubmedYears.addEventListener('change', () => {
  const off = els.evidencePubmedYears.value === 'none';
  els.evidenceContent.disabled = off;
  els.evidenceJournals.disabled = off;
});
els.evidenceForm.addEventListener('submit', async (e) => {
  e.preventDefault();
  const q = els.evidenceTopic.value.trim();
  if (q.length < 2) {
    els.evidenceStatus.textContent = 'Enter the topic to search for first.';
    els.evidenceTopic.focus();
    return;
  }
  els.evidenceGenerateBtn.disabled = true;
  els.evidenceStatus.textContent = els.evidencePubmedYears.value === 'none' ? 'Searching the POEMs, risk scores and calculators...' : 'Searching the POEMs and PubMed... this can take up to a minute.';
  try {
    const resp = await fetch('/api/evidence/summary', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        q,
        years: els.evidencePoemYears.value,
        pubmedYears: els.evidencePubmedYears.value,
        age: els.evidenceAge.value,
        content: els.evidenceContent.value,
        journals: els.evidenceJournals.checked
      })
    });
    if (resp.status === 401) { showLogin(); throw new Error('Not logged in.'); }
    if (!resp.ok) {
      const data = await resp.json().catch(() => ({}));
      throw new Error(data.error || `Request failed (${resp.status}).`);
    }
    const url = URL.createObjectURL(await resp.blob());
    const a = document.createElement('a');
    a.href = url;
    a.download = `Evidence Summary - ${q.replace(/[\\/:*?"<>|]+/g, ' ').replace(/\s+/g, ' ').trim().slice(0, 60)} - ${new Date().toISOString().slice(0, 10)}.docx`;
    document.body.appendChild(a);
    a.click();
    a.remove();
    setTimeout(() => URL.revokeObjectURL(url), 10000);
    els.evidenceStatus.textContent = 'The Evidence Summary was downloaded.';
  } catch (err) {
    els.evidenceStatus.textContent = `Could not create the Evidence Summary: ${err.message}`;
  } finally {
    els.evidenceGenerateBtn.disabled = false;
  }
});


// ---------- Administrator: import a monthly batch from a Word file ----------
(function setUpWordImport() {
  const now = new Date();
  setOptions(els.importMonth, MONTH_NAMES.map((n, i) => [String(i + 1).padStart(2, '0'), n]), String(now.getMonth() + 1).padStart(2, '0'));
  const years = [now.getFullYear() - 1, now.getFullYear(), now.getFullYear() + 1].map(y => [String(y), String(y)]);
  setOptions(els.importYear, years, String(now.getFullYear()));
})();

let pendingImport = null; // records from the last "Read file", waiting for the Import click

els.wordFile.addEventListener('change', () => {
  const file = els.wordFile.files[0];
  els.wordReadBtn.disabled = !file;
  els.wordStatus.textContent = '';
  els.wordPreview.textContent = '';
  pendingImport = null;
  if (!file) return;
  // A name like "POEMs_2025_April_Final.docx" sets the month and year.
  const year = /(20\d{2})/.exec(file.name);
  const month = MONTH_NAMES.findIndex(n => new RegExp(n.slice(0, 3), 'i').test(file.name));
  if (year && [...els.importYear.options].some(o => o.value === year[1])) els.importYear.value = year[1];
  if (month >= 0) els.importMonth.value = String(month + 1).padStart(2, '0');
});

function td(text, className) {
  const cell = document.createElement('td');
  cell.textContent = text;
  if (className) cell.className = className;
  return cell;
}

function renderImportPreview(items) {
  els.wordPreview.textContent = '';
  const importable = items.filter(i => !i.duplicate);

  const table = document.createElement('table');
  table.className = 'library-table';
  const head = document.createElement('tr');
  ['Title', 'Author', 'PubMed ID', 'Age group', 'Category', 'Notes'].forEach(label => {
    const th = document.createElement('th');
    th.textContent = label;
    head.appendChild(th);
  });
  const thead = document.createElement('thead');
  thead.appendChild(head);
  table.appendChild(thead);
  const tbody = document.createElement('tbody');
  for (const item of items) {
    const { record: r, duplicate } = item;
    const row = document.createElement('tr');
    const notesCell = td('');
    const showNotes = () => {
      const issues = duplicate ? [`Will be skipped: ${duplicate}`] : item.notes;
      notesCell.textContent = issues.join('; ');
      notesCell.className = duplicate ? 'import-skip' : (issues.length ? 'import-note' : '');
    };
    // A missing age group or category can be chosen here before importing; the choice
    // goes into the record that is imported, and its note goes away.
    const chooser = (options, field, note) => {
      const cell = document.createElement('td');
      const select = document.createElement('select');
      select.className = 'import-choose';
      fillSelect(select, options, 'Choose...');
      select.addEventListener('change', () => {
        r[field] = select.value === '' ? null : (field === 'age_group' ? Number(select.value) : select.value);
        item.notes = item.notes.filter(n => n !== note);
        if (r[field] === null) item.notes.push(note);
        showNotes();
      });
      cell.appendChild(select);
      return cell;
    };
    const ageMissing = !duplicate && (r.age_group === null || r.age_group === undefined);
    const categoryMissing = !duplicate && !r.supertype;
    row.append(
      td(r.title), td(r.poet || '—'), td(r.pubmed_id || '—'),
      ageMissing ? chooser(AGE_GROUP_OPTIONS.filter(([v]) => v !== '0'), 'age_group', 'no age group')
        : td({ 1: 'Adults', 2: 'Children', 3: 'Both' }[r.age_group] || '—'),
      categoryMissing ? chooser(SUPERTYPE_OPTIONS, 'supertype', 'no category') : td(r.supertype || '—'),
      notesCell
    );
    showNotes();
    tbody.appendChild(row);
  }
  table.appendChild(tbody);
  const wrap = document.createElement('div');
  wrap.className = 'library-table-wrap';
  wrap.appendChild(table);
  els.wordPreview.appendChild(wrap);

  const bar = document.createElement('div');
  bar.className = 'evidence-actions';
  const go = document.createElement('button');
  go.type = 'button';
  go.textContent = importable.length ? `Import ${importable.length} POEM${importable.length === 1 ? '' : 's'}` : 'Nothing to import';
  go.disabled = !importable.length;
  const cancel = document.createElement('button');
  cancel.type = 'button';
  cancel.className = 'secondary';
  cancel.textContent = 'Cancel';
  const status = document.createElement('span');
  status.className = 'hint';
  bar.append(go, cancel, status);
  els.wordPreview.appendChild(bar);

  cancel.addEventListener('click', () => { els.wordPreview.textContent = ''; pendingImport = null; els.wordStatus.textContent = ''; });
  go.addEventListener('click', async () => {
    go.disabled = cancel.disabled = true;
    status.textContent = 'Importing...';
    try {
      const data = await api('/admin/import-word/commit', { method: 'POST', body: { records: importable.map(i => i.record) } });
      const skipped = data.skipped.length ? ` ${data.skipped.length} skipped.` : '';
      els.wordPreview.textContent = '';
      els.wordFile.value = '';
      els.wordReadBtn.disabled = true;
      pendingImport = null;
      els.wordStatus.textContent = `Added ${data.added} POEM${data.added === 1 ? '' : 's'}.${skipped}`;
      await refreshLibrary();
    } catch (err) {
      status.textContent = `Error: ${err.message}`;
      go.disabled = cancel.disabled = false;
    }
  });
}

els.wordReadBtn.addEventListener('click', async () => {
  const file = els.wordFile.files[0];
  if (!file) return;
  els.wordReadBtn.disabled = true;
  els.wordPreview.textContent = '';
  els.wordStatus.textContent = 'Reading the file and looking up PubMed IDs... this can take a minute.';
  try {
    const month = `${els.importYear.value}-${els.importMonth.value}`;
    const resp = await fetch(`/api/admin/import-word/preview?month=${month}`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/octet-stream' },
      body: file
    });
    if (resp.status === 401) { showLogin(); throw new Error('Not logged in.'); }
    const data = await resp.json().catch(() => ({}));
    if (!resp.ok) throw new Error(data.error || `Request failed (${resp.status}).`);
    pendingImport = data.items;
    const dups = data.items.filter(i => i.duplicate).length;
    els.wordStatus.textContent = `${data.items.length} POEM${data.items.length === 1 ? '' : 's'} found for ${MONTH_NAMES[Number(month.slice(5)) - 1]} ${month.slice(0, 4)}` +
      (dups ? `; ${dups} already in the repository` : '') + '. Check the list, then import.';
    renderImportPreview(data.items);
  } catch (err) {
    els.wordStatus.textContent = `Error: ${err.message}`;
  } finally {
    els.wordReadBtn.disabled = !els.wordFile.files.length;
  }
});

// ---------- init ----------
const isReader = () => !!currentUser && currentUser.role === 'reader';
// Readers with the POEMs only (signed up for the daily POEM, not yet given full access).
const poemsOnly = () => isReader() && currentUser.access !== 'full';

// Readers don't see the editors' tabs (Upload, Browse, Edit POEMs, Edit Chapter, Evidence
// Summary), and readers with the POEMs only see just the Search tab, searching the POEMs;
// the server enforces the same rules.
function applyRole() {
  const reader = isReader();
  const limited = poemsOnly();
  [els.tabBtnUpload, els.tabBtnBrowse, els.tabBtnEdit, els.tabBtnChapterEdit, els.tabBtnEvidence].forEach(b => b.classList.toggle('hidden', reader));
  [els.tabBtnChapters, els.tabBtnTools, els.tabBtnTests, els.tabBtnSigns, els.tabBtnDdx].forEach(b => b.classList.toggle('hidden', limited));
  els.tabBtnDerm.classList.toggle('hidden', !currentUser.dermExpert); // editors only until the photos' rights are confirmed
  document.querySelector('nav.tabs').classList.toggle('hidden', limited); // one tab needs no tab bar
  // The plan's logo: POEMs only, or POEMs+Answers (also shown to editors).
  els.brandLogo = els.brandLogo || document.getElementById('brandLogo');
  els.brandLogo.src = limited ? 'logo-poems.png' : 'logo-poems-answers.png';
  els.brandLogo.alt = limited ? 'Primary Care POEMs' : 'Primary Care POEMs+Answers';
  els.brandLogo.width = limited ? 858 : 1010;
  els.brandLogo.height = limited ? 222 : 282;
  if (limited) els.searchType.value = 'poems';
  els.searchType.closest('label').classList.toggle('hidden', limited);
  els.dailyEmailRow.classList.toggle('hidden', !reader);
  els.editorEmailForm.classList.toggle('hidden', reader);
  els.editorEmail.value = reader ? '' : currentUser.email || '';
  els.dailyEmailToggle.checked = reader && currentUser.dailyEmail;
  els.requestFullBtn.classList.toggle('hidden', !limited || currentUser.accessRequested);
  els.fullRequested.classList.toggle('hidden', !limited || !currentUser.accessRequested);
  updatePoemFilters();
  els.newPasswordRule.textContent = reader
    ? '(at least 8 characters, with an upper case letter, 2 numbers and 2 special symbols)'
    : '(at least 8 characters)';
}

async function init(user) {
  joinPlan = null;
  currentUser = user;
  addAuthors(user.poets);
  els.wordImport.classList.toggle('hidden', user.username !== 'ebell');
  if (user.username === 'ebell') { loadCalculatorUpload(api, showLogin); loadReaderAdmin(api); loadEditorAdmin(api, user.username, addAuthors); loadPromptAdmin(api); loadChapterPromptAdmin(api); loadAiSearchAdmin(api); }
  askAiBtn.classList.toggle('hidden', !user.askAi);
  showApp(user);
  applyRole();
  switchTab('search'); // everyone starts on the Search tab
  if (pendingPoem) { // arrived by a link to a POEM (/?poem=123456)
    showPoemPopup(null, { path: `/poems/number/${pendingPoem}/view` });
    pendingPoem = null;
  }
  if (poemsOnly()) return; // the chapters, risk scores and calculators are not theirs to load
  loadCalculators(api).catch(err => console.error('Calculator menus failed to load', err));
  loadTools(api, user).catch(err => console.error('Risk scores failed to load', err));
  loadChapters(api, {
    showPoemByNumber: num => showPoemPopup(null, { path: `/poems/number/${encodeURIComponent(num)}/view` }),
    openCalculator: (which, num) => { openToolPop(els.tabCalc); openCalculatorAt(which, num); },
    openRiskScore: async id => { if (await openTool(id, { inPopup: true })) openToolPop(els.tabTools); },
    canPrint: !isReader() // Save as PDF: editors only (Mark, 2026-12-20)
  });
  if (user.dermExpert) {
    loadDerm(api, {
      openChapter: id => { switchTab('chapters'); openChapter(id); },
      search: term => { switchTab('search'); els.searchInput.value = term; els.searchForm.requestSubmit(); }
    });
  }
  if (!isReader()) loadChapterEditor(api, user);
  if (isReader()) return;
  applyNewDocumentDefaults();
  await refreshLibrary();
  updateTrackButtonsState();
}

// Links from the confirmation and password emails: /?verify=... and /?reset=...
// A link to a POEM (/?poem=123456, made by Link to POEM) opens it after logging in.
let pendingPoem = (() => {
  const params = new URLSearchParams(location.search);
  const num = params.get('poem');
  if (num === null) return null;
  params.delete('poem');
  history.replaceState(null, '', location.pathname + (params.toString() ? `?${params}` : ''));
  return /^\d{6}$/.test(num) ? num : null;
})();
(async () => {
  await configLoaded;
  const params = new URLSearchParams(location.search);
  const verify = params.get('verify');
  const reset = params.get('reset');
  if (verify || reset) history.replaceState(null, '', location.pathname); // keep the token out of the history
  if (verify) {
    remember();
    els.loginScreen.classList.remove('hidden');
    els.appRoot.classList.add('hidden');
    showAuthView('verify');
    const btn = document.getElementById('verifyBtn');
    btn.addEventListener('click', async () => {
      btn.disabled = true;
      try {
        const data = await postJson('/verify', { token: verify });
        if (data.user) await init(data.user);
        else showLogin(tr(data.message)); // the daily email only, no online access
      } catch (err) {
        showLogin(err.message);
      } finally { btn.disabled = false; }
    });
    return;
  }
  if (reset) {
    resetToken = reset;
    remember();
    els.loginScreen.classList.remove('hidden');
    els.appRoot.classList.add('hidden');
    showAuthView('reset');
    return;
  }
  try {
    const { user } = await api('/me');
    // The /daily sign-up address opens the sign-up form even in a browser that is logged in
    // (with a way on to the app), so the shared link always shows what it promises.
    if (joinPlan && signupOpen) { showJoinWhileSignedIn(user); return; }
    await init(user);
  } catch {
    showLogin();
  }
})();

function showJoinWhileSignedIn(user) {
  els.loginScreen.classList.remove('hidden');
  els.appRoot.classList.add('hidden');
  showSignup(joinPlan);
  joinPlan = null;
  els.signupSignedInName.textContent = user.displayName || user.username;
  els.signupSignedIn.classList.remove('hidden');
  els.signupContinue.onclick = () => { els.signupSignedIn.classList.add('hidden'); init(user); };
}
