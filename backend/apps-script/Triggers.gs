/**
 * Triggers.gs — tareas programadas.
 *
 * Ejecutar `instalarTriggers()` UNA vez desde el editor. Es idempotente:
 * borra los triggers previos del proyecto antes de crear los nuevos.
 */

function instalarTriggers() {
  ScriptApp.getProjectTriggers().forEach(function (t) { ScriptApp.deleteTrigger(t); });

  // Domingo 20:00 — generar las clases de la semana entrante
  ScriptApp.newTrigger('generarClasesSemana').timeBased()
    .onWeekDay(ScriptApp.WeekDay.SUNDAY).atHour(20).create();

  // Diario 07:00 — vencimientos, cumpleaños, alertas
  ScriptApp.newTrigger('tareasDiarias').timeBased().everyDays(1).atHour(7).create();

  // Diario 03:00 — respaldo
  ScriptApp.newTrigger('respaldoDiario').timeBased().everyDays(1).atHour(3).create();

  // Mensual día 1, 05:00 — cierre y expiración de puntos
  ScriptApp.newTrigger('cierreMensual').timeBased().onMonthDay(1).atHour(5).create();

  log_('INFO', 'sistema', 'instalarTriggers', 'ok');
}

// ------------------------------------------------------------ clases

/** Crea las instancias de `Clases` de los próximos 7 días desde `Horarios`. */
function generarClasesSemana() {
  conLock_(function () {
    var horarios = leerTabla_('Horarios').filter(function (h) { return h.activo === true; });
    var existentes = {};
    leerTabla_('Clases').forEach(function (c) { existentes[c.claseId] = true; });

    var creadas = 0;
    for (var d = 1; d <= 7; d++) {
      var fecha = sumarDias_(hoyISO_(), d);
      var diaSemana = ((aFecha_(fecha).getDay() + 6) % 7) + 1;   // lunes = 1

      horarios.filter(function (h) { return Number(h.diaSemana) === diaSemana; })
        .forEach(function (h) {
          var hh = String(h.horaInicio).substring(0, 5).replace(':', '');
          var claseId = 'CL-' + fecha.replace(/-/g, '') + '-' + hh + '-' + h.horarioId;
          if (existentes[claseId]) return;

          agregarFila_('Clases', {
            claseId: claseId,
            fecha: fecha,
            horaInicio: h.horaInicio,
            horaFin: h.horaFin,
            nombre: h.nombre,
            profesorId: h.profesorId,
            nivel: h.nivel,
            cupoMax: h.cupoMax,
            estado: 'PROGRAMADA',
            asistentes: 0
          });
          creadas++;
        });
    }
    log_('INFO', 'sistema', 'generarClasesSemana', creadas + ' clases creadas');
  });
}

// ------------------------------------------------------------ diarias

function tareasDiarias() {
  marcarPaquetesVencidos_();
  regalarPuntosCumpleanos_();
  enviarResumenDiario_();
}

function marcarPaquetesVencidos_() {
  conLock_(function () {
    var hoy = hoyISO_();
    var n = 0;
    leerTabla_('Paquetes').forEach(function (p) {
      if (['ACTIVO', 'CONGELADO'].indexOf(String(p.estado).toUpperCase()) === -1) return;
      var venc = fechaISO_(p.fechaVencimiento);
      if (venc && venc < hoy) {
        actualizarFila_('Paquetes', p._fila, { estado: 'VENCIDO' });
        n++;
      }
    });
    if (n) log_('INFO', 'sistema', 'marcarPaquetesVencidos', n + ' paquetes vencidos');
  });
}

function regalarPuntosCumpleanos_() {
  conLock_(function () {
    var hoy = hoyISO_();
    var puntos = configNum_('PUNTOS_CUMPLEANOS', 50);
    leerTabla_('Alumnos').forEach(function (a) {
      if (String(a.estado).toUpperCase() !== 'ACTIVO') return;
      var nac = fechaISO_(a.fechaNacimiento);
      if (!nac || nac.substring(5) !== hoy.substring(5)) return;

      var ref = 'cumple-' + hoy.substring(0, 4);
      var yaDado = buscarEn_('Puntos', function (m) {
        return m.alumnoId === a.alumnoId && m.motivo === 'CUMPLEANOS' && m.referenciaId === ref;
      });
      if (yaDado) return;

      otorgarPuntos_(a.alumnoId, puntos, 'CUMPLEANOS', ref, '¡Feliz cumpleaños!');
    });
  });
}

/** Correo de la mañana a dirección: qué pasó ayer y a quién hay que llamar. */
function enviarResumenDiario_() {
  var destino = config_('EMAIL_ALERTAS', '');
  if (!destino) return;

  var ayer = sumarDias_(hoyISO_(), -1);
  var asistenciasAyer = leerTabla_('Asistencias').filter(function (a) {
    return String(a.timestamp).substring(0, 10) === ayer &&
           String(a.estado).toUpperCase() === 'VALIDA';
  });
  var pagosAyer = leerTabla_('Pagos').filter(function (p) {
    return fechaISO_(p.fecha) === ayer && String(p.estado).toUpperCase() === 'CONFIRMADO';
  });
  var caja = pagosAyer.reduce(function (s, p) { return s + Number(p.monto || 0); }, 0);

  var riesgo = adminAlumnosEnRiesgo();
  var diferido = ingresoDiferido_();

  var html =
    '<h2>Alma de Tango — resumen del ' + ayer + '</h2>' +
    '<ul>' +
    '<li><b>' + asistenciasAyer.length + '</b> asistencias</li>' +
    '<li><b>$' + caja.toLocaleString('es-CO') + '</b> en caja (' + pagosAyer.length + ' pagos)</li>' +
    '<li>Ingreso diferido: <b>$' + diferido.monto.toLocaleString('es-CO') + '</b> (' +
        diferido.clasesPendientes + ' clases por dictar)</li>' +
    '<li>Alumnos en riesgo: <b>' + riesgo.total + '</b></li>' +
    '</ul>';

  if (riesgo.total) {
    html += '<h3>A quién llamar</h3><ul>' +
      riesgo.alumnos.slice(0, 10).map(function (a) {
        return '<li>' + a.nombre + ' — ' + a.diasSinVenir + ' días, ' +
               a.clasesDisponibles + ' clases · <a href="' + a.whatsappUrl + '">WhatsApp</a></li>';
      }).join('') + '</ul>';
  }

  MailApp.sendEmail({
    to: destino,
    subject: 'Alma de Tango — resumen ' + ayer,
    htmlBody: html
  });
}

// ------------------------------------------------------------ mensual

function cierreMensual() {
  var mes = mesPrevio_(hoyISO_().substring(0, 7));
  escribirResumenMensual_(mes);
  expirarPuntos_();
  log_('INFO', 'sistema', 'cierreMensual', mes);
}

function escribirResumenMensual_(mes) {
  conLock_(function () {
    var k = kpisDeMes_(mes);
    var dif = ingresoDiferido_();

    var existente = buscarEn_('_ResumenMensual', function (f) { return String(f.mes) === mes; });
    var fila = {
      mes: mes,
      caja: k.caja,
      ingresoReconocido: k.ingresoReconocido,
      ingresoDiferido: dif.monto,
      alumnosActivos: k.alumnosActivos,
      altas: k.altas,
      asistencias: k.asistencias,
      clasesDictadas: k.clasesDictadas,
      paquetesVendidos: k.paquetesVendidos,
      ticketPromedio: k.ticketPromedio,
      efectivo: k.cajaPorMedio.EFECTIVO || 0,
      transferencia: (k.cajaPorMedio.TRANSFERENCIA || 0) + (k.cajaPorMedio.NEQUI || 0) +
                     (k.cajaPorMedio.DAVIPLATA || 0),
      generadoEl: isoAhora_()
    };

    if (existente) actualizarFila_('_ResumenMensual', existente._fila, fila);
    else agregarFila_('_ResumenMensual', fila);
  });
}

/** Los puntos vencen a los 12 meses de ganados. Sin esto el pasivo crece sin techo. */
function expirarPuntos_() {
  conLock_(function () {
    var meses = configNum_('MESES_EXPIRACION_PUNTOS', 12);
    var corte = new Date();
    corte.setMonth(corte.getMonth() - meses);
    var corteISO = Utilities.formatDate(corte, TZ, 'yyyy-MM-dd');

    // Cuánto ganó cada alumno antes del corte y cuánto ya se le expiró.
    var ganadoViejo = {}, yaExpirado = {}, saldos = {};
    leerTabla_('Puntos').forEach(function (m) {
      var p = Number(m.puntos || 0);
      var f = String(m.timestamp).substring(0, 10);
      saldos[m.alumnoId] = (saldos[m.alumnoId] || 0) + p;
      if (m.motivo === 'EXPIRACION') {
        yaExpirado[m.alumnoId] = (yaExpirado[m.alumnoId] || 0) + Math.abs(p);
      } else if (p > 0 && f < corteISO) {
        ganadoViejo[m.alumnoId] = (ganadoViejo[m.alumnoId] || 0) + p;
      }
    });

    Object.keys(ganadoViejo).forEach(function (alumnoId) {
      var porExpirar = ganadoViejo[alumnoId] - (yaExpirado[alumnoId] || 0);
      // No se puede expirar más de lo que queda en el saldo.
      porExpirar = Math.min(porExpirar, saldos[alumnoId] || 0);
      if (porExpirar <= 0) return;
      otorgarPuntos_(alumnoId, -porExpirar, 'EXPIRACION', corteISO,
                     'Puntos vencidos por antigüedad', 'sistema');
    });
  });
}

// ------------------------------------------------------------ respaldo

function respaldoDiario() {
  var carpetaNombre = 'Alma de Tango — Backups';
  var it = DriveApp.getFoldersByName(carpetaNombre);
  var carpeta = it.hasNext() ? it.next() : DriveApp.createFolder(carpetaNombre);

  var archivo = DriveApp.getFileById(ss_().getId());
  archivo.makeCopy('CRM ' + hoyISO_(), carpeta);

  // Conservar 30 días.
  var limite = new Date();
  limite.setDate(limite.getDate() - 30);
  var viejos = carpeta.getFiles();
  while (viejos.hasNext()) {
    var f = viejos.next();
    if (f.getDateCreated() < limite) f.setTrashed(true);
  }
  log_('INFO', 'sistema', 'respaldoDiario', 'ok');
}
