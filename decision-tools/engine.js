// Scores a Risk Scores tool from the answers given: used by the server (routes/tools.js)
// and, bundled into the page, by the self-contained web pages made for partners
// (content-export.js). No database or files here, so it runs in a browser too.
const { pointsOf } = require('./lib');

// The answers, checked against the tool's inputs. Returns { a, missing: [labels], problems: [messages] }.
// Lower-case a label for use mid-sentence, keeping abbreviations (HDL, BP, eGFR, NT-proBNP).
const lowerWords = label => label.replace(/\S+/g, w => (/^[A-Z][a-z]*$/.test(w) ? w.toLowerCase() : w));

function readAnswers(t, raw) {
  const a = {}, missing = [], problems = [], hidden = [];
  for (const i of t.inputs) {
    if (i.when && !i.when(a)) { if (i.id) hidden.push(i.id); continue; } // not asked on this path
    const v = raw ? raw[i.id] : undefined;
    if (i.type === 'choice') {
      const k = Number(v);
      const given = v !== undefined && v !== null && v !== '' && Number.isInteger(k) && k >= 0 && k < i.options.length;
      // An unanswered choice takes its default (its first option unless the tool says otherwise),
      // except a required one, which must be answered.
      if (given) a[i.id] = k;
      else if (i.required) missing.push(i.label);
      else a[i.id] = i.default || 0;
    } else if (i.type === 'check') {
      a[i.id] = v === true;
    } else if (i.type === 'date') {
      if (typeof v === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(v) && !isNaN(Date.parse(v))) a[i.id] = v;
      else missing.push(i.label);
    } else if (i.type === 'number') {
      const n = v === '' || v === null || v === undefined ? NaN : Number(v);
      if (isFinite(n)) {
        if ((i.min !== undefined && n < i.min) || (i.max !== undefined && n > i.max)) problems.push(`${i.label} must be between ${i.min} and ${i.max}${i.unit ? ` ${i.unit}` : ''}.`);
        else a[i.id] = n;
      } else if (i.default !== undefined) a[i.id] = i.default;
      else if (!i.optional) missing.push(i.label);
    }
  }
  return { a, missing, problems, hidden };
}

const joinList = xs => (xs.length === 1 ? xs[0] : `${xs.slice(0, -1).join(', ')} and ${xs[xs.length - 1]}`);

function score(t, raw) {
  const { a, missing, problems, hidden } = readAnswers(t, raw);
  const partial = t.points ? { value: pointsOf(t, a), max: t.points.max, label: t.points.label } : null;
  if (problems.length) return { problems, score: partial, hidden };
  if (missing.length) {
    const numbers = t.inputs.filter(i => (i.type === 'number' || i.type === 'date') && missing.includes(i.label)).length === missing.length;
    return { missing, wait: numbers ? `Enter ${joinList(missing.map(lowerWords))} to see the result.` : `Answer: ${missing[0]}`, score: partial, hidden };
  }
  const r = t.compute(a) || {};
  if (partial && !r.score) r.score = partial;
  r.hidden = hidden;
  return r;
}

module.exports = { score };
