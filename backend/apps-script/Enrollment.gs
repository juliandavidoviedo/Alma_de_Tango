/**
 * Enrollment.gs — staff-led enrollment (docs/09 §1.1, §4).
 *
 * Gestión searches by cédula, completes the public pre-registration
 * (`studentStatus = PENDING_REVIEW`) with plan + group, captures the privacy
 * notice as a staff consent (`captureChannel = STAFF_ENROLLMENT`) and takes
 * the first payment. Without a pre-registration, Gestión fills
 * /registro-estudiante first; this file never creates Personas.
 */

var STAFF_CAPTURE_CHANNEL_ = 'STAFF_ENROLLMENT';

function hasPrivacyConsent_(db, personId) {
  return db.consents().some(function (c) {
    return str_(c.personId) === personId && upper_(c.consentType) === 'PERSONAL_DATA' &&
      isTrue_(c.accepted);
  });
}

/** Latest guardian recorded for this person in Consentimientos, or ''. */
function guardianOf_(db, personId) {
  var guardian = '';
  db.consents().forEach(function (c) {
    if (str_(c.personId) === personId && str_(c.guardianPersonId)) guardian = str_(c.guardianPersonId);
  });
  return guardian;
}

function studentByPersonId_(db, personId) {
  var students = db.students();
  var ids = Object.keys(students);
  for (var i = 0; i < ids.length; i++) {
    if (students[ids[i]].personId === personId) return students[ids[i]];
  }
  return null;
}

/**
 * Creates the STUDENT login for this person if none exists. Returns the
 * initial PIN (shown once, never stored in clear) or null.
 */
function ensureStudentUser_(db, student, actedBy) {
  var exists = db.users().some(function (u) {
    return u.role === 'STUDENT' && u.personId === student.personId;
  });
  var phone = normalizePhone_(student.phone);
  if (exists || !phone) return null;
  var pin = generatePin_(4);
  var salt = newSalt_();
  var now = nowIso_();
  var userId = newId_('USR');
  appendRow_('Users', {
    userId: userId, personId: student.personId, role: 'STUDENT', displayName: student.fullName,
    phone: phone, pinHash: hashPin_(pin, salt), pinSalt: salt, active: true,
    createdAt: now, updatedAt: now
  });
  db.invalidate('users');
  audit_('USER', userId, 'CREATE_USER', actedBy, { role: 'STUDENT', studentId: student.studentId }, MVP_SOURCE_);
  return pin;
}

// ---------------------------------------------------------------- routes

/** enrollment.search — `{ documentNumber }` → EnrollmentCandidate. */
function enrollmentSearch(data) {
  var documentNumber = normalizeDocumentNumber_(data.documentNumber);
  if (!documentNumber) throw new AppError('VALIDATION_ERROR', 'Falta el número de documento');
  var persona = findPersonaByDocument_(documentNumber);
  if (!persona) return toEnrollmentCandidateDto_(null, null, false, false, null);

  var db = mvpDb_();
  var personId = str_(persona.personId);
  var student = studentByPersonId_(db, personId);
  var membership = student ? currentMembership_(db, student.studentId) : null;
  return toEnrollmentCandidateDto_(
    persona, student, isMinorFromBirthDate_(dateIso_(persona.birthDate)),
    hasPrivacyConsent_(db, personId), membershipDto_(db, membership, todayIso_()));
}

/** enrollment.complete — CompleteEnrollmentInput → CompleteEnrollmentResult. */
function enrollmentComplete(data, ctx) {
  var studentId = requireText_(data.studentId, 'Falta el estudiante');
  var planId = requireText_(data.planId, 'Falta el plan');
  var groupId = requireText_(data.groupId, 'Falta el grupo');
  if (data.privacyNoticeAccepted !== true) {
    throw new AppError('CONSENT_REQUIRED', 'Falta la aceptación del aviso de privacidad');
  }
  var policyVersion = requireText_(data.policyVersion, 'Falta la versión del aviso de privacidad');
  var payment = requirePayment_(data.payment);
  var override = numOrNull_(data.priceOverrideCop);
  var overrideReason = str_(data.overrideReason);
  if (override !== null && (override < 0 || override % 1 !== 0)) {
    throw new AppError('VALIDATION_ERROR', 'El precio ajustado debe ser un entero de pesos');
  }
  if (override !== null && !overrideReason) {
    throw new AppError('VALIDATION_ERROR', 'Un precio ajustado necesita un motivo');
  }

  return withLock_(function () {
    var db = mvpDb_();
    var today = todayIso_();
    var now = nowIso_();
    var actor = ctx.session.sub;

    var student = requireStudent_(db, studentId);
    if (student.studentStatus !== 'PENDING_REVIEW' && student.studentStatus !== 'INACTIVE') {
      throw new AppError('ALREADY_ENROLLED', 'El estudiante ya está activo');
    }
    var previous = currentMembership_(db, studentId);
    if (previous && isMembershipValidOn_(previous, today)) {
      throw new AppError('ALREADY_ENROLLED', 'El estudiante ya tiene un plan vigente');
    }

    var plan = requireFound_(findBy_(db.plans(), 'planId', planId), 'No existe el plan "' + planId + '"');
    if (!plan.active) throw new AppError('VALIDATION_ERROR', 'El plan no está activo');
    var group = requireFound_(findBy_(db.groups(), 'groupId', groupId), 'No existe el grupo "' + groupId + '"');
    if (!group.active) throw new AppError('VALIDATION_ERROR', 'El grupo no está activo');

    var enrolled = groupRoster_(db.memberships(), groupId).filter(function (m) {
      return m.studentId !== studentId;
    }).length;
    if (enrolled >= group.capacity) throw new AppError('GROUP_FULL', 'El grupo no tiene cupo');

    var expected = override !== null ? override : plan.priceCop;
    if (payment.amountCop !== expected) {
      throw new AppError('AMOUNT_MISMATCH', 'El monto debe ser ' + expected + ' COP');
    }

    // --- writes, in the order of docs/09 §4 -------------------------------
    var endsOn = membershipEndsOn_(today, plan.validityDays);
    var membershipId = newId_('MEM');

    var consentId = newId_('CON');
    appendRow_('Consentimientos', {
      consentId: consentId, personId: student.personId, consentType: 'PERSONAL_DATA',
      accepted: true, acceptedAt: now, policyVersion: policyVersion,
      captureChannel: STAFF_CAPTURE_CHANNEL_, guardianPersonId: guardianOf_(db, student.personId),
      createdAt: now
    });

    var paid = chargeAndPay_(db, {
      studentId: studentId, membershipId: membershipId, itemType: 'PLAN_FEE',
      description: planFeeDescription_(plan, group, today, endsOn) +
        (override !== null ? ' — ajuste: ' + overrideReason : ''),
      dueDate: today, periodStart: today, periodEnd: endsOn,
      concept: 'ENROLLMENT', payment: payment, receivedBy: actor
    });

    if (previous) {
      updateRow_('Memberships', previous._row, { status: 'SUPERSEDED', updatedAt: now });
    }
    appendMembership_({
      membershipId: membershipId, studentId: studentId, planId: plan.planId, groupId: group.groupId,
      startsOn: today, endsOn: endsOn,
      classesIncluded: plan.planType === 'PACKAGE' ? plan.classesIncluded : null,
      paymentId: paid.payment.paymentId, createdBy: actor
    });
    db.invalidate('memberships');

    var studentChanges = { studentStatus: 'ACTIVE', updatedAt: now };
    if (student.studentStatus === 'PENDING_REVIEW') studentChanges.joinedAt = today;
    updateRow_('Estudiantes', student._row, studentChanges);
    db.invalidate('students');

    var nextStart = isoAddDays_(endsOn, 1);
    var nextEnd = membershipEndsOn_(nextStart, plan.validityDays);
    var nextDue = appendAccountItem_({
      studentId: studentId, membershipId: membershipId, itemType: 'PLAN_FEE',
      description: planFeeDescription_(plan, group, nextStart, nextEnd),
      amountCop: plan.priceCop, dueDate: nextStart, periodStart: nextStart, periodEnd: nextEnd,
      status: 'OPEN'
    });

    var initialPin = ensureStudentUser_(db, db.students()[studentId], actor);

    audit_('STUDENT', studentId, 'ENROLLMENT_COMPLETED', actor, {
      membershipId: membershipId, planId: plan.planId, groupId: group.groupId,
      paymentId: paid.payment.paymentId, receiptNumber: paid.payment.receiptNumber,
      priceOverrideCop: override, overrideReason: overrideReason || null, consentId: consentId
    }, MVP_SOURCE_);

    var membership = findBy_(db.memberships(), 'membershipId', membershipId);
    return toCompleteEnrollmentResultDto_(
      studentId,
      membershipDto_(db, membership, today),
      receiptDto_(db, paid.payment, paid.item),
      toAccountItemDto_(nextDue, today, null),
      initialPin);
  });
}
