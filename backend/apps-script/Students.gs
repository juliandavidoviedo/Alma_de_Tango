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
  if (!student) throw new AppError('NO_ENCONTRADO', 'Alumno no encontrado');

  var today = todayIso_();

  var packages = readTable_('Paquetes')
    .filter(function (p) {
      return p.alumnoId === studentId &&
             ['ACTIVO', 'CONGELADO'].indexOf(String(p.estado).toUpperCase()) !== -1;
    })
    .map(function (p) {
      var balance = Math.max(0, Number(p.clasesTotales || 0) - Number(p.clasesUsadas || 0));
      var expiry = dateIso_(p.fechaVencimiento);
      return {
        paqueteId: p.paqueteId,
        nombre: packageTypeName_(p.tipoPaqueteId),
        saldo: balance,
        total: Number(p.clasesTotales || 0),
        vence: expiry,
        diasParaVencer: expiry ? daysBetween_(today, expiry) : null,
        vencido: !!(expiry && expiry < today),
        congelado: String(p.estado).toUpperCase() === 'CONGELADO'
      };
    })
    .filter(function (p) { return !p.vencido && p.saldo > 0; });

  packages.sort(function (a, b) { return String(a.vence).localeCompare(String(b.vence)); });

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
  var availableClasses = packages.reduce(function (sum, p) { return sum + p.saldo; }, 0);

  // ------ notices, most urgent first
  var notices = [];
  if (availableClasses === 0) {
    notices.push({ tipo: 'SIN_CLASES', nivel: 'alto',
      mensaje: 'No te quedan clases. Pasa por recepción para recargar.' });
  } else if (packages.length && packages[0].diasParaVencer !== null &&
             packages[0].diasParaVencer <= 7) {
    notices.push({ tipo: 'VENCIMIENTO', nivel: 'medio',
      mensaje: 'Tu paquete vence en ' + packages[0].diasParaVencer + ' días' });
  }
  var anniversary = anniversaryToday_(student);
  if (anniversary) notices.push(anniversary);

  return {
    alumno: {
      alumnoId: student.alumnoId,
      nombre: student.nombre,
      apellido: student.apellido,
      nivel: student.nivel,
      rol: student.rol
    },
    clasesDisponibles: availableClasses,
    paquetes: packages,
    puntos: {
      saldo: pointsBalance_(studentId),
      nivel: tier.nivel,
      etiqueta: tier.etiqueta,
      siguienteNivel: tier.siguienteNivel,
      puntosParaSiguienteNivel: tier.puntosParaSiguiente,
      progreso: tier.progreso,
      descuento: tier.descuento
    },
    racha: { semanasConsecutivas: streak, asistenciasEsteMes: thisMonthCount,
             asistenciasTotales: attendances.length },
    ultimaAsistencia: attendances.length ? String(attendances[0].timestamp) : null,
    proximasClases: upcomingClasses_(3),
    avisos: notices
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
  return {
    tipo: 'ANIVERSARIO', nivel: 'celebracion',
    mensaje: 'Hoy cumples ' + years + (years === 1 ? ' año' : ' años') +
             ' bailando en Alma de Tango'
  };
}

function studentHistory(data, ctx) {
  var studentId = ctx.session.sub;
  var from = data.desde || '2000-01-01';
  var to = data.hasta || '2999-12-31';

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
      return {
        asistenciaId: a.asistenciaId,
        fecha: String(a.timestamp),
        clase: danceClass.nombre || a.claseId,
        profesor: teachers[danceClass.profesorId] || '',
        hora: danceClass.horaInicio ? String(danceClass.horaInicio) : '',
        puntos: Number(a.puntosOtorgados || 0),
        tipoConsumo: a.tipoConsumo,
        estado: a.estado
      };
    });

  items.sort(function (a, b) { return String(b.fecha).localeCompare(String(a.fecha)); });
  return {
    total: items.filter(function (i) { return String(i.estado).toUpperCase() === 'VALIDA'; }).length,
    items: items.slice(0, 200)
  };
}

function studentUpdateProfile(data, ctx) {
  return withLock_(function () {
    var student = findIn_('Alumnos', function (a) { return a.alumnoId === ctx.session.sub; });
    if (!student) throw new AppError('NO_ENCONTRADO', 'Alumno no encontrado');

    // Allowlist: the student cannot touch balances, status or credentials.
    var editable = ['email', 'fechaNacimiento', 'rol', 'aceptaWhatsapp'];
    var changes = {};
    editable.forEach(function (field) {
      if (data[field] !== undefined) changes[field] = data[field];
    });
    if (changes.rol && ['LIDER', 'SEGUIDOR', 'AMBOS'].indexOf(changes.rol) === -1) {
      throw new AppError('DATOS_INVALIDOS', 'Rol de baile inválido');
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
    .map(function (c) {
      return {
        claseId: c.claseId,
        nombre: c.nombre,
        fecha: dateIso_(c.fecha),
        horaInicio: String(c.horaInicio),
        horaFin: String(c.horaFin),
        nivel: c.nivel,
        profesor: teachers[c.profesorId] || '',
        cupoMax: Number(c.cupoMax || 0),
        asistentes: Number(c.asistentes || 0)
      };
    });

  list.sort(function (a, b) {
    return (a.fecha + a.horaInicio).localeCompare(b.fecha + b.horaInicio);
  });
  return limit ? list.slice(0, limit) : list;
}

function scheduleUpcoming(data) {
  var days = Number(data.dias || 7);
  var until = addDays_(todayIso_(), days);
  return {
    clases: upcomingClasses_(null).filter(function (c) { return c.fecha <= until; })
  };
}
