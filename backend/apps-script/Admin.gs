/**
 * Admin.gs — KPIs, riesgo de fuga y exportación contable.
 *
 * El indicador que más importa acá es el ingreso diferido: plata cobrada por
 * clases que todavía no se han dictado. Ver docs/06-comercial-y-contable.md.
 */

function adminKpis(data) {
  var mes = String(data.mes || hoyISO_().substring(0, 7));   // 'YYYY-MM'
  var mesAnterior = mesPrevio_(mes);

  return {
    mes: mes,
    actual: kpisDeMes_(mes),
    anterior: kpisDeMes_(mesAnterior),
    ingresoDiferido: ingresoDiferido_(),
    ocupacionPorClase: ocupacionPorClase_(mes)
  };
}

function kpisDeMes_(mes) {
  var pagos = leerTabla_('Pagos').filter(function (p) {
    return fechaISO_(p.fecha).substring(0, 7) === mes &&
           String(p.estado).toUpperCase() === 'CONFIRMADO';
  });
  var caja = pagos.reduce(function (s, p) { return s + Number(p.monto || 0); }, 0);

  var porMedio = {};
  var porConcepto = {};
  pagos.forEach(function (p) {
    var m = String(p.medio || 'OTRO').toUpperCase();
    var c = String(p.concepto || 'OTRO').toUpperCase();
    porMedio[m] = (porMedio[m] || 0) + Number(p.monto || 0);
    porConcepto[c] = (porConcepto[c] || 0) + Number(p.monto || 0);
  });

  var paquetes = {};
  leerTabla_('Paquetes').forEach(function (p) { paquetes[p.paqueteId] = p; });

  var asistencias = leerTabla_('Asistencias').filter(function (a) {
    return String(a.timestamp).substring(0, 7) === mes &&
           String(a.estado).toUpperCase() === 'VALIDA';
  });

  // Ingreso reconocido: valor unitario de la clase efectivamente dictada.
  var reconocido = 0;
  asistencias.forEach(function (a) {
    var p = paquetes[a.paqueteId];
    if (!p) return;
    var totales = Number(p.clasesTotales || 0);
    if (totales > 0) reconocido += Number(p.valorPagado || 0) / totales;
  });

  var activos = {};
  asistencias.forEach(function (a) { activos[a.alumnoId] = true; });

  var altas = leerTabla_('Alumnos').filter(function (a) {
    return fechaISO_(a.fechaRegistro).substring(0, 7) === mes;
  }).length;

  var clasesDictadas = leerTabla_('Clases').filter(function (c) {
    return fechaISO_(c.fecha).substring(0, 7) === mes &&
           String(c.estado).toUpperCase() === 'FINALIZADA';
  }).length;

  var paquetesVendidos = leerTabla_('Paquetes').filter(function (p) {
    return fechaISO_(p.fechaCompra).substring(0, 7) === mes &&
           String(p.estado).toUpperCase() !== 'ANULADO';
  }).length;

  var nAsistencias = asistencias.length;
  var nActivos = Object.keys(activos).length;

  return {
    caja: Math.round(caja),
    ingresoReconocido: Math.round(reconocido),
    cajaPorMedio: porMedio,
    cajaPorConcepto: porConcepto,
    alumnosActivos: nActivos,
    altas: altas,
    asistencias: nAsistencias,
    clasesDictadas: clasesDictadas,
    paquetesVendidos: paquetesVendidos,
    ticketPromedio: paquetesVendidos ? Math.round(caja / paquetesVendidos) : 0,
    ingresoPorAlumnoActivo: nActivos ? Math.round(caja / nActivos) : 0,
    asistenciasPorAlumno: nActivos ? Math.round((nAsistencias / nActivos) * 10) / 10 : 0
  };
}

/** Σ (saldo × valor unitario) sobre paquetes vigentes. Es un pasivo, no un activo. */
function ingresoDiferido_() {
  var hoy = hoyISO_();
  var total = 0, clases = 0;
  leerTabla_('Paquetes').forEach(function (p) {
    if (['ACTIVO', 'CONGELADO'].indexOf(String(p.estado).toUpperCase()) === -1) return;
    var venc = fechaISO_(p.fechaVencimiento);
    if (venc && venc < hoy) return;
    var totales = Number(p.clasesTotales || 0);
    if (totales <= 0) return;
    var saldo = Math.max(0, totales - Number(p.clasesUsadas || 0));
    total += saldo * (Number(p.valorPagado || 0) / totales);
    clases += saldo;
  });
  return { monto: Math.round(total), clasesPendientes: clases };
}

function ocupacionPorClase_(mes) {
  var acumulado = {};
  leerTabla_('Clases').forEach(function (c) {
    if (fechaISO_(c.fecha).substring(0, 7) !== mes) return;
    if (String(c.estado).toUpperCase() === 'CANCELADA') return;
    var k = String(c.nombre) + ' · ' + String(c.horaInicio).substring(0, 5);
    if (!acumulado[k]) acumulado[k] = { clase: k, sesiones: 0, asistentes: 0, cupo: 0 };
    acumulado[k].sesiones += 1;
    acumulado[k].asistentes += Number(c.asistentes || 0);
    acumulado[k].cupo += Number(c.cupoMax || 0);
  });

  return Object.keys(acumulado).map(function (k) {
    var o = acumulado[k];
    o.promedioAsistentes = o.sesiones ? Math.round((o.asistentes / o.sesiones) * 10) / 10 : 0;
    o.ocupacion = o.cupo ? Math.round((o.asistentes / o.cupo) * 100) : 0;
    return o;
  }).sort(function (a, b) { return b.ocupacion - a.ocupacion; });
}

/**
 * Alumnos con clases pagadas sin usar que llevan varios días sin aparecer.
 * Es la lista de llamadas de la semana.
 */
function adminAlumnosEnRiesgo() {
  var dias = configNum_('DIAS_RIESGO_FUGA', 21);
  var hoy = hoyISO_();

  var ultima = {};
  leerTabla_('Asistencias').forEach(function (a) {
    if (String(a.estado).toUpperCase() !== 'VALIDA') return;
    var f = String(a.timestamp).substring(0, 10);
    if (!ultima[a.alumnoId] || f > ultima[a.alumnoId]) ultima[a.alumnoId] = f;
  });

  var lista = [];
  leerTabla_('Alumnos').forEach(function (al) {
    if (String(al.estado).toUpperCase() !== 'ACTIVO') return;
    var saldo = saldoClases_(al.alumnoId);
    if (saldo <= 0) return;

    var ref = ultima[al.alumnoId] || fechaISO_(al.fechaRegistro);
    var sinVenir = diasEntre_(ref, hoy);
    if (sinVenir === null || sinVenir < dias) return;

    var mensaje = 'Hola ' + al.nombre + ', te extrañamos en Alma de Tango. ' +
      'Todavía tienes ' + saldo + (saldo === 1 ? ' clase' : ' clases') +
      ' disponibles. ¿Te esperamos esta semana?';

    lista.push({
      alumnoId: al.alumnoId,
      nombre: al.nombre + ' ' + al.apellido,
      telefono: String(al.telefono),
      diasSinVenir: sinVenir,
      ultimaAsistencia: ultima[al.alumnoId] || null,
      clasesDisponibles: saldo,
      whatsappUrl: 'https://wa.me/' + String(al.telefono).replace(/\D/g, '') +
                   '?text=' + encodeURIComponent(mensaje)
    });
  });

  lista.sort(function (a, b) { return b.diasSinVenir - a.diasSinVenir; });
  return { dias: dias, total: lista.length, alumnos: lista };
}

/** Detalle de ingresos del mes, listo para pasar al contador. */
function adminExportarContable(data) {
  var mes = String(data.mes || hoyISO_().substring(0, 7));
  var alumnos = {};
  leerTabla_('Alumnos').forEach(function (a) {
    alumnos[a.alumnoId] = a.nombre + ' ' + a.apellido;
  });

  var filas = leerTabla_('Pagos')
    .filter(function (p) { return fechaISO_(p.fecha).substring(0, 7) === mes; })
    .map(function (p) {
      return {
        pagoId: p.pagoId,
        fecha: fechaISO_(p.fecha),
        alumno: alumnos[p.alumnoId] || p.alumnoId,
        concepto: p.concepto,
        paqueteId: p.paqueteId || '',
        monto: Number(p.monto || 0),
        medio: p.medio,
        referencia: p.referencia || '',
        estado: p.estado
      };
    });

  filas.sort(function (a, b) { return a.fecha.localeCompare(b.fecha); });

  var cab = ['pagoId', 'fecha', 'alumno', 'concepto', 'paqueteId', 'monto',
             'medio', 'referencia', 'estado'];
  var csv = [cab.join(',')].concat(filas.map(function (f) {
    return cab.map(function (c) {
      return '"' + String(f[c]).replace(/"/g, '""') + '"';
    }).join(',');
  })).join('\n');

  return {
    mes: mes,
    total: filas.reduce(function (s, f) {
      return s + (String(f.estado).toUpperCase() === 'CONFIRMADO' ? f.monto : 0);
    }, 0),
    filas: filas,
    csv: csv
  };
}

function mesPrevio_(mes) {
  var a = Number(mes.substring(0, 4));
  var m = Number(mes.substring(5, 7)) - 1;
  if (m === 0) { m = 12; a -= 1; }
  return a + '-' + (m < 10 ? '0' + m : m);
}
