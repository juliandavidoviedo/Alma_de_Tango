/**
 * Recepcion.gs — todo lo que hace el mostrador.
 *
 * Principio: recepción puede hacer y deshacer cualquier cosa que haga el
 * alumno. Nada se borra; anular es escribir un registro nuevo.
 */

function recBuscarAlumno(data) {
  var q = String(data.q || '').trim().toLowerCase();
  if (q.length < 2) return { resultados: [] };
  var qTel = q.replace(/\D/g, '');

  var res = leerTabla_('Alumnos').filter(function (a) {
    var nombre = (String(a.nombre) + ' ' + String(a.apellido)).toLowerCase();
    var tel = String(a.telefono).replace(/\D/g, '');
    return nombre.indexOf(q) !== -1 || (qTel && tel.indexOf(qTel) !== -1);
  }).slice(0, 20).map(function (a) {
    return {
      alumnoId: a.alumnoId,
      nombre: a.nombre + ' ' + a.apellido,
      telefono: String(a.telefono),
      estado: a.estado,
      nivel: a.nivel,
      clasesDisponibles: saldoClases_(a.alumnoId),
      puntos: Number(a.puntosSaldo || 0)
    };
  });
  return { resultados: res };
}

function recFichaAlumno(data) {
  var alumno = buscarEn_('Alumnos', function (a) { return a.alumnoId === data.alumnoId; });
  if (!alumno) throw new ErrorApp('NO_ENCONTRADO', 'Alumno no encontrado');

  var paquetes = leerTabla_('Paquetes')
    .filter(function (p) { return p.alumnoId === alumno.alumnoId; })
    .map(function (p) {
      return {
        paqueteId: p.paqueteId,
        nombre: nombreTipoPaquete_(p.tipoPaqueteId),
        total: Number(p.clasesTotales || 0),
        usadas: Number(p.clasesUsadas || 0),
        saldo: Number(p.clasesTotales || 0) - Number(p.clasesUsadas || 0),
        compra: fechaISO_(p.fechaCompra),
        vence: fechaISO_(p.fechaVencimiento),
        valorPagado: Number(p.valorPagado || 0),
        estado: p.estado
      };
    });
  paquetes.sort(function (a, b) { return String(b.compra).localeCompare(String(a.compra)); });

  var clases = {};
  leerTabla_('Clases').forEach(function (c) { clases[c.claseId] = c; });

  var asistencias = leerTabla_('Asistencias')
    .filter(function (a) { return a.alumnoId === alumno.alumnoId; })
    .map(function (a) {
      return {
        asistenciaId: a.asistenciaId,
        fecha: String(a.timestamp),
        clase: (clases[a.claseId] || {}).nombre || a.claseId,
        metodo: a.metodo,
        tipoConsumo: a.tipoConsumo,
        estado: a.estado
      };
    });
  asistencias.sort(function (a, b) { return String(b.fecha).localeCompare(String(a.fecha)); });

  var nivel = nivelDe_(alumno.alumnoId);
  return {
    alumno: {
      alumnoId: alumno.alumnoId,
      nombre: alumno.nombre,
      apellido: alumno.apellido,
      telefono: String(alumno.telefono),
      email: alumno.email,
      nivel: alumno.nivel,
      rolBaile: alumno.rol,
      estado: alumno.estado,
      fechaRegistro: fechaISO_(alumno.fechaRegistro),
      notas: alumno.notas
    },
    clasesDisponibles: saldoClases_(alumno.alumnoId),
    puntos: { saldo: saldoPuntos_(alumno.alumnoId), nivel: nivel.nivel, etiqueta: nivel.etiqueta },
    racha: rachaSemanas_(alumno.alumnoId),
    paquetes: paquetes,
    asistencias: asistencias.slice(0, 20)
  };
}

function recCrearAlumno(data, ctx) {
  return conLock_(function () {
    var telefono = String(data.telefono || '').replace(/\D/g, '');
    if (!/^57\d{10}$/.test(telefono)) {
      throw new ErrorApp('DATOS_INVALIDOS', 'El teléfono debe ser 57 + 10 dígitos');
    }
    if (!data.nombre || !data.apellido) {
      throw new ErrorApp('DATOS_INVALIDOS', 'Faltan nombre o apellido');
    }
    var repetido = buscarEn_('Alumnos', function (a) {
      return String(a.telefono).replace(/\D/g, '') === telefono;
    });
    if (repetido) {
      throw new ErrorApp('DATOS_INVALIDOS',
        'Ya existe un alumno con ese teléfono: ' + repetido.nombre + ' ' + repetido.apellido);
    }

    var alumnoId = siguienteId_('Alumnos', 'alumnoId', 'AL-', 4);
    var pin = generarPin_(4);
    var salt = nuevoSalt_();

    agregarFila_('Alumnos', {
      alumnoId: alumnoId,
      nombre: String(data.nombre).trim(),
      apellido: String(data.apellido).trim(),
      telefono: telefono,
      email: data.email || '',
      fechaNacimiento: data.fechaNacimiento || '',
      rol: data.rolBaile || 'AMBOS',
      nivel: data.nivel || 'INICIAL',
      fechaRegistro: hoyISO_(),
      estado: 'ACTIVO',
      pinHash: hashPin_(pin, salt),
      pinSalt: salt,
      puntosSaldo: 0,
      referidoPor: data.referidoPor || '',
      consentimientoDatos: data.consentimientoDatos === true,
      aceptaWhatsapp: data.aceptaWhatsapp === true,
      notas: data.notas || ''
    });

    log_('INFO', ctx.sesion.sub, 'recepcion.crearAlumno', alumnoId);

    var mensaje = '¡Bienvenid@ a Alma de Tango, ' + data.nombre + '! ' +
      'Ya puedes ver tus clases y puntos en nuestro portal. ' +
      'Entra con tu teléfono y este PIN: ' + pin;

    return {
      alumnoId: alumnoId,
      pin: pin,                       // se muestra una sola vez, no se guarda en claro
      whatsappUrl: 'https://wa.me/' + telefono + '?text=' + encodeURIComponent(mensaje)
    };
  });
}

function recVenderPaquete(data, ctx) {
  return conLock_(function () {
    var alumno = buscarEn_('Alumnos', function (a) { return a.alumnoId === data.alumnoId; });
    if (!alumno) throw new ErrorApp('NO_ENCONTRADO', 'Alumno no encontrado');

    var tipo = buscarEn_('TiposPaquete', function (t) {
      return t.tipoPaqueteId === data.tipoPaqueteId && t.activo === true;
    });
    if (!tipo) throw new ErrorApp('NO_ENCONTRADO', 'Tipo de paquete no válido');

    var valor = Number(data.valorPagado);
    if (!(valor >= 0)) throw new ErrorApp('DATOS_INVALIDOS', 'Valor pagado inválido');

    var paqueteId = siguienteId_('Paquetes', 'paqueteId', 'PQ-', 4);
    var vence = sumarDias_(hoyISO_(), Number(tipo.vigenciaDias || 30));

    agregarFila_('Paquetes', {
      paqueteId: paqueteId,
      alumnoId: alumno.alumnoId,
      tipoPaqueteId: tipo.tipoPaqueteId,
      clasesTotales: Number(tipo.clases || 0),
      clasesUsadas: 0,
      fechaCompra: hoyISO_(),
      fechaVencimiento: vence,
      diasCongelado: 0,
      valorPagado: valor,
      estado: 'ACTIVO',
      vendidoPor: ctx.sesion.sub,
      notas: data.notas || ''
    });

    var pagoId = siguienteId_('Pagos', 'pagoId', 'PG-', 4);
    agregarFila_('Pagos', {
      pagoId: pagoId,
      fecha: hoyISO_(),
      alumnoId: alumno.alumnoId,
      paqueteId: paqueteId,
      concepto: 'PAQUETE',
      monto: valor,
      medio: data.medio || 'EFECTIVO',
      referencia: data.referencia || '',
      recibidoPor: ctx.sesion.sub,
      estado: 'CONFIRMADO'
    });

    var puntosCompra = Number(tipo.puntosPorCompra || 0);
    if (puntosCompra) {
      otorgarPuntos_(alumno.alumnoId, puntosCompra, 'COMPRA', paqueteId,
                     'Compra de ' + tipo.nombre);
    }
    pagarReferidoSiAplica_(alumno);

    log_('INFO', ctx.sesion.sub, 'recepcion.venderPaquete',
         paqueteId + ' ' + alumno.alumnoId + ' $' + valor);

    var saldo = saldoClases_(alumno.alumnoId);
    var mensaje = 'Hola ' + alumno.nombre + ', registramos tu ' + tipo.nombre +
      '. Tienes ' + saldo + ' clases disponibles hasta el ' + vence + '.';

    return {
      paqueteId: paqueteId,
      pagoId: pagoId,
      clasesAgregadas: Number(tipo.clases || 0),
      clasesDisponibles: saldo,
      vence: vence,
      puntosOtorgados: puntosCompra,
      whatsappUrl: 'https://wa.me/' + String(alumno.telefono).replace(/\D/g, '') +
                   '?text=' + encodeURIComponent(mensaje)
    };
  });
}

/** El referido se paga cuando el referido compra su PRIMER paquete, una sola vez. */
function pagarReferidoSiAplica_(alumno) {
  if (!alumno.referidoPor) return;
  var yaPagado = buscarEn_('Puntos', function (m) {
    return m.motivo === 'REFERIDO' && m.referenciaId === alumno.alumnoId;
  });
  if (yaPagado) return;

  var compras = leerTabla_('Paquetes').filter(function (p) {
    return p.alumnoId === alumno.alumnoId &&
           String(p.estado).toUpperCase() !== 'ANULADO';
  });
  if (compras.length !== 1) return;   // solo en la primera

  otorgarPuntos_(alumno.referidoPor, configNum_('PUNTOS_REFERIDO', 150), 'REFERIDO',
                 alumno.alumnoId,
                 'Trajiste a ' + alumno.nombre + ' ' + alumno.apellido);
}

function recCheckinManual(data, ctx) {
  if (!data.alumnoId) throw new ErrorApp('DATOS_INVALIDOS', 'Falta el alumno');
  return registrarAsistencia_(data.alumnoId, data.claseId || null, 'MANUAL', ctx.sesion.sub);
}

function recAnularAsistencia(data, ctx) {
  return conLock_(function () {
    var motivo = String(data.motivo || '').trim();
    if (!motivo) throw new ErrorApp('DATOS_INVALIDOS', 'Se requiere un motivo');

    var a = buscarEn_('Asistencias', function (x) { return x.asistenciaId === data.asistenciaId; });
    if (!a) throw new ErrorApp('NO_ENCONTRADO', 'Asistencia no encontrada');
    if (String(a.estado).toUpperCase() === 'ANULADA') {
      throw new ErrorApp('DATOS_INVALIDOS', 'Esa asistencia ya está anulada');
    }

    actualizarFila_('Asistencias', a._fila, {
      estado: 'ANULADA',
      motivoAnulacion: motivo + ' (' + ctx.sesion.sub + ' ' + isoAhora_() + ')'
    });

    // Devolver la clase al paquete del que salió.
    if (a.paqueteId) {
      var p = buscarEn_('Paquetes', function (x) { return x.paqueteId === a.paqueteId; });
      if (p) {
        var usadas = Math.max(0, Number(p.clasesUsadas || 0) - 1);
        var estado = String(p.estado).toUpperCase();
        if (estado === 'AGOTADO') estado = 'ACTIVO';
        actualizarFila_('Paquetes', p._fila, { clasesUsadas: usadas, estado: estado });
      }
    }

    // Revertir los puntos con un movimiento negativo, no borrando el original.
    var puntos = Number(a.puntosOtorgados || 0);
    if (puntos) {
      otorgarPuntos_(a.alumnoId, -puntos, 'AJUSTE', a.asistenciaId,
                     'Anulación de asistencia', ctx.sesion.sub);
    }

    var clase = buscarEn_('Clases', function (c) { return c.claseId === a.claseId; });
    if (clase) {
      actualizarFila_('Clases', clase._fila,
        { asistentes: Math.max(0, Number(clase.asistentes || 0) - 1) });
    }

    log_('WARN', ctx.sesion.sub, 'recepcion.anularAsistencia', a.asistenciaId + ': ' + motivo);
    return { ok: true, clasesDisponibles: saldoClases_(a.alumnoId) };
  });
}

function recCongelarPaquete(data, ctx) {
  return conLock_(function () {
    var dias = Number(data.dias || 0);
    if (!(dias > 0 && dias <= 180)) {
      throw new ErrorApp('DATOS_INVALIDOS', 'Los días de congelamiento deben estar entre 1 y 180');
    }
    var p = buscarEn_('Paquetes', function (x) { return x.paqueteId === data.paqueteId; });
    if (!p) throw new ErrorApp('NO_ENCONTRADO', 'Paquete no encontrado');

    var nuevoVence = sumarDias_(fechaISO_(p.fechaVencimiento), dias);
    actualizarFila_('Paquetes', p._fila, {
      fechaVencimiento: nuevoVence,
      diasCongelado: Number(p.diasCongelado || 0) + dias,
      notas: String(p.notas || '') + ' | +' + dias + 'd: ' + (data.motivo || 'congelamiento')
    });

    log_('INFO', ctx.sesion.sub, 'recepcion.congelarPaquete', p.paqueteId + ' +' + dias + 'd');
    return { paqueteId: p.paqueteId, nuevaFechaVencimiento: nuevoVence };
  });
}

function recSalaEnVivo() {
  var clase = claseEnCurso_();
  if (!clase) return { clase: null, asistentes: [] };

  var alumnos = {};
  leerTabla_('Alumnos').forEach(function (a) { alumnos[a.alumnoId] = a; });

  var asistentes = leerTabla_('Asistencias')
    .filter(function (a) {
      return a.claseId === clase.claseId && String(a.estado).toUpperCase() === 'VALIDA';
    })
    .map(function (a) {
      var al = alumnos[a.alumnoId] || {};
      return {
        asistenciaId: a.asistenciaId,
        alumnoId: a.alumnoId,
        nombre: (al.nombre || '?') + ' ' + (al.apellido || ''),
        hora: String(a.timestamp).substring(11, 16),
        metodo: a.metodo,
        tipoConsumo: a.tipoConsumo,
        alerta: a.tipoConsumo === 'SIN_PAQUETE',
        clasesRestantes: saldoClases_(a.alumnoId)
      };
    });

  asistentes.sort(function (a, b) { return b.hora.localeCompare(a.hora); });
  return { clase: clase, total: asistentes.length, asistentes: asistentes };
}

function recAbrirClase(data, ctx) {
  return cambiarEstadoClase_(data.claseId, 'EN_CURSO', ctx);
}

function recCerrarClase(data, ctx) {
  return cambiarEstadoClase_(data.claseId, 'FINALIZADA', ctx);
}

function cambiarEstadoClase_(claseId, estado, ctx) {
  return conLock_(function () {
    var c = buscarEn_('Clases', function (x) { return x.claseId === claseId; });
    if (!c) throw new ErrorApp('NO_ENCONTRADO', 'Clase no encontrada');
    actualizarFila_('Clases', c._fila, { estado: estado });
    log_('INFO', ctx.sesion.sub, 'clase.' + estado, claseId);
    return { claseId: claseId, estado: estado };
  });
}

function recAprobarCanje(data, ctx) {
  return conLock_(function () {
    var canje = buscarEn_('Canjes', function (c) { return c.canjeId === data.canjeId; });
    if (!canje) throw new ErrorApp('NO_ENCONTRADO', 'Canje no encontrado');
    if (String(canje.estado).toUpperCase() !== 'PENDIENTE') {
      throw new ErrorApp('DATOS_INVALIDOS', 'Ese canje ya fue procesado');
    }

    var premio = buscarEn_('Premios', function (p) { return p.premioId === canje.premioId; });
    if (!premio) throw new ErrorApp('NO_ENCONTRADO', 'Premio no encontrado');
    if (Number(premio.stock || 0) <= 0) {
      throw new ErrorApp('NO_ENCONTRADO', 'Ese premio se agotó');
    }

    // Revalidar el saldo: pudo cambiar entre la solicitud y la entrega.
    var costo = Number(canje.costoPuntos || 0);
    var saldo = saldoPuntos_(canje.alumnoId);
    if (saldo < costo) {
      throw new ErrorApp('SALDO_INSUFICIENTE', 'El alumno ya no tiene puntos suficientes');
    }

    otorgarPuntos_(canje.alumnoId, -costo, 'CANJE', canje.canjeId,
                   'Canje: ' + premio.nombre, ctx.sesion.sub);
    actualizarFila_('Premios', premio._fila, { stock: Number(premio.stock) - 1 });
    actualizarFila_('Canjes', canje._fila, {
      estado: 'ENTREGADO',
      aprobadoPor: ctx.sesion.sub
    });

    log_('INFO', ctx.sesion.sub, 'recepcion.aprobarCanje', canje.canjeId);
    return { canjeId: canje.canjeId, saldoRestante: saldoPuntos_(canje.alumnoId) };
  });
}
