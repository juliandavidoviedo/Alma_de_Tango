/**
 * Setup.gs — one-time editor functions for the MVP (docs/09 §3, §9). Not routes.
 *
 * Apps Script hides functions whose name ends in `_` from the editor's Run
 * menu, so each `…_` function has a public wrapper without the underscore:
 *
 *   setupMvpSheets()               creates the 9 MVP sheets with their headers
 *                                  (idempotent: run it again any time).
 *   createStaffUserFromProperty()  creates one STAFF/TEACHER login from the
 *                                  Script Property `SETUP_NEW_USER`, prints its
 *                                  initial PIN to the execution log once, and
 *                                  deletes the property.
 *
 * `SETUP_NEW_USER` example (synthetic):
 *   {"phone":"3000000000","displayName":"Profesora Prueba","role":"TEACHER"}
 * Optional `personId` links the login to an existing `Personas` row.
 */

/** Exact headers of docs/09 §3, plus which columns must stay plain text. */
var MVP_SHEETS_ = [
  { name: 'Users', text: ['phone'], headers: ['userId', 'personId', 'role', 'displayName', 'phone',
    'pinHash', 'pinSalt', 'active', 'createdAt', 'updatedAt'] },
  { name: 'Plans', text: [], headers: ['planId', 'name', 'planType', 'classesIncluded', 'priceCop',
    'validityDays', 'active', 'createdAt'] },
  { name: 'Groups', text: ['startTime', 'endTime'], headers: ['groupId', 'name', 'level', 'weekday',
    'startTime', 'endTime', 'room', 'teacherUserId', 'capacity', 'active', 'createdAt', 'updatedAt'] },
  { name: 'Memberships', text: ['startsOn', 'endsOn'], headers: ['membershipId', 'studentId', 'planId',
    'groupId', 'status', 'startsOn', 'endsOn', 'classesIncluded', 'paymentId', 'createdBy', 'createdAt',
    'updatedAt'] },
  { name: 'Sessions', text: ['date', 'startTime', 'endTime'], headers: ['sessionId', 'groupId', 'date',
    'startTime', 'endTime', 'room', 'teacherUserId', 'capacity', 'status', 'replacementSessionId',
    'notGivenReason', 'createdBy', 'createdAt', 'updatedAt'] },
  { name: 'RosterEntries', text: [], headers: ['rosterEntryId', 'sessionId', 'studentId', 'attendeeType',
    'sourceSessionId', 'paymentId', 'addedBy', 'createdAt'] },
  { name: 'Attendance', text: [], headers: ['attendanceId', 'sessionId', 'studentId', 'attendeeType',
    'status', 'membershipId', 'decremented', 'markedBy', 'markedAt'] },
  { name: 'AccountItems', text: ['dueDate', 'periodStart', 'periodEnd'], headers: ['accountItemId',
    'studentId', 'membershipId', 'itemType', 'description', 'amountCop', 'dueDate', 'periodStart',
    'periodEnd', 'status', 'paymentId', 'voidReason', 'createdAt', 'updatedAt'] },
  { name: 'Payments', text: [], headers: ['paymentId', 'receiptNumber', 'externalReceiptRef', 'studentId',
    'accountItemId', 'concept', 'amountCop', 'method', 'reference', 'receivedBy', 'receivedAt'] }
];

/** Creates/completes the 9 MVP sheets. Never touches existing columns or data. */
function setupMvpSheets_() {
  return withLock_(function () {
    return MVP_SHEETS_.map(function (def) {
      return ensureSheet_(def.name, def.headers, def.text);
    });
  });
}

/**
 * Creates a STAFF or TEACHER login with a random 6-digit PIN.
 * Returns `{ userId, pin }` — the PIN is never stored in clear.
 */
function createStaffUser_(phone, displayName, role, personId) {
  var normalizedPhone = normalizePhone_(phone);
  var normalizedRole = upper_(role);
  var name = str_(displayName);
  if (!normalizedPhone) throw new AppError('VALIDATION_ERROR', 'Falta el teléfono');
  if (!name) throw new AppError('VALIDATION_ERROR', 'Falta el nombre');
  if (normalizedRole !== 'STAFF' && normalizedRole !== 'TEACHER') {
    throw new AppError('VALIDATION_ERROR', 'El rol debe ser STAFF o TEACHER');
  }

  return withLock_(function () {
    var duplicate = readTable_('Users').map(normUser_).some(function (u) {
      return u.active && u.phone === normalizedPhone && u.role === normalizedRole;
    });
    if (duplicate) throw new AppError('VALIDATION_ERROR', 'Ya existe un usuario activo con ese teléfono y rol');

    var pin = generatePin_(6);
    var salt = newSalt_();
    var now = nowIso_();
    var userId = newId_('USR');
    appendRow_('Users', {
      userId: userId, personId: str_(personId), role: normalizedRole, displayName: name,
      phone: normalizedPhone, pinHash: hashPin_(pin, salt), pinSalt: salt, active: true,
      createdAt: now, updatedAt: now
    });
    audit_('USER', userId, 'CREATE_USER', 'setup', { role: normalizedRole }, MVP_SOURCE_);
    return { userId: userId, pin: pin };
  });
}

// ---------------------------------------------------------------- editor entry points

function setupMvpSheets() {
  var result = setupMvpSheets_();
  console.log(JSON.stringify(result, null, 2));
  return result;
}

function createStaffUserFromProperty() {
  var props = PropertiesService.getScriptProperties();
  var raw = props.getProperty('SETUP_NEW_USER');
  if (!raw) throw new Error('Define la propiedad de script SETUP_NEW_USER antes de ejecutar');
  var input = JSON.parse(raw);
  var created = createStaffUser_(input.phone, input.displayName, input.role, input.personId);
  props.deleteProperty('SETUP_NEW_USER');
  console.log('Usuario ' + created.userId + ' creado. PIN inicial (anótalo, no se vuelve a mostrar): ' + created.pin);
  return created.userId;
}
