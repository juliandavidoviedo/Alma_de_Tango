/**
 * Puntos.gs — libro mayor de fidelidad, niveles, catálogo y canjes.
 *
 * La hoja `Puntos` es append-only: el saldo es la suma de sus movimientos.
 * `Alumnos.puntosSaldo` es una copia denormalizada para lectura rápida y se
 * puede reconstruir en cualquier momento con `recalcularPuntos_`.
 */

var NIVELES = [
  { nombre: 'BRONCE',   etiqueta: 'Bronce',   umbral: 0,    descuento: 0    },
  { nombre: 'PLATA',    etiqueta: 'Plata',    umbral: 300,  descuento: 0.05 },
  { nombre: 'ORO',      etiqueta: 'Oro',      umbral: 800,  descuento: 0.10 },
  { nombre: 'DIAMANTE', etiqueta: 'Diamante', umbral: 1800, descuento: 0.15 }
];

/** Escribe un movimiento y actualiza el saldo denormalizado. */
function otorgarPuntos_(alumnoId, puntos, motivo, referenciaId, descripcion, autorizadoPor) {
  if (!puntos) return null;
  var movimientoId = siguienteId_('Puntos', 'movimientoId', 'PT-', 6);
  agregarFila_('Puntos', {
    movimientoId: movimientoId,
    timestamp: isoAhora_(),
    alumnoId: alumnoId,
    puntos: puntos,
    motivo: motivo,
    referenciaId: referenciaId || '',
    descripcion: descripcion || '',
    autorizadoPor: autorizadoPor || ''
  });

  var alumno = buscarEn_('Alumnos', function (a) { return a.alumnoId === alumnoId; });
  if (alumno) {
    actualizarFila_('Alumnos', alumno._fila,
      { puntosSaldo: Number(alumno.puntosSaldo || 0) + puntos });
  }
  return movimientoId;
}

function saldoPuntos_(alumnoId) {
  var total = 0;
  leerTabla_('Puntos').forEach(function (m) {
    if (m.alumnoId === alumnoId) total += Number(m.puntos || 0);
  });
  return total;
}

/** Nivel por puntos GANADOS en los últimos 12 meses, no por saldo. */
function nivelDe_(alumnoId) {
  var corte = new Date();
  corte.setMonth(corte.getMonth() - 12);
  var acumulado = 0;
  leerTabla_('Puntos').forEach(function (m) {
    if (m.alumnoId !== alumnoId) return;
    var p = Number(m.puntos || 0);
    if (p <= 0) return;                       // solo lo ganado
    if (new Date(m.timestamp) < corte) return;
    acumulado += p;
  });

  var actual = NIVELES[0];
  var siguiente = null;
  for (var i = 0; i < NIVELES.length; i++) {
    if (acumulado >= NIVELES[i].umbral) actual = NIVELES[i];
    else { siguiente = NIVELES[i]; break; }
  }
  return {
    nivel: actual.nombre,
    etiqueta: actual.etiqueta,
    descuento: actual.descuento,
    acumulado12m: acumulado,
    siguienteNivel: siguiente ? siguiente.etiqueta : null,
    puntosParaSiguiente: siguiente ? siguiente.umbral - acumulado : 0,
    progreso: siguiente
      ? Math.round(((acumulado - actual.umbral) / (siguiente.umbral - actual.umbral)) * 100)
      : 100
  };
}

/**
 * Semanas consecutivas (lunes a domingo) con al menos una asistencia,
 * contando hacia atrás desde la semana en curso.
 */
function rachaSemanas_(alumnoId) {
  var semanas = {};
  leerTabla_('Asistencias').forEach(function (a) {
    if (a.alumnoId !== alumnoId) return;
    if (String(a.estado).toUpperCase() !== 'VALIDA') return;
    semanas[claveSemana_(new Date(a.timestamp))] = true;
  });

  var racha = 0;
  var cursor = new Date();
  // Si aún no vino esta semana, la racha se mide desde la semana pasada.
  if (!semanas[claveSemana_(cursor)]) cursor.setDate(cursor.getDate() - 7);
  while (semanas[claveSemana_(cursor)]) {
    racha++;
    cursor.setDate(cursor.getDate() - 7);
  }
  return racha;
}

function claveSemana_(d) {
  var f = new Date(d.getTime());
  var dia = (f.getDay() + 6) % 7;             // lunes = 0
  f.setDate(f.getDate() - dia);
  return Utilities.formatDate(f, TZ, 'yyyy-MM-dd');
}

/**
 * Otorga el bonus de racha al cerrar 4 o 12 semanas. Se paga una sola vez por
 * hito y por racha: la referencia incluye la semana, así que si la racha se
 * corta y se reconstruye, vuelve a pagarse — que es la intención.
 */
function evaluarRacha_(alumnoId) {
  var racha = rachaSemanas_(alumnoId);
  var hito = null;
  if (racha === 12) hito = { semanas: 12, puntos: configNum_('PUNTOS_RACHA_12', 80) };
  else if (racha === 4) hito = { semanas: 4, puntos: configNum_('PUNTOS_RACHA_4', 25) };
  if (!hito) return null;

  var ref = 'racha-' + hito.semanas + '-' + claveSemana_(new Date());
  var yaPagado = buscarEn_('Puntos', function (m) {
    return m.alumnoId === alumnoId && m.motivo === 'RACHA' && m.referenciaId === ref;
  });
  if (yaPagado) return null;

  otorgarPuntos_(alumnoId, hito.puntos, 'RACHA', ref,
                 hito.semanas + ' semanas seguidas bailando');
  return {
    tipo: 'RACHA',
    puntos: hito.puntos,
    mensaje: '¡' + hito.semanas + ' semanas seguidas! +' + hito.puntos + ' puntos'
  };
}

// -------------------------------------------------------------- acciones

function puntosCatalogo(data, ctx) {
  var alumnoId = ctx.sesion.rol === 'ALUMNO' ? ctx.sesion.sub : data.alumnoId;
  var info = nivelDe_(alumnoId);
  var saldo = saldoPuntos_(alumnoId);
  var ordenNivel = NIVELES.map(function (n) { return n.nombre; });

  var premios = leerTabla_('Premios')
    .filter(function (p) { return p.activo === true; })
    .map(function (p) {
      var nivelMin = String(p.nivelMinimo || 'BRONCE').toUpperCase();
      return {
        premioId: p.premioId,
        nombre: p.nombre,
        descripcion: p.descripcion,
        costoPuntos: Number(p.costoPuntos || 0),
        stock: Number(p.stock || 0),
        nivelMinimo: nivelMin,
        bloqueadoPorNivel: ordenNivel.indexOf(info.nivel) < ordenNivel.indexOf(nivelMin),
        alcanza: saldo >= Number(p.costoPuntos || 0),
        faltan: Math.max(0, Number(p.costoPuntos || 0) - saldo)
      };
    });

  return { saldo: saldo, nivel: info, premios: premios };
}

function puntosMovimientos(data, ctx) {
  var alumnoId = ctx.sesion.sub;
  var movs = leerTabla_('Puntos')
    .filter(function (m) { return m.alumnoId === alumnoId; })
    .map(function (m) {
      return {
        movimientoId: m.movimientoId,
        fecha: String(m.timestamp),
        puntos: Number(m.puntos || 0),
        motivo: m.motivo,
        descripcion: m.descripcion
      };
    });
  movs.sort(function (a, b) { return String(b.fecha).localeCompare(String(a.fecha)); });
  return { saldo: saldoPuntos_(alumnoId), movimientos: movs.slice(0, 100) };
}

/**
 * El canje queda PENDIENTE y no descuenta puntos todavía: los descuenta
 * recepción al entregar el premio. Así no se pierden puntos si el alumno
 * cambia de opinión o el premio se agotó en el mostrador.
 */
function puntosSolicitarCanje(data, ctx) {
  return conLock_(function () {
    var alumnoId = ctx.sesion.sub;
    var premio = buscarEn_('Premios', function (p) { return p.premioId === data.premioId; });
    if (!premio || premio.activo !== true) {
      throw new ErrorApp('NO_ENCONTRADO', 'Ese premio no está disponible');
    }
    if (Number(premio.stock || 0) <= 0) {
      throw new ErrorApp('NO_ENCONTRADO', 'Ese premio se agotó');
    }

    var info = nivelDe_(alumnoId);
    var orden = NIVELES.map(function (n) { return n.nombre; });
    if (orden.indexOf(info.nivel) < orden.indexOf(String(premio.nivelMinimo || 'BRONCE').toUpperCase())) {
      throw new ErrorApp('SIN_PERMISO', 'Este premio es para nivel ' + premio.nivelMinimo);
    }

    var saldo = saldoPuntos_(alumnoId);
    if (saldo < Number(premio.costoPuntos || 0)) {
      throw new ErrorApp('SALDO_INSUFICIENTE',
        'Te faltan ' + (Number(premio.costoPuntos) - saldo) + ' puntos');
    }

    var canjeId = siguienteId_('Canjes', 'canjeId', 'CJ-', 4);
    agregarFila_('Canjes', {
      canjeId: canjeId,
      timestamp: isoAhora_(),
      alumnoId: alumnoId,
      premioId: premio.premioId,
      costoPuntos: Number(premio.costoPuntos || 0),
      estado: 'PENDIENTE',
      aprobadoPor: ''
    });

    log_('INFO', alumnoId, 'puntos.solicitarCanje', canjeId + ' ' + premio.premioId);
    return {
      canjeId: canjeId,
      premio: premio.nombre,
      costoPuntos: Number(premio.costoPuntos || 0),
      mensaje: 'Muéstrale este código a recepción para reclamar tu premio'
    };
  });
}

/** Mantenimiento: recalcula `Alumnos.puntosSaldo` desde el libro mayor. */
function recalcularPuntos_() {
  var totales = {};
  leerTabla_('Puntos').forEach(function (m) {
    totales[m.alumnoId] = (totales[m.alumnoId] || 0) + Number(m.puntos || 0);
  });
  leerTabla_('Alumnos').forEach(function (a) {
    actualizarFila_('Alumnos', a._fila, { puntosSaldo: totales[a.alumnoId] || 0 });
  });
}
