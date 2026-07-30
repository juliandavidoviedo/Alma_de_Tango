/**
 * Auth.gs — login por teléfono + PIN y tokens de sesión firmados.
 *
 * El token es `payloadBase64.firmaHMAC`. No hay estado en servidor: la firma
 * garantiza integridad y el campo `exp` la vigencia. Cerrar sesión es borrar
 * el token en el cliente; para revocar de verdad, poner el alumno en BLOQUEADO.
 */

// -------------------------------------------------------------- tokens

function emitirToken_(sujetoId, rol, nombre) {
  var vigenciaMs = (rol === 'ALUMNO')
    ? configNum_('VIGENCIA_TOKEN_DIAS_ALUMNO', 30) * 86400000
    : configNum_('VIGENCIA_TOKEN_HORAS_STAFF', 12) * 3600000;

  var payload = {
    sub: sujetoId,
    rol: rol,
    nombre: nombre,
    exp: Date.now() + vigenciaMs
  };
  var b64 = Utilities.base64EncodeWebSafe(JSON.stringify(payload));
  var firma = hmac_(b64, config_('SECRETO_TOKEN'));
  return {
    token: b64 + '.' + firma,
    expiraEn: Utilities.formatDate(new Date(payload.exp), TZ, "yyyy-MM-dd'T'HH:mm:ssXXX")
  };
}

function verificarToken_(token) {
  if (!token) throw new ErrorApp('NO_AUTENTICADO', 'Debes iniciar sesión');
  var partes = String(token).split('.');
  if (partes.length !== 2) throw new ErrorApp('NO_AUTENTICADO', 'Sesión inválida');

  var esperada = hmac_(partes[0], config_('SECRETO_TOKEN'));
  if (!igualSeguro_(partes[1], esperada)) {
    throw new ErrorApp('NO_AUTENTICADO', 'Sesión inválida');
  }

  var payload;
  try {
    payload = JSON.parse(Utilities.newBlob(
      Utilities.base64DecodeWebSafe(partes[0])).getDataAsString());
  } catch (e) {
    throw new ErrorApp('NO_AUTENTICADO', 'Sesión inválida');
  }

  if (!payload.exp || Date.now() > payload.exp) {
    throw new ErrorApp('NO_AUTENTICADO', 'Tu sesión expiró, vuelve a entrar');
  }
  return payload;
}

// -------------------------------------------------------------- PIN

function hashPin_(pin, salt) {
  return sha256_(String(pin) + '|' + String(salt));
}

function nuevoSalt_() {
  return Utilities.getUuid().replace(/-/g, '');
}

/** PIN numérico aleatorio, evitando secuencias obvias. */
function generarPin_(digitos) {
  var n = digitos || 4;
  for (var intento = 0; intento < 20; intento++) {
    var pin = '';
    for (var i = 0; i < n; i++) pin += Math.floor(Math.random() * 10);
    if (/^(\d)\1+$/.test(pin)) continue;          // 1111
    if (pin === '1234' || pin === '0000') continue;
    return pin;
  }
  return pin;
}

// -------------------------------------------------------------- intentos

var MAX_INTENTOS = 5;
var VENTANA_INTENTOS_MS = 15 * 60 * 1000;

function claveIntentos_(telefono) {
  return 'intentos_' + telefono;
}

function registrarIntentoFallido_(telefono) {
  var cache = CacheService.getScriptCache();
  var k = claveIntentos_(telefono);
  var n = Number(cache.get(k) || 0) + 1;
  cache.put(k, String(n), VENTANA_INTENTOS_MS / 1000);
  return n;
}

function verificarBloqueo_(telefono) {
  var n = Number(CacheService.getScriptCache().get(claveIntentos_(telefono)) || 0);
  if (n >= MAX_INTENTOS) {
    throw new ErrorApp('CUENTA_BLOQUEADA',
      'Demasiados intentos. Espera 15 minutos o pide ayuda en recepción');
  }
}

function limpiarIntentos_(telefono) {
  CacheService.getScriptCache().remove(claveIntentos_(telefono));
}

// -------------------------------------------------------------- acciones

function authLogin(data) {
  var telefono = String(data.telefono || '').replace(/\D/g, '');
  var pin = String(data.pin || '');
  if (!telefono || !pin) {
    throw new ErrorApp('DATOS_INVALIDOS', 'Faltan el teléfono o el PIN');
  }

  verificarBloqueo_(telefono);

  // El staff manda sobre el padrón de alumnos: si el mismo teléfono está en
  // ambas hojas, entra con el rol de mayor privilegio.
  var usuario = buscarEn_('Usuarios', function (u) {
    return String(u.telefono).replace(/\D/g, '') === telefono && u.activo === true;
  });

  var registro, rol, id, nombre;
  if (usuario) {
    registro = usuario; rol = String(usuario.rol).toUpperCase();
    id = usuario.usuarioId; nombre = usuario.nombre;
  } else {
    var alumno = buscarEn_('Alumnos', function (a) {
      return String(a.telefono).replace(/\D/g, '') === telefono;
    });
    if (!alumno) {
      registrarIntentoFallido_(telefono);
      throw new ErrorApp('CREDENCIAL_INVALIDA', 'El teléfono o el PIN no coinciden');
    }
    if (String(alumno.estado).toUpperCase() === 'BLOQUEADO') {
      throw new ErrorApp('CUENTA_BLOQUEADA', 'Tu cuenta está bloqueada, habla con recepción');
    }
    registro = alumno; rol = 'ALUMNO';
    id = alumno.alumnoId; nombre = alumno.nombre;
  }

  if (!registro.pinHash || !igualSeguro_(hashPin_(pin, registro.pinSalt), registro.pinHash)) {
    var n = registrarIntentoFallido_(telefono);
    log_('WARN', id, 'auth.login', 'PIN incorrecto, intento ' + n);
    throw new ErrorApp('CREDENCIAL_INVALIDA', 'El teléfono o el PIN no coinciden');
  }

  limpiarIntentos_(telefono);
  var t = emitirToken_(id, rol, nombre);
  log_('INFO', id, 'auth.login', 'ok');

  return {
    token: t.token,
    expiraEn: t.expiraEn,
    perfil: {
      id: id,
      alumnoId: rol === 'ALUMNO' ? id : null,
      nombre: nombre,
      apellido: registro.apellido || '',
      rol: rol
    }
  };
}

function authVerificar(data, ctx) {
  return {
    perfil: { id: ctx.sesion.sub, alumnoId: ctx.sesion.rol === 'ALUMNO' ? ctx.sesion.sub : null,
              nombre: ctx.sesion.nombre, rol: ctx.sesion.rol },
    expiraEn: Utilities.formatDate(new Date(ctx.sesion.exp), TZ, "yyyy-MM-dd'T'HH:mm:ssXXX")
  };
}

function authCambiarPin(data, ctx) {
  var nuevo = String(data.pinNuevo || '');
  var esAlumno = ctx.sesion.rol === 'ALUMNO';
  var largo = esAlumno ? 4 : 6;
  if (!new RegExp('^\\d{' + largo + '}$').test(nuevo)) {
    throw new ErrorApp('DATOS_INVALIDOS', 'El PIN debe tener ' + largo + ' dígitos');
  }

  return conLock_(function () {
    var hoja = esAlumno ? 'Alumnos' : 'Usuarios';
    var campoId = esAlumno ? 'alumnoId' : 'usuarioId';
    var reg = buscarEn_(hoja, function (f) { return f[campoId] === ctx.sesion.sub; });
    if (!reg) throw new ErrorApp('NO_ENCONTRADO', 'Usuario no encontrado');

    if (!igualSeguro_(hashPin_(String(data.pinActual || ''), reg.pinSalt), reg.pinHash)) {
      throw new ErrorApp('CREDENCIAL_INVALIDA', 'El PIN actual no es correcto');
    }

    var salt = nuevoSalt_();
    actualizarFila_(hoja, reg._fila, { pinSalt: salt, pinHash: hashPin_(nuevo, salt) });
    log_('INFO', ctx.sesion.sub, 'auth.cambiarPin', 'ok');
    return { ok: true };
  });
}
