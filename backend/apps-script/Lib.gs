/**
 * Lib.gs — sheet access, configuration, IDs and shared utilities.
 *
 * Sheets are always read by COLUMN NAME, never by index, so the front desk can
 * reorder columns without breaking the backend.
 *
 * Sheet names, column names and enum values stay in Spanish: they are data the
 * academy reads and edits by hand, not code.
 */

var TZ = 'America/Bogota';

// ---------------------------------------------------------------- sheets

var spreadsheetCache_ = null;

/**
 * Opens the pilot spreadsheet by ID, read from Script Properties — never
 * hardcoded, never sent by the client (decision #13's spirit: the caller
 * never supplies which spreadsheet to use). This is a single-tenant,
 * pre-multi-tenancy shortcut: decision #12 eventually replaces this with a
 * Registry lookup keyed by `tenantId`; until then there is exactly one
 * spreadsheet and its ID lives in `SPREADSHEET_ID`.
 */
function spreadsheet_() {
  if (!spreadsheetCache_) {
    var id = scriptProp_('SPREADSHEET_ID');
    if (!id) throw new AppError('INTERNAL_ERROR', 'Falta la propiedad de script SPREADSHEET_ID');
    spreadsheetCache_ = SpreadsheetApp.openById(id);
  }
  return spreadsheetCache_;
}

function sheet_(name) {
  var s = spreadsheet_().getSheetByName(name);
  if (!s) throw new AppError('NOT_FOUND', 'No existe la hoja ' + name);
  return s;
}

/**
 * Creates `name` if missing and makes sure row 1 holds every header in
 * `headers` (missing ones are appended at the end; existing columns are never
 * moved, renamed or removed), so it is safe to run again. Columns listed in
 * `textColumns` get the plain-text number format, so dates (`yyyy-MM-dd`),
 * times (`19:00`) and phones stay text instead of being re-parsed by Sheets.
 */
function ensureSheet_(name, headers, textColumns) {
  var ss = spreadsheet_();
  var s = ss.getSheetByName(name);
  var created = false;
  if (!s) {
    s = ss.insertSheet(name);
    created = true;
  }
  var lastColumn = s.getLastColumn();
  var current = lastColumn > 0
    ? s.getRange(1, 1, 1, lastColumn).getValues()[0].map(function (c) { return String(c).trim(); })
    : [];
  var missing = headers.filter(function (h) { return current.indexOf(h) === -1; });
  if (missing.length) {
    var start = current.join('') === '' ? 1 : lastColumn + 1;
    s.getRange(1, start, 1, missing.length).setValues([missing]);
    current = start === 1 ? missing : current.concat(missing);
  }
  s.setFrozenRows(1);
  if (s.getMaxRows() > 1) {
    (textColumns || []).forEach(function (column) {
      var index = current.indexOf(column);
      if (index !== -1) s.getRange(2, index + 1, s.getMaxRows() - 1, 1).setNumberFormat('@');
    });
  }
  return { sheet: name, created: created, addedColumns: missing };
}

/** Header row of a sheet as { columnName: zeroBasedIndex }. */
function headers_(name) {
  var s = sheet_(name);
  var row = s.getRange(1, 1, 1, s.getLastColumn()).getValues()[0];
  var map = {};
  for (var i = 0; i < row.length; i++) {
    var key = String(row[i]).trim();
    if (key) map[key] = i;
  }
  return map;
}

/**
 * Reads a whole sheet as an array of objects.
 * Each object carries `_row` with its real 1-based row number, so it can be
 * written back without searching again.
 */
function readTable_(name) {
  var s = sheet_(name);
  var lastRow = s.getLastRow();
  if (lastRow < 2) return [];
  var lastColumn = s.getLastColumn();
  var values = s.getRange(1, 1, lastRow, lastColumn).getValues();
  var header = values[0].map(function (c) { return String(c).trim(); });
  var out = [];
  for (var r = 1; r < values.length; r++) {
    var item = { _row: r + 1 };
    var isEmpty = true;
    for (var c = 0; c < header.length; c++) {
      if (!header[c]) continue;
      item[header[c]] = values[r][c];
      if (values[r][c] !== '' && values[r][c] !== null) isEmpty = false;
    }
    if (!isEmpty) out.push(item);
  }
  return out;
}

/** First record matching the predicate, or null. */
function findIn_(sheetName, predicate) {
  var rows = readTable_(sheetName);
  for (var i = 0; i < rows.length; i++) if (predicate(rows[i])) return rows[i];
  return null;
}

/** Appends a row from a { columnName: value } object. */
function appendRow_(sheetName, item) {
  var s = sheet_(sheetName);
  var header = headers_(sheetName);
  var row = new Array(s.getLastColumn()).fill('');
  for (var key in item) {
    if (key in header) row[header[key]] = item[key];
  }
  s.appendRow(row);
  return s.getLastRow();
}

/** Updates individual cells of an existing row. */
function updateRow_(sheetName, rowNumber, changes) {
  var s = sheet_(sheetName);
  var header = headers_(sheetName);
  for (var key in changes) {
    if (!(key in header)) continue;
    s.getRange(rowNumber, header[key] + 1).setValue(changes[key]);
  }
}

// ---------------------------------------------------------------- config

var configCache_ = null;

function config_(key, fallback) {
  if (!configCache_) {
    configCache_ = {};
    readTable_('Config').forEach(function (row) {
      configCache_[String(row.clave).trim()] = row.valor;
    });
  }
  var value = configCache_[key];
  if (value === undefined || value === '') {
    if (fallback === undefined) {
      throw new AppError('VALIDATION_ERROR', 'Falta la clave de Config: ' + key);
    }
    return fallback;
  }
  return value;
}

function configNumber_(key, fallback) {
  return Number(config_(key, fallback));
}

/**
 * Script Properties — for secrets and bootstrap values that must be
 * readable BEFORE the spreadsheet can be opened (chicken-and-egg with
 * `SPREADSHEET_ID`), or that must never live in a sheet at all (decision
 * #14). Distinct from `config_()`, which reads the `Config` sheet.
 */
function scriptProp_(key) {
  return PropertiesService.getScriptProperties().getProperty(key);
}

// ---------------------------------------------------------------- ids

/**
 * Generates the next prefixed ID by reading the current maximum in a column.
 * Must always be called inside the write lock.
 */
function nextId_(sheetName, column, prefix, width) {
  var max = 0;
  readTable_(sheetName).forEach(function (row) {
    var value = String(row[column] || '');
    var match = value.match(/(\d+)$/);
    if (match) max = Math.max(max, parseInt(match[1], 10));
  });
  var n = String(max + 1);
  while (n.length < (width || 4)) n = '0' + n;
  return prefix + n;
}

/**
 * A stable, non-sequential ID (`PREFIX_<uuid>`) that never depends on a
 * sheet row number or a scan-the-column maximum — safe to generate outside
 * `withLock_` and safe across a later migration to another store. Used by
 * the registration domain (Personas/Estudiantes/ContactosEmergencia/
 * Consentimientos/Log); the rest of the backend keeps `nextId_`'s
 * sequential IDs, which is an intentional, unrelated convention.
 */
function newId_(prefix) {
  return prefix + '_' + Utilities.getUuid();
}

// ---------------------------------------------------------------- dates

function now_() {
  return new Date();
}

function nowIso_() {
  return Utilities.formatDate(now_(), TZ, "yyyy-MM-dd'T'HH:mm:ssXXX");
}

function todayIso_() {
  return Utilities.formatDate(now_(), TZ, 'yyyy-MM-dd');
}

function dateIso_(value) {
  if (!value) return '';
  if (typeof value === 'string') return value.substring(0, 10);
  return Utilities.formatDate(new Date(value), TZ, 'yyyy-MM-dd');
}

function toDate_(value) {
  if (value instanceof Date) return value;
  if (!value) return null;
  var text = String(value).substring(0, 10);
  var parts = text.split('-');
  if (parts.length !== 3) return null;
  return new Date(Number(parts[0]), Number(parts[1]) - 1, Number(parts[2]));
}

function daysBetween_(from, to) {
  var a = toDate_(from), b = toDate_(to);
  if (!a || !b) return null;
  return Math.round((b.getTime() - a.getTime()) / 86400000);
}

function addDays_(date, days) {
  var d = toDate_(date);
  d.setDate(d.getDate() + days);
  return dateIso_(d);
}

/** ISO timestamp text, whether the cell holds a Date or the text we wrote. */
function timestampIso_(value) {
  if (!value) return '';
  if (value instanceof Date) return Utilities.formatDate(value, TZ, "yyyy-MM-dd'T'HH:mm:ssXXX");
  return String(value);
}

/** `HH:mm` text for a time cell ("19:00" or a Date Sheets parsed it into). */
function timeText_(value) {
  if (value === '' || value === null || value === undefined) return '';
  if (value instanceof Date) return Utilities.formatDate(value, TZ, 'HH:mm');
  var parts = String(value).trim().split(':');
  if (parts.length < 2) return String(value).trim();
  return ('0' + Number(parts[0])).slice(-2) + ':' + ('0' + Number(parts[1])).slice(-2);
}

/** Minutes elapsed today, in Bogota time. */
function minutesOfDay_(date) {
  var text = Utilities.formatDate(date || now_(), TZ, 'HH:mm');
  var parts = text.split(':');
  return Number(parts[0]) * 60 + Number(parts[1]);
}

/** Converts a time cell value ("19:00" or Date) to minutes of the day. */
function timeToMinutes_(value) {
  if (value instanceof Date) {
    return value.getHours() * 60 + value.getMinutes();
  }
  var parts = String(value).trim().split(':');
  if (parts.length < 2) return null;
  return Number(parts[0]) * 60 + Number(parts[1]);
}

// ---------------------------------------------------------------- crypto

function sha256_(text) {
  var bytes = Utilities.computeDigest(
    Utilities.DigestAlgorithm.SHA_256, text, Utilities.Charset.UTF_8);
  return bytes.map(function (b) {
    return ('0' + (b & 0xff).toString(16)).slice(-2);
  }).join('');
}

function hmac_(text, key) {
  var bytes = Utilities.computeHmacSha256Signature(text, key);
  return bytes.map(function (b) {
    return ('0' + (b & 0xff).toString(16)).slice(-2);
  }).join('');
}

/** Constant-time comparison, so nothing leaks through timing. */
function safeEquals_(a, b) {
  a = String(a); b = String(b);
  if (a.length !== b.length) return false;
  var diff = 0;
  for (var i = 0; i < a.length; i++) diff |= a.charCodeAt(i) ^ b.charCodeAt(i);
  return diff === 0;
}

// ---------------------------------------------------------------- errors

/**
 * `code` is the stable, machine-readable part of the contract and is English.
 * `message` is meant to be shown to the user and stays in Spanish.
 */
function AppError(code, message) {
  this.code = code;
  this.message = message || code;
  this.isAppError = true;
}

// ---------------------------------------------------------------- log

/**
 * Audit row in the pilot `Log` schema (logId, entityType, entityId, action,
 * actedBy, source, timestamp, metadata) — docs/02 §11. Generalizes
 * Registration.gs's `writeRegistrationLog_`. Never throws.
 */
function audit_(entityType, entityId, action, actedBy, metadata, source) {
  try {
    appendRow_('Log', {
      logId: newId_('LOG'),
      entityType: entityType || 'SYSTEM',
      entityId: entityId || '',
      action: action || '',
      actedBy: actedBy || '',
      source: source || 'BACKEND',
      timestamp: nowIso_(),
      metadata: typeof metadata === 'string' ? metadata : JSON.stringify(metadata || {})
    });
  } catch (e) {
    // A logging failure must never take down the real operation.
    console.error('audit_ failed: ' + e);
  }
}

/** Operational log (errors, logins) on top of `audit_`, same pilot schema. */
function log_(level, user, action, detail) {
  audit_('SYSTEM', '', action, user, { level: level, detail: detail });
}

// ---------------------------------------------------------------- lock

/** Runs fn holding the script lock. Every write goes through here. */
function withLock_(fn) {
  var lock = LockService.getScriptLock();
  if (!lock.tryLock(20000)) {
    throw new AppError('VALIDATION_ERROR', 'El sistema está ocupado, intenta de nuevo');
  }
  try {
    configCache_ = null; // reload config inside the critical section
    return fn();
  } finally {
    lock.releaseLock();
  }
}
