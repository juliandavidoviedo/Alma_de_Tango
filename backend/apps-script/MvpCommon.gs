/**
 * MvpCommon.gs — shared plumbing for the MVP domain files (Enrollment.gs,
 * Account.gs, Sessions.gs; docs/09).
 *
 * - Row normalizers for the 9 MVP sheets: sheet cells (Date objects,
 *   numbers, TRUE/'TRUE') become plain internal objects with ISO date text,
 *   so Rules.gs stays pure. They are NOT DTOs — only Mappers.gs shapes the wire.
 * - `mvpDb_()`: a per-request, lazily loaded table cache (each sheet is read
 *   at most once unless a write invalidates it).
 * - Read-modify-write helpers several routes share (payments, account items,
 *   memberships, session rosters). Callers hold `withLock_` around writes.
 */

var MVP_SOURCE_ = 'MVP_BACKEND';
var PAYMENT_METHODS_ = ['CASH', 'BANK_TRANSFER', 'CARD', 'QR'];
var ATTENDEE_ORDER_ = { INSCRITO: 0, REPOSICION: 1, SUELTA: 2 };
var WEEKDAY_ORDER_ = { MON: 0, TUE: 1, WED: 2, THU: 3, FRI: 4, SAT: 5, SUN: 6 };

// ---------------------------------------------------------------- scalars

function str_(value) {
  return value === null || value === undefined ? '' : String(value).trim();
}

function strOrNull_(value) {
  var s = str_(value);
  return s ? s : null;
}

function numOrNull_(value) {
  if (value === '' || value === null || value === undefined) return null;
  var n = Number(value);
  return isNaN(n) ? null : n;
}

function upper_(value) {
  return str_(value).toUpperCase();
}

// ---------------------------------------------------------------- normalizers

function normUser_(r) {
  return {
    _row: r._row, userId: str_(r.userId), personId: str_(r.personId), role: upper_(r.role),
    displayName: str_(r.displayName), phone: normalizePhone_(r.phone),
    pinHash: str_(r.pinHash), pinSalt: str_(r.pinSalt), active: isTrue_(r.active)
  };
}

function normPlan_(r) {
  return {
    _row: r._row, planId: str_(r.planId), name: str_(r.name), planType: upper_(r.planType),
    classesIncluded: numOrNull_(r.classesIncluded), priceCop: Number(r.priceCop) || 0,
    validityDays: Number(r.validityDays) > 0 ? Number(r.validityDays) : MVP_RULES.PLAN_VALIDITY_DAYS,
    active: isTrue_(r.active)
  };
}

function normGroup_(r) {
  return {
    _row: r._row, groupId: str_(r.groupId), name: str_(r.name), level: str_(r.level),
    weekday: upper_(r.weekday), startTime: timeText_(r.startTime), endTime: timeText_(r.endTime),
    room: str_(r.room), teacherUserId: str_(r.teacherUserId), capacity: Number(r.capacity) || 0,
    active: isTrue_(r.active)
  };
}

function normMembership_(r) {
  return {
    _row: r._row, membershipId: str_(r.membershipId), studentId: str_(r.studentId),
    planId: str_(r.planId), groupId: str_(r.groupId), status: upper_(r.status),
    startsOn: dateIso_(r.startsOn), endsOn: dateIso_(r.endsOn),
    classesIncluded: numOrNull_(r.classesIncluded), paymentId: str_(r.paymentId),
    createdAt: timestampIso_(r.createdAt)
  };
}

function normSession_(r) {
  return {
    _row: r._row, sessionId: str_(r.sessionId), groupId: str_(r.groupId), date: dateIso_(r.date),
    startTime: timeText_(r.startTime), endTime: timeText_(r.endTime), room: str_(r.room),
    teacherUserId: str_(r.teacherUserId), capacity: Number(r.capacity) || 0,
    status: upper_(r.status) || 'SCHEDULED', replacementSessionId: str_(r.replacementSessionId),
    notGivenReason: str_(r.notGivenReason)
  };
}

function normRosterEntry_(r) {
  return {
    _row: r._row, rosterEntryId: str_(r.rosterEntryId), sessionId: str_(r.sessionId),
    studentId: str_(r.studentId), attendeeType: upper_(r.attendeeType),
    sourceSessionId: str_(r.sourceSessionId), paymentId: str_(r.paymentId),
    createdAt: timestampIso_(r.createdAt)
  };
}

function normAttendance_(r) {
  return {
    _row: r._row, attendanceId: str_(r.attendanceId), sessionId: str_(r.sessionId),
    studentId: str_(r.studentId), attendeeType: upper_(r.attendeeType), status: upper_(r.status),
    membershipId: str_(r.membershipId), decremented: isTrue_(r.decremented),
    markedBy: str_(r.markedBy), markedAt: timestampIso_(r.markedAt)
  };
}

function normItem_(r) {
  return {
    _row: r._row, accountItemId: str_(r.accountItemId), studentId: str_(r.studentId),
    membershipId: str_(r.membershipId), itemType: upper_(r.itemType), description: str_(r.description),
    amountCop: Number(r.amountCop) || 0, dueDate: dateIso_(r.dueDate),
    periodStart: dateIso_(r.periodStart), periodEnd: dateIso_(r.periodEnd), status: upper_(r.status),
    paymentId: str_(r.paymentId), voidReason: str_(r.voidReason), createdAt: timestampIso_(r.createdAt)
  };
}

function normPayment_(r) {
  return {
    _row: r._row, paymentId: str_(r.paymentId), receiptNumber: numOrNull_(r.receiptNumber),
    externalReceiptRef: str_(r.externalReceiptRef), studentId: str_(r.studentId),
    accountItemId: str_(r.accountItemId), concept: upper_(r.concept), amountCop: Number(r.amountCop) || 0,
    method: upper_(r.method), reference: str_(r.reference), receivedBy: str_(r.receivedBy),
    receivedAt: timestampIso_(r.receivedAt)
  };
}

/** `Estudiantes` joined with `Personas`, keyed by studentId. */
function loadStudents_() {
  var personas = {};
  readTable_('Personas').forEach(function (p) { personas[str_(p.personId)] = p; });
  var out = {};
  readTable_('Estudiantes').forEach(function (s) {
    var p = personas[str_(s.personId)] || {};
    var studentId = str_(s.studentId);
    out[studentId] = {
      _row: s._row, studentId: studentId, personId: str_(s.personId),
      firstName: str_(p.firstName), lastName: str_(p.lastName),
      fullName: (str_(p.firstName) + ' ' + str_(p.lastName)).trim() || studentId,
      phone: strOrNull_(p.phone), birthDate: dateIso_(p.birthDate),
      studentStatus: upper_(s.studentStatus)
    };
  });
  return out;
}

// ---------------------------------------------------------------- table cache

/** Per-request lazy table cache: `db.plans()`, …; `db.invalidate('payments', …)` after writes. */
function mvpDb_() {
  var cache = {};
  var db = {};
  var loaders = {
    users: function () { return readTable_('Users').map(normUser_); },
    plans: function () { return readTable_('Plans').map(normPlan_); },
    groups: function () { return readTable_('Groups').map(normGroup_); },
    memberships: function () { return readTable_('Memberships').map(normMembership_); },
    sessions: function () { return readTable_('Sessions').map(normSession_); },
    rosterEntries: function () { return readTable_('RosterEntries').map(normRosterEntry_); },
    attendance: function () { return readTable_('Attendance').map(normAttendance_); },
    latestAttendance: function () { return latestAttendance_(db.attendance()); },
    items: function () { return readTable_('AccountItems').map(normItem_); },
    payments: function () { return readTable_('Payments').map(normPayment_); },
    students: loadStudents_,
    consents: function () { return readTable_('Consentimientos'); }
  };
  Object.keys(loaders).forEach(function (key) {
    db[key] = function () {
      if (!(key in cache)) cache[key] = loaders[key]();
      return cache[key];
    };
  });
  db.invalidate = function () {
    for (var i = 0; i < arguments.length; i++) {
      delete cache[arguments[i]];
      if (arguments[i] === 'attendance') delete cache.latestAttendance;
    }
  };
  return db;
}

function findBy_(rows, key, value) {
  for (var i = 0; i < rows.length; i++) if (rows[i][key] === value) return rows[i];
  return null;
}

function requireFound_(row, message) {
  if (!row) throw new AppError('NOT_FOUND', message);
  return row;
}

function requireStudent_(db, studentId) {
  return requireFound_(db.students()[studentId], 'No existe el estudiante "' + studentId + '"');
}

function requireSession_(db, sessionId) {
  return requireFound_(findBy_(db.sessions(), 'sessionId', sessionId),
    'No existe la sesión "' + sessionId + '"');
}

function userName_(db, userId) {
  var user = findBy_(db.users(), 'userId', userId);
  return user ? user.displayName : '';
}

// ---------------------------------------------------------------- input validation

function requireText_(value, message) {
  var s = str_(value);
  if (!s) throw new AppError('VALIDATION_ERROR', message);
  return s;
}

function requireIsoDate_(value, label) {
  var s = str_(value);
  if (!isValidIsoDate_(s)) throw new AppError('VALIDATION_ERROR', label + ' debe tener formato AAAA-MM-DD');
  return s;
}

/** `{fromDate, toDate}` → `{ from, to }`, at most `maxDays` long. */
function requireDateRange_(data, maxDays) {
  var from = requireIsoDate_(data.fromDate, 'fromDate');
  var to = requireIsoDate_(data.toDate, 'toDate');
  var span = isoDiffDays_(from, to);
  if (span < 0) throw new AppError('VALIDATION_ERROR', 'toDate no puede ser anterior a fromDate');
  if (span >= maxDays) throw new AppError('VALIDATION_ERROR', 'El rango máximo es de ' + maxDays + ' días');
  return { from: from, to: to };
}

/** PaymentInput → normalized `{ amountCop, method, reference, externalReceiptRef }`. */
function requirePayment_(payment) {
  if (!payment || typeof payment !== 'object') throw new AppError('VALIDATION_ERROR', 'Falta el pago');
  var amount = Number(payment.amountCop);
  if (!isFinite(amount) || amount < 0 || amount % 1 !== 0) {
    throw new AppError('VALIDATION_ERROR', 'El monto debe ser un número entero de pesos');
  }
  var method = upper_(payment.method);
  if (PAYMENT_METHODS_.indexOf(method) === -1) {
    throw new AppError('VALIDATION_ERROR', 'Medio de pago inválido: ' + payment.method);
  }
  return {
    amountCop: amount, method: method,
    reference: str_(payment.reference), externalReceiptRef: str_(payment.externalReceiptRef)
  };
}

// ---------------------------------------------------------------- memberships

/** The student's latest ACTIVE membership (by `createdAt`), or null — may be expired. */
function currentMembership_(db, studentId) {
  var list = db.memberships().filter(function (m) {
    return m.studentId === studentId && m.status === 'ACTIVE';
  });
  list.sort(function (a, b) { return String(a.createdAt).localeCompare(String(b.createdAt)); });
  return list.length ? list[list.length - 1] : null;
}

function membershipDto_(db, m, today) {
  if (!m) return null;
  var plan = findBy_(db.plans(), 'planId', m.planId);
  var group = findBy_(db.groups(), 'groupId', m.groupId);
  var latest = db.latestAttendance();
  return toMembershipDto_(m, plan, group, {
    validToday: isMembershipValidOn_(m, today),
    daysLeft: membershipDaysLeft_(m, today),
    classesUsed: classesUsed_(m, latest),
    classesRemaining: classesRemaining_(m, plan, latest)
  });
}

function appendMembership_(fields) {
  var now = nowIso_();
  var row = {
    membershipId: fields.membershipId || newId_('MEM'), studentId: fields.studentId,
    planId: fields.planId, groupId: fields.groupId, status: 'ACTIVE',
    startsOn: fields.startsOn, endsOn: fields.endsOn,
    classesIncluded: fields.classesIncluded === null ? '' : fields.classesIncluded,
    paymentId: fields.paymentId || '', createdBy: fields.createdBy || '',
    createdAt: now, updatedAt: now
  };
  appendRow_('Memberships', row);
  return row;
}

function planFeeDescription_(plan, group, periodStart, periodEnd) {
  return (plan ? plan.name : 'Plan') + (group ? ' — ' + group.name : '') +
    ' (' + periodStart + ' a ' + periodEnd + ')';
}

// ---------------------------------------------------------------- money

function appendAccountItem_(fields) {
  var now = nowIso_();
  var row = {
    accountItemId: fields.accountItemId || newId_('ACI'), studentId: fields.studentId,
    membershipId: fields.membershipId || '', itemType: fields.itemType,
    description: fields.description, amountCop: fields.amountCop, dueDate: fields.dueDate,
    periodStart: fields.periodStart || '', periodEnd: fields.periodEnd || '',
    status: fields.status, paymentId: fields.paymentId || '', voidReason: '',
    createdAt: now, updatedAt: now
  };
  appendRow_('AccountItems', row);
  return normItem_(row);
}

/** Appends a Payment with the next consecutive receipt number. Call inside `withLock_`. */
function recordPayment_(db, fields) {
  var receiptNumber = nextReceiptNumber_(db.payments().map(function (p) { return p.receiptNumber; }));
  var row = {
    paymentId: fields.paymentId || newId_('PAY'), receiptNumber: receiptNumber,
    externalReceiptRef: fields.payment.externalReceiptRef || '', studentId: fields.studentId,
    accountItemId: fields.accountItemId, concept: fields.concept,
    amountCop: fields.payment.amountCop, method: fields.payment.method,
    reference: fields.payment.reference || '', receivedBy: fields.receivedBy,
    receivedAt: nowIso_()
  };
  appendRow_('Payments', row);
  db.invalidate('payments');
  return normPayment_(row);
}

/** Paid item + payment in one go (drop-ins, enrollment). Returns `{ item, payment }`. */
function chargeAndPay_(db, fields) {
  var accountItemId = newId_('ACI');
  var paymentId = newId_('PAY');
  var item = appendAccountItem_({
    accountItemId: accountItemId, studentId: fields.studentId, membershipId: fields.membershipId,
    itemType: fields.itemType, description: fields.description, amountCop: fields.payment.amountCop,
    dueDate: fields.dueDate, periodStart: fields.periodStart, periodEnd: fields.periodEnd,
    status: 'PAID', paymentId: paymentId
  });
  var payment = recordPayment_(db, {
    paymentId: paymentId, studentId: fields.studentId, accountItemId: accountItemId,
    concept: fields.concept, payment: fields.payment, receivedBy: fields.receivedBy
  });
  db.invalidate('items');
  return { item: item, payment: payment };
}

function receiptDto_(db, payment, item) {
  var student = db.students()[payment.studentId];
  return toReceiptDto_(payment, student ? student.fullName : payment.studentId,
    item ? item.description : '');
}

function receiptNumbersByPaymentId_(db) {
  var out = {};
  db.payments().forEach(function (p) { out[p.paymentId] = p.receiptNumber; });
  return out;
}

// ---------------------------------------------------------------- sessions

/**
 * Everyone expected at a session: INSCRITO derived from Memberships (never
 * materialized) plus the SUELTA/REPOSICION rows of RosterEntries.
 */
function sessionAttendees_(db, session) {
  var out = [];
  var seen = {};
  if (session.groupId) {
    sessionInscritos_(db.memberships(), session.groupId, session.date).forEach(function (m) {
      seen[m.studentId] = true;
      out.push({ studentId: m.studentId, attendeeType: 'INSCRITO', rosterEntryId: null,
        sourceSessionId: null, membership: m });
    });
  }
  db.rosterEntries().forEach(function (e) {
    if (e.sessionId !== session.sessionId || seen[e.studentId]) return;
    seen[e.studentId] = true;
    out.push({ studentId: e.studentId, attendeeType: e.attendeeType, rosterEntryId: e.rosterEntryId,
      sourceSessionId: e.sourceSessionId || null, membership: null });
  });
  return out;
}

function sessionSummaryDto_(db, session) {
  var group = session.groupId ? findBy_(db.groups(), 'groupId', session.groupId) : null;
  return toSessionSummaryDto_(session, group ? group.name : null,
    userName_(db, session.teacherUserId), sessionAttendees_(db, session).length);
}

function sessionRosterDto_(db, session) {
  var latest = db.latestAttendance();
  var marks = {};
  latest.forEach(function (a) { if (a.sessionId === session.sessionId) marks[a.studentId] = a.status; });
  var beforeThis = latest.filter(function (a) { return a.sessionId !== session.sessionId; });
  var students = db.students();

  var attendees = sessionAttendees_(db, session).map(function (a) {
    var remaining = null;
    var alert = null;
    if (a.attendeeType === 'INSCRITO') {
      var plan = findBy_(db.plans(), 'planId', a.membership.planId);
      remaining = classesRemaining_(a.membership, plan, latest);
      alert = rosterAlert_(a.membership, plan, session.date,
        classesRemaining_(a.membership, plan, beforeThis));
    }
    var student = students[a.studentId];
    return {
      studentId: a.studentId, fullName: student ? student.fullName : a.studentId,
      attendeeType: a.attendeeType, rosterEntryId: a.rosterEntryId, sourceSessionId: a.sourceSessionId,
      attendance: marks[a.studentId] || null, classesRemaining: remaining, alert: alert
    };
  });
  attendees.sort(function (x, y) {
    var byType = ATTENDEE_ORDER_[x.attendeeType] - ATTENDEE_ORDER_[y.attendeeType];
    return byType !== 0 ? byType : x.fullName.localeCompare(y.fullName, 'es', { sensitivity: 'base' });
  });
  return toSessionRosterDto_(sessionSummaryDto_(db, session), attendees.map(toRosterAttendeeDto_));
}

/** TEACHER may only touch sessions where they are the teacher. */
function assertCanSeeSession_(ctx, session) {
  if (ctx.session.role === 'TEACHER' && session.teacherUserId !== ctx.session.sub) {
    throw new AppError('FORBIDDEN', 'Esta sesión no es tuya');
  }
}

function appendRosterEntry_(fields) {
  var row = {
    rosterEntryId: newId_('ROS'), sessionId: fields.sessionId, studentId: fields.studentId,
    attendeeType: fields.attendeeType, sourceSessionId: fields.sourceSessionId || '',
    paymentId: fields.paymentId || '', addedBy: fields.addedBy, createdAt: nowIso_()
  };
  appendRow_('RosterEntries', row);
  return row;
}
