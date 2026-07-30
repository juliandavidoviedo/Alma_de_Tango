/**
 * Code.gs — entry point and router.
 *
 * A single POST endpoint. The action is picked by the `action` field of the
 * body. It always answers HTTP 200; the real outcome travels in `ok`.
 *
 * Action names are public API and stay in Spanish.
 */

var ROUTES = {
  // auth
  'auth.login':               { fn: authLogin,          isPublic: true },
  'auth.verificar':           { fn: authVerify,         roles: ['ALUMNO', 'RECEPCION', 'ADMIN', 'PROFESOR'] },
  'auth.cambiarPin':          { fn: authChangePin,      roles: ['ALUMNO', 'RECEPCION', 'ADMIN', 'PROFESOR'] },

  // student
  'alumno.resumen':           { fn: studentSummary,       roles: ['ALUMNO'] },
  'alumno.historial':         { fn: studentHistory,       roles: ['ALUMNO'] },
  'alumno.actualizarPerfil':  { fn: studentUpdateProfile, roles: ['ALUMNO'] },

  // check-in
  'checkin.crear':            { fn: checkinCreate,      roles: ['ALUMNO'] },
  'checkin.codigoActual':     { fn: checkinCurrentCode, roles: ['RECEPCION', 'ADMIN'] },

  // loyalty
  'puntos.catalogo':          { fn: pointsCatalog,            roles: ['ALUMNO', 'RECEPCION', 'ADMIN'] },
  'puntos.movimientos':       { fn: pointsLedger,             roles: ['ALUMNO'] },
  'puntos.solicitarCanje':    { fn: pointsRequestRedemption,  roles: ['ALUMNO'] },

  // front desk
  'recepcion.buscarAlumno':     { fn: deskSearchStudent,      roles: ['RECEPCION', 'ADMIN'] },
  'recepcion.fichaAlumno':      { fn: deskStudentProfile,     roles: ['RECEPCION', 'ADMIN'] },
  'recepcion.crearAlumno':      { fn: deskCreateStudent,      roles: ['RECEPCION', 'ADMIN'] },
  'recepcion.venderPaquete':    { fn: deskSellPackage,        roles: ['RECEPCION', 'ADMIN'] },
  'recepcion.checkinManual':    { fn: deskManualCheckin,      roles: ['RECEPCION', 'ADMIN'] },
  'recepcion.anularAsistencia': { fn: deskVoidAttendance,     roles: ['RECEPCION', 'ADMIN'] },
  'recepcion.congelarPaquete':  { fn: deskFreezePackage,      roles: ['RECEPCION', 'ADMIN'] },
  'recepcion.salaEnVivo':       { fn: deskLiveRoom,           roles: ['RECEPCION', 'ADMIN'] },
  'recepcion.abrirClase':       { fn: deskOpenClass,          roles: ['RECEPCION', 'ADMIN'] },
  'recepcion.cerrarClase':      { fn: deskCloseClass,         roles: ['RECEPCION', 'ADMIN'] },
  'recepcion.aprobarCanje':     { fn: deskApproveRedemption,  roles: ['RECEPCION', 'ADMIN'] },

  // admin
  'admin.kpis':               { fn: adminKpis,              roles: ['ADMIN'] },
  'admin.alumnosEnRiesgo':    { fn: adminStudentsAtRisk,    roles: ['ADMIN', 'RECEPCION'] },
  'admin.exportarContable':   { fn: adminExportAccounting,  roles: ['ADMIN'] },

  // shared
  'agenda.proximas':          { fn: scheduleUpcoming,   roles: ['ALUMNO', 'RECEPCION', 'ADMIN'] }
};

function doPost(e) {
  var action = '(unknown)';
  try {
    var body = JSON.parse((e && e.postData && e.postData.contents) || '{}');
    action = body.action || '';

    if (!safeEquals_(body.apiKey || '', config_('API_KEY'))) {
      throw new AppError('API_KEY_INVALIDA', 'Clave de API inválida');
    }

    var route = ROUTES[action];
    if (!route) throw new AppError('NO_ENCONTRADO', 'Acción desconocida: ' + action);

    var ctx = { session: null };
    if (!route.isPublic) {
      ctx.session = verifyToken_(body.token);
      if (route.roles.indexOf(ctx.session.rol) === -1) {
        throw new AppError('SIN_PERMISO', 'Tu usuario no puede hacer esta acción');
      }
    }

    return respond_({ ok: true, data: route.fn(body.data || {}, ctx) });

  } catch (err) {
    if (err && err.isAppError) {
      return respond_({ ok: false, error: { codigo: err.codigo, mensaje: err.mensaje } });
    }
    log_('ERROR', '', action, String(err && err.stack || err));
    return respond_({
      ok: false,
      error: { codigo: 'ERROR_INTERNO', mensaje: 'Ocurrió un error inesperado' }
    });
  }
}

/**
 * GET only proves the deployment is alive. It exposes no data.
 */
function doGet() {
  return respond_({ ok: true, data: { servicio: 'alma-platform', hora: nowIso_() } });
}

function respond_(payload) {
  return ContentService
    .createTextOutput(JSON.stringify(payload))
    .setMimeType(ContentService.MimeType.JSON);
}
