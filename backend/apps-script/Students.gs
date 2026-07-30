/**
 * Students.gs — student portal views.
 *
 * `studentSummary` resolves the whole home screen in a single call: each
 * round-trip to Apps Script costs about half a second, so batching matters more
 * than endpoint purity.
 */

function studentSummary(data, ctx) {
  var studentId = ctx.session.sub;
  var student = findIn_('Alumnos', function (a) { return a.alumnoId === studentId; });
  if (!student) throw new AppError('NOT_FOUND', 'Alumno no encontrado');

  var today = todayIso_();

  var packages = readTable_('Paquetes')
    .filter(function (p) {
      return p.alumnoId === studentId &&
             ['ACTIVO', 'CONGELADO'].indexOf(String(p.estado).toUpperCase()) !== -1;
    })
    .map(function (p) {
      return toPackageDto_(p, packageTypeName_(p.tipoPaqueteId), today);
    })
    .filter(function (p) { return !p.expired && p.balance > 0; });

  packages.sort(function (a, b) {
    return String(a.expiresOn).localeCompare(String(b.expiresOn));
  });

  var attendances = readTable_('Asistencias').filter(function (a) {
    return a.alumnoId === studentId && String(a.estado).toUpperCase() === 'VALIDA';
  });
  attendances.sort(function (a, b) {
    return String(b.timestamp).localeCompare(String(a.timestamp));
  });

  var currentMonth = today.substring(0, 7);
  var thisMonthCount = attendances.filter(function (a) {
    return String(a.timestamp).substring(0, 7) === currentMonth;
  }).length;

  var tier = tierOf_(studentId);
  var streak = streakWeeks_(studentId);
  var availableClasses = packages.reduce(function (sum, p) { return sum + p.balance; }, 0);

  // ------ notices, most urgent first
  var notices = [];
  if (availableClasses === 0) {
    notices.push(toNoticeDto_('NO_CLASSES', 'HIGH',
      'No te quedan clases. Pasa por recepción para recargar.'));
  } else if (packages.length && packages[0].daysUntilExpiry !== null &&
             packages[0].daysUntilExpiry <= 7) {
    notices.push(toNoticeDto_('EXPIRING_SOON', 'MEDIUM',
      'Tu paquete vence en ' + packages[0].daysUntilExpiry + ' días'));
  }
  var anniversary = anniversaryToday_(student);
  if (anniversary) notices.push(anniversary);

  return {
    student: toStudentDto_(student),
    availableClasses: availableClasses,
    packages: packages,
    points: {
      balance: pointsBalance_(studentId),
      tier: tier.tier,
      label: tier.label,
      nextTier: tier.nextTier,
      pointsToNextTier: tier.pointsToNext,
      progress: tier.progress,
      discount: tier.discount
    },
    streak: {
      consecutiveWeeks: streak,
      attendancesThisMonth: thisMonthCount,
      totalAttendances: attendances.length
    },
    lastAttendance: attendances.length ? String(attendances[0].timestamp) : null,
    upcomingClasses: upcomingClasses_(3),
    notices: notices
  };
}

function packageTypeName_(packageTypeId) {
  var type = findIn_('TiposPaquete', function (t) { return t.tipoPaqueteId === packageTypeId; });
  return type ? type.nombre : 'Paquete';
}

function anniversaryToday_(student) {
  var registered = dateIso_(student.fechaRegistro);
  if (!registered) return null;
  var today = todayIso_();
  if (registered.substring(5) !== today.substring(5)) return null;
  var years = Number(today.substring(0, 4)) - Number(registered.substring(0, 4));
  if (years < 1) return null;
  return toNoticeDto_('ANNIVERSARY', 'CELEBRATION',
    'Hoy cumples ' + years + (years === 1 ? ' año' : ' años') +
    ' bailando en Alma de Tango');
}

function studentHistory(data, ctx) {
  var studentId = ctx.session.sub;
  var from = data.from || '2000-01-01';
  var to = data.to || '2999-12-31';

  var classes = {};
  readTable_('Clases').forEach(function (c) { classes[c.claseId] = c; });
  var teachers = {};
  readTable_('Profesores').forEach(function (t) { teachers[t.profesorId] = t.nombre; });

  var items = readTable_('Asistencias')
    .filter(function (a) {
      if (a.alumnoId !== studentId) return false;
      var date = String(a.timestamp).substring(0, 10);
      return date >= from && date <= to;
    })
    .map(function (a) {
      var danceClass = classes[a.claseId] || {};
      return toAttendanceDto_(
        a,
        danceClass.nombre || a.claseId,
        teachers[danceClass.profesorId],
        danceClass.horaInicio ? String(danceClass.horaInicio) : '');
    });

  items.sort(function (a, b) { return String(b.date).localeCompare(String(a.date)); });
  return {
    total: items.filter(function (i) {
      return String(i.status).toUpperCase() === 'VALIDA';
    }).length,
    items: items.slice(0, 200)
  };
}

function studentUpdateProfile(data, ctx) {
  return withLock_(function () {
    var student = findIn_('Alumnos', function (a) { return a.alumnoId === ctx.session.sub; });
    if (!student) throw new AppError('NOT_FOUND', 'Alumno no encontrado');

    // Allowlist mapping API field → sheet column. The student cannot touch
    // balances, status or credentials, and unknown fields are ignored.
    var editable = {
      email: 'email',
      birthDate: 'fechaNacimiento',
      danceRole: 'rol',
      acceptsWhatsapp: 'aceptaWhatsapp'
    };
    var changes = {};
    Object.keys(editable).forEach(function (apiField) {
      if (data[apiField] !== undefined) changes[editable[apiField]] = data[apiField];
    });
    if (changes.rol && ['LIDER', 'SEGUIDOR', 'AMBOS'].indexOf(changes.rol) === -1) {
      throw new AppError('VALIDATION_ERROR', 'Rol de baile inválido');
    }
    if (!Object.keys(changes).length) return { ok: true };

    updateRow_('Alumnos', student._row, changes);
    log_('INFO', ctx.session.sub, 'alumno.actualizarPerfil', changes);
    return { ok: true };
  });
}

/** Upcoming scheduled classes, from today onwards. */
function upcomingClasses_(limit) {
  var today = todayIso_();
  var nowMinutes = minutesOfDay_();
  var teachers = {};
  readTable_('Profesores').forEach(function (t) { teachers[t.profesorId] = t.nombre; });

  var list = readTable_('Clases')
    .filter(function (c) {
      var date = dateIso_(c.fecha);
      if (String(c.estado).toUpperCase() === 'CANCELADA') return false;
      if (date > today) return true;
      if (date < today) return false;
      return timeToMinutes_(c.horaFin) >= nowMinutes;
    })
    .map(function (c) { return toClassDto_(c, teachers[c.profesorId]); });

  list.sort(function (a, b) {
    return (a.date + a.startTime).localeCompare(b.date + b.startTime);
  });
  return limit ? list.slice(0, limit) : list;
}

function scheduleUpcoming(data) {
  var days = Number(data.days || 7);
  var until = addDays_(todayIso_(), days);
  return {
    classes: upcomingClasses_(null).filter(function (c) { return c.date <= until; })
  };
}
