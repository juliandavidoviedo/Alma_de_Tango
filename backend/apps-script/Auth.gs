/**
 * Auth.gs — phone + PIN login and signed session tokens.
 *
 * Users live in the pilot sheet `Users` (docs/09 §3): one row per login,
 * role `STAFF | TEACHER | STUDENT`. The token is `base64Payload.hmacSignature`
 * signed with the Script Property `PLATFORM_TOKEN_SECRET` (decision #14 —
 * never a sheet). There is no server state: the signature guarantees
 * integrity and `exp` the lifetime. Logging out is deleting the token
 * client-side; to revoke for real, set the user's `active` to FALSE (takes
 * effect at the next login) or rotate the secret (logs everybody out).
 */

var AUTH_ROLES_ = ['STAFF', 'TEACHER', 'STUDENT'];
/** Higher wins when one phone has several active users. */
var AUTH_ROLE_RANK_ = { STAFF: 3, TEACHER: 2, STUDENT: 1 };
var TOKEN_TTL_STUDENT_MS_ = 30 * 86400000; // 30 days
var TOKEN_TTL_STAFF_MS_ = 12 * 3600000;    // 12 hours (STAFF and TEACHER)

// -------------------------------------------------------------- tokens

function tokenSecret_() {
  var secret = scriptProp_('PLATFORM_TOKEN_SECRET');
  if (!secret) throw new AppError('INTERNAL_ERROR', 'Falta la propiedad de script PLATFORM_TOKEN_SECRET');
  return secret;
}

/**
 * claims: { sub: userId, role, name, lastName, studentId }. `sid` (the
 * student's studentId) is what STUDENT-scoped routes trust instead of the
 * request body.
 */
function issueToken_(claims) {
  var lifetimeMs = claims.role === 'STUDENT' ? TOKEN_TTL_STUDENT_MS_ : TOKEN_TTL_STAFF_MS_;
  var payload = {
    sub: claims.sub,
    role: claims.role,
    name: claims.name || '',
    ln: claims.lastName || '',
    sid: claims.studentId || null,
    exp: Date.now() + lifetimeMs
  };
  var encoded = Utilities.base64EncodeWebSafe(JSON.stringify(payload));
  var signature = hmac_(encoded, tokenSecret_());
  return {
    token: encoded + '.' + signature,
    expiresAt: Utilities.formatDate(new Date(payload.exp), TZ, "yyyy-MM-dd'T'HH:mm:ssXXX")
  };
}

function verifyToken_(token) {
  if (!token) throw new AppError('UNAUTHORIZED', 'Debes iniciar sesión');
  var parts = String(token).split('.');
  if (parts.length !== 2) throw new AppError('UNAUTHORIZED', 'Sesión inválida');

  var expected = hmac_(parts[0], tokenSecret_());
  if (!safeEquals_(parts[1], expected)) {
    throw new AppError('UNAUTHORIZED', 'Sesión inválida');
  }

  var payload;
  try {
    payload = JSON.parse(Utilities.newBlob(
      Utilities.base64DecodeWebSafe(parts[0])).getDataAsString());
  } catch (e) {
    throw new AppError('UNAUTHORIZED', 'Sesión inválida');
  }

  if (!payload.exp || Date.now() > payload.exp) {
    throw new AppError('UNAUTHORIZED', 'Tu sesión expiró, vuelve a entrar');
  }
  return payload;
}

/** Digits only; a leading Colombian `57` on a 12-digit number is dropped. */
function normalizePhone_(raw) {
  var digits = String(raw === null || raw === undefined ? '' : raw).replace(/\D/g, '');
  if (digits.length === 12 && digits.indexOf('57') === 0) digits = digits.substring(2);
  return digits;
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
    throw new AppError('ACCOUNT_LOCKED',
      'Demasiados intentos. Espera 15 minutos o pide ayuda en recepción');
  }
}

function clearAttempts_(phone) {
  CacheService.getScriptCache().remove(attemptsKey_(phone));
}

// -------------------------------------------------------------- actions

/** Names for the login profile: the linked Persona when there is one, else `displayName`. */
function userNames_(user) {
  var persona = user.personId
    ? findIn_('Personas', function (p) { return String(p.personId) === user.personId; })
    : null;
  if (persona && (persona.firstName || persona.lastName)) {
    return { firstName: String(persona.firstName || ''), lastName: String(persona.lastName || '') };
  }
  return { firstName: user.displayName, lastName: '' };
}

function studentIdForUser_(user) {
  if (user.role !== 'STUDENT' || !user.personId) return null;
  var student = findIn_('Estudiantes', function (s) { return String(s.personId) === user.personId; });
  return student ? String(student.studentId) : null;
}

function authLogin(data) {
  var phone = normalizePhone_(data.phone);
  var pin = String(data.pin || '');
  if (!phone || !pin) {
    throw new AppError('VALIDATION_ERROR', 'Faltan el teléfono o el PIN');
  }

  assertNotLocked_(phone);

  var candidates = readTable_('Users').map(normUser_).filter(function (u) {
    return u.phone === phone && AUTH_ROLES_.indexOf(u.role) !== -1;
  });
  if (!candidates.length) {
    recordFailedAttempt_(phone);
    throw new AppError('INVALID_CREDENTIALS', 'El teléfono o el PIN no coinciden');
  }
  var active = candidates.filter(function (u) { return u.active; });
  if (!active.length) {
    throw new AppError('ACCOUNT_LOCKED', 'Tu cuenta está desactivada, habla con Gestión');
  }

  // Same phone, several users (e.g. a teacher who also takes classes): the
  // PIN picks the account; if two share the PIN the higher role wins.
  var matches = active.filter(function (u) {
    return u.pinHash && safeEquals_(hashPin_(pin, u.pinSalt), u.pinHash);
  }).sort(function (a, b) { return AUTH_ROLE_RANK_[b.role] - AUTH_ROLE_RANK_[a.role]; });

  if (!matches.length) {
    var attempts = recordFailedAttempt_(phone);
    log_('WARN', active[0].userId, 'auth.login', 'Wrong PIN, attempt ' + attempts);
    throw new AppError('INVALID_CREDENTIALS', 'El teléfono o el PIN no coinciden');
  }

  var user = matches[0];
  var names = userNames_(user);
  var studentId = studentIdForUser_(user);
  clearAttempts_(phone);
  var issued = issueToken_({
    sub: user.userId, role: user.role, name: names.firstName,
    lastName: names.lastName, studentId: studentId
  });
  log_('INFO', user.userId, 'auth.login', 'ok');

  return {
    token: issued.token,
    expiresAt: issued.expiresAt,
    profile: {
      id: user.userId,
      studentId: studentId,
      firstName: names.firstName,
      lastName: names.lastName,
      role: user.role
    }
  };
}

function authVerify(data, ctx) {
  return {
    profile: {
      id: ctx.session.sub,
      studentId: ctx.session.sid || null,
      firstName: ctx.session.name || '',
      lastName: ctx.session.ln || '',
      role: ctx.session.role
    },
    expiresAt: Utilities.formatDate(new Date(ctx.session.exp), TZ, "yyyy-MM-dd'T'HH:mm:ssXXX")
  };
}

function authChangePin(data, ctx) {
  var newPin = String(data.newPin || '');
  var length = ctx.session.role === 'STUDENT' ? 4 : 6;
  if (!new RegExp('^\\d{' + length + '}$').test(newPin)) {
    throw new AppError('VALIDATION_ERROR', 'El PIN debe tener ' + length + ' dígitos');
  }

  return withLock_(function () {
    var user = readTable_('Users').map(normUser_).filter(function (u) {
      return u.userId === ctx.session.sub;
    })[0];
    if (!user) throw new AppError('NOT_FOUND', 'Usuario no encontrado');

    if (!safeEquals_(hashPin_(String(data.currentPin || ''), user.pinSalt), user.pinHash)) {
      throw new AppError('INVALID_CREDENTIALS', 'El PIN actual no es correcto');
    }

    var salt = newSalt_();
    updateRow_('Users', user._row, {
      pinSalt: salt, pinHash: hashPin_(newPin, salt), updatedAt: nowIso_()
    });
    log_('INFO', ctx.session.sub, 'auth.changePin', 'ok');
    return { ok: true };
  });
}
