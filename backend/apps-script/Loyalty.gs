/**
 * Loyalty.gs — points ledger, tiers, catalog and redemptions.
 *
 * The `Puntos` sheet is append-only: the balance is the sum of its movements.
 * `Alumnos.puntosSaldo` is a denormalized copy for fast reads and can be
 * rebuilt at any time with `recalculatePoints_`.
 */

var TIERS = [
  { name: 'BRONCE',   label: 'Bronce',   threshold: 0,    discount: 0    },
  { name: 'PLATA',    label: 'Plata',    threshold: 300,  discount: 0.05 },
  { name: 'ORO',      label: 'Oro',      threshold: 800,  discount: 0.10 },
  { name: 'DIAMANTE', label: 'Diamante', threshold: 1800, discount: 0.15 }
];

/** Writes a movement and updates the denormalized balance. */
function grantPoints_(studentId, points, reason, referenceId, description, authorizedBy) {
  if (!points) return null;
  var movementId = nextId_('Puntos', 'movimientoId', 'PT-', 6);
  appendRow_('Puntos', {
    movimientoId: movementId,
    timestamp: nowIso_(),
    alumnoId: studentId,
    puntos: points,
    motivo: reason,
    referenciaId: referenceId || '',
    descripcion: description || '',
    autorizadoPor: authorizedBy || ''
  });

  var student = findIn_('Alumnos', function (a) { return a.alumnoId === studentId; });
  if (student) {
    updateRow_('Alumnos', student._row,
      { puntosSaldo: Number(student.puntosSaldo || 0) + points });
  }
  return movementId;
}

function pointsBalance_(studentId) {
  var total = 0;
  readTable_('Puntos').forEach(function (m) {
    if (m.alumnoId === studentId) total += Number(m.puntos || 0);
  });
  return total;
}

/** Tier by points EARNED in the last 12 months, not by balance. */
function tierOf_(studentId) {
  var cutoff = new Date();
  cutoff.setMonth(cutoff.getMonth() - 12);
  var earned = 0;
  readTable_('Puntos').forEach(function (m) {
    if (m.alumnoId !== studentId) return;
    var points = Number(m.puntos || 0);
    if (points <= 0) return;                    // earnings only
    if (new Date(m.timestamp) < cutoff) return;
    earned += points;
  });

  var current = TIERS[0];
  var next = null;
  for (var i = 0; i < TIERS.length; i++) {
    if (earned >= TIERS[i].threshold) current = TIERS[i];
    else { next = TIERS[i]; break; }
  }
  return {
    nivel: current.name,
    etiqueta: current.label,
    descuento: current.discount,
    acumulado12m: earned,
    siguienteNivel: next ? next.label : null,
    puntosParaSiguiente: next ? next.threshold - earned : 0,
    progreso: next
      ? Math.round(((earned - current.threshold) / (next.threshold - current.threshold)) * 100)
      : 100
  };
}

/**
 * Consecutive weeks (Monday to Sunday) with at least one attendance, counting
 * backwards from the current week.
 */
function streakWeeks_(studentId) {
  var weeks = {};
  readTable_('Asistencias').forEach(function (a) {
    if (a.alumnoId !== studentId) return;
    if (String(a.estado).toUpperCase() !== 'VALIDA') return;
    weeks[weekKey_(new Date(a.timestamp))] = true;
  });

  var streak = 0;
  var cursor = new Date();
  // If they have not come this week yet, the streak is measured from last week.
  if (!weeks[weekKey_(cursor)]) cursor.setDate(cursor.getDate() - 7);
  while (weeks[weekKey_(cursor)]) {
    streak++;
    cursor.setDate(cursor.getDate() - 7);
  }
  return streak;
}

function weekKey_(date) {
  var monday = new Date(date.getTime());
  var offset = (monday.getDay() + 6) % 7;       // Monday = 0
  monday.setDate(monday.getDate() - offset);
  return Utilities.formatDate(monday, TZ, 'yyyy-MM-dd');
}

/**
 * Grants the streak bonus on closing 4 or 12 weeks. Paid once per milestone per
 * streak: the reference includes the week, so a streak that breaks and rebuilds
 * pays again — which is the intent.
 */
function evaluateStreak_(studentId) {
  var streak = streakWeeks_(studentId);
  var milestone = null;
  if (streak === 12) milestone = { weeks: 12, points: configNumber_('PUNTOS_RACHA_12', 80) };
  else if (streak === 4) milestone = { weeks: 4, points: configNumber_('PUNTOS_RACHA_4', 25) };
  if (!milestone) return null;

  var reference = 'racha-' + milestone.weeks + '-' + weekKey_(new Date());
  var alreadyPaid = findIn_('Puntos', function (m) {
    return m.alumnoId === studentId && m.motivo === 'RACHA' && m.referenciaId === reference;
  });
  if (alreadyPaid) return null;

  grantPoints_(studentId, milestone.points, 'RACHA', reference,
               milestone.weeks + ' semanas seguidas bailando');
  return {
    tipo: 'RACHA',
    puntos: milestone.points,
    mensaje: '¡' + milestone.weeks + ' semanas seguidas! +' + milestone.points + ' puntos'
  };
}

// -------------------------------------------------------------- actions

function pointsCatalog(data, ctx) {
  var studentId = ctx.session.rol === 'ALUMNO' ? ctx.session.sub : data.alumnoId;
  var tier = tierOf_(studentId);
  var balance = pointsBalance_(studentId);
  var tierOrder = TIERS.map(function (t) { return t.name; });

  var rewards = readTable_('Premios')
    .filter(function (p) { return p.activo === true; })
    .map(function (p) {
      var minTier = String(p.nivelMinimo || 'BRONCE').toUpperCase();
      return {
        premioId: p.premioId,
        nombre: p.nombre,
        descripcion: p.descripcion,
        costoPuntos: Number(p.costoPuntos || 0),
        stock: Number(p.stock || 0),
        nivelMinimo: minTier,
        bloqueadoPorNivel: tierOrder.indexOf(tier.nivel) < tierOrder.indexOf(minTier),
        alcanza: balance >= Number(p.costoPuntos || 0),
        faltan: Math.max(0, Number(p.costoPuntos || 0) - balance)
      };
    });

  return { saldo: balance, nivel: tier, premios: rewards };
}

function pointsLedger(data, ctx) {
  var studentId = ctx.session.sub;
  var movements = readTable_('Puntos')
    .filter(function (m) { return m.alumnoId === studentId; })
    .map(function (m) {
      return {
        movimientoId: m.movimientoId,
        fecha: String(m.timestamp),
        puntos: Number(m.puntos || 0),
        motivo: m.motivo,
        descripcion: m.descripcion
      };
    });
  movements.sort(function (a, b) { return String(b.fecha).localeCompare(String(a.fecha)); });
  return { saldo: pointsBalance_(studentId), movimientos: movements.slice(0, 100) };
}

/**
 * The redemption starts PENDIENTE and does NOT deduct points yet: the front
 * desk deducts them when handing over the reward. That way nobody loses points
 * by changing their mind or because the reward ran out at the counter.
 */
function pointsRequestRedemption(data, ctx) {
  return withLock_(function () {
    var studentId = ctx.session.sub;
    var reward = findIn_('Premios', function (p) { return p.premioId === data.premioId; });
    if (!reward || reward.activo !== true) {
      throw new AppError('NO_ENCONTRADO', 'Ese premio no está disponible');
    }
    if (Number(reward.stock || 0) <= 0) {
      throw new AppError('NO_ENCONTRADO', 'Ese premio se agotó');
    }

    var tier = tierOf_(studentId);
    var tierOrder = TIERS.map(function (t) { return t.name; });
    if (tierOrder.indexOf(tier.nivel) <
        tierOrder.indexOf(String(reward.nivelMinimo || 'BRONCE').toUpperCase())) {
      throw new AppError('SIN_PERMISO', 'Este premio es para nivel ' + reward.nivelMinimo);
    }

    var balance = pointsBalance_(studentId);
    if (balance < Number(reward.costoPuntos || 0)) {
      throw new AppError('SALDO_INSUFICIENTE',
        'Te faltan ' + (Number(reward.costoPuntos) - balance) + ' puntos');
    }

    var redemptionId = nextId_('Canjes', 'canjeId', 'CJ-', 4);
    appendRow_('Canjes', {
      canjeId: redemptionId,
      timestamp: nowIso_(),
      alumnoId: studentId,
      premioId: reward.premioId,
      costoPuntos: Number(reward.costoPuntos || 0),
      estado: 'PENDIENTE',
      aprobadoPor: ''
    });

    log_('INFO', studentId, 'puntos.solicitarCanje', redemptionId + ' ' + reward.premioId);
    return {
      canjeId: redemptionId,
      premio: reward.nombre,
      costoPuntos: Number(reward.costoPuntos || 0),
      mensaje: 'Muéstrale este código a recepción para reclamar tu premio'
    };
  });
}

/** Maintenance: rebuilds `Alumnos.puntosSaldo` from the ledger. */
function recalculatePoints_() {
  var totals = {};
  readTable_('Puntos').forEach(function (m) {
    totals[m.alumnoId] = (totals[m.alumnoId] || 0) + Number(m.puntos || 0);
  });
  readTable_('Alumnos').forEach(function (a) {
    updateRow_('Alumnos', a._row, { puntosSaldo: totals[a.alumnoId] || 0 });
  });
}
