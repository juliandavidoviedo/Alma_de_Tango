/**
 * Triggers.gs — scheduled tasks.
 *
 * Run `installTriggers()` ONCE from the editor. It is idempotent: it deletes
 * the project's previous triggers before creating the new ones.
 */

function installTriggers() {
  ScriptApp.getProjectTriggers().forEach(function (t) { ScriptApp.deleteTrigger(t); });

  // Sunday 20:00 — generate next week's classes
  ScriptApp.newTrigger('generateWeekClasses').timeBased()
    .onWeekDay(ScriptApp.WeekDay.SUNDAY).atHour(20).create();

  // Daily 07:00 — expiries, birthdays, alerts
  ScriptApp.newTrigger('dailyTasks').timeBased().everyDays(1).atHour(7).create();

  // Daily 03:00 — backup
  ScriptApp.newTrigger('dailyBackup').timeBased().everyDays(1).atHour(3).create();

  // Monthly on day 1, 05:00 — close and point expiry
  ScriptApp.newTrigger('monthlyClose').timeBased().onMonthDay(1).atHour(5).create();

  log_('INFO', 'sistema', 'installTriggers', 'ok');
}

// ------------------------------------------------------------ classes

/** Creates the next 7 days of `Clases` instances from `Horarios`. */
function generateWeekClasses() {
  withLock_(function () {
    var schedules = readTable_('Horarios').filter(function (h) { return h.activo === true; });
    var existing = {};
    readTable_('Clases').forEach(function (c) { existing[c.claseId] = true; });

    var created = 0;
    for (var offset = 1; offset <= 7; offset++) {
      var date = addDays_(todayIso_(), offset);
      var weekday = ((toDate_(date).getDay() + 6) % 7) + 1;   // Monday = 1

      schedules.filter(function (h) { return Number(h.diaSemana) === weekday; })
        .forEach(function (h) {
          var hhmm = String(h.horaInicio).substring(0, 5).replace(':', '');
          var classId = 'CL-' + date.replace(/-/g, '') + '-' + hhmm + '-' + h.horarioId;
          if (existing[classId]) return;

          appendRow_('Clases', {
            claseId: classId,
            fecha: date,
            horaInicio: h.horaInicio,
            horaFin: h.horaFin,
            nombre: h.nombre,
            profesorId: h.profesorId,
            nivel: h.nivel,
            cupoMax: h.cupoMax,
            estado: 'PROGRAMADA',
            asistentes: 0
          });
          created++;
        });
    }
    log_('INFO', 'sistema', 'generateWeekClasses', created + ' classes created');
  });
}

// ------------------------------------------------------------ daily

function dailyTasks() {
  markExpiredPackages_();
  grantBirthdayPoints_();
  sendDailyDigest_();
}

function markExpiredPackages_() {
  withLock_(function () {
    var today = todayIso_();
    var count = 0;
    readTable_('Paquetes').forEach(function (p) {
      if (['ACTIVO', 'CONGELADO'].indexOf(String(p.estado).toUpperCase()) === -1) return;
      var expiry = dateIso_(p.fechaVencimiento);
      if (expiry && expiry < today) {
        updateRow_('Paquetes', p._row, { estado: 'VENCIDO' });
        count++;
      }
    });
    if (count) log_('INFO', 'sistema', 'markExpiredPackages', count + ' packages expired');
  });
}

function grantBirthdayPoints_() {
  withLock_(function () {
    var today = todayIso_();
    var points = configNumber_('PUNTOS_CUMPLEANOS', 50);
    readTable_('Alumnos').forEach(function (student) {
      if (String(student.estado).toUpperCase() !== 'ACTIVO') return;
      var birthday = dateIso_(student.fechaNacimiento);
      if (!birthday || birthday.substring(5) !== today.substring(5)) return;

      var reference = 'cumple-' + today.substring(0, 4);
      var alreadyGranted = findIn_('Puntos', function (m) {
        return m.alumnoId === student.alumnoId && m.motivo === 'CUMPLEANOS' &&
               m.referenciaId === reference;
      });
      if (alreadyGranted) return;

      grantPoints_(student.alumnoId, points, 'CUMPLEANOS', reference, '¡Feliz cumpleaños!');
    });
  });
}

/** Morning email to management: what happened yesterday and who to call. */
function sendDailyDigest_() {
  var recipient = config_('EMAIL_ALERTAS', '');
  if (!recipient) return;

  var yesterday = addDays_(todayIso_(), -1);
  var attendances = readTable_('Asistencias').filter(function (a) {
    return String(a.timestamp).substring(0, 10) === yesterday &&
           String(a.estado).toUpperCase() === 'VALIDA';
  });
  var payments = readTable_('Pagos').filter(function (p) {
    return dateIso_(p.fecha) === yesterday && String(p.estado).toUpperCase() === 'CONFIRMADO';
  });
  var cash = payments.reduce(function (sum, p) { return sum + Number(p.monto || 0); }, 0);

  var atRisk = adminStudentsAtRisk();
  var deferred = deferredRevenue_();

  var html =
    '<h2>Alma de Tango — resumen del ' + yesterday + '</h2>' +
    '<ul>' +
    '<li><b>' + attendances.length + '</b> asistencias</li>' +
    '<li><b>$' + cash.toLocaleString('es-CO') + '</b> en caja (' + payments.length + ' pagos)</li>' +
    '<li>Ingreso diferido: <b>$' + deferred.monto.toLocaleString('es-CO') + '</b> (' +
        deferred.clasesPendientes + ' clases por dictar)</li>' +
    '<li>Alumnos en riesgo: <b>' + atRisk.total + '</b></li>' +
    '</ul>';

  if (atRisk.total) {
    html += '<h3>A quién llamar</h3><ul>' +
      atRisk.alumnos.slice(0, 10).map(function (a) {
        return '<li>' + a.nombre + ' — ' + a.diasSinVenir + ' días, ' +
               a.clasesDisponibles + ' clases · <a href="' + a.whatsappUrl + '">WhatsApp</a></li>';
      }).join('') + '</ul>';
  }

  MailApp.sendEmail({
    to: recipient,
    subject: 'Alma de Tango — resumen ' + yesterday,
    htmlBody: html
  });
}

// ------------------------------------------------------------ monthly

function monthlyClose() {
  var month = previousMonth_(todayIso_().substring(0, 7));
  writeMonthlySummary_(month);
  expirePoints_();
  log_('INFO', 'sistema', 'monthlyClose', month);
}

function writeMonthlySummary_(month) {
  withLock_(function () {
    var kpis = monthKpis_(month);
    var deferred = deferredRevenue_();

    var existing = findIn_('_ResumenMensual', function (row) { return String(row.mes) === month; });
    var summary = {
      mes: month,
      caja: kpis.caja,
      ingresoReconocido: kpis.ingresoReconocido,
      ingresoDiferido: deferred.monto,
      alumnosActivos: kpis.alumnosActivos,
      altas: kpis.altas,
      asistencias: kpis.asistencias,
      clasesDictadas: kpis.clasesDictadas,
      paquetesVendidos: kpis.paquetesVendidos,
      ticketPromedio: kpis.ticketPromedio,
      efectivo: kpis.cajaPorMedio.EFECTIVO || 0,
      transferencia: (kpis.cajaPorMedio.TRANSFERENCIA || 0) + (kpis.cajaPorMedio.NEQUI || 0) +
                     (kpis.cajaPorMedio.DAVIPLATA || 0),
      generadoEl: nowIso_()
    };

    if (existing) updateRow_('_ResumenMensual', existing._row, summary);
    else appendRow_('_ResumenMensual', summary);
  });
}

/** Points expire 12 months after being earned. Without this the liability grows unbounded. */
function expirePoints_() {
  withLock_(function () {
    var months = configNumber_('MESES_EXPIRACION_PUNTOS', 12);
    var cutoff = new Date();
    cutoff.setMonth(cutoff.getMonth() - months);
    var cutoffIso = Utilities.formatDate(cutoff, TZ, 'yyyy-MM-dd');

    // How much each student earned before the cutoff, and how much already expired.
    var earnedOld = {}, alreadyExpired = {}, balances = {};
    readTable_('Puntos').forEach(function (m) {
      var points = Number(m.puntos || 0);
      var date = String(m.timestamp).substring(0, 10);
      balances[m.alumnoId] = (balances[m.alumnoId] || 0) + points;
      if (m.motivo === 'EXPIRACION') {
        alreadyExpired[m.alumnoId] = (alreadyExpired[m.alumnoId] || 0) + Math.abs(points);
      } else if (points > 0 && date < cutoffIso) {
        earnedOld[m.alumnoId] = (earnedOld[m.alumnoId] || 0) + points;
      }
    });

    Object.keys(earnedOld).forEach(function (studentId) {
      var toExpire = earnedOld[studentId] - (alreadyExpired[studentId] || 0);
      // Cannot expire more than what is left in the balance.
      toExpire = Math.min(toExpire, balances[studentId] || 0);
      if (toExpire <= 0) return;
      grantPoints_(studentId, -toExpire, 'EXPIRACION', cutoffIso,
                   'Puntos vencidos por antigüedad', 'sistema');
    });
  });
}

// ------------------------------------------------------------ backup

function dailyBackup() {
  var folderName = 'Alma de Tango — Backups';
  var iterator = DriveApp.getFoldersByName(folderName);
  var folder = iterator.hasNext() ? iterator.next() : DriveApp.createFolder(folderName);

  var file = DriveApp.getFileById(spreadsheet_().getId());
  file.makeCopy('CRM ' + todayIso_(), folder);

  // Keep 30 days.
  var cutoff = new Date();
  cutoff.setDate(cutoff.getDate() - 30);
  var files = folder.getFiles();
  while (files.hasNext()) {
    var old = files.next();
    if (old.getDateCreated() < cutoff) old.setTrashed(true);
  }
  log_('INFO', 'sistema', 'dailyBackup', 'ok');
}
