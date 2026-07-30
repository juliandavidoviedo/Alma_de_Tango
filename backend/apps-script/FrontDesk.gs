/**
 * FrontDesk.gs — everything the counter does.
 *
 * Principle: the front desk can do and undo anything the student can. Nothing
 * is deleted; voiding means writing a new record.
 */

function deskSearchStudent(data) {
  var query = String(data.q || '').trim().toLowerCase();
  if (query.length < 2) return { resultados: [] };
  var digits = query.replace(/\D/g, '');

  var results = readTable_('Alumnos').filter(function (a) {
    var fullName = (String(a.nombre) + ' ' + String(a.apellido)).toLowerCase();
    var phone = String(a.telefono).replace(/\D/g, '');
    return fullName.indexOf(query) !== -1 || (digits && phone.indexOf(digits) !== -1);
  }).slice(0, 20).map(function (a) {
    return {
      alumnoId: a.alumnoId,
      nombre: a.nombre + ' ' + a.apellido,
      telefono: String(a.telefono),
      estado: a.estado,
      nivel: a.nivel,
      clasesDisponibles: classBalance_(a.alumnoId),
      puntos: Number(a.puntosSaldo || 0)
    };
  });
  return { resultados: results };
}

function deskStudentProfile(data) {
  var student = findIn_('Alumnos', function (a) { return a.alumnoId === data.alumnoId; });
  if (!student) throw new AppError('NO_ENCONTRADO', 'Alumno no encontrado');

  var packages = readTable_('Paquetes')
    .filter(function (p) { return p.alumnoId === student.alumnoId; })
    .map(function (p) {
      return {
        paqueteId: p.paqueteId,
        nombre: packageTypeName_(p.tipoPaqueteId),
        total: Number(p.clasesTotales || 0),
        usadas: Number(p.clasesUsadas || 0),
        saldo: Number(p.clasesTotales || 0) - Number(p.clasesUsadas || 0),
        compra: dateIso_(p.fechaCompra),
        vence: dateIso_(p.fechaVencimiento),
        valorPagado: Number(p.valorPagado || 0),
        estado: p.estado
      };
    });
  packages.sort(function (a, b) { return String(b.compra).localeCompare(String(a.compra)); });

  var classes = {};
  readTable_('Clases').forEach(function (c) { classes[c.claseId] = c; });

  var attendances = readTable_('Asistencias')
    .filter(function (a) { return a.alumnoId === student.alumnoId; })
    .map(function (a) {
      return {
        asistenciaId: a.asistenciaId,
        fecha: String(a.timestamp),
        clase: (classes[a.claseId] || {}).nombre || a.claseId,
        metodo: a.metodo,
        tipoConsumo: a.tipoConsumo,
        estado: a.estado
      };
    });
  attendances.sort(function (a, b) { return String(b.fecha).localeCompare(String(a.fecha)); });

  var tier = tierOf_(student.alumnoId);
  return {
    alumno: {
      alumnoId: student.alumnoId,
      nombre: student.nombre,
      apellido: student.apellido,
      telefono: String(student.telefono),
      email: student.email,
      nivel: student.nivel,
      rolBaile: student.rol,
      estado: student.estado,
      fechaRegistro: dateIso_(student.fechaRegistro),
      notas: student.notas
    },
    clasesDisponibles: classBalance_(student.alumnoId),
    puntos: { saldo: pointsBalance_(student.alumnoId), nivel: tier.nivel, etiqueta: tier.etiqueta },
    racha: streakWeeks_(student.alumnoId),
    paquetes: packages,
    asistencias: attendances.slice(0, 20)
  };
}

function deskCreateStudent(data, ctx) {
  return withLock_(function () {
    var phone = String(data.telefono || '').replace(/\D/g, '');
    if (!/^57\d{10}$/.test(phone)) {
      throw new AppError('DATOS_INVALIDOS', 'El teléfono debe ser 57 + 10 dígitos');
    }
    if (!data.nombre || !data.apellido) {
      throw new AppError('DATOS_INVALIDOS', 'Faltan nombre o apellido');
    }
    var existing = findIn_('Alumnos', function (a) {
      return String(a.telefono).replace(/\D/g, '') === phone;
    });
    if (existing) {
      throw new AppError('DATOS_INVALIDOS',
        'Ya existe un alumno con ese teléfono: ' + existing.nombre + ' ' + existing.apellido);
    }

    var studentId = nextId_('Alumnos', 'alumnoId', 'AL-', 4);
    var pin = generatePin_(4);
    var salt = newSalt_();

    appendRow_('Alumnos', {
      alumnoId: studentId,
      nombre: String(data.nombre).trim(),
      apellido: String(data.apellido).trim(),
      telefono: phone,
      email: data.email || '',
      fechaNacimiento: data.fechaNacimiento || '',
      rol: data.rolBaile || 'AMBOS',
      nivel: data.nivel || 'INICIAL',
      fechaRegistro: todayIso_(),
      estado: 'ACTIVO',
      pinHash: hashPin_(pin, salt),
      pinSalt: salt,
      puntosSaldo: 0,
      referidoPor: data.referidoPor || '',
      consentimientoDatos: data.consentimientoDatos === true,
      aceptaWhatsapp: data.aceptaWhatsapp === true,
      notas: data.notas || ''
    });

    log_('INFO', ctx.session.sub, 'recepcion.crearAlumno', studentId);

    var message = '¡Bienvenid@ a Alma de Tango, ' + data.nombre + '! ' +
      'Ya puedes ver tus clases y puntos en nuestro portal. ' +
      'Entra con tu teléfono y este PIN: ' + pin;

    return {
      alumnoId: studentId,
      pin: pin,                     // shown once, never stored in clear text
      whatsappUrl: 'https://wa.me/' + phone + '?text=' + encodeURIComponent(message)
    };
  });
}

function deskSellPackage(data, ctx) {
  return withLock_(function () {
    var student = findIn_('Alumnos', function (a) { return a.alumnoId === data.alumnoId; });
    if (!student) throw new AppError('NO_ENCONTRADO', 'Alumno no encontrado');

    var type = findIn_('TiposPaquete', function (t) {
      return t.tipoPaqueteId === data.tipoPaqueteId && t.activo === true;
    });
    if (!type) throw new AppError('NO_ENCONTRADO', 'Tipo de paquete no válido');

    var amount = Number(data.valorPagado);
    if (!(amount >= 0)) throw new AppError('DATOS_INVALIDOS', 'Valor pagado inválido');

    var packageId = nextId_('Paquetes', 'paqueteId', 'PQ-', 4);
    var expiry = addDays_(todayIso_(), Number(type.vigenciaDias || 30));

    appendRow_('Paquetes', {
      paqueteId: packageId,
      alumnoId: student.alumnoId,
      tipoPaqueteId: type.tipoPaqueteId,
      clasesTotales: Number(type.clases || 0),
      clasesUsadas: 0,
      fechaCompra: todayIso_(),
      fechaVencimiento: expiry,
      diasCongelado: 0,
      valorPagado: amount,
      estado: 'ACTIVO',
      vendidoPor: ctx.session.sub,
      notas: data.notas || ''
    });

    var paymentId = nextId_('Pagos', 'pagoId', 'PG-', 4);
    appendRow_('Pagos', {
      pagoId: paymentId,
      fecha: todayIso_(),
      alumnoId: student.alumnoId,
      paqueteId: packageId,
      concepto: 'PAQUETE',
      monto: amount,
      medio: data.medio || 'EFECTIVO',
      referencia: data.referencia || '',
      recibidoPor: ctx.session.sub,
      estado: 'CONFIRMADO'
    });

    var purchasePoints = Number(type.puntosPorCompra || 0);
    if (purchasePoints) {
      grantPoints_(student.alumnoId, purchasePoints, 'COMPRA', packageId,
                   'Compra de ' + type.nombre);
    }
    payReferralIfDue_(student);

    log_('INFO', ctx.session.sub, 'recepcion.venderPaquete',
         packageId + ' ' + student.alumnoId + ' $' + amount);

    var balance = classBalance_(student.alumnoId);
    var message = 'Hola ' + student.nombre + ', registramos tu ' + type.nombre +
      '. Tienes ' + balance + ' clases disponibles hasta el ' + expiry + '.';

    return {
      paqueteId: packageId,
      pagoId: paymentId,
      clasesAgregadas: Number(type.clases || 0),
      clasesDisponibles: balance,
      vence: expiry,
      puntosOtorgados: purchasePoints,
      whatsappUrl: 'https://wa.me/' + String(student.telefono).replace(/\D/g, '') +
                   '?text=' + encodeURIComponent(message)
    };
  });
}

/** The referral is paid when the referred student buys their FIRST package, once. */
function payReferralIfDue_(student) {
  if (!student.referidoPor) return;
  var alreadyPaid = findIn_('Puntos', function (m) {
    return m.motivo === 'REFERIDO' && m.referenciaId === student.alumnoId;
  });
  if (alreadyPaid) return;

  var purchases = readTable_('Paquetes').filter(function (p) {
    return p.alumnoId === student.alumnoId &&
           String(p.estado).toUpperCase() !== 'ANULADO';
  });
  if (purchases.length !== 1) return;   // only on the first one

  grantPoints_(student.referidoPor, configNumber_('PUNTOS_REFERIDO', 150), 'REFERIDO',
               student.alumnoId,
               'Trajiste a ' + student.nombre + ' ' + student.apellido);
}

function deskManualCheckin(data, ctx) {
  if (!data.alumnoId) throw new AppError('DATOS_INVALIDOS', 'Falta el alumno');
  return recordAttendance_(data.alumnoId, data.claseId || null, 'MANUAL', ctx.session.sub);
}

function deskVoidAttendance(data, ctx) {
  return withLock_(function () {
    var reason = String(data.motivo || '').trim();
    if (!reason) throw new AppError('DATOS_INVALIDOS', 'Se requiere un motivo');

    var attendance = findIn_('Asistencias', function (a) {
      return a.asistenciaId === data.asistenciaId;
    });
    if (!attendance) throw new AppError('NO_ENCONTRADO', 'Asistencia no encontrada');
    if (String(attendance.estado).toUpperCase() === 'ANULADA') {
      throw new AppError('DATOS_INVALIDOS', 'Esa asistencia ya está anulada');
    }

    updateRow_('Asistencias', attendance._row, {
      estado: 'ANULADA',
      motivoAnulacion: reason + ' (' + ctx.session.sub + ' ' + nowIso_() + ')'
    });

    // Give the class back to the package it came from.
    if (attendance.paqueteId) {
      var studentPackage = findIn_('Paquetes', function (p) {
        return p.paqueteId === attendance.paqueteId;
      });
      if (studentPackage) {
        var used = Math.max(0, Number(studentPackage.clasesUsadas || 0) - 1);
        var status = String(studentPackage.estado).toUpperCase();
        if (status === 'AGOTADO') status = 'ACTIVO';
        updateRow_('Paquetes', studentPackage._row, { clasesUsadas: used, estado: status });
      }
    }

    // Reverse the points with a negative movement, not by deleting the original.
    var points = Number(attendance.puntosOtorgados || 0);
    if (points) {
      grantPoints_(attendance.alumnoId, -points, 'AJUSTE', attendance.asistenciaId,
                   'Anulación de asistencia', ctx.session.sub);
    }

    var danceClass = findIn_('Clases', function (c) { return c.claseId === attendance.claseId; });
    if (danceClass) {
      updateRow_('Clases', danceClass._row,
        { asistentes: Math.max(0, Number(danceClass.asistentes || 0) - 1) });
    }

    log_('WARN', ctx.session.sub, 'recepcion.anularAsistencia',
         attendance.asistenciaId + ': ' + reason);
    return { ok: true, clasesDisponibles: classBalance_(attendance.alumnoId) };
  });
}

function deskFreezePackage(data, ctx) {
  return withLock_(function () {
    var days = Number(data.dias || 0);
    if (!(days > 0 && days <= 180)) {
      throw new AppError('DATOS_INVALIDOS',
        'Los días de congelamiento deben estar entre 1 y 180');
    }
    var studentPackage = findIn_('Paquetes', function (p) { return p.paqueteId === data.paqueteId; });
    if (!studentPackage) throw new AppError('NO_ENCONTRADO', 'Paquete no encontrado');

    var newExpiry = addDays_(dateIso_(studentPackage.fechaVencimiento), days);
    updateRow_('Paquetes', studentPackage._row, {
      fechaVencimiento: newExpiry,
      diasCongelado: Number(studentPackage.diasCongelado || 0) + days,
      notas: String(studentPackage.notas || '') + ' | +' + days + 'd: ' +
             (data.motivo || 'congelamiento')
    });

    log_('INFO', ctx.session.sub, 'recepcion.congelarPaquete',
         studentPackage.paqueteId + ' +' + days + 'd');
    return { paqueteId: studentPackage.paqueteId, nuevaFechaVencimiento: newExpiry };
  });
}

function deskLiveRoom() {
  var danceClass = classInProgress_();
  if (!danceClass) return { clase: null, asistentes: [] };

  var students = {};
  readTable_('Alumnos').forEach(function (a) { students[a.alumnoId] = a; });

  var attendees = readTable_('Asistencias')
    .filter(function (a) {
      return a.claseId === danceClass.claseId && String(a.estado).toUpperCase() === 'VALIDA';
    })
    .map(function (a) {
      var student = students[a.alumnoId] || {};
      return {
        asistenciaId: a.asistenciaId,
        alumnoId: a.alumnoId,
        nombre: (student.nombre || '?') + ' ' + (student.apellido || ''),
        hora: String(a.timestamp).substring(11, 16),
        metodo: a.metodo,
        tipoConsumo: a.tipoConsumo,
        alerta: a.tipoConsumo === 'SIN_PAQUETE',
        clasesRestantes: classBalance_(a.alumnoId)
      };
    });

  attendees.sort(function (a, b) { return b.hora.localeCompare(a.hora); });
  return { clase: danceClass, total: attendees.length, asistentes: attendees };
}

function deskOpenClass(data, ctx) {
  return setClassStatus_(data.claseId, 'EN_CURSO', ctx);
}

function deskCloseClass(data, ctx) {
  return setClassStatus_(data.claseId, 'FINALIZADA', ctx);
}

function setClassStatus_(classId, status, ctx) {
  return withLock_(function () {
    var danceClass = findIn_('Clases', function (c) { return c.claseId === classId; });
    if (!danceClass) throw new AppError('NO_ENCONTRADO', 'Clase no encontrada');
    updateRow_('Clases', danceClass._row, { estado: status });
    log_('INFO', ctx.session.sub, 'clase.' + status, classId);
    return { claseId: classId, estado: status };
  });
}

function deskApproveRedemption(data, ctx) {
  return withLock_(function () {
    var redemption = findIn_('Canjes', function (c) { return c.canjeId === data.canjeId; });
    if (!redemption) throw new AppError('NO_ENCONTRADO', 'Canje no encontrado');
    if (String(redemption.estado).toUpperCase() !== 'PENDIENTE') {
      throw new AppError('DATOS_INVALIDOS', 'Ese canje ya fue procesado');
    }

    var reward = findIn_('Premios', function (p) { return p.premioId === redemption.premioId; });
    if (!reward) throw new AppError('NO_ENCONTRADO', 'Premio no encontrado');
    if (Number(reward.stock || 0) <= 0) {
      throw new AppError('NO_ENCONTRADO', 'Ese premio se agotó');
    }

    // Revalidate the balance: it may have changed between request and handover.
    var cost = Number(redemption.costoPuntos || 0);
    var balance = pointsBalance_(redemption.alumnoId);
    if (balance < cost) {
      throw new AppError('SALDO_INSUFICIENTE', 'El alumno ya no tiene puntos suficientes');
    }

    grantPoints_(redemption.alumnoId, -cost, 'CANJE', redemption.canjeId,
                 'Canje: ' + reward.nombre, ctx.session.sub);
    updateRow_('Premios', reward._row, { stock: Number(reward.stock) - 1 });
    updateRow_('Canjes', redemption._row, {
      estado: 'ENTREGADO',
      aprobadoPor: ctx.session.sub
    });

    log_('INFO', ctx.session.sub, 'recepcion.aprobarCanje', redemption.canjeId);
    return { canjeId: redemption.canjeId, saldoRestante: pointsBalance_(redemption.alumnoId) };
  });
}
