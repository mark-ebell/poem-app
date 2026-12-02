// inforetriever.org/poems: the waiting list for the daily POEM, and the inquiry form for
// institutional subscriptions (both in routes/interest.js).
(() => {
  const $ = id => document.getElementById(id);
  const widgets = {}; // form prefix -> Turnstile widget id

  // Each form: its prefix (interest / inquiry), the endpoint, the Turnstile action, and
  // what it sends (or a message saying what is missing).
  const FORMS = [
    {
      prefix: 'interest', url: '/api/interest', action: 'interest',
      body: () => {
        const email = $('interestEmail').value.trim();
        if (!/^\S+@\S+\.\S{2,}$/.test(email)) return 'Please enter a valid email address.';
        return { email };
      }
    },
    {
      prefix: 'inquiry', url: '/api/interest/institution', action: 'inquiry',
      body: () => {
        const b = {
          name: $('inquiryName').value.trim(), organization: $('inquiryOrg').value.trim(),
          email: $('inquiryEmail').value.trim(), role: $('inquiryRole').value, size: $('inquirySize').value.trim(), message: $('inquiryMessage').value.trim()
        };
        if (!b.name || !b.organization) return 'Please enter your name and organization.';
        if (!/^\S+@\S+\.\S{2,}$/.test(b.email)) return 'Please enter a valid email address.';
        return b;
      }
    }
  ];

  const showError = (prefix, msg) => { $(prefix + 'Error').textContent = msg; $(prefix + 'Error').classList.remove('hidden'); };

  // The "are you human" check (Cloudflare Turnstile), when the server has keys for it.
  fetch('/api/config').then(r => r.json()).then(c => {
    if (!c.turnstileSiteKey) return;
    const s = document.createElement('script');
    s.src = 'https://challenges.cloudflare.com/turnstile/v0/api.js?render=explicit';
    s.async = true;
    s.onload = () => {
      for (const f of FORMS) widgets[f.prefix] = window.turnstile.render($(f.prefix + 'Human'), { sitekey: c.turnstileSiteKey, action: f.action });
    };
    s.onerror = () => FORMS.forEach(f => showError(f.prefix, 'The "are you human" check could not be loaded. Please reload the page.'));
    document.head.appendChild(s);
  }).catch(() => {});

  for (const f of FORMS) {
    $(f.prefix + 'Form').addEventListener('submit', async e => {
      e.preventDefault();
      $(f.prefix + 'Error').classList.add('hidden');
      const body = f.body();
      if (typeof body === 'string') return showError(f.prefix, body);
      const widget = widgets[f.prefix];
      const turnstileToken = widget !== undefined ? window.turnstile.getResponse(widget) : undefined;
      if (widget !== undefined && !turnstileToken) return showError(f.prefix, 'Please complete the "are you human" check.');
      $(f.prefix + 'Btn').disabled = true;
      try {
        const resp = await fetch(f.url, {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ ...body, turnstileToken, website: $(f.prefix + 'Website').value })
        });
        const data = await resp.json().catch(() => ({}));
        if (!resp.ok) throw new Error(data.error || 'Something went wrong. Please try again.');
        $(f.prefix + 'Form').classList.add('hidden');
        $(f.prefix + 'Done').classList.remove('hidden');
      } catch (err) {
        showError(f.prefix, err.message);
        if (widget !== undefined) window.turnstile.reset(widget);
      } finally {
        $(f.prefix + 'Btn').disabled = false;
      }
    });
  }
})();
