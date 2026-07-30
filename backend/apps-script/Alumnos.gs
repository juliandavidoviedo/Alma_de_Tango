/**
 * Alumnos.gs — vistas del portal del alumno.
 *
 * `alumnoResumen` resuelve toda la pantalla de inicio en una sola llamada:
 * cada round-trip a Apps Script cuesta cerca de medio segundo, así que agrupar
 * importa más que la pureza del endpoint.
 */

function alumnoResumen(data, ctx) {
  var alumnoId = ctx.sesion.sub;
  var alumno = buscarEn_('Alumnos', function (a) { return a.alumnoId === alumnoId; });
  if (!alumno) throw new ErrorApp('NO_ENCONTRADO', 'Alumno no encontrado');

  var hoy = hoyISO_();

  var paquetes = leerTabla_('Paquetes')
    .filter(function (p) {
      return p.alumnoId === alumnoId &&
             ['ACTIVO', 'CONGELADO'].indexOf(String(p.estado).toUpperCase()) !== -1;
    })
    .map(function (p) {
      var saldo = Math.max(0, Number(p.clasesTotales || 0) - Number(p.clasesUsadas || 0));
      var venc = fechaISO_(p.fechaVencimiento);
      return {
        paqueteId: p.paqueteId,
        nombre: nombreTipoPaquete_(p.tipoPaqueteId),
        saldo: saldo,
        total: Number(p.clasesTotales || 0),
        vence: venc,
        diasParaVencer: venc ? diasEntre_(hoy, venc) : null,
        vencido: !!(venc && venc < hoy),
        congelado: String(p.estado).toUpperCase() === 'CONGELADO'
      };
    })
    .filter(function (p) { return !p.vencido && p.saldo > 0; });

  paquetes.sort(function (a, b) { return String(a.vence).localeCompare(String(b.vence)); });

  var asistencias = leerTabla_('Asistencias').filter(function (a) {
    return a.alumnoId === alumnoId && String(a.estado).toUpperCase() === 'VALIDA';
  });
  asistencias.sort(function (a, b) {
    return String(b.timestamp).localeCompare(String(a.timestamp));
  });

  var inicioMes = hoy.substring(0, 7);
  var esteMes = asistencias.filter(function (a) {
    return String(a.timestamp).substring(0, 7) === inicioMes;
  }).length;

  var nivel = nivelDe_(alumnoId);
  var racha = rachaSemanas_(alumnoId);
  var clasesDisponibles = paquetes.reduce(function (s, p) { return s + p.saldo; }, 0);

  // ------ avisos, en orden de urgencia
  var avisos = [];
  if (clasesDisponibles === 0) {
    avisos.push({ tipo: 'SIN_CLASES', nivel: 'alto',
      mensaje: 'No te quedan clases. Pasa por recepción para recargar.' });
  } else if (paquetes.length && paquetes[0].diasParaVencer !== null && paquetes[0].diasParaVencer <= 7) {
    avisos.push({ tipo: 'VENCIMIENTO', nivel: 'medio',
      mensaje: 'Tu paquete vence en ' + paquetes[0].diasParaVencer + ' días' });
  }
  var aniv = aniversarioHoy_(alumno);
  if (aniv) avisos.push(aniv);

  return {
    alumno: {
      alumnoId: alumno.alumnoId,
      nombre: alumno.nombre,
      apellido: alumno.apellido,
      nivel: alumno.nivel,
      rol: alumno.rol
    },
    clasesDisponibles: clasesDisponibles,
    paquetes: paquetes,
    puntos: {
      saldo: saldoPuntos_(alumnoId),
      nivel: nivel.nivel,
      etiqueta: nivel.etiqueta,
      siguienteNivel: nivel.siguienteNivel,
      puntosParaSiguienteNivel: nivel.puntosParaSiguiente,
      progreso: nivel.progreso,
      descuento: nivel.descuento
    },
    racha: { semanasConsecutivas: racha, asistenciasEsteMes: esteMes,
             asistenciasTotales: asistencias.length },
    ultimaAsistencia: asistencias.length ? String(asistencias[0].timestamp) : null,
    proximasClases: proximasClases_(3),
    avisos: avisos
  };
}

function nombreTipoPaquete_(tipoPaqueteId) {
  var t = buscarEn_('TiposPaquete', function (x) { return x.tipoPaqueteId === tipoPaqueteId; });
  return t ? t.nombre : 'Paquete';
}

function aniversarioHoy_(alumno) {
  var reg = fechaISO_(alumno.fechaRegistro);
  if (!reg) return null;
  var hoy = hoyISO_();
  if (reg.substring(5) !== hoy.substring(5)) return null;
  var anios = Number(hoy.substring(0, 4)) - Number(reg.substring(0, 4));
  if (anios < 1) return null;
  return {
    tipo: 'ANIVERSARIO', nivel: 'celebracion',
    mensaje: 'Hoy cumples ' + anios + (anios === 1 ? ' año' : ' años') +
             ' bailando en Alma de Tango'
  };
}

function alumnoHistorial(data, ctx) {
  var alumnoId = ctx.sesion.sub;
  var desde = data.desde || '2000-01-01';
  var hasta = data.hasta || '2999-12-31';

  var clases = {};
  leerTabla_('Clases').forEach(function (c) { clases[c.claseId] = c; });
  var profesores = {};
  leerTabla_('Profesores').forEach(function (p) { profesores[p.profesorId] = p.nombre; });

  var items = leerTabla_('Asistencias')
    .filter(function (a) {
      if (a.alumnoId !== alumnoId) return false;
      var f = String(a.timestamp).substring(0, 10);
      return f >= desde && f <= hasta;
    })
    .map(function (a) {
      var c = clases[a.claseId] || {};
      return {
        asistenciaId: a.asistenciaId,
        fecha: String(a.timestamp),
        clase: c.nombre || a.claseId,
        profesor: profesores[c.profesorId] || '',
        hora: c.horaInicio ? String(c.horaInicio) : '',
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

function alumnoActualizarPerfil(data, ctx) {
  return conLock_(function () {
    var alumno = buscarEn_('Alumnos', function (a) { return a.alumnoId === ctx.sesion.sub; });
    if (!alumno) throw new ErrorApp('NO_ENCONTRADO', 'Alumno no encontrado');

    // Lista blanca: el alumno no puede tocar saldos, estado ni credenciales.
    var permitidos = ['email', 'fechaNacimiento', 'rol', 'aceptaWhatsapp'];
    var cambios = {};
    permitidos.forEach(function (k) {
      if (data[k] !== undefined) cambios[k] = data[k];
    });
    if (cambios.rol && ['LIDER', 'SEGUIDOR', 'AMBOS'].indexOf(cambios.rol) === -1) {
      throw new ErrorApp('DATOS_INVALIDOS', 'Rol de baile inválido');
    }
    if (!Object.keys(cambios).length) return { ok: true };

    actualizarFila_('Alumnos', alumno._fila, cambios);
    log_('INFO', ctx.sesion.sub, 'alumno.actualizarPerfil', cambios);
    return { ok: true };
  });
}

/** Próximas clases programadas, de hoy en adelante. */
function proximasClases_(limite) {
  var hoy = hoyISO_();
  var ahoraMin = minutosDelDia_();
  var profesores = {};
  leerTabla_('Profesores').forEach(function (p) { profesores[p.profesorId] = p.nombre; });

  var lista = leerTabla_('Clases')
    .filter(function (c) {
      var f = fechaISO_(c.fecha);
      if (String(c.estado).toUpperCase() === 'CANCELADA') return false;
      if (f > hoy) return true;
      if (f < hoy) return false;
      return horaAMinutos_(c.horaFin) >= ahoraMin;
    })
    .map(function (c) {
      return {
        claseId: c.claseId,
        nombre: c.nombre,
        fecha: fechaISO_(c.fecha),
        horaInicio: String(c.horaInicio),
        horaFin: String(c.horaFin),
        nivel: c.nivel,
        profesor: profesores[c.profesorId] || '',
        cupoMax: Number(c.cupoMax || 0),
        asistentes: Number(c.asistentes || 0)
      };
    });

  lista.sort(function (a, b) {
    return (a.fecha + a.horaInicio).localeCompare(b.fecha + b.horaInicio);
  });
  return limite ? lista.slice(0, limite) : lista;
}

function agendaProximas(data) {
  var dias = Number(data.dias || 7);
  var limite = sumarDias_(hoyISO_(), dias);
  return {
    clases: proximasClases_(null).filter(function (c) { return c.fecha <= limite; })
  };
}
