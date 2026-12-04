/**
 * Rules.gs — MVP business rules as pure functions (docs/09 §5).
 *
 * No sheet access, no script properties and no clock: "today" always comes
 * in as a parameter. Inputs are plain objects with ISO `yyyy-MM-dd` strings
 * (the MvpCommon.gs normalizers produce them from sheet rows). That is what
 * lets backend/tests/rules.test.js run every rule in Node.
 *
 * Date math here is done in UTC on calendar dates on purpose: it never
 * depends on the host time zone, so Node and Apps Script agree.
 */

/** Tunable constants — the open questions of docs/09 §10 live here. */
var MVP_RULES = {
  PLAN_VALIDITY_DAYS: 30,       // Q1 — calendar days, inclusive
  DROP_IN_PRICE_COP: 40000,     // Q2 — example value until the academy confirms
  MAX_MAKEUPS_PER_MONTH: null,  // Q3 — null = no limit
  MAKEUP_SAME_LEVEL: false,     // Q3
  RECEIPT_PREFIX: 'RC-',        // Q4
  RECEIPT_PAD: 6,
  RECEIPT_START: 1
};

var WEEKDAYS_ = ['SUN', 'MON', 'TUE', 'WED', 'THU', 'FRI', 'SAT'];
var DAY_MS_ = 86400000;

// ---------------------------------------------------------------- primitives

/** Sheet booleans arrive as `true` or as the text 'TRUE'. */
function isTrue_(value) {
  return value === true || String(value).trim().toUpperCase() === 'TRUE';
}

function isoToUtcMs_(iso) {
  var m = /^(\d{4})-(\d{2})-(\d{2})$/.exec(String(iso || '').substring(0, 10));
  if (!m) return null;
  return Date.UTC(Number(m[1]), Number(m[2]) - 1, Number(m[3]));
}

function utcMsToIso_(ms) {
  return new Date(ms).toISOString().substring(0, 10);
}

/** True for a real calendar date in `yyyy-MM-dd` form (rejects 2026-02-30). */
function isValidIsoDate_(iso) {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(String(iso || ''))) return false;
  var ms = isoToUtcMs_(iso);
  return ms !== null && utcMsToIso_(ms) === iso;
}

function isoAddDays_(iso, days) {
  var ms = isoToUtcMs_(iso);
  if (ms === null) return '';
  return utcMsToIso_(ms + Number(days) * DAY_MS_);
}

/** Whole days from `from` to `to` (negative when `to` is earlier). */
function isoDiffDays_(from, to) {
  var a = isoToUtcMs_(from), b = isoToUtcMs_(to);
  if (a === null || b === null) return null;
  return Math.round((b - a) / DAY_MS_);
}

/** `MON`..`SUN` for an ISO date. */
function isoWeekday_(iso) {
  var ms = isoToUtcMs_(iso);
  return ms === null ? null : WEEKDAYS_[new Date(ms).getUTCDay()];
}

// ---------------------------------------------------------------- memberships

/** `startsOn + validityDays − 1`: 30 inclusive calendar days by default. */
function membershipEndsOn_(startsOn, validityDays) {
  var days = Number(validityDays) > 0 ? Number(validityDays) : MVP_RULES.PLAN_VALIDITY_DAYS;
  return isoAddDays_(startsOn, days - 1);
}

/** Not WITHDRAWN and `startsOn ≤ date ≤ endsOn`. */
function isMembershipValidOn_(m, dateIso) {
  if (!m || m.status === 'WITHDRAWN') return false;
  var d = String(dateIso || '').substring(0, 10);
  if (!d || !m.startsOn || !m.endsOn) return false;
  return String(m.startsOn) <= d && d <= String(m.endsOn);
}

/** Days of validity left counting `today` itself; 0 when not valid today. */
function membershipDaysLeft_(m, today) {
  if (!isMembershipValidOn_(m, today)) return 0;
  return isoDiffDays_(today, m.endsOn) + 1;
}

/** PRESENT ∧ decremented rows (already reduced by `latestAttendance_`) of this membership. */
function classesUsed_(m, latestAttendance) {
  if (!m) return 0;
  return (latestAttendance || []).filter(function (a) {
    return a.membershipId === m.membershipId && a.status === 'PRESENT' && isTrue_(a.decremented);
  }).length;
}

/** `null` for unlimited plans; otherwise `classesIncluded − used`, never below 0. */
function classesRemaining_(m, plan, latestAttendance) {
  if (!m || !plan || plan.planType !== 'PACKAGE') return null;
  var included = (m.classesIncluded !== null && m.classesIncluded !== undefined && m.classesIncluded !== '')
    ? Number(m.classesIncluded) : Number(plan.classesIncluded || 0);
  return Math.max(0, included - classesUsed_(m, latestAttendance));
}

/**
 * Only a PRESENT, INSCRITO student on a PACKAGE plan that is valid on the
 * session date and still has classes left consumes one. SUELTA and
 * REPOSICION never do.
 */
function shouldDecrement_(attendeeType, plan, m, dateIso, remaining, status) {
  return status === 'PRESENT' &&
    attendeeType === 'INSCRITO' &&
    !!plan && plan.planType === 'PACKAGE' &&
    isMembershipValidOn_(m, dateIso) &&
    remaining !== null && remaining !== undefined && Number(remaining) > 0;
}

/** `PLAN_EXPIRED` / `NO_CLASSES_LEFT` / `null` for an INSCRITO on a given date. */
function rosterAlert_(m, plan, dateIso, remaining) {
  if (!isMembershipValidOn_(m, dateIso)) return 'PLAN_EXPIRED';
  if (plan && plan.planType === 'PACKAGE' && remaining !== null && remaining !== undefined &&
      Number(remaining) <= 0) {
    return 'NO_CLASSES_LEFT';
  }
  return null;
}

// ---------------------------------------------------------------- rosters

/**
 * Latest membership per student (by `createdAt`, later row wins a tie),
 * excluding WITHDRAWN. With `groupId`, keeps only students whose latest
 * membership is in that group — so moving groups removes them from the old one.
 */
function groupRoster_(memberships, groupId) {
  var latest = {};
  (memberships || []).forEach(function (m) {
    var current = latest[m.studentId];
    if (!current || String(m.createdAt) >= String(current.createdAt)) latest[m.studentId] = m;
  });
  return Object.keys(latest).map(function (k) { return latest[k]; }).filter(function (m) {
    return m.status !== 'WITHDRAWN' && (!groupId || m.groupId === groupId);
  });
}

/**
 * INSCRITO attendees of one session of `groupId` on `dateIso`: the group
 * roster, minus students whose first membership in the group starts after
 * that date (a new enrollment shows up in future sessions, not past ones).
 */
function sessionInscritos_(memberships, groupId, dateIso) {
  var firstStart = {};
  (memberships || []).forEach(function (m) {
    if (m.groupId !== groupId) return;
    if (!firstStart[m.studentId] || String(m.startsOn) < firstStart[m.studentId]) {
      firstStart[m.studentId] = String(m.startsOn);
    }
  });
  return groupRoster_(memberships, groupId).filter(function (m) {
    return firstStart[m.studentId] && firstStart[m.studentId] <= String(dateIso);
  });
}

/** Last row per (sessionId, studentId) by `markedAt`; a later row wins a tie. */
function latestAttendance_(rows) {
  var byKey = {};
  var order = [];
  (rows || []).forEach(function (r) {
    var key = r.sessionId + '|' + r.studentId;
    if (!byKey[key]) order.push(key);
    if (!byKey[key] || String(r.markedAt) >= String(byKey[key].markedAt)) byKey[key] = r;
  });
  return order.map(function (k) { return byKey[k]; });
}

// ---------------------------------------------------------------- eligibility

function eligibility_(reason) {
  return { ok: !reason, reason: reason || null };
}

/**
 * ctx: { sessionStatus, alreadyInRoster, attendeeCount, capacity }.
 * Reasons in order: SESSION_NOT_SCHEDULED, ALREADY_IN_ROSTER, SESSION_FULL.
 */
function dropInEligibility_(ctx) {
  if (ctx.sessionStatus !== 'SCHEDULED') return eligibility_('SESSION_NOT_SCHEDULED');
  if (ctx.alreadyInRoster) return eligibility_('ALREADY_IN_ROSTER');
  if (Number(ctx.attendeeCount) >= Number(ctx.capacity)) return eligibility_('SESSION_FULL');
  return eligibility_(null);
}

/**
 * ctx: { sessionStatus, alreadyInRoster, membership, sessionDate,
 *        attendeeCount, capacity, makeUpsThisMonth, studentLevel,
 *        sessionLevel, rules? }.
 * Reasons in order: SESSION_NOT_SCHEDULED, ALREADY_IN_ROSTER, PLAN_NOT_VALID
 * (on the make-up session's date), SESSION_FULL, MAKEUP_LIMIT_REACHED (only
 * with a limit), LEVEL_MISMATCH (only with MAKEUP_SAME_LEVEL).
 */
function makeUpEligibility_(ctx) {
  var rules = ctx.rules || MVP_RULES;
  if (ctx.sessionStatus !== 'SCHEDULED') return eligibility_('SESSION_NOT_SCHEDULED');
  if (ctx.alreadyInRoster) return eligibility_('ALREADY_IN_ROSTER');
  if (!isMembershipValidOn_(ctx.membership, ctx.sessionDate)) return eligibility_('PLAN_NOT_VALID');
  if (Number(ctx.attendeeCount) >= Number(ctx.capacity)) return eligibility_('SESSION_FULL');
  var limit = rules.MAX_MAKEUPS_PER_MONTH;
  if (limit !== null && limit !== undefined && Number(ctx.makeUpsThisMonth || 0) >= Number(limit)) {
    return eligibility_('MAKEUP_LIMIT_REACHED');
  }
  if (rules.MAKEUP_SAME_LEVEL &&
      String(ctx.studentLevel || '').toUpperCase() !== String(ctx.sessionLevel || '').toUpperCase()) {
    return eligibility_('LEVEL_MISMATCH');
  }
  return eligibility_(null);
}

// ---------------------------------------------------------------- receivables

/** `max(0, today − dueDate)` in days. */
function daysOverdue_(dueDate, today) {
  var d = isoDiffDays_(dueDate, today);
  return d === null ? 0 : Math.max(0, d);
}

/** `daysOverdue` desc, then `fullName` asc. Returns a new array. */
function sortOverdue_(rows) {
  return (rows || []).slice().sort(function (a, b) {
    var byDays = Number(b.daysOverdue) - Number(a.daysOverdue);
    if (byDays !== 0) return byDays;
    return String(a.fullName || '').localeCompare(String(b.fullName || ''), 'es', { sensitivity: 'base' });
  });
}

// ---------------------------------------------------------------- receipts

/** `max(existing) + 1`, or `RECEIPT_START` when there is none; non-numeric values are ignored. */
function nextReceiptNumber_(existing) {
  var max = null;
  (existing || []).forEach(function (v) {
    var n;
    if (typeof v === 'number') n = v;
    else if (/^\s*\d+\s*$/.test(String(v === null || v === undefined ? '' : v))) n = Number(v);
    else return;
    if (!isFinite(n) || n % 1 !== 0 || n < 0) return;
    if (max === null || n > max) max = n;
  });
  return max === null ? MVP_RULES.RECEIPT_START : max + 1;
}

/** 42 → `RC-000042`. */
function formatReceipt_(n) {
  var digits = String(Math.floor(Number(n)));
  while (digits.length < MVP_RULES.RECEIPT_PAD) digits = '0' + digits;
  return MVP_RULES.RECEIPT_PREFIX + digits;
}

// ---------------------------------------------------------------- sessions

/**
 * Which sessions `sessions.generate` must create: one per active group per
 * matching weekday in `[fromDate, toDate]`, skipping (groupId, date) pairs
 * that already exist. Returns `{ toCreate: [{ group, date }], skipped }`.
 */
function sessionsToGenerate_(groups, existingSessions, fromDate, toDate) {
  var existing = {};
  (existingSessions || []).forEach(function (s) {
    if (s.groupId) existing[s.groupId + '|' + s.date] = true;
  });
  var toCreate = [];
  var skipped = 0;
  var span = isoDiffDays_(fromDate, toDate);
  for (var i = 0; span !== null && i <= span; i++) {
    var date = isoAddDays_(fromDate, i);
    var weekday = isoWeekday_(date);
    (groups || []).forEach(function (g) {
      if (!isTrue_(g.active) || g.weekday !== weekday) return;
      if (existing[g.groupId + '|' + date]) { skipped++; return; }
      toCreate.push({ group: g, date: date });
    });
  }
  return { toCreate: toCreate, skipped: skipped };
}
