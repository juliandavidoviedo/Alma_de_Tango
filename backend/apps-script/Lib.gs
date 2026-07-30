/**
 * Lib.gs — acceso a hojas, configuración, IDs y utilidades.
 *
 * Todas las hojas se leen por NOMBRE de columna, nunca por índice, para que
 * recepción pueda reordenar columnas sin romper el backend.
 */

var TZ = 'America/Bogota';

// ---------------------------------------------------------------- hojas

function ss_() {
  return SpreadsheetApp.getActiveSpreadsheet();
}

function hoja_(nombre) {
  var h = ss_().getSheetByName(nombre);
  if (!h) throw new ErrorApp('NO_ENCONTRADO', 'No existe la hoja ' + nombre);
  return h;
}

/** Encabezados de una hoja como { nombreColumna: indice0 }. */
function encabezados_(nombre) {
  var h = hoja_(nombre);
  var fila = h.getRange(1, 1, 1, h.getLastColumn()).getValues()[0];
  var mapa = {};
  for (var i = 0; i < fila.length; i++) {
    var k = String(fila[i]).trim();
    if (k) mapa[k] = i;
  }
  return mapa;
}

/**
 * Lee toda una hoja como arreglo de objetos.
 * Cada objeto lleva `_fila` con su número de fila real (1-based) para poder
 * escribir de vuelta sin volver a buscar.
 */
function leerTabla_(nombre) {
  var h = hoja_(nombre);
  var ultimaFila = h.getLastRow();
  if (ultimaFila < 2) return [];
  var cols = h.getLastColumn();
  var datos = h.getRange(1, 1, ultimaFila, cols).getValues();
  var cab = datos[0].map(function (c) { return String(c).trim(); });
  var out = [];
  for (var r = 1; r < datos.length; r++) {
    var obj = { _fila: r + 1 };
    var vacia = true;
    for (var c = 0; c < cab.length; c++) {
      if (!cab[c]) continue;
      obj[cab[c]] = datos[r][c];
      if (datos[r][c] !== '' && datos[r][c] !== null) vacia = false;
    }
    if (!vacia) out.push(obj);
  }
  return out;
}

/** Primer registro que cumple el predicado, o null. */
function buscarEn_(nombreHoja, pred) {
  var filas = leerTabla_(nombreHoja);
  for (var i = 0; i < filas.length; i++) if (pred(filas[i])) return filas[i];
  return null;
}

/** Agrega una fila a partir de un objeto { columna: valor }. */
function agregarFila_(nombreHoja, obj) {
  var h = hoja_(nombreHoja);
  var cab = encabezados_(nombreHoja);
  var fila = new Array(h.getLastColumn()).fill('');
  for (var k in obj) {
    if (k in cab) fila[cab[k]] = obj[k];
  }
  h.appendRow(fila);
  return h.getLastRow();
}

/** Actualiza celdas puntuales de una fila existente. */
function actualizarFila_(nombreHoja, numeroFila, cambios) {
  var h = hoja_(nombreHoja);
  var cab = encabezados_(nombreHoja);
  for (var k in cambios) {
    if (!(k in cab)) continue;
    h.getRange(numeroFila, cab[k] + 1).setValue(cambios[k]);
  }
}

// ---------------------------------------------------------------- config

var _configCache = null;

function config_(clave, porDefecto) {
  if (!_configCache) {
    _configCache = {};
    leerTabla_('Config').forEach(function (f) {
      _configCache[String(f.clave).trim()] = f.valor;
    });
  }
  var v = _configCache[clave];
  if (v === undefined || v === '') {
    if (porDefecto === undefined) {
      throw new ErrorApp('DATOS_INVALIDOS', 'Falta la clave de Config: ' + clave);
    }
    return porDefecto;
  }
  return v;
}

function configNum_(clave, porDefecto) {
  return Number(config_(clave, porDefecto));
}

// ---------------------------------------------------------------- IDs

/**
 * Genera el siguiente ID con prefijo, leyendo el máximo actual de la columna.
 * Debe llamarse siempre dentro del lock de escritura.
 */
function siguienteId_(nombreHoja, columna, prefijo, ancho) {
  var max = 0;
  leerTabla_(nombreHoja).forEach(function (f) {
    var v = String(f[columna] || '');
    var m = v.match(/(\d+)$/);
    if (m) max = Math.max(max, parseInt(m[1], 10));
  });
  var n = String(max + 1);
  while (n.length < (ancho || 4)) n = '0' + n;
  return prefijo + n;
}

// ---------------------------------------------------------------- fechas

function ahora_() {
  return new Date();
}

function isoAhora_() {
  return Utilities.formatDate(ahora_(), TZ, "yyyy-MM-dd'T'HH:mm:ssXXX");
}

function hoyISO_() {
  return Utilities.formatDate(ahora_(), TZ, 'yyyy-MM-dd');
}

function fechaISO_(d) {
  if (!d) return '';
  if (typeof d === 'string') return d.substring(0, 10);
  return Utilities.formatDate(new Date(d), TZ, 'yyyy-MM-dd');
}

function aFecha_(v) {
  if (v instanceof Date) return v;
  if (!v) return null;
  var s = String(v).substring(0, 10);
  var p = s.split('-');
  if (p.length !== 3) return null;
  return new Date(Number(p[0]), Number(p[1]) - 1, Number(p[2]));
}

function diasEntre_(a, b) {
  var d1 = aFecha_(a), d2 = aFecha_(b);
  if (!d1 || !d2) return null;
  return Math.round((d2.getTime() - d1.getTime()) / 86400000);
}

function sumarDias_(fecha, dias) {
  var d = aFecha_(fecha);
  d.setDate(d.getDate() + dias);
  return fechaISO_(d);
}

/** Minutos transcurridos hoy, en zona Bogotá. */
function minutosDelDia_(d) {
  var s = Utilities.formatDate(d || ahora_(), TZ, 'HH:mm');
  var p = s.split(':');
  return Number(p[0]) * 60 + Number(p[1]);
}

/** Convierte un valor de celda de hora ("19:00" o Date) a minutos del día. */
function horaAMinutos_(v) {
  if (v instanceof Date) {
    return v.getHours() * 60 + v.getMinutes();
  }
  var p = String(v).trim().split(':');
  if (p.length < 2) return null;
  return Number(p[0]) * 60 + Number(p[1]);
}

// ---------------------------------------------------------------- cripto

function sha256_(texto) {
  var bytes = Utilities.computeDigest(
    Utilities.DigestAlgorithm.SHA_256, texto, Utilities.Charset.UTF_8);
  return bytes.map(function (b) {
    return ('0' + (b & 0xff).toString(16)).slice(-2);
  }).join('');
}

function hmac_(texto, clave) {
  var bytes = Utilities.computeHmacSha256Signature(texto, clave);
  return bytes.map(function (b) {
    return ('0' + (b & 0xff).toString(16)).slice(-2);
  }).join('');
}

/** Comparación en tiempo constante, para no filtrar información por timing. */
function igualSeguro_(a, b) {
  a = String(a); b = String(b);
  if (a.length !== b.length) return false;
  var dif = 0;
  for (var i = 0; i < a.length; i++) dif |= a.charCodeAt(i) ^ b.charCodeAt(i);
  return dif === 0;
}

// ---------------------------------------------------------------- errores

function ErrorApp(codigo, mensaje) {
  this.codigo = codigo;
  this.mensaje = mensaje || codigo;
  this.esErrorApp = true;
}

// ---------------------------------------------------------------- log

function log_(nivel, usuario, accion, detalle) {
  try {
    agregarFila_('Log', {
      timestamp: isoAhora_(),
      nivel: nivel,
      usuario: usuario || '',
      accion: accion || '',
      detalle: typeof detalle === 'string' ? detalle : JSON.stringify(detalle || {})
    });
  } catch (e) {
    // Nunca dejar que un fallo de bitácora tumbe la operación real.
    console.error('log_ falló: ' + e);
  }
}

// ---------------------------------------------------------------- lock

/** Ejecuta fn con el lock del script tomado. Toda escritura pasa por acá. */
function conLock_(fn) {
  var lock = LockService.getScriptLock();
  if (!lock.tryLock(20000)) {
    throw new ErrorApp('DATOS_INVALIDOS', 'El sistema está ocupado, intenta de nuevo');
  }
  try {
    _configCache = null; // recargar config dentro de la sección crítica
    return fn();
  } finally {
    lock.releaseLock();
  }
}
