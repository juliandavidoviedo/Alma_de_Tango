/**
 * Mappers.gs — the boundary between Spanish storage and the English API.
 *
 * Every function here is PURE: it takes plain objects and returns plain
 * objects, touching no Apps Script service. That is what makes the contract
 * testable outside Google (see backend/tests/contract.test.js).
 *
 * Rule: sheet rows are never returned to the client as-is. A row that reaches
 * the wire without passing through a mapper is a contract leak.
 */

// -------------------------------------------------------------- students

/** `Alumnos` row → student identity exposed to the student themselves. */
function toStudentDto_(row) {
  return {
    studentId: row.alumnoId,
    firstName: row.nombre,
    lastName: row.apellido,
    level: row.nivel,
    danceRole: row.rol
  };
}

/** `Alumnos` row → fuller record for front-desk and admin screens. */
function toStudentRecordDto_(row) {
  return {
    studentId: row.alumnoId,
    firstName: row.nombre,
    lastName: row.apellido,
    phone: String(row.telefono),
    email: row.email,
    level: row.nivel,
    danceRole: row.rol,
    status: row.estado,
    registeredOn: dateIso_(row.fechaRegistro),
    notes: row.notas
  };
}

// -------------------------------------------------------------- packages

/**
 * `Paquetes` row → package as the student sees it.
 * `typeName` and `today` are injected so this stays pure.
 */
function toPackageDto_(row, typeName, today) {
  var total = Number(row.clasesTotales || 0);
  var used = Number(row.clasesUsadas || 0);
  var expiresOn = dateIso_(row.fechaVencimiento);
  return {
    packageId: row.paqueteId,
    name: typeName,
    balance: Math.max(0, total - used),
    total: total,
    expiresOn: expiresOn,
    daysUntilExpiry: expiresOn ? daysBetween_(today, expiresOn) : null,
    expired: !!(expiresOn && expiresOn < today),
    frozen: String(row.estado).toUpperCase() === 'CONGELADO'
  };
}

/** `Paquetes` row → package as the front desk sees it, with money and usage. */
function toPackageRecordDto_(row, typeName) {
  var total = Number(row.clasesTotales || 0);
  var used = Number(row.clasesUsadas || 0);
  return {
    packageId: row.paqueteId,
    name: typeName,
    total: total,
    used: used,
    balance: total - used,
    purchasedOn: dateIso_(row.fechaCompra),
    expiresOn: dateIso_(row.fechaVencimiento),
    amountPaid: Number(row.valorPagado || 0),
    status: row.estado
  };
}

// -------------------------------------------------------------- classes

/** `Clases` row → schedule entry. `teacherName` is injected. */
function toClassDto_(row, teacherName) {
  return {
    classId: row.claseId,
    name: row.nombre,
    date: dateIso_(row.fecha),
    startTime: String(row.horaInicio),
    endTime: String(row.horaFin),
    level: row.nivel,
    teacher: teacherName || '',
    capacity: Number(row.cupoMax || 0),
    attendeeCount: Number(row.asistentes || 0)
  };
}

// -------------------------------------------------------------- attendance

/** `Asistencias` row → history entry for the student portal. */
function toAttendanceDto_(row, className, teacherName, startTime) {
  return {
    attendanceId: row.asistenciaId,
    date: String(row.timestamp),
    className: className,
    teacher: teacherName || '',
    time: startTime || '',
    points: Number(row.puntosOtorgados || 0),
    consumptionType: row.tipoConsumo,
    status: row.estado
  };
}

/** `Asistencias` row → compact entry for the front-desk student file. */
function toAttendanceRecordDto_(row, className) {
  return {
    attendanceId: row.asistenciaId,
    date: String(row.timestamp),
    className: className,
    method: row.metodo,
    consumptionType: row.tipoConsumo,
    status: row.estado
  };
}

// -------------------------------------------------------------- loyalty

/** Internal tier object → API shape. */
function toTierDto_(tier) {
  return {
    tier: tier.tier,
    label: tier.label,
    discount: tier.discount,
    earnedLast12Months: tier.earnedLast12Months,
    nextTier: tier.nextTier,
    pointsToNextTier: tier.pointsToNext,
    progress: tier.progress
  };
}

/** `Puntos` row → ledger movement. */
function toPointsMovementDto_(row) {
  return {
    movementId: row.movimientoId,
    date: String(row.timestamp),
    points: Number(row.puntos || 0),
    reason: row.motivo,
    description: row.descripcion
  };
}

/**
 * `Premios` row → catalog entry. Affordability and tier locking are computed
 * here from injected values, so the rules are visible in one place.
 */
function toRewardDto_(row, currentTier, balance, tierOrder) {
  var minimumTier = String(row.nivelMinimo || 'BRONCE').toUpperCase();
  var cost = Number(row.costoPuntos || 0);
  return {
    rewardId: row.premioId,
    name: row.nombre,
    description: row.descripcion,
    pointsCost: cost,
    stock: Number(row.stock || 0),
    minimumTier: minimumTier,
    tierLocked: tierOrder.indexOf(currentTier) < tierOrder.indexOf(minimumTier),
    affordable: balance >= cost,
    missingPoints: Math.max(0, cost - balance)
  };
}

// -------------------------------------------------------------- accounting

/** `Pagos` row → accounting export line. `studentName` is injected. */
function toPaymentDto_(row, studentName) {
  return {
    paymentId: row.pagoId,
    date: dateIso_(row.fecha),
    student: studentName,
    concept: row.concepto,
    packageId: row.paqueteId || '',
    amount: Number(row.monto || 0),
    paymentMethod: row.medio,
    reference: row.referencia || '',
    status: row.estado
  };
}

// -------------------------------------------------------------- rooms (pilot)

/** `Salones` row → room DTO. See docs/02-modelo-datos-sheets.md §11.1. */
function toRoomDto_(row) {
  return {
    roomId: row.salonId,
    name: row.nombre,
    floor: Number(row.piso || 0),
    capacity: Number(row.capacidad || 0),
    active: row.activo === true
  };
}

// ---------------------------------------------------- class attendance (pilot)

/**
 * `AsistenciaClase` row → roster entry for the class-attendance pilot.
 * `studentName` is injected. See docs/02-modelo-datos-sheets.md §11.4.
 */
function toClassAttendanceEntryDto_(row, studentName) {
  return {
    attendanceId: row.asistenciaClaseId,
    studentId: row.alumnoId,
    studentName: studentName,
    status: row.estado,
    markedAt: row.marcadoEn ? String(row.marcadoEn) : null,
    method: row.metodo || null,
    observation: row.observacion || ''
  };
}

// -------------------------------------------------------------- notices

/**
 * Notice types and severities are invented by the API — they are not stored
 * anywhere — so unlike the enum values above, they are English.
 */
function toNoticeDto_(type, severity, message) {
  return { type: type, severity: severity, message: message };
}

// -------------------------------------------------------------- registration (beta)

/**
 * `Personas`+`Estudiantes` rows → one line of Gestión's "Registros
 * recientes". `isMinor` is injected (derived from birthDate elsewhere) so
 * this mapper stays pure, matching `toPackageDto_`'s `today` convention.
 */
function toRecentRegistrationDto_(personaRow, studentRow, isMinor) {
  return {
    personId: personaRow.personId,
    studentId: studentRow.studentId,
    fullName: (String(personaRow.firstName || '') + ' ' + String(personaRow.lastName || '')).trim(),
    phone: String(personaRow.phone || ''),
    currentProgram: studentRow.program,
    isMinor: isMinor,
    registeredAt: String(personaRow.createdAt),
    studentStatus: studentRow.studentStatus
  };
}

/**
 * `Personas`+`Estudiantes`+`ContactosEmergencia`+`Consentimientos` rows →
 * the frontend's `RegistrationDetail` (`{ person, studentProfile,
 * consents }`). `isMinor` and `guardianPersonaRow` (the guardian's own
 * Personas row, or null) are injected — see `registrationDetail()` in
 * Registration.gs.
 *
 * KNOWN GAP: `guardianRelationship` (MADRE/PADRE/ACUDIENTE) is collected by
 * the registration form but has no column in either Personas or
 * Consentimientos — always returned as `null` until that's added. See
 * PROJECT_CONTEXT.md.
 */
function toRegistrationDetailDto_(personaRow, studentRow, contactRow, consentRows, guardianPersonaRow, isMinor) {
  return {
    person: {
      personId: personaRow.personId,
      firstName: personaRow.firstName,
      lastName: personaRow.lastName,
      documentType: personaRow.documentType,
      documentNumber: personaRow.documentNumber,
      birthDate: dateIso_(personaRow.birthDate),
      isMinor: isMinor,
      phone: String(personaRow.phone || ''),
      email: personaRow.email || '',
      emergencyContactName: contactRow ? contactRow.fullName : '',
      emergencyContactRelationship: contactRow ? contactRow.relationship : '',
      emergencyContactPhone: contactRow ? String(contactRow.phone || '') : '',
      eps: '', // not collected for this private beta — no column
      guardianFullName: guardianPersonaRow ? guardianPersonaRow.firstName : null,
      guardianDocumentType: guardianPersonaRow ? guardianPersonaRow.documentType : null,
      guardianDocumentNumber: guardianPersonaRow ? guardianPersonaRow.documentNumber : null,
      guardianPhone: guardianPersonaRow ? String(guardianPersonaRow.phone || '') : null,
      guardianEmail: guardianPersonaRow ? guardianPersonaRow.email : null,
      guardianRelationship: null, // KNOWN GAP — see doc comment above
      status: personaRow.status,
      source: personaRow.source,
      createdAt: String(personaRow.createdAt),
      updatedAt: String(personaRow.updatedAt)
    },
    studentProfile: {
      studentId: studentRow.studentId,
      personId: studentRow.personId,
      currentProgram: studentRow.program,
      interests: '', // not collected for this private beta — no column
      studentStatus: studentRow.studentStatus,
      joinedAt: dateIso_(studentRow.joinedAt)
    },
    consents: consentRows.map(function (c) {
      return {
        consentId: c.consentId,
        personId: c.personId,
        consentType: c.consentType,
        accepted: c.accepted === true || String(c.accepted).toUpperCase() === 'TRUE',
        acceptedAt: c.acceptedAt ? String(c.acceptedAt) : null,
        policyVersion: c.policyVersion,
        captureChannel: c.captureChannel,
        guardianAcceptedBy: c.guardianPersonId || null
      };
    })
  };
}

// -------------------------------------------------------------- MVP (docs/09 §6)
//
// Inputs are the normalized objects from MvpCommon.gs (ISO date text, numbers,
// booleans already coerced) plus derived values injected by the caller, so
// every mapper stays pure. Output keys match docs/09 §6 exactly
// (backend/tests/contract.test.js enforces it).

function emptyToNull_(value) {
  return value === '' || value === undefined ? null : value;
}

function toPlanDto_(plan) {
  return {
    planId: plan.planId,
    name: plan.name,
    planType: plan.planType,
    classesIncluded: plan.planType === 'PACKAGE' ? plan.classesIncluded : null,
    priceCop: plan.priceCop,
    validityDays: plan.validityDays,
    active: plan.active
  };
}

function toGroupDto_(group, teacherName, enrolledCount) {
  return {
    groupId: group.groupId,
    name: group.name,
    level: group.level,
    weekday: group.weekday,
    startTime: group.startTime,
    endTime: group.endTime,
    room: group.room,
    teacherUserId: group.teacherUserId,
    teacherName: teacherName || '',
    capacity: group.capacity,
    enrolledCount: enrolledCount,
    active: group.active
  };
}

/** `derived`: { validToday, daysLeft, classesUsed, classesRemaining }. */
function toMembershipDto_(m, plan, group, derived) {
  var planType = plan ? plan.planType : null;
  return {
    membershipId: m.membershipId,
    planId: m.planId,
    planName: plan ? plan.name : '',
    planType: planType,
    groupId: m.groupId,
    groupName: group ? group.name : '',
    status: m.status,
    startsOn: m.startsOn,
    endsOn: m.endsOn,
    validToday: derived.validToday,
    daysLeft: derived.daysLeft,
    classesIncluded: planType === 'PACKAGE'
      ? (m.classesIncluded !== null ? m.classesIncluded : plan.classesIncluded)
      : null,
    classesUsed: derived.classesUsed,
    classesRemaining: derived.classesRemaining
  };
}

/** `personaRow` is a raw `Personas` row or null; `student` a loadStudents_ entry or null. */
function toEnrollmentCandidateDto_(personaRow, student, isMinor, hasPrivacyConsent, membershipDto) {
  var fullName = personaRow
    ? (String(personaRow.firstName || '') + ' ' + String(personaRow.lastName || '')).trim()
    : null;
  return {
    found: !!personaRow,
    studentId: student ? student.studentId : null,
    personId: personaRow ? String(personaRow.personId) : null,
    fullName: fullName || null,
    phone: personaRow && personaRow.phone ? String(personaRow.phone) : null,
    studentStatus: student ? student.studentStatus : null,
    isMinor: !!isMinor,
    hasPrivacyConsent: !!hasPrivacyConsent,
    currentMembership: membershipDto || null
  };
}

function toReceiptDto_(payment, studentName, description) {
  return {
    paymentId: payment.paymentId,
    receiptNumber: payment.receiptNumber,
    receiptLabel: payment.receiptNumber === null ? '' : formatReceipt_(payment.receiptNumber),
    studentId: payment.studentId,
    studentName: studentName,
    concept: payment.concept,
    description: description || '',
    amountCop: payment.amountCop,
    method: payment.method,
    reference: emptyToNull_(payment.reference),
    externalReceiptRef: emptyToNull_(payment.externalReceiptRef),
    receivedBy: payment.receivedBy,
    receivedAt: payment.receivedAt
  };
}

/** `receiptNumber` of the payment that settled it, or null. */
function toAccountItemDto_(item, today, receiptNumber) {
  var hasReceipt = receiptNumber !== null && receiptNumber !== undefined;
  return {
    accountItemId: item.accountItemId,
    studentId: item.studentId,
    itemType: item.itemType,
    description: item.description,
    amountCop: item.amountCop,
    dueDate: item.dueDate,
    periodStart: emptyToNull_(item.periodStart),
    periodEnd: emptyToNull_(item.periodEnd),
    status: item.status,
    daysOverdue: item.status === 'OPEN' ? daysOverdue_(item.dueDate, today) : 0,
    paymentId: emptyToNull_(item.paymentId),
    receiptLabel: hasReceipt ? formatReceipt_(receiptNumber) : null
  };
}

function toAccountStatementDto_(student, membershipDto, itemDtos) {
  var open = 0, overdue = 0;
  itemDtos.forEach(function (i) {
    if (i.status !== 'OPEN') return;
    open += i.amountCop;
    if (i.daysOverdue > 0) overdue += i.amountCop;
  });
  return {
    studentId: student.studentId,
    fullName: student.fullName,
    studentStatus: student.studentStatus,
    currentMembership: membershipDto || null,
    items: itemDtos,
    openBalanceCop: open,
    overdueBalanceCop: overdue
  };
}

function toOverdueRowDto_(itemDto, student, groupName) {
  return {
    accountItemId: itemDto.accountItemId,
    studentId: itemDto.studentId,
    fullName: student ? student.fullName : itemDto.studentId,
    phone: student ? student.phone : null,
    groupName: groupName || null,
    description: itemDto.description,
    amountCop: itemDto.amountCop,
    dueDate: itemDto.dueDate,
    daysOverdue: itemDto.daysOverdue
  };
}

function toCashReportDto_(receipts) {
  var byMethod = { CASH: 0, BANK_TRANSFER: 0, CARD: 0, QR: 0 };
  var total = 0;
  receipts.forEach(function (r) {
    total += r.amountCop;
    if (r.method in byMethod) byMethod[r.method] += r.amountCop;
  });
  return { receipts: receipts, totalCop: total, byMethod: byMethod };
}

function toSessionSummaryDto_(session, groupName, teacherName, attendeeCount) {
  return {
    sessionId: session.sessionId,
    groupId: emptyToNull_(session.groupId),
    groupName: groupName || null,
    date: session.date,
    startTime: session.startTime,
    endTime: session.endTime,
    room: session.room,
    teacherUserId: session.teacherUserId,
    teacherName: teacherName || '',
    capacity: session.capacity,
    attendeeCount: attendeeCount,
    status: session.status,
    replacementSessionId: emptyToNull_(session.replacementSessionId)
  };
}

function toRosterAttendeeDto_(a) {
  return {
    studentId: a.studentId,
    fullName: a.fullName,
    attendeeType: a.attendeeType,
    rosterEntryId: a.rosterEntryId || null,
    sourceSessionId: a.sourceSessionId || null,
    attendance: a.attendance || null,
    classesRemaining: a.classesRemaining === undefined ? null : a.classesRemaining,
    alert: a.alert || null
  };
}

function toSessionRosterDto_(summaryDto, attendeeDtos) {
  return {
    session: summaryDto,
    attendees: attendeeDtos,
    capacityLeft: Math.max(0, summaryDto.capacity - attendeeDtos.length)
  };
}

function toCompleteEnrollmentResultDto_(studentId, membershipDto, receiptDto, nextDueDto, initialPin) {
  return {
    studentId: studentId,
    studentStatus: 'ACTIVE',
    membership: membershipDto,
    receipt: receiptDto,
    nextDue: nextDueDto,
    initialPin: initialPin || null
  };
}

function toMarkPaidResultDto_(itemDto, receiptDto, membershipDto, nextDueDto) {
  return {
    item: itemDto,
    receipt: receiptDto,
    membership: membershipDto || null,
    nextDue: nextDueDto || null
  };
}

function toMarkNotGivenResultDto_(summaryDto, replacementRosterDto, copiedCount, overCapacity) {
  return {
    session: summaryDto,
    replacement: replacementRosterDto,
    copiedCount: copiedCount,
    overCapacity: !!overCapacity
  };
}
