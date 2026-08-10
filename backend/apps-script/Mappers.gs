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
