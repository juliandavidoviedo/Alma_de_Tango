/**
 * Registration.gs — public beta registration (/registro-estudiante).
 *
 * PERSONAS → ESTUDIANTES → CONSENTIMIENTOS (+ ContactosEmergencia), matching
 * the frontend's Person/StudentProfile/Consent model field-for-field, so no
 * frontend type changes are needed to wire this in. Sheets: Personas,
 * Estudiantes, ContactosEmergencia, Consentimientos, Log — already
 * bootstrapped in the pilot spreadsheet; this file does not create sheets
 * or columns.
 *
 * Private beta scope: no EPS/health data, no biometric data are persisted
 * here — the sheets have no columns for them. `source` is always
 * `BETA_REGISTRATION`.
 *
 * Duplicate handling: `documentNumber` (normalized) is the sole identity
 * key. A match updates the existing Persona/StudentProfile/
 * ContactosEmergencia in place; it never creates a second Persona and never
 * merges two different document numbers just because a phone or email
 * happens to match — those are secondary signals, informative only.
 */

var REGISTRATION_POLICY_VERSION_ = 'v0-piloto-2026-09'; // must match frontend src/lib/api/registration-policy.ts
var REGISTRATION_SOURCE_ = 'BETA_REGISTRATION';
var REGISTRATION_CAPTURE_CHANNEL_ = 'WEB_REGISTRATION';

// ---------------------------------------------------------------- helpers

function normalizeDocumentNumber_(raw) {
  return String(raw || '').trim().replace(/[.\s-]/g, '');
}

function normalizeEmail_(raw) {
  return String(raw || '').trim().toLowerCase();
}

function findPersonaByDocument_(documentNumber) {
  var norm = normalizeDocumentNumber_(documentNumber);
  if (!norm) return null;
  return findIn_('Personas', function (row) {
    return normalizeDocumentNumber_(row.documentNumber) === norm;
  });
}

function isMinorFromBirthDate_(birthDateIso) {
  var birth = toDate_(birthDateIso);
  if (!birth) return false;
  var today = now_();
  var age = today.getFullYear() - birth.getFullYear();
  var hadBirthday = today.getMonth() > birth.getMonth() ||
    (today.getMonth() === birth.getMonth() && today.getDate() >= birth.getDate());
  if (!hadBirthday) age -= 1;
  return age < 18;
}

/** Log.gs's own schema (logId, entityType, entityId, action, actedBy, source, timestamp, metadata) — distinct from Lib.gs's `log_()`, which targets the older Log shape used by the rest of the backend. */
function writeRegistrationLog_(entityType, entityId, action, actedBy, metadata) {
  try {
    appendRow_('Log', {
      logId: newId_('LOG'),
      entityType: entityType,
      entityId: entityId,
      action: action,
      actedBy: actedBy || '',
      source: REGISTRATION_SOURCE_,
      timestamp: nowIso_(),
      metadata: JSON.stringify(metadata || {})
    });
  } catch (e) {
    // A logging failure must never take down the real operation.
    console.error('writeRegistrationLog_ failed: ' + e);
  }
}

/**
 * Creates or updates a Persona by document number and returns
 * `{ personId: string, duplicate: boolean }`. `actedByPersonId` is who the
 * Log attributes this to — the registrant's own personId for their own
 * record, or the registrant's personId again when this is called for their
 * guardian (the registrant is the one who submitted the form).
 */
function upsertPersona_(fields, actedByPersonId) {
  var existing = findPersonaByDocument_(fields.documentNumber);
  var now = nowIso_();

  if (existing) {
    writeRegistrationLog_('PERSON', existing.personId, 'DUPLICATE_DETECTED', actedByPersonId,
      { documentNumber: fields.documentNumber });
    var changes = {
      firstName: fields.firstName,
      phone: fields.phone,
      email: fields.email,
      updatedAt: now
    };
    if (fields.lastName !== undefined) changes.lastName = fields.lastName;
    if (fields.birthDate !== undefined) changes.birthDate = fields.birthDate;
    updateRow_('Personas', existing._row, changes);
    writeRegistrationLog_('PERSON', existing.personId, 'UPDATE_PERSON', actedByPersonId,
      { documentNumber: fields.documentNumber });
    return { personId: existing.personId, duplicate: true };
  }

  var personId = newId_('PER');
  appendRow_('Personas', {
    personId: personId,
    documentType: fields.documentType,
    documentNumber: fields.documentNumber,
    firstName: fields.firstName,
    lastName: fields.lastName || '',
    birthDate: fields.birthDate || '',
    phone: fields.phone,
    email: fields.email,
    status: 'ACTIVE',
    source: REGISTRATION_SOURCE_,
    formVersion: REGISTRATION_POLICY_VERSION_,
    createdAt: now,
    updatedAt: now
  });
  writeRegistrationLog_('PERSON', personId, 'CREATE_PERSON', actedByPersonId,
    { documentNumber: fields.documentNumber });
  return { personId: personId, duplicate: false };
}

// ---------------------------------------------------------------- routes

/**
 * registration.submit — validate, dedupe by documentNumber, upsert
 * Persona (+ guardian Persona if minor) / StudentProfile /
 * ContactosEmergencia, append Consentimientos rows, write Log rows.
 * Holds the script lock around the whole read-then-write sequence so two
 * simultaneous submissions of the same document cannot create two Personas.
 */
function registrationSubmit(data) {
  data = data || {};

  var firstName = String(data.firstName || '').trim();
  var lastName = String(data.lastName || '').trim();
  var documentType = String(data.documentType || '').trim();
  var documentNumber = normalizeDocumentNumber_(data.documentNumber);
  var birthDate = String(data.birthDate || '').trim();
  var phone = String(data.phone || '').trim();
  var email = normalizeEmail_(data.email);
  var program = String(data.currentProgram || '').trim();
  var emergencyContactName = String(data.emergencyContactName || '').trim();
  var emergencyContactRelationship = String(data.emergencyContactRelationship || '').trim();
  var emergencyContactPhone = String(data.emergencyContactPhone || '').trim();
  var consents = data.consents || {};

  if (!firstName || !lastName) throw new AppError('VALIDATION_ERROR', 'Nombre y apellido son obligatorios');
  if (!documentType || !documentNumber) throw new AppError('VALIDATION_ERROR', 'El documento es obligatorio');
  if (!birthDate) throw new AppError('VALIDATION_ERROR', 'La fecha de nacimiento es obligatoria');
  if (!phone) throw new AppError('VALIDATION_ERROR', 'El teléfono es obligatorio');
  if (!program) throw new AppError('VALIDATION_ERROR', 'El programa es obligatorio');
  if (!emergencyContactName || !emergencyContactPhone) {
    throw new AppError('VALIDATION_ERROR', 'El contacto de emergencia es obligatorio');
  }
  if (!consents.personalData) {
    throw new AppError('VALIDATION_ERROR', 'Se requiere el consentimiento de datos personales');
  }

  var isMinor = isMinorFromBirthDate_(birthDate);
  var guardianDocumentNumber = normalizeDocumentNumber_(data.guardianDocumentNumber);
  if (isMinor && (
    !String(data.guardianFullName || '').trim() ||
    !String(data.guardianDocumentType || '').trim() ||
    !guardianDocumentNumber ||
    !String(data.guardianPhone || '').trim() ||
    !String(data.guardianEmail || '').trim() ||
    !String(data.guardianRelationship || '').trim()
  )) {
    throw new AppError('VALIDATION_ERROR', 'Los datos del acudiente son obligatorios para menores de edad');
  }

  return withLock_(function () {
    var now = nowIso_();

    var personaResult = upsertPersona_({
      documentType: documentType,
      documentNumber: documentNumber,
      firstName: firstName,
      lastName: lastName,
      birthDate: birthDate,
      phone: phone,
      email: email
    }, null);
    var personId = personaResult.personId;
    var duplicate = personaResult.duplicate;

    var guardianPersonId = '';
    if (isMinor) {
      var guardianResult = upsertPersona_({
        documentType: String(data.guardianDocumentType || '').trim(),
        documentNumber: guardianDocumentNumber,
        firstName: String(data.guardianFullName || '').trim(),
        lastName: '',
        birthDate: '',
        phone: String(data.guardianPhone || '').trim(),
        email: normalizeEmail_(data.guardianEmail)
      }, personId);
      guardianPersonId = guardianResult.personId;
    }

    // Estudiantes — one active StudentProfile per person for this pilot.
    var existingStudent = findIn_('Estudiantes', function (row) { return row.personId === personId; });
    var studentId;
    if (existingStudent) {
      studentId = existingStudent.studentId;
      updateRow_('Estudiantes', existingStudent._row, { program: program, updatedAt: now });
      writeRegistrationLog_('STUDENT', studentId, 'UPDATE_STUDENT', personId, { program: program });
    } else {
      studentId = newId_('STU');
      appendRow_('Estudiantes', {
        studentId: studentId,
        personId: personId,
        program: program,
        studentStatus: 'PENDING_REVIEW',
        joinedAt: todayIso_(),
        createdAt: now,
        updatedAt: now
      });
      writeRegistrationLog_('STUDENT', studentId, 'CREATE_STUDENT', personId, { program: program });
    }

    // ContactosEmergencia — update in place rather than duplicating.
    var existingContact = findIn_('ContactosEmergencia', function (row) { return row.personId === personId; });
    if (existingContact) {
      updateRow_('ContactosEmergencia', existingContact._row, {
        fullName: emergencyContactName,
        relationship: emergencyContactRelationship,
        phone: emergencyContactPhone,
        updatedAt: now
      });
    } else {
      appendRow_('ContactosEmergencia', {
        emergencyContactId: newId_('EMG'),
        personId: personId,
        fullName: emergencyContactName,
        relationship: emergencyContactRelationship,
        phone: emergencyContactPhone,
        createdAt: now,
        updatedAt: now
      });
    }

    // Consentimientos — always append; never overwrite a prior consent
    // capture, so the sheet keeps a full history of who consented to what
    // and when, across every (re)submission.
    var consentPairs = [
      ['PERSONAL_DATA', !!consents.personalData],
      ['SENSITIVE_HEALTH_DATA', !!consents.sensitiveHealth],
      ['INTERNAL_IMAGE', !!consents.internalImage],
      ['PUBLIC_IMAGE', !!consents.publicImage],
      ['MARKETING_COMMUNICATIONS', !!consents.marketing]
    ];
    consentPairs.forEach(function (pair) {
      var consentType = pair[0], accepted = pair[1];
      var consentId = newId_('CON');
      appendRow_('Consentimientos', {
        consentId: consentId,
        personId: personId,
        consentType: consentType,
        accepted: accepted,
        acceptedAt: accepted ? now : '',
        policyVersion: REGISTRATION_POLICY_VERSION_,
        captureChannel: REGISTRATION_CAPTURE_CHANNEL_,
        guardianPersonId: guardianPersonId,
        createdAt: now
      });
      writeRegistrationLog_('CONSENT', consentId, 'CONSENT_CAPTURED', personId,
        { consentType: consentType, accepted: accepted });
    });

    writeRegistrationLog_('PERSON', personId, 'REGISTRATION_SUBMITTED', personId,
      { studentId: studentId, duplicate: duplicate });

    return {
      ok: true,
      duplicate: duplicate,
      personId: personId,
      studentId: studentId,
      message: duplicate
        ? 'Ya existe un registro con este documento — actualizamos el perfil de ' + firstName + '.'
        : 'Registro creado para ' + firstName + '. Jonathan o Iván confirmarán tu plan.'
    };
  });
}

/** registration.lookup — duplicate/update UX support. Returns only IDs, never personal data. */
function registrationLookup(data) {
  data = data || {};
  var documentNumber = normalizeDocumentNumber_(data.documentNumber);
  if (!documentNumber) return { found: false, personId: null, studentId: null };
  var persona = findPersonaByDocument_(documentNumber);
  if (!persona) return { found: false, personId: null, studentId: null };
  var student = findIn_('Estudiantes', function (row) { return row.personId === persona.personId; });
  return { found: true, personId: persona.personId, studentId: student ? student.studentId : null };
}

/** registration.recent — feeds Gestión's "Registros recientes". Most recently created first, capped at 20. */
function registrationRecent() {
  var students = readTable_('Estudiantes');
  students.sort(function (a, b) { return String(b.createdAt).localeCompare(String(a.createdAt)); });
  var top = students.slice(0, 20);

  var personasById = {};
  readTable_('Personas').forEach(function (p) { personasById[p.personId] = p; });

  var out = [];
  top.forEach(function (s) {
    var p = personasById[s.personId];
    if (!p) return;
    out.push(toRecentRegistrationDto_(p, s, isMinorFromBirthDate_(dateIso_(p.birthDate))));
  });
  return out;
}

/** registration.detail — "Ver perfil" in Gestión. Not part of the originally-requested three actions; added because Gestión's already-shipped detail view depends on it. */
function registrationDetail(data) {
  data = data || {};
  var studentId = String(data.studentId || '').trim();
  var student = findIn_('Estudiantes', function (row) { return row.studentId === studentId; });
  if (!student) throw new AppError('NOT_FOUND', 'No existe el registro "' + studentId + '"');
  var person = findIn_('Personas', function (row) { return row.personId === student.personId; });
  if (!person) throw new AppError('NOT_FOUND', 'No existe la persona del registro "' + studentId + '"');
  var contact = findIn_('ContactosEmergencia', function (row) { return row.personId === person.personId; });
  var consentRows = readTable_('Consentimientos').filter(function (row) { return row.personId === person.personId; });

  var guardianPersonaRow = null;
  var guardianConsent = consentRows.filter(function (c) { return c.guardianPersonId; })[0];
  if (guardianConsent) {
    guardianPersonaRow = findIn_('Personas', function (row) { return row.personId === guardianConsent.guardianPersonId; });
  }

  return toRegistrationDetailDto_(
    person, student, contact, consentRows, guardianPersonaRow,
    isMinorFromBirthDate_(dateIso_(person.birthDate))
  );
}
