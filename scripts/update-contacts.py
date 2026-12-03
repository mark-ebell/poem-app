#!/usr/bin/python3
"""Adds new institutional inquiries from inforetriever.org/poems to the administrator's Excel file.

Runs on the administrator's Mac once a day (macOS launchd: ~/Library/LaunchAgents/org.inforetriever.contacts.plist).
It asks the app for inquiries newer than the last one it added (GET /api/interest/export, which
needs INQUIRY_EXPORT_KEY on Render) and appends them as rows. It fills only Name, Institution,
Date of contact, Number in Organization, Role, Email and Message. Rows are matched by email: an
existing row (even one typed by hand) only has its empty cells filled; nothing is overwritten,
and Status and Notes are never touched.

Files on the Mac:
  ~/.inforetriever-export-key          the secret, the same as INQUIRY_EXPORT_KEY on Render
  ~/.inforetriever-contacts-state.json the id of the last inquiry added
  ~/Library/Logs/inforetriever-contacts.log
If the spreadsheet is open in Excel, nothing is written; the next run adds the rows.
Settings for testing: CONTACTS_FILE, CONTACTS_BASE_URL, CONTACTS_STATE, CONTACTS_KEY_FILE.
"""
import datetime
import json
import os
import subprocess
import sys
import tempfile
import urllib.error
import urllib.request
from zoneinfo import ZoneInfo

import openpyxl

HOME = os.path.expanduser('~')
XLSX = os.environ.get('CONTACTS_FILE', os.path.join(HOME, 'Dropbox/Primary Care POEMS/Institutional contacts/Institutional contacts.xlsx'))
BASE_URL = os.environ.get('CONTACTS_BASE_URL', 'https://inforetriever.org')
STATE = os.environ.get('CONTACTS_STATE', os.path.join(HOME, '.inforetriever-contacts-state.json'))
KEY_FILE = os.environ.get('CONTACTS_KEY_FILE', os.path.join(HOME, '.inforetriever-export-key'))
MICHIGAN = ZoneInfo('America/Detroit')
# Spreadsheet header -> field from the app. Columns are found by header, so they may be moved.
FIELDS = {'Name': 'name', 'Institution': 'organization', 'Date of contact': 'date',
          'Number in Organization': 'size', 'Role': 'role', 'Email': 'email', 'Message': 'message'}


def log(msg):
    print(datetime.datetime.now().strftime('%Y-%m-%d %H:%M'), msg, flush=True)


def notify(msg):
    try:
        subprocess.run(['osascript', '-e', f'display notification "{msg}" with title "InfoRetriever"'], timeout=10)
    except Exception:
        pass


def main():
    if not os.path.exists(XLSX):
        log(f'Spreadsheet not found: {XLSX}')
        return 1
    lock = os.path.join(os.path.dirname(XLSX), '~$' + os.path.basename(XLSX))
    if os.path.exists(lock):
        log('The spreadsheet is open in Excel; trying again next time.')
        return 0
    try:
        with open(KEY_FILE) as f:
            key = f.read().strip()
    except OSError:
        log(f'No key file at {KEY_FILE}')
        return 1
    state = {}
    if os.path.exists(STATE):
        with open(STATE) as f:
            state = json.load(f)
    after = int(state.get('last_id', 0))

    req = urllib.request.Request(f'{BASE_URL}/api/interest/export?after={after}', headers={
        'Authorization': f'Bearer {key}', 'User-Agent': 'InfoRetriever-contacts-sync/1.0', 'Accept': 'application/json'})
    try:
        with urllib.request.urlopen(req, timeout=60) as resp:
            inquiries = json.load(resp)['inquiries']
    except urllib.error.HTTPError as e:
        why = {401: 'the key on this Mac does not match INQUIRY_EXPORT_KEY on Render',
               404: 'INQUIRY_EXPORT_KEY is not set on Render (or the app is not updated yet)'}.get(e.code, f'HTTP {e.code}')
        log(f'Could not fetch inquiries: {why}.')
        return 1
    except Exception as e:
        log(f'Could not reach the app: {e}')
        return 1
    if not inquiries:
        log('No new inquiries.')
        return 0

    wb = openpyxl.load_workbook(XLSX)
    ws = wb.worksheets[0]
    headers = {str(c.value).strip(): c.column for c in ws[1] if c.value}
    missing = [h for h in FIELDS if h not in headers]
    if missing:
        log(f'Header(s) not found in row 1: {", ".join(missing)}. Nothing added.')
        return 1
    # One row per email address. A row already there (typed in by hand, or added earlier) is
    # matched by email and only its EMPTY cells in the columns above are filled in; nothing
    # already in the sheet is ever overwritten. Anything not yet there gets a new row.
    clean = lambda v: str(v).replace('\xa0', ' ').strip() if v is not None else ''
    by_email = {}
    for row in ws.iter_rows(min_row=2):
        email = clean(row[headers['Email'] - 1].value).lower()
        if email:
            by_email.setdefault(email, row[0].row)
    last_row = max((r[0].row for r in ws.iter_rows(min_row=2) if any(c.value not in (None, '') for c in r)), default=1)

    added = filled = 0
    for q in inquiries:
        email = clean(q['email']).lower()
        when = datetime.datetime.fromisoformat(q['created_at'].replace('Z', '+00:00')).astimezone(MICHIGAN)
        size = clean(q.get('size')).replace(',', '')
        if '@' in size:
            size = ''  # an email address stored in the wrong field
        values = {'name': clean(q.get('name')), 'organization': clean(q.get('organization')), 'email': email,
                  'role': clean(q.get('role')), 'message': clean(q.get('message')),
                  'date': when.replace(tzinfo=None, second=0, microsecond=0),
                  'size': int(size) if size.isdigit() else size}
        target = by_email.get(email)
        new_row = target is None
        if new_row:
            last_row += 1
            target = by_email[email] = last_row
        changed = False
        for header, field in FIELDS.items():
            cell = ws.cell(row=target, column=headers[header])
            if clean(cell.value) or values[field] in ('', None):
                continue
            cell.value = values[field]
            changed = True
            if field == 'date':
                cell.number_format = 'yyyy-mm-dd'
            if field == 'message':
                cell.alignment = openpyxl.styles.Alignment(wrap_text=True, vertical='top')
        if new_row:
            added += 1
        elif changed:
            filled += 1

    if added or filled:
        # Write to a temporary file, then swap it in, so a crash never leaves half a file.
        fd, tmp = tempfile.mkstemp(suffix='.xlsx', dir=os.path.dirname(XLSX))
        os.close(fd)
        wb.save(tmp)
        os.replace(tmp, XLSX)
    with open(STATE, 'w') as f:
        json.dump({'last_id': max(q['id'] for q in inquiries)}, f)
    log(f'Added {added} new inquir{"y" if added == 1 else "ies"}; filled in missing details on {filled} existing row(s).')
    if added:
        notify(f'{added} new institutional contact{"" if added == 1 else "s"} added to the spreadsheet.')
    return 0


if __name__ == '__main__':
    sys.exit(main())
