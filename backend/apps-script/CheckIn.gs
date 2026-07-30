/**
 * CheckIn.gs — rotating code and attendance recording.
 *
 * The code is a homegrown TOTP: HMAC(secret, 90-second window) truncated to six
 * digits. The current and previous windows are both accepted, to tolerate clock
 * skew and the time the student takes to scan.
 */

var QR_WINDOW_SECONDS = 90;

function codeForWindow_(window) {
  var digest = hmac_('qr|' + window, config_('SECRETO_QR'));
  var value = parseInt(digest.substring(0, 8), 16) % 1000000;
  var code = String(value);
  while (code.length < 6) code = '0' + code;
  return code;
}

function currentWindow_() {
  return Math.floor(Date.now() / 1000 / QR_WINDOW_SECONDS);
}

function isValidCode_(code) {
  var window = currentWindow_();
  return safeEquals_(code, codeForWindow_(window)) ||
         safeEquals_(code, codeForWindow_(window - 1));
}

function checkinCurrentCode() {
  var window = currentWindow_();
  var elapsed = Math.floor(Date.now() / 1000) % QR_WINDOW_SECONDS;
  var open = classInProgress_();
  return {
    code: codeForWindow_(window),
    secondsRemaining: QR_WINDOW_SECONDS - elapsed,
    classInProgress: open ? toOpenClassDto_(open) : null
  };
}

/** Internal open-class object → API shape. Drops `_row`, which never ships. */
function toOpenClassDto_(open) {
  return {
    classId: open.claseId,
    name: open.nombre,
    date: open.fecha,
    startTime: open.horaInicio,
    teacherId: open.profesorId
  };
}

/**
 * The class open right now: EN_CURSO, today, and inside the configured time
 * window. Returns null when there is none.
 */
function classInProgress_() {
  var today = todayIso_();
  var minutes = minutesOfDay_();
  var before = configNumber_('VENTANA_CHECKIN_ANTES_MIN', 20);
  var after = configNumber_('VENTANA_CHECKIN_DESPUES_MIN', 10);

  var candidates = readTable_('Clases').filter(function (c) {
    if (dateIso_(c.fecha) !== today) return false;
    if (String(c.estado).toUpperCase() !== 'EN_CURSO') return false;
    var start = timeToMinutes_(c.horaInicio);
    var end = timeToMinutes_(c.horaFin);
    if (start === null || end === null) return false;
    return minutes >= (start - before) && minutes <= (end + after);
  });

  if (!candidates.length) return null;

  // With overlapping classes, the one starting closest to now wins.
  candidates.sort(function (a, b) {
    return Math.abs(timeToMinutes_(a.horaInicio) - minutes) -
           Math.abs(timeToMinutes_(b.horaInicio) - minutes);
  });
  var chosen = candidates[0];
  return {
    claseId: chosen.claseId,
    nombre: chosen.nombre,
    fecha: dateIso_(chosen.fecha),
    horaInicio: String(chosen.horaInicio),
    profesorId: chosen.profesorId,
    _row: chosen._row
  };
}

/**
 * Picks the package to draw from: active, with balance, not expired, closest
 * expiry first, so the student loses no money.
 */
function packageToConsume_(studentId) {
  var today = todayIso_();
  var candidates = readTable_('Paquetes').filter(function (p) {
    if (p.alumnoId !== studentId) return false;
    if (['ACTIVO', 'CONGELADO'].indexOf(String(p.estado).toUpperCase()) === -1) return false;
    var balance = Number(p.clasesTotales || 0) - Number(p.clasesUsadas || 0);
    if (balance <= 0) return false;
    var expiry = dateIso_(p.fechaVencimiento);
    return !expiry || expiry >= today;
  });
  if (!candidates.length) return null;
  candidates.sort(function (a, b) {
    return String(dateIso_(a.fechaVencimiento)).localeCompare(String(dateIso_(b.fechaVencimiento)));
  });
  return candidates[0];
}

function checkinCreate(data, ctx) {
  var code = String(data.code || '').replace(/\D/g, '');
  if (code.length !== 6) {
    throw new AppError('VALIDATION_ERROR', 'El código debe tener 6 dígitos');
  }
  if (!isValidCode_(code)) {
    throw new AppError('INVALID_QR_CODE', 'Ese código ya expiró, pide el nuevo a recepción');
  }
  return recordAttendance_(ctx.session.sub, null, 'QR', ctx.session.sub);
}

/**
 * Core of attendance recording. Used by the student check-in and by the front
 * desk manual one.
 *
 * It never turns anyone away for lack of balance: it records SIN_PAQUETE and
 * returns it as a warning, so the front desk resolves it at the counter.
 */
function recordAttendance_(studentId, forcedClassId, method, recordedBy) {
  return withLock_(function () {
    var student = findIn_('Alumnos', function (a) { return a.alumnoId === studentId; });
    if (!student) throw new AppError('NOT_FOUND', 'Alumno no encontrado');

    var danceClass;
    if (forcedClassId) {
      var found = findIn_('Clases', function (c) { return c.claseId === forcedClassId; });
      if (!found) throw new AppError('NOT_FOUND', 'Clase no encontrada');
      danceClass = {
        claseId: found.claseId,
        nombre: found.nombre,
        horaInicio: String(found.horaInicio),
        _row: found._row
      };
    } else {
      danceClass = classInProgress_();
      if (!danceClass) {
        throw new AppError('CLASS_UNAVAILABLE', 'No hay ninguna clase abierta en este momento');
      }
    }

    var duplicate = findIn_('Asistencias', function (a) {
      return a.alumnoId === studentId && a.claseId === danceClass.claseId &&
             String(a.estado).toUpperCase() === 'VALIDA';
    });
    if (duplicate) throw new AppError('ALREADY_CHECKED_IN', 'Ya registraste esta clase');

    var studentPackage = packageToConsume_(studentId);
    var consumptionType = studentPackage ? 'PAQUETE' : 'SIN_PAQUETE';

    if (studentPackage) {
      var used = Number(studentPackage.clasesUsadas || 0) + 1;
      var total = Number(studentPackage.clasesTotales || 0);
      updateRow_('Paquetes', studentPackage._row, {
        clasesUsadas: used,
        estado: (total - used) <= 0 ? 'AGOTADO' : String(studentPackage.estado).toUpperCase()
      });
    }

    var attendanceId = nextId_('Asistencias', 'asistenciaId', 'AS-', 6);
    var basePoints = configNumber_('PUNTOS_POR_ASISTENCIA', 10);

    appendRow_('Asistencias', {
      asistenciaId: attendanceId,
      timestamp: nowIso_(),
      alumnoId: studentId,
      claseId: danceClass.claseId,
      paqueteId: studentPackage ? studentPackage.paqueteId : '',
      metodo: method,
      tipoConsumo: consumptionType,
      registradoPor: recordedBy,
      puntosOtorgados: basePoints,
      estado: 'VALIDA',
      motivoAnulacion: ''
    });

    grantPoints_(studentId, basePoints, 'ASISTENCIA', attendanceId,
                 'Asistencia a ' + danceClass.nombre);

    var bonus = evaluateStreak_(studentId);

    var classRow = findIn_('Clases', function (c) { return c.claseId === danceClass.claseId; });
    if (classRow) {
      updateRow_('Clases', classRow._row,
        { asistentes: Number(classRow.asistentes || 0) + 1 });
    }

    // The student's total balance, not just the consumed package's.
    var balance = classBalance_(studentId);

    log_('INFO', recordedBy, 'checkin',
         studentId + ' → ' + danceClass.claseId + ' (' + consumptionType + ')');

    return {
      attendanceId: attendanceId,
      danceClass: {
        classId: danceClass.claseId,
        name: danceClass.nombre,
        time: danceClass.horaInicio
      },
      consumptionType: consumptionType,
      remainingClasses: balance,
      earnedPoints: basePoints,
      bonus: bonus,
      notice: studentPackage ? null : 'No tienes clases disponibles, acércate a recepción',
      message: studentPackage
        ? '¡Bienvenid@, ' + student.nombre + '! Te ' +
          (balance === 1 ? 'queda 1 clase' : 'quedan ' + balance + ' clases') + '.'
        : 'Registrado, ' + student.nombre + '. Pasa por recepción para recargar.'
    };
  });
}

/** Sum of balances across all of the student's live packages. */
function classBalance_(studentId) {
  var today = todayIso_();
  var total = 0;
  readTable_('Paquetes').forEach(function (p) {
    if (p.alumnoId !== studentId) return;
    if (['ACTIVO', 'CONGELADO'].indexOf(String(p.estado).toUpperCase()) === -1) return;
    var expiry = dateIso_(p.fechaVencimiento);
    if (expiry && expiry < today) return;
    total += Math.max(0, Number(p.clasesTotales || 0) - Number(p.clasesUsadas || 0));
  });
  return total;
}
