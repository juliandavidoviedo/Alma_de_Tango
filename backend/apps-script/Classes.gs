/**
 * Classes.gs — the controlled-pilot attendance domain: rooms and rosters.
 *
 * See docs/02-modelo-datos-sheets.md §11 for the Salones/Confirmaciones/
 * AsistenciaClase schema and the EXPECTED/CONFIRMED/PRESENT/ABSENT/LATE/
 * EXCUSED/CANCELLED state model. This file is read-only for now: writes
 * (mark all present, set attendance, close attendance) land in a later
 * commit, on top of the helpers defined here.
 */

/** Resolves the `Profesores` row linked to a staff login, or null. */
function teacherProfile_(usuarioId) {
  return findIn_('Profesores', function (t) { return t.usuarioId === usuarioId; });
}

/** Throws FORBIDDEN if a PROFESOR session is asking about a class that isn't theirs. */
function assertOwnClass_(danceClass, ctx) {
  if (ctx.session.role !== 'PROFESOR') return;
  var teacher = teacherProfile_(ctx.session.sub);
  if (!teacher || teacher.profesorId !== danceClass.profesorId) {
    throw new AppError('FORBIDDEN', 'Esta clase no es tuya');
  }
}

/**
 * Expected/confirmed/present roster for one class. Read-only: does not
 * create or modify any `AsistenciaClase`/`Confirmaciones` row.
 */
function classesRoster(data, ctx) {
  var classId = String(data.classId || '');
  if (!classId) throw new AppError('VALIDATION_ERROR', 'Falta la clase');

  var danceClass = findIn_('Clases', function (c) { return c.claseId === classId; });
  if (!danceClass) throw new AppError('NOT_FOUND', 'Clase no encontrada');

  assertOwnClass_(danceClass, ctx);

  var teacher = findIn_('Profesores', function (t) { return t.profesorId === danceClass.profesorId; });
  var room = danceClass.salonId
    ? findIn_('Salones', function (s) { return s.salonId === danceClass.salonId; })
    : null;

  var students = {};
  readTable_('Alumnos').forEach(function (a) { students[a.alumnoId] = a; });

  var roster = readTable_('AsistenciaClase')
    .filter(function (r) { return r.claseId === classId; })
    .map(function (r) {
      var student = students[r.alumnoId] || {};
      return toClassAttendanceEntryDto_(r, (student.nombre || '?') + ' ' + (student.apellido || ''));
    });
  roster.sort(function (a, b) { return a.studentName.localeCompare(b.studentName); });

  // Expected/confirmed/present are three independent funnel metrics
  // (docs/02-modelo-datos-sheets.md §11.4) — confirmed comes from
  // `Confirmaciones`, not derived from the roster's own status.
  var confirmedCount = readTable_('Confirmaciones').filter(function (c) {
    return c.claseId === classId && String(c.estado).toUpperCase() === 'CONFIRMADA';
  }).length;

  var presentCount = roster.filter(function (r) {
    return r.status === 'PRESENT' || r.status === 'LATE';
  }).length;

  return {
    class: toClassDto_(danceClass, teacher ? teacher.nombre : ''),
    room: room ? toRoomDto_(room) : null,
    roster: roster,
    expectedCount: roster.filter(function (r) { return r.status !== 'CANCELLED'; }).length,
    confirmedCount: confirmedCount,
    presentCount: presentCount
  };
}
