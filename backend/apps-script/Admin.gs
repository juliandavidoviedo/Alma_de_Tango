/**
 * Admin.gs — KPIs, churn risk and accounting export.
 *
 * The indicator that matters most here is deferred revenue: money collected for
 * classes not yet delivered. See docs/06-comercial-y-contable.md.
 */

function adminKpis(data) {
  var month = String(data.month || todayIso_().substring(0, 7));   // 'YYYY-MM'
  var previous = previousMonth_(month);

  return {
    month: month,
    current: monthKpis_(month),
    previous: monthKpis_(previous),
    deferredRevenue: deferredRevenue_(),
    occupancyByClass: occupancyByClass_(month)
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
    cash: Math.round(cash),
    recognizedRevenue: Math.round(recognized),
    cashByMethod: byMethod,
    cashByConcept: byConcept,
    activeStudents: activeCount,
    signups: signups,
    attendances: attendanceCount,
    classesDelivered: classesDelivered,
    packagesSold: packagesSold,
    averageTicket: packagesSold ? Math.round(cash / packagesSold) : 0,
    revenuePerActiveStudent: activeCount ? Math.round(cash / activeCount) : 0,
    attendancesPerStudent: activeCount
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
  return { amount: Math.round(amount), pendingClasses: classes };
}

function occupancyByClass_(month) {
  var totals = {};
  readTable_('Clases').forEach(function (c) {
    if (dateIso_(c.fecha).substring(0, 7) !== month) return;
    if (String(c.estado).toUpperCase() === 'CANCELADA') return;
    var key = String(c.nombre) + ' · ' + String(c.horaInicio).substring(0, 5);
    if (!totals[key]) {
      totals[key] = { className: key, sessions: 0, attendees: 0, capacity: 0 };
    }
    totals[key].sessions += 1;
    totals[key].attendees += Number(c.asistentes || 0);
    totals[key].capacity += Number(c.cupoMax || 0);
  });

  return Object.keys(totals).map(function (key) {
    var row = totals[key];
    row.averageAttendees = row.sessions
      ? Math.round((row.attendees / row.sessions) * 10) / 10
      : 0;
    row.occupancy = row.capacity ? Math.round((row.attendees / row.capacity) * 100) : 0;
    return row;
  }).sort(function (a, b) { return b.occupancy - a.occupancy; });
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
      studentId: student.alumnoId,
      name: student.nombre + ' ' + student.apellido,
      phone: String(student.telefono),
      daysAbsent: daysAway,
      lastAttendance: lastSeen[student.alumnoId] || null,
      availableClasses: balance,
      whatsappUrl: 'https://wa.me/' + String(student.telefono).replace(/\D/g, '') +
                   '?text=' + encodeURIComponent(message)
    });
  });

  list.sort(function (a, b) { return b.daysAbsent - a.daysAbsent; });
  return { days: threshold, total: list.length, students: list };
}

/** Month revenue detail, ready to hand to the accountant. */
function adminExportAccounting(data) {
  var month = String(data.month || todayIso_().substring(0, 7));
  var studentNames = {};
  readTable_('Alumnos').forEach(function (a) {
    studentNames[a.alumnoId] = a.nombre + ' ' + a.apellido;
  });

  var rows = readTable_('Pagos')
    .filter(function (p) { return dateIso_(p.fecha).substring(0, 7) === month; })
    .map(function (p) { return toPaymentDto_(p, studentNames[p.alumnoId] || p.alumnoId); });

  rows.sort(function (a, b) { return a.date.localeCompare(b.date); });

  var columns = ['paymentId', 'date', 'student', 'concept', 'packageId', 'amount',
                 'paymentMethod', 'reference', 'status'];
  var csv = [columns.join(',')].concat(rows.map(function (row) {
    return columns.map(function (c) {
      return '"' + String(row[c]).replace(/"/g, '""') + '"';
    }).join(',');
  })).join('\n');

  return {
    month: month,
    total: rows.reduce(function (sum, row) {
      return sum + (String(row.status).toUpperCase() === 'CONFIRMADO' ? row.amount : 0);
    }, 0),
    rows: rows,
    csv: csv
  };
}

function previousMonth_(month) {
  var year = Number(month.substring(0, 4));
  var index = Number(month.substring(5, 7)) - 1;
  if (index === 0) { index = 12; year -= 1; }
  return year + '-' + (index < 10 ? '0' + index : index);
}
