/**
 * Contract tests for the API mapping layer.
 *
 * Runs on plain Node with no dependencies: `node backend/tests/contract.test.js`
 *
 * It loads the pure functions from Lib.gs and Mappers.gs into a sandbox with a
 * minimal `Utilities` stub. Nothing here touches SpreadsheetApp — that is
 * exactly why the mappers were extracted as pure functions.
 *
 * What this guards: the wire field names. If someone renames a DTO key, this
 * fails before a frontend does.
 */

'use strict';

const fs = require('fs');
const path = require('path');
const vm = require('vm');

const SCRIPT_DIR = path.join(__dirname, '..', 'apps-script');

// --- minimal Apps Script stubs, only what the pure helpers touch -----------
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

for (const file of ['Lib.gs', 'Rules.gs', 'Mappers.gs']) {
  vm.runInContext(fs.readFileSync(path.join(SCRIPT_DIR, file), 'utf8'), sandbox, {
    filename: file
  });
}

// --- tiny assertion helpers ------------------------------------------------
let failures = 0;
let checks = 0;

function check(name, condition, detail) {
  checks++;
  if (condition) return;
  failures++;
  console.error(`  FAIL  ${name}${detail ? ' — ' + detail : ''}`);
}

/** Asserts the DTO has exactly these keys: no missing ones, no leaked ones. */
function hasExactKeys(name, dto, expected) {
  const actual = Object.keys(dto).sort();
  const wanted = [...expected].sort();
  const missing = wanted.filter((k) => !actual.includes(k));
  const extra = actual.filter((k) => !wanted.includes(k));
  check(name, missing.length === 0 && extra.length === 0,
    [missing.length ? 'missing: ' + missing.join(', ') : '',
     extra.length ? 'unexpected: ' + extra.join(', ') : ''].filter(Boolean).join(' | '));
}

/**
 * No DTO may carry a Spanish key or the internal `_row` cursor.
 * `total` is deliberately absent from this list: it is spelled the same in
 * both languages and is correct English.
 */
function hasNoSpanishKeys(name, dto) {
  const spanish = /^(alumnoId|nombre|apellido|telefono|fecha|estado|nivel|rol|saldo|puntos|clase|claseId|paqueteId|premioId|canjeId|motivo|descripcion|monto|medio|referencia|concepto|mes|dias|hora|vence|_row)$/;
  const offenders = Object.keys(dto).filter((k) => spanish.test(k));
  check(name, offenders.length === 0, offenders.join(', '));
}

// --- fixtures: rows shaped exactly like the sheets --------------------------
const studentRow = {
  _row: 5, alumnoId: 'AL-0042', nombre: 'Marcela', apellido: 'Ríos',
  telefono: '573001234567', email: 'm@example.com', fechaNacimiento: '1985-03-14',
  rol: 'SEGUIDOR', nivel: 'INTERMEDIO', fechaRegistro: '2024-07-30',
  estado: 'ACTIVO', puntosSaldo: 340, notas: ''
};

const packageRow = {
  _row: 12, paqueteId: 'PQ-0187', alumnoId: 'AL-0042', tipoPaqueteId: 'TP-04',
  clasesTotales: 8, clasesUsadas: 3, fechaCompra: '2026-07-15',
  fechaVencimiento: '2026-09-14', valorPagado: 280000, estado: 'ACTIVO'
};

const classRow = {
  _row: 3, claseId: 'CL-20260803-1900-TG1', fecha: '2026-08-03',
  horaInicio: '19:00', horaFin: '20:30', nombre: 'Tango salón intermedio',
  profesorId: 'PR-01', nivel: 'INTERMEDIO', cupoMax: 20, estado: 'PROGRAMADA',
  asistentes: 12
};

const attendanceRow = {
  _row: 8, asistenciaId: 'AS-001204', timestamp: '2026-07-28T19:05:00-05:00',
  alumnoId: 'AL-0042', claseId: 'CL-20260803-1900-TG1', paqueteId: 'PQ-0187',
  metodo: 'QR', tipoConsumo: 'PAQUETE', puntosOtorgados: 10, estado: 'VALIDA'
};

const rewardRow = {
  _row: 4, premioId: 'PR-03', nombre: 'Clase suelta de regalo',
  descripcion: 'Una clase gratis', costoPuntos: 350, stock: 5,
  nivelMinimo: 'PLATA', activo: true
};

const paymentRow = {
  _row: 9, pagoId: 'PG-0031', fecha: '2026-07-15', alumnoId: 'AL-0042',
  paqueteId: 'PQ-0187', concepto: 'PAQUETE', monto: 280000, medio: 'NEQUI',
  referencia: 'M12345', estado: 'CONFIRMADO'
};

const movementRow = {
  _row: 20, movimientoId: 'PT-000455', timestamp: '2026-07-28T19:05:00-05:00',
  alumnoId: 'AL-0042', puntos: 10, motivo: 'ASISTENCIA',
  referenciaId: 'AS-001204', descripcion: 'Asistencia a Tango salón'
};

const roomRow = {
  _row: 2, salonId: 'SL-01', nombre: 'Salón 2', piso: 1, capacidad: 25, activo: true
};

const classAttendanceRow = {
  _row: 6, asistenciaClaseId: 'AC-000001', alumnoId: 'AL-0042',
  claseId: 'CL-20260803-1900-TG1', estado: 'PRESENT',
  marcadoEn: '2026-08-03T19:02:00-05:00', validadoPor: 'PR-01',
  metodo: 'PROFESOR_MASIVO', observacion: ''
};

const TIER_ORDER = ['BRONCE', 'PLATA', 'ORO', 'DIAMANTE'];
const tier = {
  tier: 'PLATA', label: 'Plata', discount: 0.05, earnedLast12Months: 460,
  nextTier: 'Oro', pointsToNext: 340, progress: 32
};

// --- the checks ------------------------------------------------------------
console.log('contract: DTO field names');

const dtos = [
  ['toStudentDto_', sandbox.toStudentDto_(studentRow),
    ['studentId', 'firstName', 'lastName', 'level', 'danceRole']],

  ['toStudentRecordDto_', sandbox.toStudentRecordDto_(studentRow),
    ['studentId', 'firstName', 'lastName', 'phone', 'email', 'level', 'danceRole',
     'status', 'registeredOn', 'notes']],

  ['toPackageDto_', sandbox.toPackageDto_(packageRow, 'Paquete 8 clases', '2026-07-30'),
    ['packageId', 'name', 'balance', 'total', 'expiresOn', 'daysUntilExpiry',
     'expired', 'frozen']],

  ['toPackageRecordDto_', sandbox.toPackageRecordDto_(packageRow, 'Paquete 8 clases'),
    ['packageId', 'name', 'total', 'used', 'balance', 'purchasedOn', 'expiresOn',
     'amountPaid', 'status']],

  ['toClassDto_', sandbox.toClassDto_(classRow, 'Ana'),
    ['classId', 'name', 'date', 'startTime', 'endTime', 'level', 'teacher',
     'capacity', 'attendeeCount']],

  ['toAttendanceDto_', sandbox.toAttendanceDto_(attendanceRow, 'Tango', 'Ana', '19:00'),
    ['attendanceId', 'date', 'className', 'teacher', 'time', 'points',
     'consumptionType', 'status']],

  ['toAttendanceRecordDto_', sandbox.toAttendanceRecordDto_(attendanceRow, 'Tango'),
    ['attendanceId', 'date', 'className', 'method', 'consumptionType', 'status']],

  ['toTierDto_', sandbox.toTierDto_(tier),
    ['tier', 'label', 'discount', 'earnedLast12Months', 'nextTier',
     'pointsToNextTier', 'progress']],

  ['toPointsMovementDto_', sandbox.toPointsMovementDto_(movementRow),
    ['movementId', 'date', 'points', 'reason', 'description']],

  ['toRewardDto_', sandbox.toRewardDto_(rewardRow, 'PLATA', 400, TIER_ORDER),
    ['rewardId', 'name', 'description', 'pointsCost', 'stock', 'minimumTier',
     'tierLocked', 'affordable', 'missingPoints']],

  ['toPaymentDto_', sandbox.toPaymentDto_(paymentRow, 'Marcela Ríos'),
    ['paymentId', 'date', 'student', 'concept', 'packageId', 'amount',
     'paymentMethod', 'reference', 'status']],

  ['toNoticeDto_', sandbox.toNoticeDto_('NO_CLASSES', 'HIGH', 'Sin clases'),
    ['type', 'severity', 'message']],

  ['toRoomDto_', sandbox.toRoomDto_(roomRow),
    ['roomId', 'name', 'floor', 'capacity', 'active']],

  ['toClassAttendanceEntryDto_', sandbox.toClassAttendanceEntryDto_(classAttendanceRow, 'Marcela Ríos'),
    ['attendanceId', 'studentId', 'studentName', 'status', 'markedAt', 'method', 'observation']]
];

for (const [name, dto, expected] of dtos) {
  hasExactKeys(name, dto, expected);
  hasNoSpanishKeys(name + ' (no Spanish keys)', dto);
}

console.log('contract: registration (beta) DTO field names');

const personaRow = {
  _row: 2, personId: 'PER_test', documentType: 'CC', documentNumber: '123456',
  firstName: 'Ana', lastName: 'Pérez', birthDate: '2000-01-01', phone: '3001234567',
  email: 'ana@example.com', status: 'ACTIVE', source: 'BETA_REGISTRATION',
  formVersion: 'v0-piloto-2026-09', createdAt: '2026-09-01T10:00:00-05:00',
  updatedAt: '2026-09-01T10:00:00-05:00'
};
const registrationStudentRow = {
  _row: 2, studentId: 'STU_test', personId: 'PER_test', program: 'ALMA_OPEN',
  studentStatus: 'PENDING_REVIEW', joinedAt: '2026-09-01',
  createdAt: '2026-09-01T10:00:00-05:00', updatedAt: '2026-09-01T10:00:00-05:00'
};

const recent = sandbox.toRecentRegistrationDto_(personaRow, registrationStudentRow, false);
hasExactKeys('toRecentRegistrationDto_', recent,
  ['personId', 'studentId', 'fullName', 'phone', 'currentProgram', 'isMinor', 'registeredAt', 'studentStatus']);
hasNoSpanishKeys('toRecentRegistrationDto_ (no Spanish keys)', recent);
check('toRecentRegistrationDto_ joins first/last name', recent.fullName === 'Ana Pérez', recent.fullName);

const contactRow = {
  _row: 2, emergencyContactId: 'EMG_test', personId: 'PER_test', fullName: 'Carlos Pérez',
  relationship: 'PADRE', phone: '3007654321', createdAt: '2026-09-01T10:00:00-05:00',
  updatedAt: '2026-09-01T10:00:00-05:00'
};
const registrationConsentRows = [
  { consentId: 'CON_1', personId: 'PER_test', consentType: 'PERSONAL_DATA', accepted: true,
    acceptedAt: '2026-09-01T10:00:00-05:00', policyVersion: 'v0-piloto-2026-09',
    captureChannel: 'WEB_REGISTRATION', guardianPersonId: '', createdAt: '2026-09-01T10:00:00-05:00' }
];

const detail = sandbox.toRegistrationDetailDto_(
  personaRow, registrationStudentRow, contactRow, registrationConsentRows, null, false);
check('toRegistrationDetailDto_ has person/studentProfile/consents',
  !!detail.person && !!detail.studentProfile && Array.isArray(detail.consents));
hasExactKeys('toRegistrationDetailDto_.person', detail.person, [
  'personId', 'firstName', 'lastName', 'documentType', 'documentNumber', 'birthDate', 'isMinor',
  'phone', 'email', 'emergencyContactName', 'emergencyContactRelationship', 'emergencyContactPhone',
  'eps', 'guardianFullName', 'guardianDocumentType', 'guardianDocumentNumber', 'guardianPhone',
  'guardianEmail', 'guardianRelationship', 'status', 'source', 'createdAt', 'updatedAt'
]);
hasExactKeys('toRegistrationDetailDto_.studentProfile', detail.studentProfile,
  ['studentId', 'personId', 'currentProgram', 'interests', 'studentStatus', 'joinedAt']);
hasExactKeys('toRegistrationDetailDto_.consents[0]', detail.consents[0], [
  'consentId', 'personId', 'consentType', 'accepted', 'acceptedAt', 'policyVersion',
  'captureChannel', 'guardianAcceptedBy'
]);
check('toRegistrationDetailDto_ guardian fields null for adult', detail.person.guardianFullName === null);

console.log('contract: MVP DTO field names (docs/09 §6)');

// Normalized objects, shaped like MvpCommon.gs's normalizers produce them.
const mvpPlan = { planId: 'PLN_test', name: 'Paquete 8 clases', planType: 'PACKAGE', classesIncluded: 8,
  priceCop: 200000, validityDays: 30, active: true };
const mvpGroup = { groupId: 'GRP_test', name: 'Tango básico lunes', level: 'BASICO', weekday: 'MON',
  startTime: '19:00', endTime: '20:30', room: 'Salón 1', teacherUserId: 'USR_teacher', capacity: 20, active: true };
const mvpMembership = { membershipId: 'MEM_test', studentId: 'STU_test', planId: 'PLN_test', groupId: 'GRP_test',
  status: 'ACTIVE', startsOn: '2026-12-01', endsOn: '2026-12-30', classesIncluded: 8, paymentId: 'PAY_test',
  createdAt: '2026-12-01T10:00:00-05:00' };
const mvpStudent = { studentId: 'STU_test', personId: 'PER_test', fullName: 'Estudiante Prueba Uno',
  phone: '3000000000', studentStatus: 'ACTIVE' };
const mvpPayment = { paymentId: 'PAY_test', receiptNumber: 42, externalReceiptRef: '', studentId: 'STU_test',
  accountItemId: 'ACI_test', concept: 'ENROLLMENT', amountCop: 200000, method: 'CASH', reference: '',
  receivedBy: 'USR_staff', receivedAt: '2026-12-01T10:00:00-05:00' };
const mvpItem = { accountItemId: 'ACI_test', studentId: 'STU_test', membershipId: 'MEM_test', itemType: 'PLAN_FEE',
  description: 'Paquete 8 clases', amountCop: 200000, dueDate: '2026-12-31', periodStart: '2026-12-31',
  periodEnd: '2027-01-29', status: 'OPEN', paymentId: '', voidReason: '', createdAt: '2026-12-01T10:00:00-05:00' };
const mvpSession = { sessionId: 'SES_test', groupId: 'GRP_test', date: '2026-12-07', startTime: '19:00',
  endTime: '20:30', room: 'Salón 1', teacherUserId: 'USR_teacher', capacity: 20, status: 'SCHEDULED',
  replacementSessionId: '', notGivenReason: '' };

const MEMBERSHIP_KEYS = ['membershipId', 'planId', 'planName', 'planType', 'groupId', 'groupName', 'status',
  'startsOn', 'endsOn', 'validToday', 'daysLeft', 'classesIncluded', 'classesUsed', 'classesRemaining'];
const RECEIPT_KEYS = ['paymentId', 'receiptNumber', 'receiptLabel', 'studentId', 'studentName', 'concept',
  'description', 'amountCop', 'method', 'reference', 'externalReceiptRef', 'receivedBy', 'receivedAt'];
const ITEM_KEYS = ['accountItemId', 'studentId', 'itemType', 'description', 'amountCop', 'dueDate',
  'periodStart', 'periodEnd', 'status', 'daysOverdue', 'paymentId', 'receiptLabel'];
const SUMMARY_KEYS = ['sessionId', 'groupId', 'groupName', 'date', 'startTime', 'endTime', 'room',
  'teacherUserId', 'teacherName', 'capacity', 'attendeeCount', 'status', 'replacementSessionId'];
const ATTENDEE_KEYS = ['studentId', 'fullName', 'attendeeType', 'rosterEntryId', 'sourceSessionId',
  'attendance', 'classesRemaining', 'alert'];

const membershipDto = sandbox.toMembershipDto_(mvpMembership, mvpPlan, mvpGroup,
  { validToday: true, daysLeft: 25, classesUsed: 2, classesRemaining: 6 });
const receiptDto = sandbox.toReceiptDto_(mvpPayment, 'Estudiante Prueba Uno', 'Paquete 8 clases');
const itemDto = sandbox.toAccountItemDto_(mvpItem, '2027-01-05', null);
const summaryDto = sandbox.toSessionSummaryDto_(mvpSession, 'Tango básico lunes', 'Profesora Prueba', 1);
const attendeeDto = sandbox.toRosterAttendeeDto_({ studentId: 'STU_test', fullName: 'Estudiante Prueba Uno',
  attendeeType: 'INSCRITO', rosterEntryId: null, sourceSessionId: null, attendance: 'PRESENT',
  classesRemaining: 6, alert: null });
const rosterDto = sandbox.toSessionRosterDto_(summaryDto, [attendeeDto]);

const mvpDtos = [
  ['toPlanDto_', sandbox.toPlanDto_(mvpPlan),
    ['planId', 'name', 'planType', 'classesIncluded', 'priceCop', 'validityDays', 'active']],
  ['toGroupDto_', sandbox.toGroupDto_(mvpGroup, 'Profesora Prueba', 12),
    ['groupId', 'name', 'level', 'weekday', 'startTime', 'endTime', 'room', 'teacherUserId', 'teacherName',
     'capacity', 'enrolledCount', 'active']],
  ['toMembershipDto_', membershipDto, MEMBERSHIP_KEYS],
  ['toEnrollmentCandidateDto_', sandbox.toEnrollmentCandidateDto_(personaRow, mvpStudent, false, true, membershipDto),
    ['found', 'studentId', 'personId', 'fullName', 'phone', 'studentStatus', 'isMinor', 'hasPrivacyConsent',
     'currentMembership']],
  ['toEnrollmentCandidateDto_ (not found)', sandbox.toEnrollmentCandidateDto_(null, null, false, false, null),
    ['found', 'studentId', 'personId', 'fullName', 'phone', 'studentStatus', 'isMinor', 'hasPrivacyConsent',
     'currentMembership']],
  ['toReceiptDto_', receiptDto, RECEIPT_KEYS],
  ['toAccountItemDto_', itemDto, ITEM_KEYS],
  ['toAccountStatementDto_', sandbox.toAccountStatementDto_(mvpStudent, membershipDto, [itemDto]),
    ['studentId', 'fullName', 'studentStatus', 'currentMembership', 'items', 'openBalanceCop', 'overdueBalanceCop']],
  ['toOverdueRowDto_', sandbox.toOverdueRowDto_(itemDto, mvpStudent, 'Tango básico lunes'),
    ['accountItemId', 'studentId', 'fullName', 'phone', 'groupName', 'description', 'amountCop', 'dueDate',
     'daysOverdue']],
  ['toCashReportDto_', sandbox.toCashReportDto_([receiptDto]), ['receipts', 'totalCop', 'byMethod']],
  ['toCashReportDto_.byMethod', sandbox.toCashReportDto_([receiptDto]).byMethod, ['CASH', 'BANK_TRANSFER', 'CARD', 'QR']],
  ['toSessionSummaryDto_', summaryDto, SUMMARY_KEYS],
  ['toRosterAttendeeDto_', attendeeDto, ATTENDEE_KEYS],
  ['toSessionRosterDto_', rosterDto, ['session', 'attendees', 'capacityLeft']],
  ['toCompleteEnrollmentResultDto_',
    sandbox.toCompleteEnrollmentResultDto_('STU_test', membershipDto, receiptDto, itemDto, '4821'),
    ['studentId', 'studentStatus', 'membership', 'receipt', 'nextDue', 'initialPin']],
  ['toMarkPaidResultDto_', sandbox.toMarkPaidResultDto_(itemDto, receiptDto, membershipDto, itemDto),
    ['item', 'receipt', 'membership', 'nextDue']],
  ['toMarkNotGivenResultDto_', sandbox.toMarkNotGivenResultDto_(summaryDto, rosterDto, 1, false),
    ['session', 'replacement', 'copiedCount', 'overCapacity']]
];

for (const [name, dto, expected] of mvpDtos) {
  hasExactKeys(name, dto, expected);
  hasNoSpanishKeys(name + ' (no Spanish keys)', dto);
}

console.log('contract: MVP mapping behavior');

check('receiptLabel formatted', receiptDto.receiptLabel === 'RC-000042', receiptDto.receiptLabel);
check('empty reference → null', receiptDto.reference === null && receiptDto.externalReceiptRef === null);
check('OPEN item past due has daysOverdue', itemDto.daysOverdue === 5, `got ${itemDto.daysOverdue}`);
check('PAID item never overdue',
  sandbox.toAccountItemDto_(Object.assign({}, mvpItem, { status: 'PAID', paymentId: 'PAY_test' }), '2027-01-05', 42).daysOverdue === 0);
check('item receiptLabel from receipt number',
  sandbox.toAccountItemDto_(Object.assign({}, mvpItem, { status: 'PAID' }), '2027-01-05', 7).receiptLabel === 'RC-000007');
const statement = sandbox.toAccountStatementDto_(mvpStudent, null, [itemDto,
  sandbox.toAccountItemDto_(Object.assign({}, mvpItem, { dueDate: '2027-02-01' }), '2027-01-05', null)]);
check('statement open balance sums OPEN items', statement.openBalanceCop === 400000, `got ${statement.openBalanceCop}`);
check('statement overdue balance sums only overdue', statement.overdueBalanceCop === 200000, `got ${statement.overdueBalanceCop}`);
check('unlimited plan exposes classesIncluded null',
  sandbox.toPlanDto_(Object.assign({}, mvpPlan, { planType: 'MONTHLY_UNLIMITED' })).classesIncluded === null);
check('session without group → groupId null',
  sandbox.toSessionSummaryDto_(Object.assign({}, mvpSession, { groupId: '' }), null, '', 0).groupId === null);
check('capacityLeft = capacity − attendees', rosterDto.capacityLeft === 19, `got ${rosterDto.capacityLeft}`);
check('cash report totals by method', sandbox.toCashReportDto_([receiptDto]).byMethod.CASH === 200000);

console.log('contract: mapping behavior');

const pkg = sandbox.toPackageDto_(packageRow, 'Paquete 8 clases', '2026-07-30');
check('package balance = total - used', pkg.balance === 5, `got ${pkg.balance}`);
check('package not expired before expiry', pkg.expired === false);
check('package daysUntilExpiry computed', pkg.daysUntilExpiry === 46,
  `got ${pkg.daysUntilExpiry}`);

const expiredPkg = sandbox.toPackageDto_(
  Object.assign({}, packageRow, { fechaVencimiento: '2026-01-01' }),
  'Paquete 8 clases', '2026-07-30');
check('package expired after expiry', expiredPkg.expired === true);

const frozenPkg = sandbox.toPackageDto_(
  Object.assign({}, packageRow, { estado: 'CONGELADO' }),
  'Paquete 8 clases', '2026-07-30');
check('frozen package flagged', frozenPkg.frozen === true);

const affordable = sandbox.toRewardDto_(rewardRow, 'PLATA', 400, TIER_ORDER);
check('reward affordable when balance suffices', affordable.affordable === true);
check('reward missingPoints is 0 when affordable', affordable.missingPoints === 0);
check('reward unlocked at required tier', affordable.tierLocked === false);

const locked = sandbox.toRewardDto_(rewardRow, 'BRONCE', 100, TIER_ORDER);
check('reward locked below required tier', locked.tierLocked === true);
check('reward missingPoints computed', locked.missingPoints === 250,
  `got ${locked.missingPoints}`);

check('AppError exposes English keys', (() => {
  const e = new sandbox.AppError('NOT_FOUND', 'Alumno no encontrado');
  return e.code === 'NOT_FOUND' && e.message === 'Alumno no encontrado' &&
         e.codigo === undefined && e.mensaje === undefined;
})());

// --- result ----------------------------------------------------------------
console.log(`\n${checks - failures}/${checks} checks passed`);
if (failures) {
  console.error(`${failures} FAILED`);
  process.exit(1);
}
