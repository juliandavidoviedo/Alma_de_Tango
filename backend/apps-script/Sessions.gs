/**
 * Sessions.gs — catalog, sessions, rosters and attendance (docs/09 §1.4–1.6, §4).
 *
 * Holds `plans.list`, `groups.list`, `sessions.*` and `attendance.mark`.
 * INSCRITO attendees are derived from Memberships, never materialized;
 * `RosterEntries` stores only SUELTA / REPOSICION. Classes used are derived
 * from `Attendance` (latest row per session+student), so correcting a mark
 * corrects the balance.
 */

var TIME_PATTERN_ = /^([01]\d|2[0-3]):[0-5]\d$/;

// ---------------------------------------------------------------- catalog

/** plans.list — every plan, active first, then by name. */
function plansList() {
  var plans = mvpDb_().plans().slice();
  plans.sort(function (a, b) {
    return (Number(b.active) - Number(a.active)) || a.name.localeCompare(b.name, 'es');
  });
  return plans.map(toPlanDto_);
}

/** groups.list — every group with its teacher and current enrolled count. */
function groupsList() {
  var db = mvpDb_();
  var groups = db.groups().slice();
  groups.sort(function (a, b) {
    return ((WEEKDAY_ORDER_[a.weekday] || 0) - (WEEKDAY_ORDER_[b.weekday] || 0)) ||
      a.startTime.localeCompare(b.startTime) || a.name.localeCompare(b.name, 'es');
  });
  var memberships = db.memberships();
  return groups.map(function (g) {
    return toGroupDto_(g, userName_(db, g.teacherUserId), groupRoster_(memberships, g.groupId).length);
  });
}

// ---------------------------------------------------------------- sessions

function appendSession_(fields, actor) {
  var now = nowIso_();
  var row = {
    sessionId: newId_('SES'), groupId: fields.groupId || '', date: fields.date,
    startTime: fields.startTime, endTime: fields.endTime, room: fields.room,
    teacherUserId: fields.teacherUserId, capacity: fields.capacity, status: 'SCHEDULED',
    replacementSessionId: '', notGivenReason: '', createdBy: actor, createdAt: now, updatedAt: now
  };
  appendRow_('Sessions', row);
  return row;
}

/** sessions.generate — one session per active group per matching weekday; idempotent. */
function sessionsGenerate(data, ctx) {
  var range = requireDateRange_(data, 62);
  return withLock_(function () {
    var db = mvpDb_();
    var plan = sessionsToGenerate_(db.groups(), db.sessions(), range.from, range.to);
    plan.toCreate.forEach(function (x) {
      appendSession_({
        groupId: x.group.groupId, date: x.date, startTime: x.group.startTime, endTime: x.group.endTime,
        room: x.group.room, teacherUserId: x.group.teacherUserId, capacity: x.group.capacity
      }, ctx.session.sub);
    });
    audit_('SESSION', '', 'GENERATE_SESSIONS', ctx.session.sub,
      { fromDate: range.from, toDate: range.to, created: plan.toCreate.length, skipped: plan.skipped },
      MVP_SOURCE_);
    return { created: plan.toCreate.length, skipped: plan.skipped };
  });
}

/** sessions.create — a one-off session (e.g. a replacement class), with or without a group. */
function sessionsCreate(data, ctx) {
  var date = requireIsoDate_(data.date, 'date');
  var startTime = str_(data.startTime);
  var endTime = str_(data.endTime);
  if (!TIME_PATTERN_.test(startTime) || !TIME_PATTERN_.test(endTime) || endTime <= startTime) {
    throw new AppError('VALIDATION_ERROR', 'Horas inválidas: usa HH:mm y fin posterior al inicio');
  }
  var room = requireText_(data.room, 'Falta el salón');
  var teacherUserId = requireText_(data.teacherUserId, 'Falta el profesor');
  var capacity = Number(data.capacity);
  if (!(capacity > 0) || capacity % 1 !== 0) throw new AppError('VALIDATION_ERROR', 'El cupo debe ser un entero mayor que 0');
  var groupId = str_(data.groupId);

  return withLock_(function () {
    var db = mvpDb_();
    var teacher = findBy_(db.users(), 'userId', teacherUserId);
    if (!teacher || !teacher.active || (teacher.role !== 'TEACHER' && teacher.role !== 'STAFF')) {
      throw new AppError('VALIDATION_ERROR', 'El profesor no existe o no está activo');
    }
    if (groupId) requireFound_(findBy_(db.groups(), 'groupId', groupId), 'No existe el grupo "' + groupId + '"');
    var row = appendSession_({
      groupId: groupId, date: date, startTime: startTime, endTime: endTime, room: room,
      teacherUserId: teacherUserId, capacity: capacity
    }, ctx.session.sub);
    audit_('SESSION', row.sessionId, 'CREATE_SESSION', ctx.session.sub, { date: date, groupId: groupId || null }, MVP_SOURCE_);
    db.invalidate('sessions');
    return sessionSummaryDto_(db, requireSession_(db, row.sessionId));
  });
}

/** sessions.list — sessions in `[fromDate, toDate]`; a TEACHER sees only their own. */
function sessionsList(data, ctx) {
  var range = requireDateRange_(data, 92);
  var db = mvpDb_();
  var sessions = db.sessions().filter(function (s) {
    if (s.date < range.from || s.date > range.to) return false;
    return ctx.session.role !== 'TEACHER' || s.teacherUserId === ctx.session.sub;
  });
  sessions.sort(function (a, b) {
    return a.date.localeCompare(b.date) || a.startTime.localeCompare(b.startTime);
  });
  return sessions.map(function (s) { return sessionSummaryDto_(db, s); });
}

/** sessions.roster — `{ sessionId }` → SessionRoster. */
function sessionsRoster(data, ctx) {
  var sessionId = requireText_(data.sessionId, 'Falta la sesión');
  var db = mvpDb_();
  var session = requireSession_(db, sessionId);
  assertCanSeeSession_(ctx, session);
  return sessionRosterDto_(db, session);
}

/** sessions.addDropIn — paid single class (SUELTA); never consumes a package. */
function sessionsAddDropIn(data, ctx) {
  var sessionId = requireText_(data.sessionId, 'Falta la sesión');
  var studentId = requireText_(data.studentId, 'Falta el estudiante');
  var payment = requirePayment_(data.payment);

  return withLock_(function () {
    var db = mvpDb_();
    var session = requireSession_(db, sessionId);
    var student = requireStudent_(db, studentId);
    var attendees = sessionAttendees_(db, session);
    var verdict = dropInEligibility_({
      sessionStatus: session.status,
      alreadyInRoster: attendees.some(function (a) { return a.studentId === studentId; }),
      attendeeCount: attendees.length, capacity: session.capacity
    });
    if (!verdict.ok) throw new AppError(verdict.reason, eligibilityMessage_(verdict.reason));
    if (payment.amountCop !== MVP_RULES.DROP_IN_PRICE_COP) {
      throw new AppError('AMOUNT_MISMATCH', 'La clase suelta cuesta ' + MVP_RULES.DROP_IN_PRICE_COP + ' COP');
    }

    var group = session.groupId ? findBy_(db.groups(), 'groupId', session.groupId) : null;
    var paid = chargeAndPay_(db, {
      studentId: studentId, membershipId: '', itemType: 'DROP_IN',
      description: 'Clase suelta' + (group ? ' — ' + group.name : '') + ' (' + session.date + ' ' + session.startTime + ')',
      dueDate: session.date, periodStart: '', periodEnd: '',
      concept: 'DROP_IN', payment: payment, receivedBy: ctx.session.sub
    });
    var entry = appendRosterEntry_({
      sessionId: sessionId, studentId: studentId, attendeeType: 'SUELTA',
      paymentId: paid.payment.paymentId, addedBy: ctx.session.sub
    });
    db.invalidate('rosterEntries');
    audit_('SESSION', sessionId, 'ADD_DROP_IN', ctx.session.sub,
      { studentId: student.studentId, rosterEntryId: entry.rosterEntryId, paymentId: paid.payment.paymentId },
      MVP_SOURCE_);
    return { roster: sessionRosterDto_(db, session), receipt: receiptDto_(db, paid.payment, paid.item) };
  });
}

/** sessions.addMakeUp — REPOSICION for a student with a plan valid on the session date. */
function sessionsAddMakeUp(data, ctx) {
  var sessionId = requireText_(data.sessionId, 'Falta la sesión');
  var studentId = requireText_(data.studentId, 'Falta el estudiante');
  var sourceSessionId = str_(data.sourceSessionId);

  return withLock_(function () {
    var db = mvpDb_();
    var session = requireSession_(db, sessionId);
    requireStudent_(db, studentId);
    if (sourceSessionId) requireSession_(db, sourceSessionId);

    var attendees = sessionAttendees_(db, session);
    var membership = currentMembership_(db, studentId);
    var studentGroup = membership ? findBy_(db.groups(), 'groupId', membership.groupId) : null;
    var sessionGroup = session.groupId ? findBy_(db.groups(), 'groupId', session.groupId) : null;
    var month = session.date.substring(0, 7);
    var notGiven = {};
    var sessionDates = {};
    db.sessions().forEach(function (s) {
      sessionDates[s.sessionId] = s.date;
      if (s.status === 'NOT_GIVEN') notGiven[s.sessionId] = true;
    });
    // Make-ups the academy owed (copied from a NOT_GIVEN class) do not count.
    var makeUpsThisMonth = db.rosterEntries().filter(function (e) {
      return e.studentId === studentId && e.attendeeType === 'REPOSICION' &&
        String(sessionDates[e.sessionId] || '').substring(0, 7) === month &&
        !(e.sourceSessionId && notGiven[e.sourceSessionId]);
    }).length;

    var verdict = makeUpEligibility_({
      sessionStatus: session.status,
      alreadyInRoster: attendees.some(function (a) { return a.studentId === studentId; }),
      membership: membership, sessionDate: session.date,
      attendeeCount: attendees.length, capacity: session.capacity,
      makeUpsThisMonth: makeUpsThisMonth,
      studentLevel: studentGroup ? studentGroup.level : '',
      sessionLevel: sessionGroup ? sessionGroup.level : ''
    });
    if (!verdict.ok) throw new AppError(verdict.reason, eligibilityMessage_(verdict.reason));

    var entry = appendRosterEntry_({
      sessionId: sessionId, studentId: studentId, attendeeType: 'REPOSICION',
      sourceSessionId: sourceSessionId, addedBy: ctx.session.sub
    });
    db.invalidate('rosterEntries');
    audit_('SESSION', sessionId, 'ADD_MAKE_UP', ctx.session.sub,
      { studentId: studentId, rosterEntryId: entry.rosterEntryId, sourceSessionId: sourceSessionId || null },
      MVP_SOURCE_);
    return { roster: sessionRosterDto_(db, session) };
  });
}

/**
 * sessions.markNotGiven — nobody is charged; everyone expected (INSCRITO,
 * SUELTA, REPOSICION) is copied to the replacement as REPOSICION, without
 * validating plans (the academy's fault) and without duplicates. Over
 * capacity proceeds and reports `overCapacity: true`.
 */
function sessionsMarkNotGiven(data, ctx) {
  var sessionId = requireText_(data.sessionId, 'Falta la sesión');
  var reason = requireText_(data.reason, 'Falta el motivo');
  var replacementSessionId = str_(data.replacementSessionId);

  return withLock_(function () {
    var db = mvpDb_();
    var now = nowIso_();
    var session = requireSession_(db, sessionId);
    if (session.status !== 'SCHEDULED') {
      throw new AppError('SESSION_NOT_SCHEDULED', eligibilityMessage_('SESSION_NOT_SCHEDULED'));
    }
    if (db.attendance().some(function (a) { return a.sessionId === sessionId; })) {
      throw new AppError('ATTENDANCE_ALREADY_MARKED', 'Esta sesión ya tiene asistencia marcada');
    }
    var replacement = replacementSessionId ? findBy_(db.sessions(), 'sessionId', replacementSessionId) : null;
    if (!replacement || replacement.sessionId === sessionId || replacement.status !== 'SCHEDULED') {
      throw new AppError('INVALID_REPLACEMENT', 'La sesión de reemplazo no existe o no está programada');
    }

    var already = {};
    sessionAttendees_(db, replacement).forEach(function (a) { already[a.studentId] = true; });
    var copied = 0;
    sessionAttendees_(db, session).forEach(function (a) {
      if (already[a.studentId]) return;
      already[a.studentId] = true;
      appendRosterEntry_({
        sessionId: replacement.sessionId, studentId: a.studentId, attendeeType: 'REPOSICION',
        sourceSessionId: sessionId, addedBy: ctx.session.sub
      });
      copied++;
    });
    updateRow_('Sessions', session._row, {
      status: 'NOT_GIVEN', replacementSessionId: replacement.sessionId, notGivenReason: reason, updatedAt: now
    });
    db.invalidate('rosterEntries', 'sessions');

    var updated = requireSession_(db, sessionId);
    var replacementRoster = sessionRosterDto_(db, requireSession_(db, replacement.sessionId));
    var overCapacity = replacementRoster.attendees.length > replacementRoster.session.capacity;
    audit_('SESSION', sessionId, 'MARK_NOT_GIVEN', ctx.session.sub,
      { reason: reason, replacementSessionId: replacement.sessionId, copiedCount: copied, overCapacity: overCapacity },
      MVP_SOURCE_);
    return toMarkNotGivenResultDto_(sessionSummaryDto_(db, updated), replacementRoster, copied, overCapacity);
  });
}

// ---------------------------------------------------------------- attendance

/**
 * attendance.mark — idempotent: appends a row only when a student's status
 * changes. Only PRESENT + INSCRITO + PACKAGE (valid, with balance) consumes
 * a class. Never blocks on balance or expiry (decision #6): it records
 * `decremented = FALSE` and the roster shows the alert. The first mark moves
 * the session to GIVEN.
 */
function attendanceMark(data, ctx) {
  var sessionId = requireText_(data.sessionId, 'Falta la sesión');
  var marks = data.marks;
  if (!Array.isArray(marks) || !marks.length) throw new AppError('VALIDATION_ERROR', 'No hay marcas');
  marks = marks.map(function (mk) {
    var status = upper_(mk && mk.status);
    if (status !== 'PRESENT' && status !== 'ABSENT') {
      throw new AppError('VALIDATION_ERROR', 'Estado de asistencia inválido: ' + (mk && mk.status));
    }
    return { studentId: requireText_(mk.studentId, 'Falta el estudiante en una marca'), status: status };
  });

  return withLock_(function () {
    var db = mvpDb_();
    var today = todayIso_();
    var session = requireSession_(db, sessionId);
    assertCanSeeSession_(ctx, session);
    if (session.status === 'NOT_GIVEN') throw new AppError('SESSION_NOT_GIVEN', 'Esta clase se marcó como no dictada');
    if (session.date > today) throw new AppError('SESSION_IN_FUTURE', 'No se puede marcar una clase futura');

    var attendees = {};
    sessionAttendees_(db, session).forEach(function (a) { attendees[a.studentId] = a; });
    marks.forEach(function (mk) {
      if (!attendees[mk.studentId]) {
        throw new AppError('NOT_IN_ROSTER', 'El estudiante "' + mk.studentId + '" no está en la lista de esta clase');
      }
    });

    var latest = db.latestAttendance();
    var current = {};
    latest.forEach(function (a) { if (a.sessionId === sessionId) current[a.studentId] = a.status; });
    var otherSessions = latest.filter(function (a) { return a.sessionId !== sessionId; });

    var written = 0;
    marks.forEach(function (mk) {
      if (current[mk.studentId] === mk.status) return;
      var a = attendees[mk.studentId];
      var membershipId = '';
      var decremented = false;
      if (a.attendeeType === 'INSCRITO') {
        var plan = findBy_(db.plans(), 'planId', a.membership.planId);
        var remaining = classesRemaining_(a.membership, plan, otherSessions);
        decremented = shouldDecrement_('INSCRITO', plan, a.membership, session.date, remaining, mk.status);
        membershipId = a.membership.membershipId;
      }
      appendRow_('Attendance', {
        attendanceId: newId_('ATT'), sessionId: sessionId, studentId: mk.studentId,
        attendeeType: a.attendeeType, status: mk.status, membershipId: membershipId,
        decremented: decremented, markedBy: ctx.session.sub, markedAt: nowIso_()
      });
      current[mk.studentId] = mk.status;
      written++;
    });

    if (written && session.status === 'SCHEDULED') {
      updateRow_('Sessions', session._row, { status: 'GIVEN', updatedAt: nowIso_() });
    }
    if (written) {
      db.invalidate('attendance', 'sessions');
      audit_('SESSION', sessionId, 'MARK_ATTENDANCE', ctx.session.sub, { rowsWritten: written }, MVP_SOURCE_);
    }
    return sessionRosterDto_(db, requireSession_(db, sessionId));
  });
}

// ---------------------------------------------------------------- messages

function eligibilityMessage_(reason) {
  var messages = {
    SESSION_NOT_SCHEDULED: 'La sesión no está programada (ya se dictó o no se dictó)',
    ALREADY_IN_ROSTER: 'El estudiante ya está en la lista de esta clase',
    SESSION_FULL: 'La clase no tiene cupo',
    PLAN_NOT_VALID: 'El estudiante no tiene un plan vigente en la fecha de la clase',
    MAKEUP_LIMIT_REACHED: 'El estudiante alcanzó el máximo de reposiciones del mes',
    LEVEL_MISMATCH: 'La reposición debe ser en una clase de su mismo nivel'
  };
  return messages[reason] || reason;
}
