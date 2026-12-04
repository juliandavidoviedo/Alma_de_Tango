/**
 * Business-rule tests for Rules.gs (docs/09 §5, §8).
 *
 * Runs on plain Node with no dependencies: `node backend/tests/rules.test.js`
 *
 * Loads Lib.gs + Rules.gs into a vm sandbox. Rules.gs is pure — no
 * SpreadsheetApp, no clock — so no Apps Script stub beyond `Utilities` is needed.
 */

'use strict';

const fs = require('fs');
const path = require('path');
const vm = require('vm');

const SCRIPT_DIR = path.join(__dirname, '..', 'apps-script');

const sandbox = {
  console,
  Utilities: {
    formatDate(date, tz, pattern) {
      const iso = new Date(date).toISOString();
      return pattern === 'yyyy-MM-dd' ? iso.substring(0, 10) : iso;
    }
  }
};
vm.createContext(sandbox);
for (const file of ['Lib.gs', 'Rules.gs']) {
  vm.runInContext(fs.readFileSync(path.join(SCRIPT_DIR, file), 'utf8'), sandbox, { filename: file });
}
const R = sandbox;

let failures = 0;
let checks = 0;

function check(name, condition, detail) {
  checks++;
  if (condition) return;
  failures++;
  console.error(`  FAIL  ${name}${detail ? ' — ' + detail : ''}`);
}

function eq(name, actual, expected) {
  const a = JSON.stringify(actual), e = JSON.stringify(expected);
  check(name, a === e, `expected ${e}, got ${a}`);
}

// --- fixtures ---------------------------------------------------------------
const PACKAGE = { planId: 'PLN_pkg', planType: 'PACKAGE', classesIncluded: 4 };
const UNLIMITED = { planId: 'PLN_unl', planType: 'MONTHLY_UNLIMITED', classesIncluded: null };

function membership(over) {
  return Object.assign({
    membershipId: 'MEM_1', studentId: 'STU_1', planId: 'PLN_pkg', groupId: 'GRP_A',
    status: 'ACTIVE', startsOn: '2026-12-01', endsOn: '2026-12-30', classesIncluded: 4,
    createdAt: '2026-12-01T10:00:00-05:00'
  }, over || {});
}

function att(over) {
  return Object.assign({
    sessionId: 'SES_1', studentId: 'STU_1', membershipId: 'MEM_1', status: 'PRESENT',
    decremented: true, markedAt: '2026-12-02T19:00:00-05:00'
  }, over || {});
}

// --- dates ------------------------------------------------------------------
console.log('rules: dates and validity');

eq('membershipEndsOn_ 30 inclusive days', R.membershipEndsOn_('2026-12-01', 30), '2026-12-30');
eq('membershipEndsOn_ crosses year', R.membershipEndsOn_('2026-12-15', 30), '2027-01-13');
eq('membershipEndsOn_ defaults to PLAN_VALIDITY_DAYS', R.membershipEndsOn_('2026-02-01', ''), '2026-03-02');
const m30 = membership();
check('valid on day 1', R.isMembershipValidOn_(m30, '2026-12-01'));
check('valid on day 30', R.isMembershipValidOn_(m30, '2026-12-30'));
check('not valid on day 31', !R.isMembershipValidOn_(m30, '2026-12-31'));
check('not valid before start', !R.isMembershipValidOn_(m30, '2026-11-30'));
check('WITHDRAWN never valid', !R.isMembershipValidOn_(membership({ status: 'WITHDRAWN' }), '2026-12-10'));
check('SUPERSEDED still valid in its dates', R.isMembershipValidOn_(membership({ status: 'SUPERSEDED' }), '2026-12-10'));
check('null membership not valid', !R.isMembershipValidOn_(null, '2026-12-10'));
eq('daysLeft counts today', R.membershipDaysLeft_(m30, '2026-12-30'), 1);
eq('daysLeft 0 when expired', R.membershipDaysLeft_(m30, '2026-12-31'), 0);
check('isValidIsoDate_ rejects 2026-02-30', !R.isValidIsoDate_('2026-02-30'));
check('isValidIsoDate_ accepts 2028-02-29', R.isValidIsoDate_('2028-02-29'));
eq('isoWeekday_ 2026-12-04 is FRI', R.isoWeekday_('2026-12-04'), 'FRI');

// --- classes ----------------------------------------------------------------
console.log('rules: classes remaining');

const latest = R.latestAttendance_([
  att({ sessionId: 'SES_1' }),
  att({ sessionId: 'SES_2', markedAt: '2026-12-03T19:00:00-05:00' }),
  att({ sessionId: 'SES_2', status: 'ABSENT', decremented: false, markedAt: '2026-12-03T19:05:00-05:00' }),
  att({ sessionId: 'SES_3', decremented: 'TRUE' }),
  att({ sessionId: 'SES_4', decremented: false }),
  att({ sessionId: 'SES_5', membershipId: 'MEM_other' })
]);
eq('latestAttendance_ keeps one row per session+student', latest.length, 5);
eq('latestAttendance_ last mark wins', latest.find((r) => r.sessionId === 'SES_2').status, 'ABSENT');
eq('latestAttendance_ tie: later row wins',
  R.latestAttendance_([att({ status: 'PRESENT' }), att({ status: 'ABSENT' })])[0].status, 'ABSENT');
eq('classesUsed_ counts PRESENT ∧ decremented of this membership', R.classesUsed_(m30, latest), 2);
eq('classesRemaining_ package', R.classesRemaining_(m30, PACKAGE, latest), 2);
eq('classesRemaining_ unlimited is null', R.classesRemaining_(m30, UNLIMITED, latest), null);
eq('classesRemaining_ never below 0',
  R.classesRemaining_(membership({ classesIncluded: 1 }), PACKAGE, latest), 0);
eq('classesRemaining_ falls back to plan.classesIncluded',
  R.classesRemaining_(membership({ classesIncluded: null }), PACKAGE, []), 4);

// --- shouldDecrement_ ---------------------------------------------------------
console.log('rules: shouldDecrement_');

const day = '2026-12-10';
const decrementCases = [
  ['INSCRITO', PACKAGE, true],
  ['INSCRITO', UNLIMITED, false],
  ['SUELTA', PACKAGE, false],
  ['SUELTA', UNLIMITED, false],
  ['REPOSICION', PACKAGE, false],
  ['REPOSICION', UNLIMITED, false]
];
for (const [type, plan, expected] of decrementCases) {
  eq(`shouldDecrement_ ${type} × ${plan.planType}`, R.shouldDecrement_(type, plan, m30, day, 3, 'PRESENT'), expected);
}
eq('shouldDecrement_ expired plan', R.shouldDecrement_('INSCRITO', PACKAGE, m30, '2026-12-31', 3, 'PRESENT'), false);
eq('shouldDecrement_ zero balance', R.shouldDecrement_('INSCRITO', PACKAGE, m30, day, 0, 'PRESENT'), false);
eq('shouldDecrement_ ABSENT', R.shouldDecrement_('INSCRITO', PACKAGE, m30, day, 3, 'ABSENT'), false);
eq('shouldDecrement_ no membership', R.shouldDecrement_('INSCRITO', PACKAGE, null, day, 3, 'PRESENT'), false);

// --- roster alerts ------------------------------------------------------------
console.log('rules: rosterAlert_');

eq('alert PLAN_EXPIRED', R.rosterAlert_(m30, PACKAGE, '2026-12-31', 3), 'PLAN_EXPIRED');
eq('alert PLAN_EXPIRED without membership', R.rosterAlert_(null, null, day, null), 'PLAN_EXPIRED');
eq('alert NO_CLASSES_LEFT', R.rosterAlert_(m30, PACKAGE, day, 0), 'NO_CLASSES_LEFT');
eq('alert null with balance', R.rosterAlert_(m30, PACKAGE, day, 2), null);
eq('alert null unlimited', R.rosterAlert_(m30, UNLIMITED, day, null), null);

// --- rosters ------------------------------------------------------------------
console.log('rules: groupRoster_ / sessionInscritos_');

const ms = [
  membership({ membershipId: 'M1', studentId: 'S1', status: 'SUPERSEDED', createdAt: '2026-11-01T10:00:00-05:00', startsOn: '2026-11-01' }),
  membership({ membershipId: 'M2', studentId: 'S1', status: 'ACTIVE', createdAt: '2026-12-01T10:00:00-05:00' }),
  membership({ membershipId: 'M3', studentId: 'S2', status: 'WITHDRAWN' }),
  membership({ membershipId: 'M4', studentId: 'S3', groupId: 'GRP_B' }),
  membership({ membershipId: 'M5', studentId: 'S4', status: 'ACTIVE', createdAt: '2026-11-01T10:00:00-05:00' }),
  membership({ membershipId: 'M6', studentId: 'S4', groupId: 'GRP_B', createdAt: '2026-12-02T10:00:00-05:00' }),
  membership({ membershipId: 'M7', studentId: 'S5', startsOn: '2026-12-20', endsOn: '2027-01-18' })
];
const rosterA = R.groupRoster_(ms, 'GRP_A').map((m) => m.membershipId).sort();
eq('groupRoster_ latest per student, no WITHDRAWN, moved students gone', rosterA, ['M2', 'M7']);
eq('groupRoster_ without groupId = all latest non-withdrawn',
  R.groupRoster_(ms).map((m) => m.membershipId).sort(), ['M2', 'M4', 'M6', 'M7']);
eq('sessionInscritos_ hides a not-yet-started enrollment',
  R.sessionInscritos_(ms, 'GRP_A', '2026-12-10').map((m) => m.membershipId), ['M2']);
eq('sessionInscritos_ shows it from its start date',
  R.sessionInscritos_(ms, 'GRP_A', '2026-12-20').map((m) => m.membershipId).sort(), ['M2', 'M7']);

// --- eligibility --------------------------------------------------------------
console.log('rules: drop-in and make-up eligibility');

const baseDrop = { sessionStatus: 'SCHEDULED', alreadyInRoster: false, attendeeCount: 5, capacity: 10 };
eq('drop-in ok', R.dropInEligibility_(baseDrop), { ok: true, reason: null });
eq('drop-in session given', R.dropInEligibility_(Object.assign({}, baseDrop, { sessionStatus: 'GIVEN' })).reason, 'SESSION_NOT_SCHEDULED');
eq('drop-in duplicate', R.dropInEligibility_(Object.assign({}, baseDrop, { alreadyInRoster: true })).reason, 'ALREADY_IN_ROSTER');
eq('drop-in full', R.dropInEligibility_(Object.assign({}, baseDrop, { attendeeCount: 10 })).reason, 'SESSION_FULL');

const baseMake = {
  sessionStatus: 'SCHEDULED', alreadyInRoster: false, membership: m30, sessionDate: day,
  attendeeCount: 5, capacity: 10, makeUpsThisMonth: 3, studentLevel: 'BASICO', sessionLevel: 'INTERMEDIO'
};
const rulesWith = (over) => Object.assign({}, R.MVP_RULES, over);
eq('make-up ok (no limit, any level)', R.makeUpEligibility_(baseMake), { ok: true, reason: null });
eq('make-up not scheduled', R.makeUpEligibility_(Object.assign({}, baseMake, { sessionStatus: 'NOT_GIVEN' })).reason, 'SESSION_NOT_SCHEDULED');
eq('make-up duplicate', R.makeUpEligibility_(Object.assign({}, baseMake, { alreadyInRoster: true })).reason, 'ALREADY_IN_ROSTER');
eq('make-up without plan', R.makeUpEligibility_(Object.assign({}, baseMake, { membership: null })).reason, 'PLAN_NOT_VALID');
eq('make-up plan expired on session date', R.makeUpEligibility_(Object.assign({}, baseMake, { sessionDate: '2026-12-31' })).reason, 'PLAN_NOT_VALID');
eq('make-up full', R.makeUpEligibility_(Object.assign({}, baseMake, { attendeeCount: 10 })).reason, 'SESSION_FULL');
eq('make-up limit reached', R.makeUpEligibility_(Object.assign({}, baseMake, { rules: rulesWith({ MAX_MAKEUPS_PER_MONTH: 3 }) })).reason, 'MAKEUP_LIMIT_REACHED');
eq('make-up under limit', R.makeUpEligibility_(Object.assign({}, baseMake, { rules: rulesWith({ MAX_MAKEUPS_PER_MONTH: 4 }) })).ok, true);
eq('make-up level mismatch', R.makeUpEligibility_(Object.assign({}, baseMake, { rules: rulesWith({ MAKEUP_SAME_LEVEL: true }) })).reason, 'LEVEL_MISMATCH');
eq('make-up same level ok', R.makeUpEligibility_(Object.assign({}, baseMake, { sessionLevel: 'basico', rules: rulesWith({ MAKEUP_SAME_LEVEL: true }) })).ok, true);
eq('make-up reason order: full before plan? no — plan first',
  R.makeUpEligibility_(Object.assign({}, baseMake, { membership: null, attendeeCount: 10 })).reason, 'PLAN_NOT_VALID');

// --- receivables --------------------------------------------------------------
console.log('rules: overdue');

eq('daysOverdue_ 0 when due date is in the future', R.daysOverdue_('2026-12-20', '2026-12-04'), 0);
eq('daysOverdue_ 0 on the due date', R.daysOverdue_('2026-12-04', '2026-12-04'), 0);
eq('daysOverdue_ counts days late', R.daysOverdue_('2026-11-24', '2026-12-04'), 10);
eq('daysOverdue_ 0 for garbage', R.daysOverdue_('', '2026-12-04'), 0);
eq('sortOverdue_ by days desc, then name asc with ties',
  R.sortOverdue_([
    { fullName: 'Bruno Prueba', daysOverdue: 3 },
    { fullName: 'Ana Prueba', daysOverdue: 3 },
    { fullName: 'Ángela Prueba', daysOverdue: 10 },
    { fullName: 'Carla Prueba', daysOverdue: 1 }
  ]).map((r) => r.fullName),
  ['Ángela Prueba', 'Ana Prueba', 'Bruno Prueba', 'Carla Prueba']);

// --- receipts -----------------------------------------------------------------
console.log('rules: receipts');

eq('nextReceiptNumber_ empty → RECEIPT_START', R.nextReceiptNumber_([]), 1);
eq('nextReceiptNumber_ with gaps → max + 1', R.nextReceiptNumber_([1, 2, 7, 4]), 8);
eq('nextReceiptNumber_ ignores garbage', R.nextReceiptNumber_(['', null, 'RC-000099', 'abc', '5', 3, 2.5, -4]), 6);
eq('nextReceiptNumber_ only garbage → RECEIPT_START', R.nextReceiptNumber_(['x', null]), 1);
eq('formatReceipt_ pads to 6', R.formatReceipt_(42), 'RC-000042');
eq('formatReceipt_ wider than pad', R.formatReceipt_(1234567), 'RC-1234567');

// --- session generation -------------------------------------------------------
console.log('rules: sessionsToGenerate_');

const groups = [
  { groupId: 'GRP_A', weekday: 'MON', active: true },
  { groupId: 'GRP_B', weekday: 'WED', active: 'TRUE' },
  { groupId: 'GRP_C', weekday: 'MON', active: false }
];
const gen = R.sessionsToGenerate_(groups, [{ groupId: 'GRP_A', date: '2026-12-07' }], '2026-12-07', '2026-12-16');
eq('sessionsToGenerate_ creates matching weekdays only',
  gen.toCreate.map((x) => x.group.groupId + '@' + x.date), ['GRP_B@2026-12-09', 'GRP_A@2026-12-14', 'GRP_B@2026-12-16']);
eq('sessionsToGenerate_ counts existing as skipped', gen.skipped, 1);
eq('sessionsToGenerate_ empty when range inverted', R.sessionsToGenerate_(groups, [], '2026-12-16', '2026-12-07').toCreate.length, 0);

// --- purity guard -------------------------------------------------------------
console.log('rules: purity');

const rulesSource = fs.readFileSync(path.join(SCRIPT_DIR, 'Rules.gs'), 'utf8');
for (const banned of ['SpreadsheetApp', 'PropertiesService', 'now_(', 'todayIso_(', 'new Date()']) {
  check(`Rules.gs does not use ${banned}`, !rulesSource.includes(banned));
}

console.log(`\n${checks - failures}/${checks} checks passed`);
if (failures) {
  console.error(`${failures} FAILED`);
  process.exit(1);
}
