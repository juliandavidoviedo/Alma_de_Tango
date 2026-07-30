/**
 * Code.gs — punto de entrada y enrutador.
 *
 * Un solo endpoint POST. La acción se elige con el campo `action` del cuerpo.
 * Siempre responde HTTP 200; el resultado real va en `ok`.
 */

var RUTAS = {
  // auth
  'auth.login':               { fn: authLogin,            publico: true },
  'auth.verificar':           { fn: authVerificar,        roles: ['ALUMNO', 'RECEPCION', 'ADMIN', 'PROFESOR'] },
  'auth.cambiarPin':          { fn: authCambiarPin,       roles: ['ALUMNO', 'RECEPCION', 'ADMIN', 'PROFESOR'] },

  // alumno
  'alumno.resumen':           { fn: alumnoResumen,        roles: ['ALUMNO'] },
  'alumno.historial':         { fn: alumnoHistorial,      roles: ['ALUMNO'] },
  'alumno.actualizarPerfil':  { fn: alumnoActualizarPerfil, roles: ['ALUMNO'] },

  // check-in
  'checkin.crear':            { fn: checkinCrear,         roles: ['ALUMNO'] },
  'checkin.codigoActual':     { fn: checkinCodigoActual,  roles: ['RECEPCION', 'ADMIN'] },

  // puntos
  'puntos.catalogo':          { fn: puntosCatalogo,       roles: ['ALUMNO', 'RECEPCION', 'ADMIN'] },
  'puntos.movimientos':       { fn: puntosMovimientos,    roles: ['ALUMNO'] },
  'puntos.solicitarCanje':    { fn: puntosSolicitarCanje, roles: ['ALUMNO'] },

  // recepción
  'recepcion.buscarAlumno':   { fn: recBuscarAlumno,      roles: ['RECEPCION', 'ADMIN'] },
  'recepcion.fichaAlumno':    { fn: recFichaAlumno,       roles: ['RECEPCION', 'ADMIN'] },
  'recepcion.crearAlumno':    { fn: recCrearAlumno,       roles: ['RECEPCION', 'ADMIN'] },
  'recepcion.venderPaquete':  { fn: recVenderPaquete,     roles: ['RECEPCION', 'ADMIN'] },
  'recepcion.checkinManual':  { fn: recCheckinManual,     roles: ['RECEPCION', 'ADMIN'] },
  'recepcion.anularAsistencia': { fn: recAnularAsistencia, roles: ['RECEPCION', 'ADMIN'] },
  'recepcion.congelarPaquete': { fn: recCongelarPaquete,  roles: ['RECEPCION', 'ADMIN'] },
  'recepcion.salaEnVivo':     { fn: recSalaEnVivo,        roles: ['RECEPCION', 'ADMIN'] },
  'recepcion.abrirClase':     { fn: recAbrirClase,        roles: ['RECEPCION', 'ADMIN'] },
  'recepcion.cerrarClase':    { fn: recCerrarClase,       roles: ['RECEPCION', 'ADMIN'] },
  'recepcion.aprobarCanje':   { fn: recAprobarCanje,      roles: ['RECEPCION', 'ADMIN'] },

  // admin
  'admin.kpis':               { fn: adminKpis,            roles: ['ADMIN'] },
  'admin.alumnosEnRiesgo':    { fn: adminAlumnosEnRiesgo, roles: ['ADMIN', 'RECEPCION'] },
  'admin.exportarContable':   { fn: adminExportarContable, roles: ['ADMIN'] },

  // común
  'agenda.proximas':          { fn: agendaProximas,       roles: ['ALUMNO', 'RECEPCION', 'ADMIN'] }
};

function doPost(e) {
  var accion = '(desconocida)';
  try {
    var cuerpo = JSON.parse((e && e.postData && e.postData.contents) || '{}');
    accion = cuerpo.action || '';

    if (!igualSeguro_(cuerpo.apiKey || '', config_('API_KEY'))) {
      throw new ErrorApp('API_KEY_INVALIDA', 'Clave de API inválida');
    }

    var ruta = RUTAS[accion];
    if (!ruta) throw new ErrorApp('NO_ENCONTRADO', 'Acción desconocida: ' + accion);

    var ctx = { sesion: null };
    if (!ruta.publico) {
      ctx.sesion = verificarToken_(cuerpo.token);
      if (ruta.roles.indexOf(ctx.sesion.rol) === -1) {
        throw new ErrorApp('SIN_PERMISO', 'Tu usuario no puede hacer esta acción');
      }
    }

    return responder_({ ok: true, data: ruta.fn(cuerpo.data || {}, ctx) });

  } catch (err) {
    if (err && err.esErrorApp) {
      return responder_({ ok: false, error: { codigo: err.codigo, mensaje: err.mensaje } });
    }
    log_('ERROR', '', accion, String(err && err.stack || err));
    return responder_({
      ok: false,
      error: { codigo: 'ERROR_INTERNO', mensaje: 'Ocurrió un error inesperado' }
    });
  }
}

/**
 * GET solo sirve para verificar que la implementación está viva. No expone datos.
 */
function doGet() {
  return responder_({ ok: true, data: { servicio: 'alma-de-tango-crm', hora: isoAhora_() } });
}

function responder_(obj) {
  return ContentService
    .createTextOutput(JSON.stringify(obj))
    .setMimeType(ContentService.MimeType.JSON);
}
