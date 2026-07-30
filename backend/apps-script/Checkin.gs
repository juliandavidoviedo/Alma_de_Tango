/**
 * Checkin.gs — código rotativo y registro de asistencia.
 *
 * El código es un TOTP casero: HMAC(secreto, ventana de 90 s) truncado a 6
 * dígitos. Se acepta la ventana actual y la anterior para tolerar relojes
 * desfasados y el tiempo que tarda el alumno en escanear.
 */

var VENTANA_QR_SEG = 90;

function codigoDeVentana_(ventana) {
  var h = hmac_('qr|' + ventana, config_('SECRETO_QR'));
  var n = parseInt(h.substring(0, 8), 16) % 1000000;
  var s = String(n);
  while (s.length < 6) s = '0' + s;
  return s;
}

function ventanaActual_() {
  return Math.floor(Date.now() / 1000 / VENTANA_QR_SEG);
}

function codigoValido_(codigo) {
  var v = ventanaActual_();
  return igualSeguro_(codigo, codigoDeVentana_(v)) ||
         igualSeguro_(codigo, codigoDeVentana_(v - 1));
}

function checkinCodigoActual(data, ctx) {
  var v = ventanaActual_();
  var transcurrido = Math.floor(Date.now() / 1000) % VENTANA_QR_SEG;
  return {
    codigo: codigoDeVentana_(v),
    segundosRestantes: VENTANA_QR_SEG - transcurrido,
    claseEnCurso: claseEnCurso_()
  };
}

/**
 * Clase abierta ahora mismo: estado EN_CURSO, de hoy, y dentro de la ventana
 * horaria configurada. Devuelve null si no hay ninguna.
 */
function claseEnCurso_() {
  var hoy = hoyISO_();
  var m = minutosDelDia_();
  var antes = configNum_('VENTANA_CHECKIN_ANTES_MIN', 20);
  var despues = configNum_('VENTANA_CHECKIN_DESPUES_MIN', 10);

  var candidatas = leerTabla_('Clases').filter(function (c) {
    if (fechaISO_(c.fecha) !== hoy) return false;
    if (String(c.estado).toUpperCase() !== 'EN_CURSO') return false;
    var ini = horaAMinutos_(c.horaInicio);
    var fin = horaAMinutos_(c.horaFin);
    if (ini === null || fin === null) return false;
    return m >= (ini - antes) && m <= (fin + despues);
  });

  if (!candidatas.length) return null;

  // Si hay dos clases solapadas, gana la que empieza más cerca de ahora.
  candidatas.sort(function (a, b) {
    return Math.abs(horaAMinutos_(a.horaInicio) - m) - Math.abs(horaAMinutos_(b.horaInicio) - m);
  });
  var c = candidatas[0];
  return {
    claseId: c.claseId,
    nombre: c.nombre,
    fecha: fechaISO_(c.fecha),
    horaInicio: String(c.horaInicio),
    profesorId: c.profesorId,
    _fila: c._fila
  };
}

/**
 * Elige el paquete del que se descuenta: activo, con saldo, no vencido,
 * con el vencimiento más próximo (para que no se pierda plata del alumno).
 */
function paqueteAConsumir_(alumnoId) {
  var hoy = hoyISO_();
  var candidatos = leerTabla_('Paquetes').filter(function (p) {
    if (p.alumnoId !== alumnoId) return false;
    if (['ACTIVO', 'CONGELADO'].indexOf(String(p.estado).toUpperCase()) === -1) return false;
    var saldo = Number(p.clasesTotales || 0) - Number(p.clasesUsadas || 0);
    if (saldo <= 0) return false;
    var venc = fechaISO_(p.fechaVencimiento);
    return !venc || venc >= hoy;
  });
  if (!candidatos.length) return null;
  candidatos.sort(function (a, b) {
    return String(fechaISO_(a.fechaVencimiento)).localeCompare(String(fechaISO_(b.fechaVencimiento)));
  });
  return candidatos[0];
}

function checkinCrear(data, ctx) {
  var codigo = String(data.codigo || '').replace(/\D/g, '');
  if (codigo.length !== 6) {
    throw new ErrorApp('DATOS_INVALIDOS', 'El código debe tener 6 dígitos');
  }
  if (!codigoValido_(codigo)) {
    throw new ErrorApp('CODIGO_QR_INVALIDO', 'Ese código ya expiró, pide el nuevo a recepción');
  }
  return registrarAsistencia_(ctx.sesion.sub, null, 'QR', ctx.sesion.sub);
}

/**
 * Núcleo del registro de asistencia. Lo usan el check-in del alumno y el
 * manual de recepción.
 *
 * Nunca rechaza a alguien por falta de saldo: registra con SIN_PAQUETE y lo
 * devuelve como aviso, para que recepción lo resuelva en el mostrador.
 */
function registrarAsistencia_(alumnoId, claseIdForzada, metodo, registradoPor) {
  return conLock_(function () {
    var alumno = buscarEn_('Alumnos', function (a) { return a.alumnoId === alumnoId; });
    if (!alumno) throw new ErrorApp('NO_ENCONTRADO', 'Alumno no encontrado');

    var clase;
    if (claseIdForzada) {
      var c = buscarEn_('Clases', function (x) { return x.claseId === claseIdForzada; });
      if (!c) throw new ErrorApp('NO_ENCONTRADO', 'Clase no encontrada');
      clase = { claseId: c.claseId, nombre: c.nombre, horaInicio: String(c.horaInicio), _fila: c._fila };
    } else {
      clase = claseEnCurso_();
      if (!clase) {
        throw new ErrorApp('FUERA_DE_VENTANA', 'No hay ninguna clase abierta en este momento');
      }
    }

    var duplicada = buscarEn_('Asistencias', function (a) {
      return a.alumnoId === alumnoId && a.claseId === clase.claseId &&
             String(a.estado).toUpperCase() === 'VALIDA';
    });
    if (duplicada) throw new ErrorApp('YA_REGISTRADO', 'Ya registraste esta clase');

    var paquete = paqueteAConsumir_(alumnoId);
    var tipoConsumo = paquete ? 'PAQUETE' : 'SIN_PAQUETE';
    var clasesRestantes = 0;

    if (paquete) {
      var usadas = Number(paquete.clasesUsadas || 0) + 1;
      var totales = Number(paquete.clasesTotales || 0);
      clasesRestantes = totales - usadas;
      actualizarFila_('Paquetes', paquete._fila, {
        clasesUsadas: usadas,
        estado: clasesRestantes <= 0 ? 'AGOTADO' : String(paquete.estado).toUpperCase()
      });
    }

    var asistenciaId = siguienteId_('Asistencias', 'asistenciaId', 'AS-', 6);
    var puntosBase = configNum_('PUNTOS_POR_ASISTENCIA', 10);

    agregarFila_('Asistencias', {
      asistenciaId: asistenciaId,
      timestamp: isoAhora_(),
      alumnoId: alumnoId,
      claseId: clase.claseId,
      paqueteId: paquete ? paquete.paqueteId : '',
      metodo: metodo,
      tipoConsumo: tipoConsumo,
      registradoPor: registradoPor,
      puntosOtorgados: puntosBase,
      estado: 'VALIDA',
      motivoAnulacion: ''
    });

    otorgarPuntos_(alumnoId, puntosBase, 'ASISTENCIA', asistenciaId,
                   'Asistencia a ' + clase.nombre);

    var bonus = evaluarRacha_(alumnoId);

    if (clase._fila) {
      var claseFila = buscarEn_('Clases', function (x) { return x.claseId === clase.claseId; });
      if (claseFila) {
        actualizarFila_('Clases', claseFila._fila,
          { asistentes: Number(claseFila.asistentes || 0) + 1 });
      }
    }

    // El saldo total del alumno, no solo el del paquete consumido.
    var saldoTotal = saldoClases_(alumnoId);

    log_('INFO', registradoPor, 'checkin',
         alumnoId + ' → ' + clase.claseId + ' (' + tipoConsumo + ')');

    return {
      asistenciaId: asistenciaId,
      clase: { claseId: clase.claseId, nombre: clase.nombre, hora: clase.horaInicio },
      tipoConsumo: tipoConsumo,
      clasesRestantes: saldoTotal,
      puntosGanados: puntosBase,
      bonus: bonus,
      aviso: paquete ? null : 'No tienes clases disponibles, acércate a recepción',
      mensaje: paquete
        ? '¡Bienvenid@, ' + alumno.nombre + '! Te ' +
          (saldoTotal === 1 ? 'queda 1 clase' : 'quedan ' + saldoTotal + ' clases') + '.'
        : 'Registrado, ' + alumno.nombre + '. Pasa por recepción para recargar.'
    };
  });
}

/** Suma de saldos de todos los paquetes vigentes del alumno. */
function saldoClases_(alumnoId) {
  var hoy = hoyISO_();
  var total = 0;
  leerTabla_('Paquetes').forEach(function (p) {
    if (p.alumnoId !== alumnoId) return;
    if (['ACTIVO', 'CONGELADO'].indexOf(String(p.estado).toUpperCase()) === -1) return;
    var venc = fechaISO_(p.fechaVencimiento);
    if (venc && venc < hoy) return;
    total += Math.max(0, Number(p.clasesTotales || 0) - Number(p.clasesUsadas || 0));
  });
  return total;
}
