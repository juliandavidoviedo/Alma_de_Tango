/**
 * Code.gs — entry point and router.
 *
 * A single POST endpoint. The action is picked by the `action` field of the
 * body. It always answers HTTP 200; the real outcome travels in `ok`.
 *
 * Action names are `domain.verb` in lowerCamelCase and are public API: renaming
 * one is a breaking change for every client.
 */

var ROUTES = {
  // auth
  'auth.login':               { fn: authLogin,          isPublic: true },
  // Users sheet (docs/09): login only ever issues STAFF | TEACHER | STUDENT.
  'auth.verify':           { fn: authVerify,         roles: ['STAFF', 'TEACHER', 'STUDENT'] },
  'auth.changePin':          { fn: authChangePin,      roles: ['STAFF', 'TEACHER', 'STUDENT'] },

  // student
  'student.summary':           { fn: studentSummary,       roles: ['ALUMNO'] },
  'student.history':         { fn: studentHistory,       roles: ['ALUMNO'] },
  'student.updateProfile':  { fn: studentUpdateProfile, roles: ['ALUMNO'] },

  // check-in
  'checkin.create':            { fn: checkinCreate,      roles: ['ALUMNO'] },
  'checkin.currentCode':     { fn: checkinCurrentCode, roles: ['RECEPCION', 'ADMIN'] },

  // loyalty
  'loyalty.catalog':          { fn: pointsCatalog,            roles: ['ALUMNO', 'RECEPCION', 'ADMIN'] },
  'loyalty.ledger':       { fn: pointsLedger,             roles: ['ALUMNO'] },
  'loyalty.requestRedemption':    { fn: pointsRequestRedemption,  roles: ['ALUMNO'] },

  // front desk
  'frontDesk.searchStudent':     { fn: deskSearchStudent,      roles: ['RECEPCION', 'ADMIN'] },
  'frontDesk.studentProfile':      { fn: deskStudentProfile,     roles: ['RECEPCION', 'ADMIN'] },
  'frontDesk.createStudent':      { fn: deskCreateStudent,      roles: ['RECEPCION', 'ADMIN'] },
  'frontDesk.sellPackage':    { fn: deskSellPackage,        roles: ['RECEPCION', 'ADMIN'] },
  'frontDesk.manualCheckin':    { fn: deskManualCheckin,      roles: ['RECEPCION', 'ADMIN'] },
  'frontDesk.voidAttendance': { fn: deskVoidAttendance,     roles: ['RECEPCION', 'ADMIN'] },
  'frontDesk.freezePackage':  { fn: deskFreezePackage,      roles: ['RECEPCION', 'ADMIN'] },
  'frontDesk.liveRoom':       { fn: deskLiveRoom,           roles: ['RECEPCION', 'ADMIN'] },
  'frontDesk.openClass':       { fn: deskOpenClass,          roles: ['RECEPCION', 'ADMIN'] },
  'frontDesk.closeClass':      { fn: deskCloseClass,         roles: ['RECEPCION', 'ADMIN'] },
  'frontDesk.approveRedemption':     { fn: deskApproveRedemption,  roles: ['RECEPCION', 'ADMIN'] },

  // admin
  'admin.kpis':               { fn: adminKpis,              roles: ['ADMIN'] },
  'admin.studentsAtRisk':    { fn: adminStudentsAtRisk,    roles: ['ADMIN', 'RECEPCION'] },
  'admin.exportAccounting':   { fn: adminExportAccounting,  roles: ['ADMIN'] },

  // classes (controlled attendance pilot — read-only for now)
  'classes.roster':          { fn: classesRoster,          roles: ['PROFESOR', 'RECEPCION', 'ADMIN'] },

  // shared
  'schedule.upcoming':          { fn: scheduleUpcoming,   roles: ['ALUMNO', 'RECEPCION', 'ADMIN'] },

  // public beta registration (/registro-estudiante) — see Registration.gs.
  // submit/lookup are isPublic: the person registering has no session; the
  // shared BACKEND_API_KEY (checked above, before routing) is the only gate.
  // recent/detail are Gestión views and require a STAFF login (docs/09 §2).
  'registration.submit':  { fn: registrationSubmit,  isPublic: true },
  'registration.lookup':  { fn: registrationLookup,  isPublic: true },
  'registration.recent':  { fn: registrationRecent,  roles: ['STAFF'] },
  'registration.detail':  { fn: registrationDetail,  roles: ['STAFF'] },

  // MVP launch (docs/09 §4) — roles STAFF | TEACHER | STUDENT only.
  // TEACHER on sessions.* / attendance.mark: only sessions they teach.
  // STUDENT on account.statement: the studentId comes from the token.
  'plans.list':             { fn: plansList,             roles: ['STAFF'] },
  'groups.list':            { fn: groupsList,            roles: ['STAFF', 'TEACHER'] },
  'enrollment.search':      { fn: enrollmentSearch,      roles: ['STAFF'] },
  'enrollment.complete':    { fn: enrollmentComplete,    roles: ['STAFF'] },
  'account.statement':      { fn: accountStatement,      roles: ['STAFF', 'STUDENT'] },
  'account.overdue':        { fn: accountOverdue,        roles: ['STAFF'] },
  'account.markPaid':       { fn: accountMarkPaid,       roles: ['STAFF'] },
  'account.voidItem':       { fn: accountVoidItem,       roles: ['STAFF'] },
  'account.payments':       { fn: accountPayments,       roles: ['STAFF'] },
  'sessions.generate':      { fn: sessionsGenerate,      roles: ['STAFF'] },
  'sessions.create':        { fn: sessionsCreate,        roles: ['STAFF'] },
  'sessions.list':          { fn: sessionsList,          roles: ['STAFF', 'TEACHER'] },
  'sessions.roster':        { fn: sessionsRoster,        roles: ['STAFF', 'TEACHER'] },
  'sessions.addDropIn':     { fn: sessionsAddDropIn,     roles: ['STAFF'] },
  'sessions.addMakeUp':     { fn: sessionsAddMakeUp,     roles: ['STAFF'] },
  'sessions.markNotGiven':  { fn: sessionsMarkNotGiven,  roles: ['STAFF'] },
  'attendance.mark':        { fn: attendanceMark,        roles: ['STAFF', 'TEACHER'] }
};

function doPost(e) {
  var action = '(unknown)';
  try {
    var body = JSON.parse((e && e.postData && e.postData.contents) || '{}');
    action = body.action || '';

    if (!safeEquals_(body.apiKey || '', scriptProp_('BACKEND_API_KEY') || '')) {
      throw new AppError('INVALID_API_KEY', 'Clave de API inválida');
    }

    var route = ROUTES[action];
    if (!route) throw new AppError('NOT_FOUND', 'Acción desconocida: ' + action);

    var ctx = { session: null };
    if (!route.isPublic) {
      ctx.session = verifyToken_(body.token);
      if (route.roles.indexOf(ctx.session.role) === -1) {
        throw new AppError('FORBIDDEN', 'Tu usuario no puede hacer esta acción');
      }
    }

    return respond_({ ok: true, data: route.fn(body.data || {}, ctx) });

  } catch (err) {
    if (err && err.isAppError) {
      return respond_({ ok: false, error: { code: err.code, message: err.message } });
    }
    log_('ERROR', '', action, String(err && err.stack || err));
    return respond_({
      ok: false,
      error: { code: 'INTERNAL_ERROR', message: 'Ocurrió un error inesperado' }
    });
  }
}

/**
 * GET only proves the deployment is alive. It exposes no data.
 */
function doGet() {
  return respond_({ ok: true, data: { service: 'alma-platform', time: nowIso_() } });
}

function respond_(payload) {
  return ContentService
    .createTextOutput(JSON.stringify(payload))
    .setMimeType(ContentService.MimeType.JSON);
}
