/**
 * Admin.gs — KPIs, churn risk and accounting export.
 *
 * The indicator that matters most here is deferred revenue: money collected for
 * classes not yet delivered. See docs/06-comercial-y-contable.md.
 */

function adminKpis(data) {
  var month = String(data.mes || todayIso_().substring(0, 7));   // 'YYYY-MM'
  var previous = previousMonth_(month);

  return {
    mes: month,
    actual: monthKpis_(month),
    anterior: monthKpis_(previous),
    ingresoDiferido: deferredRevenue_(),
    ocupacionPorClase: occupancyByClass_(month)
  };
}

function monthKpis_(month) {
  var payments = readTable_('Pagos').filter(function (p) {
    return dateIso_(p.fecha).substring(0, 7) === month &&
           String(p.estado).toUpperCase() === 'CONFIRMADO';
  });
  var cash = payments.reduce(function (sum, p) { return sum + Number(p.monto || 0); }, 0);

  var byMethod = {};
  var byConcept = {};
  payments.forEach(function (p) {
    var method = String(p.medio || 'OTRO').toUpperCase();
    var concept = String(p.concepto || 'OTRO').toUpperCase();
    byMethod[method] = (byMethod[method] || 0) + Number(p.monto || 0);
    byConcept[concept] = (byConcept[concept] || 0) + Number(p.monto || 0);
  });

  var packages = {};
  readTable_('Paquetes').forEach(function (p) { packages[p.paqueteId] = p; });

  var attendances = readTable_('Asistencias').filter(function (a) {
    return String(a.timestamp).substring(0, 7) === month &&
           String(a.estado).toUpperCase() === 'VALIDA';
  });

  // Recognized revenue: unit value of the class actually delivered.
  var recognized = 0;
  attendances.forEach(function (a) {
    var studentPackage = packages[a.paqueteId];
    if (!studentPackage) return;
    var total = Number(studentPackage.clasesTotales || 0);
    if (total > 0) recognized += Number(studentPackage.valorPagado || 0) / total;
  });

  var activeSet = {};
  attendances.forEach(function (a) { activeSet[a.alumnoId] = true; });

  var signups = readTable_('Alumnos').filter(function (a) {
    return dateIso_(a.fechaRegistro).substring(0, 7) === month;
  }).length;

  var classesDelivered = readTable_('Clases').filter(function (c) {
    return dateIso_(c.fecha).substring(0, 7) === month &&
           String(c.estado).toUpperCase() === 'FINALIZADA';
  }).length;

  var packagesSold = readTable_('Paquetes').filter(function (p) {
    return dateIso_(p.fechaCompra).substring(0, 7) === month &&
           String(p.estado).toUpperCase() !== 'ANULADO';
  }).length;

  var attendanceCount = attendances.length;
  var activeCount = Object.keys(activeSet).length;

  return {
    caja: Math.round(cash),
    ingresoReconocido: Math.round(recognized),
    cajaPorMedio: byMethod,
    cajaPorConcepto: byConcept,
    alumnosActivos: activeCount,
    altas: signups,
    asistencias: attendanceCount,
    clasesDictadas: classesDelivered,
    paquetesVendidos: packagesSold,
    ticketPromedio: packagesSold ? Math.round(cash / packagesSold) : 0,
    ingresoPorAlumnoActivo: activeCount ? Math.round(cash / activeCount) : 0,
    asistenciasPorAlumno: activeCount
      ? Math.round((attendanceCount / activeCount) * 10) / 10
      : 0
  };
}

/** Σ (balance × unit value) over live packages. A liability, not an asset. */
function deferredRevenue_() {
  var today = todayIso_();
  var amount = 0, classes = 0;
  readTable_('Paquetes').forEach(function (p) {
    if (['ACTIVO', 'CONGELADO'].indexOf(String(p.estado).toUpperCase()) === -1) return;
    var expiry = dateIso_(p.fechaVencimiento);
    if (expiry && expiry < today) return;
    var total = Number(p.clasesTotales || 0);
    if (total <= 0) return;
    var balance = Math.max(0, total - Number(p.clasesUsadas || 0));
    amount += balance * (Number(p.valorPagado || 0) / total);
    classes += balance;
  });
  return { monto: Math.round(amount), clasesPendientes: classes };
}

function occupancyByClass_(month) {
  var totals = {};
  readTable_('Clases').forEach(function (c) {
    if (dateIso_(c.fecha).substring(0, 7) !== month) return;
    if (String(c.estado).toUpperCase() === 'CANCELADA') return;
    var key = String(c.nombre) + ' · ' + String(c.horaInicio).substring(0, 5);
    if (!totals[key]) totals[key] = { clase: key, sesiones: 0, asistentes: 0, cupo: 0 };
    totals[key].sesiones += 1;
    totals[key].asistentes += Number(c.asistentes || 0);
    totals[key].cupo += Number(c.cupoMax || 0);
  });

  return Object.keys(totals).map(function (key) {
    var row = totals[key];
    row.promedioAsistentes = row.sesiones
      ? Math.round((row.asistentes / row.sesiones) * 10) / 10
      : 0;
    row.ocupacion = row.cupo ? Math.round((row.asistentes / row.cupo) * 100) : 0;
    return row;
  }).sort(function (a, b) { return b.ocupacion - a.ocupacion; });
}

/**
 * Students with paid unused classes who have not shown up in a while.
 * This is the week's call list.
 */
function adminStudentsAtRisk() {
  var threshold = configNumber_('DIAS_RIESGO_FUGA', 21);
  var today = todayIso_();

  var lastSeen = {};
  readTable_('Asistencias').forEach(function (a) {
    if (String(a.estado).toUpperCase() !== 'VALIDA') return;
    var date = String(a.timestamp).substring(0, 10);
    if (!lastSeen[a.alumnoId] || date > lastSeen[a.alumnoId]) lastSeen[a.alumnoId] = date;
  });

  var list = [];
  readTable_('Alumnos').forEach(function (student) {
    if (String(student.estado).toUpperCase() !== 'ACTIVO') return;
    var balance = classBalance_(student.alumnoId);
    if (balance <= 0) return;

    var reference = lastSeen[student.alumnoId] || dateIso_(student.fechaRegistro);
    var daysAway = daysBetween_(reference, today);
    if (daysAway === null || daysAway < threshold) return;

    var message = 'Hola ' + student.nombre + ', te extrañamos en Alma de Tango. ' +
      'Todavía tienes ' + balance + (balance === 1 ? ' clase' : ' clases') +
      ' disponibles. ¿Te esperamos esta semana?';

    list.push({
      alumnoId: student.alumnoId,
      nombre: student.nombre + ' ' + student.apellido,
      telefono: String(student.telefono),
      diasSinVenir: daysAway,
      ultimaAsistencia: lastSeen[student.alumnoId] || null,
      clasesDisponibles: balance,
      whatsappUrl: 'https://wa.me/' + String(student.telefono).replace(/\D/g, '') +
                   '?text=' + encodeURIComponent(message)
    });
  });

  list.sort(function (a, b) { return b.diasSinVenir - a.diasSinVenir; });
  return { dias: threshold, total: list.length, alumnos: list };
}

/** Month revenue detail, ready to hand to the accountant. */
function adminExportAccounting(data) {
  var month = String(data.mes || todayIso_().substring(0, 7));
  var studentNames = {};
  readTable_('Alumnos').forEach(function (a) {
    studentNames[a.alumnoId] = a.nombre + ' ' + a.apellido;
  });

  var rows = readTable_('Pagos')
    .filter(function (p) { return dateIso_(p.fecha).substring(0, 7) === month; })
    .map(function (p) {
      return {
        pagoId: p.pagoId,
        fecha: dateIso_(p.fecha),
        alumno: studentNames[p.alumnoId] || p.alumnoId,
        concepto: p.concepto,
        paqueteId: p.paqueteId || '',
        monto: Number(p.monto || 0),
        medio: p.medio,
        referencia: p.referencia || '',
        estado: p.estado
      };
    });

  rows.sort(function (a, b) { return a.fecha.localeCompare(b.fecha); });

  var columns = ['pagoId', 'fecha', 'alumno', 'concepto', 'paqueteId', 'monto',
                 'medio', 'referencia', 'estado'];
  var csv = [columns.join(',')].concat(rows.map(function (row) {
    return columns.map(function (c) {
      return '"' + String(row[c]).replace(/"/g, '""') + '"';
    }).join(',');
  })).join('\n');

  return {
    mes: month,
    total: rows.reduce(function (sum, row) {
      return sum + (String(row.estado).toUpperCase() === 'CONFIRMADO' ? row.monto : 0);
    }, 0),
    filas: rows,
    csv: csv
  };
}

function previousMonth_(month) {
  var year = Number(month.substring(0, 4));
  var index = Number(month.substring(5, 7)) - 1;
  if (index === 0) { index = 12; year -= 1; }
  return year + '-' + (index < 10 ? '0' + index : index);
}
