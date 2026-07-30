/**
 * Auth.gs — phone + PIN login and signed session tokens.
 *
 * The token is `base64Payload.hmacSignature`. There is no server state: the
 * signature guarantees integrity and the `exp` field the lifetime. Logging out
 * is deleting the token client-side; to revoke for real, set the student to
 * BLOQUEADO.
 */

// -------------------------------------------------------------- tokens

function issueToken_(subjectId, role, name) {
  var lifetimeMs = (role === 'ALUMNO')
    ? configNumber_('VIGENCIA_TOKEN_DIAS_ALUMNO', 30) * 86400000
    : configNumber_('VIGENCIA_TOKEN_HORAS_STAFF', 12) * 3600000;

  var payload = {
    sub: subjectId,
    rol: role,
    nombre: name,
    exp: Date.now() + lifetimeMs
  };
  var encoded = Utilities.base64EncodeWebSafe(JSON.stringify(payload));
  var signature = hmac_(encoded, config_('SECRETO_TOKEN'));
  return {
    token: encoded + '.' + signature,
    expiraEn: Utilities.formatDate(new Date(payload.exp), TZ, "yyyy-MM-dd'T'HH:mm:ssXXX")
  };
}

function verifyToken_(token) {
  if (!token) throw new AppError('NO_AUTENTICADO', 'Debes iniciar sesión');
  var parts = String(token).split('.');
  if (parts.length !== 2) throw new AppError('NO_AUTENTICADO', 'Sesión inválida');

  var expected = hmac_(parts[0], config_('SECRETO_TOKEN'));
  if (!safeEquals_(parts[1], expected)) {
    throw new AppError('NO_AUTENTICADO', 'Sesión inválida');
  }

  var payload;
  try {
    payload = JSON.parse(Utilities.newBlob(
      Utilities.base64DecodeWebSafe(parts[0])).getDataAsString());
  } catch (e) {
    throw new AppError('NO_AUTENTICADO', 'Sesión inválida');
  }

  if (!payload.exp || Date.now() > payload.exp) {
    throw new AppError('NO_AUTENTICADO', 'Tu sesión expiró, vuelve a entrar');
  }
  return payload;
}

// -------------------------------------------------------------- pin

function hashPin_(pin, salt) {
  return sha256_(String(pin) + '|' + String(salt));
}

function newSalt_() {
  return Utilities.getUuid().replace(/-/g, '');
}

/** Random numeric PIN, avoiding obvious sequences. */
function generatePin_(digits) {
  var length = digits || 4;
  var pin = '';
  for (var attempt = 0; attempt < 20; attempt++) {
    pin = '';
    for (var i = 0; i < length; i++) pin += Math.floor(Math.random() * 10);
    if (/^(\d)\1+$/.test(pin)) continue;          // 1111
    if (pin === '1234' || pin === '0000') continue;
    return pin;
  }
  return pin;
}

// -------------------------------------------------------------- attempts

var MAX_ATTEMPTS = 5;
var ATTEMPT_WINDOW_MS = 15 * 60 * 1000;

function attemptsKey_(phone) {
  return 'attempts_' + phone;
}

function recordFailedAttempt_(phone) {
  var cache = CacheService.getScriptCache();
  var key = attemptsKey_(phone);
  var count = Number(cache.get(key) || 0) + 1;
  cache.put(key, String(count), ATTEMPT_WINDOW_MS / 1000);
  return count;
}

function assertNotLocked_(phone) {
  var count = Number(CacheService.getScriptCache().get(attemptsKey_(phone)) || 0);
  if (count >= MAX_ATTEMPTS) {
    throw new AppError('CUENTA_BLOQUEADA',
      'Demasiados intentos. Espera 15 minutos o pide ayuda en recepción');
  }
}

function clearAttempts_(phone) {
  CacheService.getScriptCache().remove(attemptsKey_(phone));
}

// -------------------------------------------------------------- actions

function authLogin(data) {
  var phone = String(data.telefono || '').replace(/\D/g, '');
  var pin = String(data.pin || '');
  if (!phone || !pin) {
    throw new AppError('DATOS_INVALIDOS', 'Faltan el teléfono o el PIN');
  }

  assertNotLocked_(phone);

  // Staff outranks the student roster: if the same phone exists in both sheets,
  // the higher-privilege role wins.
  var staff = findIn_('Usuarios', function (u) {
    return String(u.telefono).replace(/\D/g, '') === phone && u.activo === true;
  });

  var record, role, id, name;
  if (staff) {
    record = staff; role = String(staff.rol).toUpperCase();
    id = staff.usuarioId; name = staff.nombre;
  } else {
    var student = findIn_('Alumnos', function (a) {
      return String(a.telefono).replace(/\D/g, '') === phone;
    });
    if (!student) {
      recordFailedAttempt_(phone);
      throw new AppError('CREDENCIAL_INVALIDA', 'El teléfono o el PIN no coinciden');
    }
    if (String(student.estado).toUpperCase() === 'BLOQUEADO') {
      throw new AppError('CUENTA_BLOQUEADA', 'Tu cuenta está bloqueada, habla con recepción');
    }
    record = student; role = 'ALUMNO';
    id = student.alumnoId; name = student.nombre;
  }

  if (!record.pinHash || !safeEquals_(hashPin_(pin, record.pinSalt), record.pinHash)) {
    var attempts = recordFailedAttempt_(phone);
    log_('WARN', id, 'auth.login', 'Wrong PIN, attempt ' + attempts);
    throw new AppError('CREDENCIAL_INVALIDA', 'El teléfono o el PIN no coinciden');
  }

  clearAttempts_(phone);
  var issued = issueToken_(id, role, name);
  log_('INFO', id, 'auth.login', 'ok');

  return {
    token: issued.token,
    expiraEn: issued.expiraEn,
    perfil: {
      id: id,
      alumnoId: role === 'ALUMNO' ? id : null,
      nombre: name,
      apellido: record.apellido || '',
      rol: role
    }
  };
}

function authVerify(data, ctx) {
  return {
    perfil: {
      id: ctx.session.sub,
      alumnoId: ctx.session.rol === 'ALUMNO' ? ctx.session.sub : null,
      nombre: ctx.session.nombre,
      rol: ctx.session.rol
    },
    expiraEn: Utilities.formatDate(new Date(ctx.session.exp), TZ, "yyyy-MM-dd'T'HH:mm:ssXXX")
  };
}

function authChangePin(data, ctx) {
  var newPin = String(data.pinNuevo || '');
  var isStudent = ctx.session.rol === 'ALUMNO';
  var length = isStudent ? 4 : 6;
  if (!new RegExp('^\\d{' + length + '}$').test(newPin)) {
    throw new AppError('DATOS_INVALIDOS', 'El PIN debe tener ' + length + ' dígitos');
  }

  return withLock_(function () {
    var sheetName = isStudent ? 'Alumnos' : 'Usuarios';
    var idColumn = isStudent ? 'alumnoId' : 'usuarioId';
    var record = findIn_(sheetName, function (row) { return row[idColumn] === ctx.session.sub; });
    if (!record) throw new AppError('NO_ENCONTRADO', 'Usuario no encontrado');

    if (!safeEquals_(hashPin_(String(data.pinActual || ''), record.pinSalt), record.pinHash)) {
      throw new AppError('CREDENCIAL_INVALIDA', 'El PIN actual no es correcto');
    }

    var salt = newSalt_();
    updateRow_(sheetName, record._row, { pinSalt: salt, pinHash: hashPin_(newPin, salt) });
    log_('INFO', ctx.session.sub, 'auth.cambiarPin', 'ok');
    return { ok: true };
  });
}
