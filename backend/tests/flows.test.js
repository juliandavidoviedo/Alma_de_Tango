/**
 * End-to-end MVP flows against an in-memory spreadsheet (docs/09 §8 script).
 *
 * Runs on plain Node with no dependencies: `node backend/tests/flows.test.js`
 *
 * Loads every .gs file into a vm sandbox with small fakes of the Apps Script
 * services (SpreadsheetApp, PropertiesService, LockService, CacheService,
 * ContentService, Utilities) and drives the real `doPost` router, so routing,
 * roles, tokens, locks, sheet writes and DTOs are exercised together. All data
 * is synthetic.
 */

'use strict';

const fs = require('fs');
const path = require('path');
const vm = require('vm');
const crypto = require('crypto');

const SCRIPT_DIR = path.join(__dirname, '..', 'apps-script');
const BOGOTA_OFFSET_MS = -5 * 3600000;

// --- fakes -------------------------------------------------------------------
function fakeSheet(name) {
  const rows = [];
  const width = () => rows.reduce((w, r) => Math.max(w, r.length), 0);
  const cell = (r, c) => (rows[r - 1] && rows[r - 1][c - 1] !== undefined ? rows[r - 1][c - 1] : '');
  const put = (r, c, v) => {
    while (rows.length < r) rows.push([]);
    const row = rows[r - 1];
    while (row.length < c) row.push('');
    row[c - 1] = v;
  };
  return {
    name, rows,
    getLastRow: () => rows.length,
    getLastColumn: () => width(),
    getMaxRows: () => Math.max(1000, rows.length),
    setFrozenRows() {},
    appendRow(values) { rows.push(values.slice()); },
    getRange(r, c, nr, nc) {
      nr = nr || 1; nc = nc || 1;
      return {
        getValues() {
          const out = [];
          for (let i = 0; i < nr; i++) {
            const line = [];
            for (let j = 0; j < nc; j++) line.push(cell(r + i, c + j));
            out.push(line);
          }
          return out;
        },
        setValues(values) { values.forEach((line, i) => line.forEach((v, j) => put(r + i, c + j, v))); },
        setValue(v) { put(r, c, v); },
        setNumberFormat() {}
      };
    }
  };
}

const sheets = {};
const spreadsheet = {
  getSheetByName: (n) => sheets[n] || null,
  insertSheet: (n) => (sheets[n] = fakeSheet(n))
};
function seedSheet(name, headers) {
  sheets[name] = fakeSheet(name);
  sheets[name].appendRow(headers);
}
seedSheet('Personas', ['personId', 'documentType', 'documentNumber', 'firstName', 'lastName', 'birthDate',
  'phone', 'email', 'status', 'source', 'formVersion', 'createdAt', 'updatedAt']);
seedSheet('Estudiantes', ['studentId', 'personId', 'program', 'studentStatus', 'joinedAt', 'createdAt', 'updatedAt']);
seedSheet('ContactosEmergencia', ['emergencyContactId', 'personId', 'fullName', 'relationship', 'phone',
  'createdAt', 'updatedAt']);
seedSheet('Consentimientos', ['consentId', 'personId', 'consentType', 'accepted', 'acceptedAt', 'policyVersion',
  'captureChannel', 'guardianPersonId', 'createdAt']);
seedSheet('Log', ['logId', 'entityType', 'entityId', 'action', 'actedBy', 'source', 'timestamp', 'metadata']);

const props = { SPREADSHEET_ID: 'fake', BACKEND_API_KEY: 'test-key', PLATFORM_TOKEN_SECRET: 'test-secret' };
const cache = {};
const pad = (n) => String(n).padStart(2, '0');
const signed = (buf) => Array.from(buf).map((b) => (b > 127 ? b - 256 : b));
const unsigned = (bytes) => Buffer.from(bytes.map((b) => (b < 0 ? b + 256 : b)));

let fakeNow = new Date('2026-12-07T15:00:00Z'); // Monday 10:00 in Bogotá

const sandbox = {
  console: { log: () => {}, error: (m) => console.error('  [gs] ' + m) },
  SpreadsheetApp: { openById: () => spreadsheet },
  PropertiesService: { getScriptProperties: () => ({
    getProperty: (k) => (k in props ? props[k] : null),
    setProperty: (k, v) => { props[k] = v; },
    deleteProperty: (k) => { delete props[k]; }
  }) },
  LockService: { getScriptLock: () => ({ tryLock: () => true, releaseLock() {} }) },
  CacheService: { getScriptCache: () => ({
    get: (k) => (k in cache ? cache[k] : null), put: (k, v) => { cache[k] = v; }, remove: (k) => { delete cache[k]; }
  }) },
  ContentService: {
    MimeType: { JSON: 'json' },
    createTextOutput: (text) => ({ text, setMimeType() { return this; } })
  },
  Utilities: {
    DigestAlgorithm: { SHA_256: 'sha256' },
    Charset: { UTF_8: 'utf8' },
    getUuid: () => crypto.randomUUID(),
    formatDate(date, tz, pattern) {
      const d = new Date(new Date(date).getTime() + BOGOTA_OFFSET_MS);
      const ymd = `${d.getUTCFullYear()}-${pad(d.getUTCMonth() + 1)}-${pad(d.getUTCDate())}`;
      const hm = `${pad(d.getUTCHours())}:${pad(d.getUTCMinutes())}`;
      if (pattern === 'yyyy-MM-dd') return ymd;
      if (pattern === 'HH:mm') return hm;
      return `${ymd}T${hm}:${pad(d.getUTCSeconds())}-05:00`;
    },
    computeDigest: (alg, text) => signed(crypto.createHash('sha256').update(text, 'utf8').digest()),
    computeHmacSha256Signature: (text, key) => signed(crypto.createHmac('sha256', key).update(text, 'utf8').digest()),
    base64EncodeWebSafe: (s) => Buffer.from(s, 'utf8').toString('base64').replace(/\+/g, '-').replace(/\//g, '_'),
    base64DecodeWebSafe: (s) => signed(Buffer.from(s.replace(/-/g, '+').replace(/_/g, '/'), 'base64')),
    newBlob: (bytes) => ({ getDataAsString: () => unsigned(bytes).toString('utf8') })
  }
};
vm.createContext(sandbox);
// Code.gs last: its ROUTES table references handlers declared in the other files.
const gsFiles = fs.readdirSync(SCRIPT_DIR).filter((f) => f.endsWith('.gs') && f !== 'Code.gs').sort();
for (const file of gsFiles.concat('Code.gs')) {
  vm.runInContext(fs.readFileSync(path.join(SCRIPT_DIR, file), 'utf8'), sandbox, { filename: file });
}
sandbox.now_ = () => fakeNow;
const G = sandbox;

// --- helpers -------------------------------------------------------------------
let failures = 0;
let checks = 0;
function check(name, condition, detail) {
  checks++;
  if (condition) return;
  failures++;
  console.error(`  FAIL  ${name}${detail ? ' — ' + detail : ''}`);
}

function call(action, data, token) {
  const out = G.doPost({ postData: { contents: JSON.stringify({ action, apiKey: 'test-key', token, data }) } });
  return JSON.parse(out.text);
}
function ok(name, res) {
  check(name, res.ok === true, res.error ? `${res.error.code}: ${res.error.message}` : '');
  return res.data;
}
function fails(name, res, code) {
  check(name, res.ok === false && res.error.code === code,
    res.ok ? 'succeeded' : `${res.error.code}: ${res.error.message}`);
}
function table(name) { return G.readTable_(name); }
function setToday(iso) { fakeNow = new Date(iso + 'T15:00:00Z'); }

function register(doc, firstName, phone) {
  return call('registration.submit', {
    firstName, lastName: 'Prueba', documentType: 'CC', documentNumber: doc, birthDate: '1990-01-01',
    phone, email: '', currentProgram: 'ALMA_OPEN', emergencyContactName: 'Contacto Prueba',
    emergencyContactRelationship: 'AMIGO', emergencyContactPhone: '3000000099',
    consents: { personalData: true }
  }).data.studentId;
}

// --- setup -------------------------------------------------------------------
console.log('flows: setup');

const setup = G.setupMvpSheets_();
check('setup creates 9 sheets', setup.filter((r) => r.created).length === 9);
check('setup is idempotent', G.setupMvpSheets_().every((r) => !r.created && r.addedColumns.length === 0));
check('Users headers exact', sheets.Users.rows[0].join(',') ===
  'userId,personId,role,displayName,phone,pinHash,pinSalt,active,createdAt,updatedAt');

const staff = G.createStaffUser_('573000000001', 'Gestión Prueba', 'STAFF');
const teacher = G.createStaffUser_('3000000002', 'Profesora Prueba', 'TEACHER');
const teacher2 = G.createStaffUser_('3000000003', 'Profesor Dos', 'TEACHER');
check('staff PIN has 6 digits', /^\d{6}$/.test(staff.pin));

G.appendRow_('Plans', { planId: 'PLN_pkg', name: 'Paquete 4 clases', planType: 'PACKAGE', classesIncluded: 4,
  priceCop: 150000, validityDays: 30, active: true });
G.appendRow_('Plans', { planId: 'PLN_unl', name: 'Mensual ilimitado', planType: 'MONTHLY_UNLIMITED',
  classesIncluded: '', priceCop: 250000, validityDays: 30, active: 'TRUE' });
G.appendRow_('Groups', { groupId: 'GRP_mon', name: 'Tango lunes', level: 'BASICO', weekday: 'MON',
  startTime: '19:00', endTime: '20:30', room: 'Salón 1', teacherUserId: teacher.userId, capacity: 3, active: true });
G.appendRow_('Groups', { groupId: 'GRP_wed', name: 'Tango miércoles', level: 'INTERMEDIO', weekday: 'WED',
  startTime: '20:00', endTime: '21:30', room: 'Salón 2', teacherUserId: teacher2.userId, capacity: 10, active: true });

// --- auth ------------------------------------------------------------------------
console.log('flows: auth');

fails('wrong PIN', call('auth.login', { phone: '3000000001', pin: '000000' }), 'INVALID_CREDENTIALS');
const staffLogin = ok('staff login (phone with 57 prefix stored)', call('auth.login', { phone: '300 000 0001', pin: staff.pin }));
const S = staffLogin.token;
check('staff profile role', staffLogin.profile.role === 'STAFF' && staffLogin.profile.studentId === null);
const verified = ok('auth.verify', call('auth.verify', {}, S));
check('verify keeps lastName key', 'lastName' in verified.profile && verified.profile.firstName === 'Gestión Prueba');
const T = ok('teacher login', call('auth.login', { phone: '3000000002', pin: teacher.pin })).token;
const T2 = ok('teacher 2 login', call('auth.login', { phone: '3000000003', pin: teacher2.pin })).token;
fails('registration.recent needs a token', call('registration.recent', {}), 'UNAUTHORIZED');
ok('registration.recent with STAFF', call('registration.recent', {}, S));
fails('teacher cannot list plans', call('plans.list', {}, T), 'FORBIDDEN');
ok('auth.changePin staff', call('auth.changePin', { currentPin: staff.pin, newPin: '246810' }, S));
ok('login with new PIN', call('auth.login', { phone: '3000000001', pin: '246810' }));

// --- catalog + enrollment --------------------------------------------------------
console.log('flows: enrollment');

const ana = register('1000000001', 'Ana', '3000000011');
const bruno = register('1000000002', 'Bruno', '3000000012');
const carla = register('1000000003', 'Carla', '3000000013');

check('plans.list', ok('plans.list', call('plans.list', {}, S)).length === 2);
const groups = ok('groups.list', call('groups.list', {}, S));
check('groups.list ordered by weekday', groups[0].groupId === 'GRP_mon' && groups[0].teacherName === 'Profesora Prueba');

const candidate = ok('enrollment.search', call('enrollment.search', { documentNumber: '1.000.000.001' }, S));
check('candidate found pending', candidate.found && candidate.studentId === ana &&
  candidate.studentStatus === 'PENDING_REVIEW' && candidate.hasPrivacyConsent && candidate.currentMembership === null);
check('unknown document → found false',
  ok('search unknown', call('enrollment.search', { documentNumber: '999' }, S)).found === false);

const enrollInput = (studentId, amountCop, extra) => Object.assign({
  studentId, planId: 'PLN_pkg', groupId: 'GRP_mon', privacyNoticeAccepted: true,
  policyVersion: 'v-test', payment: { amountCop, method: 'CASH' }
}, extra || {});
fails('consent required', call('enrollment.complete', enrollInput(ana, 150000, { privacyNoticeAccepted: false }), S), 'CONSENT_REQUIRED');
fails('amount mismatch', call('enrollment.complete', enrollInput(ana, 1000), S), 'AMOUNT_MISMATCH');
const enrolled = ok('enrollment.complete', call('enrollment.complete', enrollInput(ana, 150000), S));
check('receipt RC-000001', enrolled.receipt.receiptLabel === 'RC-000001', enrolled.receipt.receiptLabel);
check('membership 30 days', enrolled.membership.startsOn === '2026-12-07' && enrolled.membership.endsOn === '2027-01-05');
check('membership package balance', enrolled.membership.classesRemaining === 4);
check('next due the day after', enrolled.nextDue.dueDate === '2027-01-06' && enrolled.nextDue.status === 'OPEN');
check('initial PIN for the student', /^\d{4}$/.test(enrolled.initialPin || ''));
check('staff consent row', table('Consentimientos').some((c) => c.personId && c.captureChannel === 'STAFF_ENROLLMENT'));
check('student ACTIVE', table('Estudiantes').find((s) => s.studentId === ana).studentStatus === 'ACTIVE');
fails('already enrolled', call('enrollment.complete', enrollInput(ana, 150000), S), 'ALREADY_ENROLLED');
const withOverride = ok('enrollment with price override', call('enrollment.complete',
  enrollInput(bruno, 100000, { priceOverrideCop: 100000, overrideReason: 'Beca parcial' }), S));
check('second receipt is consecutive', withOverride.receipt.receiptNumber === 2);

// --- sessions ---------------------------------------------------------------------
console.log('flows: sessions');

const gen = ok('sessions.generate', call('sessions.generate', { fromDate: '2026-12-07', toDate: '2026-12-20' }, S));
check('generate creates Mondays and Wednesdays', gen.created === 4 && gen.skipped === 0, JSON.stringify(gen));
const regen = ok('sessions.generate again', call('sessions.generate', { fromDate: '2026-12-07', toDate: '2026-12-20' }, S));
check('generate is idempotent', regen.created === 0 && regen.skipped === 4, JSON.stringify(regen));

const list = ok('sessions.list', call('sessions.list', { fromDate: '2026-12-07', toDate: '2026-12-20' }, S));
const mon1 = list.find((s) => s.date === '2026-12-07');
const mon2 = list.find((s) => s.date === '2026-12-14');
check('Monday session has 2 INSCRITO', mon1.attendeeCount === 2, `got ${mon1.attendeeCount}`);
check('teacher sees only own sessions',
  ok('teacher list', call('sessions.list', { fromDate: '2026-12-07', toDate: '2026-12-20' }, T)).length === 2);
fails('teacher 2 cannot open teacher 1 roster', call('sessions.roster', { sessionId: mon1.sessionId }, T2), 'FORBIDDEN');

fails('drop-in wrong amount', call('sessions.addDropIn',
  { sessionId: mon1.sessionId, studentId: carla, payment: { amountCop: 1, method: 'QR' } }, S), 'AMOUNT_MISMATCH');
const drop = ok('sessions.addDropIn', call('sessions.addDropIn',
  { sessionId: mon1.sessionId, studentId: carla, payment: { amountCop: 40000, method: 'QR' } }, S));
check('drop-in receipt RC-000003', drop.receipt.receiptLabel === 'RC-000003');
check('roster now full', drop.roster.capacityLeft === 0 && drop.roster.attendees.length === 3);
fails('drop-in duplicate', call('sessions.addDropIn',
  { sessionId: mon1.sessionId, studentId: carla, payment: { amountCop: 40000, method: 'QR' } }, S), 'ALREADY_IN_ROSTER');
fails('make-up without plan', call('sessions.addMakeUp', { sessionId: list.find((s) => s.date === '2026-12-09').sessionId, studentId: carla }, S), 'PLAN_NOT_VALID');
const wed = list.find((s) => s.date === '2026-12-09');
const makeUp = ok('sessions.addMakeUp', call('sessions.addMakeUp', { sessionId: wed.sessionId, studentId: ana, sourceSessionId: mon1.sessionId }, S));
check('make-up listed as REPOSICION', makeUp.roster.attendees.some((a) => a.studentId === ana && a.attendeeType === 'REPOSICION'));

// --- attendance -------------------------------------------------------------------
console.log('flows: attendance');

fails('cannot mark a future session', call('attendance.mark',
  { sessionId: mon2.sessionId, marks: [{ studentId: ana, status: 'PRESENT' }] }, T), 'SESSION_IN_FUTURE');
fails('not in roster', call('attendance.mark',
  { sessionId: mon1.sessionId, marks: [{ studentId: 'STU_nobody', status: 'PRESENT' }] }, T), 'NOT_IN_ROSTER');
const marked = ok('attendance.mark', call('attendance.mark', { sessionId: mon1.sessionId, marks: [
  { studentId: ana, status: 'PRESENT' }, { studentId: bruno, status: 'ABSENT' }, { studentId: carla, status: 'PRESENT' }
] }, T));
const anaRow = marked.attendees.find((a) => a.studentId === ana);
check('package decremented for INSCRITO', anaRow.classesRemaining === 3 && anaRow.attendance === 'PRESENT');
check('session GIVEN after first mark', marked.session.status === 'GIVEN');
check('SUELTA never decrements', table('Attendance').find((a) => a.studentId === carla).decremented === false);
const rowsBefore = table('Attendance').length;
ok('re-mark same status', call('attendance.mark', { sessionId: mon1.sessionId, marks: [{ studentId: ana, status: 'PRESENT' }] }, T));
check('idempotent: no new row', table('Attendance').length === rowsBefore);
const corrected = ok('correct to ABSENT', call('attendance.mark', { sessionId: mon1.sessionId, marks: [{ studentId: ana, status: 'ABSENT' }] }, S));
check('correction restores the balance', corrected.attendees.find((a) => a.studentId === ana).classesRemaining === 4);
ok('back to PRESENT', call('attendance.mark', { sessionId: mon1.sessionId, marks: [{ studentId: ana, status: 'PRESENT' }] }, S));

// --- class not given ---------------------------------------------------------------
console.log('flows: not given');

const extra = ok('sessions.create', call('sessions.create', { date: '2026-12-16', startTime: '18:00', endTime: '19:30',
  room: 'Salón 1', teacherUserId: teacher.userId, capacity: 1 }, S));
check('one-off session has no group', extra.groupId === null && extra.status === 'SCHEDULED');
fails('given session cannot be marked not given', call('sessions.markNotGiven',
  { sessionId: mon1.sessionId, reason: 'x', replacementSessionId: extra.sessionId }, S), 'SESSION_NOT_SCHEDULED');
fails('replacement must exist', call('sessions.markNotGiven',
  { sessionId: mon2.sessionId, reason: 'Profesora enferma', replacementSessionId: 'SES_nope' }, S), 'INVALID_REPLACEMENT');
const notGiven = ok('sessions.markNotGiven', call('sessions.markNotGiven',
  { sessionId: mon2.sessionId, reason: 'Profesora enferma', replacementSessionId: extra.sessionId }, S));
check('copied INSCRITO as REPOSICION', notGiven.copiedCount === 2 &&
  notGiven.replacement.attendees.every((a) => a.attendeeType === 'REPOSICION' && a.sourceSessionId === mon2.sessionId));
check('over capacity flagged', notGiven.overCapacity === true);
check('original NOT_GIVEN with replacement', notGiven.session.status === 'NOT_GIVEN' &&
  notGiven.session.replacementSessionId === extra.sessionId);

// --- student + account -------------------------------------------------------------
console.log('flows: account');

const student = ok('student login', call('auth.login', { phone: '3000000011', pin: enrolled.initialPin }));
check('student profile carries studentId', student.profile.role === 'STUDENT' && student.profile.studentId === ana);
const own = ok('student statement', call('account.statement', { studentId: bruno }, student.token));
check('STUDENT* ignores the studentId input', own.studentId === ana && own.openBalanceCop === 150000);
fails('student cannot list overdue', call('account.overdue', {}, student.token), 'FORBIDDEN');

setToday('2027-01-16');
const overdue = ok('account.overdue', call('account.overdue', {}, S));
check('both students overdue, most days first', overdue.length === 2 && overdue[0].daysOverdue === 10 &&
  overdue[0].fullName === 'Ana Prueba' && overdue[0].groupName === 'Tango lunes', JSON.stringify(overdue.map((o) => o.fullName)));
const statement = ok('statement as staff', call('account.statement', { studentId: ana }, S));
check('overdue balance', statement.overdueBalanceCop === 150000);
check('expired plan shows', statement.currentMembership.validToday === false);

const due = statement.items.find((i) => i.status === 'OPEN');
fails('markPaid wrong amount', call('account.markPaid', { accountItemId: due.accountItemId, payment: { amountCop: 5, method: 'CASH' } }, S), 'AMOUNT_MISMATCH');
const paid = ok('account.markPaid', call('account.markPaid',
  { accountItemId: due.accountItemId, payment: { amountCop: 150000, method: 'BANK_TRANSFER', reference: 'REF-TEST' } }, S));
check('renewed from today', paid.membership.startsOn === '2027-01-16' && paid.membership.groupId === 'GRP_mon');
check('new package balance', paid.membership.classesRemaining === 4);
check('next due created', paid.nextDue && paid.nextDue.dueDate === '2027-02-15');
check('paid item carries receipt', paid.item.status === 'PAID' && paid.item.receiptLabel === paid.receipt.receiptLabel);
check('old membership SUPERSEDED', table('Memberships').filter((m) => m.studentId === ana && m.status === 'SUPERSEDED').length === 1);
fails('cannot pay twice', call('account.markPaid', { accountItemId: due.accountItemId, payment: { amountCop: 150000, method: 'CASH' } }, S), 'ITEM_NOT_OPEN');

const brunoDue = ok('bruno statement', call('account.statement', { studentId: bruno }, S)).items.find((i) => i.status === 'OPEN');
const voided = ok('account.voidItem', call('account.voidItem',
  { accountItemId: brunoDue.accountItemId, reason: 'Se retiró', withdrawFromGroup: true }, S));
check('item VOID', voided.status === 'VOID');
check('bruno INACTIVE after withdrawal', table('Estudiantes').find((s) => s.studentId === bruno).studentStatus === 'INACTIVE');
check('group count drops', ok('groups', call('groups.list', {}, S)).find((g) => g.groupId === 'GRP_mon').enrolledCount === 1);
ok('withdrawn student can re-enroll elsewhere', call('enrollment.complete',
  Object.assign(enrollInput(bruno, 250000), { planId: 'PLN_unl', groupId: 'GRP_wed' }), S));

const cash = ok('account.payments', call('account.payments', { fromDate: '2026-12-01', toDate: '2027-01-31' }, S));
check('cash report receipts in order', cash.receipts.map((r) => r.receiptNumber).join(',') === '1,2,3,4,5');
check('cash report totals', cash.totalCop === 150000 + 100000 + 40000 + 150000 + 250000 &&
  cash.byMethod.BANK_TRANSFER === 150000 && cash.byMethod.QR === 40000, JSON.stringify(cash.byMethod));
check('audit rows written in pilot Log schema', table('Log').some((l) => l.action === 'ENROLLMENT_COMPLETED' && l.logId));

console.log(`\n${checks - failures}/${checks} checks passed`);
if (failures) {
  console.error(`${failures} FAILED`);
  process.exit(1);
}
