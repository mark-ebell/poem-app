// The ID number of each risk score (shown in the Evidence Summary). A tool from Essential
// Evidence Plus keeps its EE+ number (up to 644). The others are numbered here:
//   1001-1999  tools in decision-tools/tools with no EE+ number: listed below by hand
//   2001 up    risk scores added by editors in the app: numbered when first needed, and kept
//              in the database (risk_tool_numbers)
// A number is never changed or used again, even if its tool is removed.
const db = require('../db');

const NUMBERS = {
  'charge-af': 1001,
  'ckd-epi-2021': 1002,
  diafever: 1003,
  egris: 1004,
  phases: 1005,
  'rome4-ibs': 1006,
  'stop-bang': 1007,
  'westley-croup': 1008
};
const FIRST_ADDED = 2001;

db.exec('CREATE TABLE IF NOT EXISTS risk_tool_numbers (tool_id TEXT PRIMARY KEY, number INTEGER NOT NULL UNIQUE)');

function numberOf(tool) {
  if (tool.eeId) return Number(tool.eeId);
  if (NUMBERS[tool.id]) return NUMBERS[tool.id];
  const kept = db.prepare('SELECT number FROM risk_tool_numbers WHERE tool_id = ?').get(tool.id);
  if (kept) return kept.number;
  const next = db.prepare('SELECT COALESCE(MAX(number) + 1, ?) AS n FROM risk_tool_numbers').get(FIRST_ADDED).n;
  db.prepare('INSERT INTO risk_tool_numbers (tool_id, number) VALUES (?, ?)').run(tool.id, next);
  return next;
}

module.exports = { numberOf, NUMBERS };
