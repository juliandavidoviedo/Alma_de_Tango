/**
 * Route contract tests.
 *
 * Runs on plain Node with no dependencies: `node backend/tests/routes.test.js`
 *
 * Code.gs cannot be evaluated outside Apps Script — its ROUTES table references
 * handlers defined in other files — so this parses the source instead. Parsing
 * is the point: it also lets us assert that no legacy action name survives
 * anywhere in the backend, including log calls and comments.
 */

'use strict';

const fs = require('fs');
const path = require('path');

const SCRIPT_DIR = path.join(__dirname, '..', 'apps-script');
const gsFiles = fs.readdirSync(SCRIPT_DIR).filter((f) => f.endsWith('.gs'));
const allSource = gsFiles
  .map((f) => fs.readFileSync(path.join(SCRIPT_DIR, f), 'utf8'))
  .join('\n');
const routerSource = fs.readFileSync(path.join(SCRIPT_DIR, 'Code.gs'), 'utf8');

let failures = 0;
let checks = 0;

function check(name, condition, detail) {
  checks++;
  if (condition) return;
  failures++;
  console.error(`  FAIL  ${name}${detail ? ' — ' + detail : ''}`);
}

// --- what the router actually declares -------------------------------------
const entries = [...routerSource.matchAll(/^\s*'([^']+)':\s*\{\s*fn:\s*([A-Za-z0-9_]+)(.*)$/gm)]
  .map(([, action, handler, rest]) => {
    const rolesMatch = rest.match(/roles:\s*\[([^\]]*)\]/);
    return {
      action,
      handler,
      isPublic: /isPublic:\s*true/.test(rest),
      roles: rolesMatch ? [...rolesMatch[1].matchAll(/'([^']+)'/g)].map((m) => m[1]) : []
    };
  });

const actions = entries.map((e) => e.action);
const definedFns = new Set(
  [...allSource.matchAll(/^function\s+([A-Za-z0-9_]+)/gm)].map((m) => m[1])
);

// --- the 48 routes, frozen (31 pre-MVP + 17 MVP, docs/09 §4) -------------------------------------------------
const EXPECTED_ACTIONS = [
  'auth.login',
  'auth.verify',
  'auth.changePin',
  'student.summary',
  'student.history',
  'student.updateProfile',
  'checkin.create',
  'checkin.currentCode',
  'loyalty.catalog',
  'loyalty.ledger',
  'loyalty.requestRedemption',
  'frontDesk.searchStudent',
  'frontDesk.studentProfile',
  'frontDesk.createStudent',
  'frontDesk.sellPackage',
  'frontDesk.manualCheckin',
  'frontDesk.voidAttendance',
  'frontDesk.freezePackage',
  'frontDesk.liveRoom',
  'frontDesk.openClass',
  'frontDesk.closeClass',
  'frontDesk.approveRedemption',
  'admin.kpis',
  'admin.studentsAtRisk',
  'admin.exportAccounting',
  'schedule.upcoming',
  'classes.roster',
  'registration.submit',
  'registration.lookup',
  'registration.recent',
  'registration.detail'
];

/** The 17 routes added for the MVP launch (docs/09 §4). */
const MVP_ACTIONS = [
  'plans.list',
  'groups.list',
  'enrollment.search',
  'enrollment.complete',
  'account.statement',
  'account.overdue',
  'account.markPaid',
  'account.voidItem',
  'account.payments',
  'sessions.generate',
  'sessions.create',
  'sessions.list',
  'sessions.roster',
  'sessions.addDropIn',
  'sessions.addMakeUp',
  'sessions.markNotGiven',
  'attendance.mark'
];
EXPECTED_ACTIONS.push(...MVP_ACTIONS);

const MVP_ROLES = ['STAFF', 'TEACHER', 'STUDENT'];

/**
 * Every action name replaced in this refactor. If any of these reappears
 * anywhere in the backend source, the rename regressed.
 */
const LEGACY_ACTIONS = [
  'auth.verificar',
  'auth.cambiarPin',
  'alumno.resumen',
  'alumno.historial',
  'alumno.actualizarPerfil',
  'checkin.crear',
  'checkin.codigoActual',
  'puntos.catalogo',
  'puntos.movimientos',
  'puntos.solicitarCanje',
  'recepcion.buscarAlumno',
  'recepcion.fichaAlumno',
  'recepcion.crearAlumno',
  'recepcion.venderPaquete',
  'recepcion.checkinManual',
  'recepcion.anularAsistencia',
  'recepcion.congelarPaquete',
  'recepcion.salaEnVivo',
  'recepcion.abrirClase',
  'recepcion.cerrarClase',
  'recepcion.aprobarCanje',
  'admin.alumnosEnRiesgo',
  'admin.exportarContable',
  'agenda.proximas'
];

console.log('routes: registry');

check('exactly 48 routes declared', actions.length === 48, `got ${actions.length}`);
check('all route names unique', new Set(actions).size === actions.length,
  'duplicates: ' + actions.filter((a, i) => actions.indexOf(a) !== i).join(', '));

const missingExpected = EXPECTED_ACTIONS.filter((a) => !actions.includes(a));
const unexpected = actions.filter((a) => !EXPECTED_ACTIONS.includes(a));
check('route set matches the frozen list',
  missingExpected.length === 0 && unexpected.length === 0,
  [missingExpected.length ? 'missing: ' + missingExpected.join(', ') : '',
   unexpected.length ? 'unexpected: ' + unexpected.join(', ') : ''].filter(Boolean).join(' | '));

console.log('routes: handlers');

const missingHandlers = entries.filter((e) => !definedFns.has(e.handler));
check('every route resolves to a defined handler', missingHandlers.length === 0,
  missingHandlers.map((e) => `${e.action} → ${e.handler}`).join(', '));

const handlers = entries.map((e) => e.handler);
check('no handler is bound to two routes',
  new Set(handlers).size === handlers.length,
  'shared: ' + handlers.filter((h, i) => handlers.indexOf(h) !== i).join(', '));

console.log('routes: roles');

const byAction = Object.fromEntries(entries.map((e) => [e.action, e]));
for (const action of MVP_ACTIONS) {
  const e = byAction[action];
  if (!e) continue;
  check(`\`${action}\` is not public`, !e.isPublic);
  check(`\`${action}\` declares roles`, e.roles.length > 0);
  const foreign = e.roles.filter((r) => !MVP_ROLES.includes(r));
  check(`\`${action}\` uses only STAFF|TEACHER|STUDENT`, foreign.length === 0, foreign.join(', '));
}
for (const action of ['registration.recent', 'registration.detail']) {
  const e = byAction[action] || { roles: [] };
  check(`\`${action}\` requires STAFF`, !e.isPublic && e.roles.join(',') === 'STAFF', e.roles.join(','));
}
for (const action of ['auth.verify', 'auth.changePin']) {
  const e = byAction[action] || { roles: [] };
  check(`\`${action}\` open to every MVP role`,
    MVP_ROLES.every((r) => e.roles.includes(r)), e.roles.join(','));
}
const publicRoutes = entries.filter((e) => e.isPublic).map((e) => e.action).sort();
check('only auth.login and registration.submit/lookup are public',
  JSON.stringify(publicRoutes) === JSON.stringify(['auth.login', 'registration.lookup', 'registration.submit']),
  publicRoutes.join(', '));

console.log('routes: naming');

for (const action of actions) {
  check(`\`${action}\` is domain.verb lowerCamelCase`,
    /^[a-z][a-zA-Z]*\.[a-z][a-zA-Z]*$/.test(action));
}

console.log('routes: no legacy names anywhere in the backend');

for (const legacy of LEGACY_ACTIONS) {
  const found = gsFiles.filter((f) =>
    fs.readFileSync(path.join(SCRIPT_DIR, f), 'utf8').includes(`'${legacy}'`));
  check(`\`${legacy}\` is gone`, found.length === 0, 'still in ' + found.join(', '));
}

// The docs are part of the contract: a stale action name there misleads whoever
// builds the client.
console.log('routes: documentation is in sync');

const DOCS = [
  path.join(__dirname, '..', '..', 'docs', '03-api-contract.md'),
  path.join(__dirname, '..', '..', 'docs', '04-prompts-lovable.md')
];

for (const doc of DOCS) {
  const text = fs.readFileSync(doc, 'utf8');
  const stale = LEGACY_ACTIONS.filter((a) => text.includes(a));
  check(`${path.basename(doc)} has no legacy action names`, stale.length === 0,
    stale.join(', '));
}

const contractDoc = fs.readFileSync(DOCS[0], 'utf8');
const undocumented = EXPECTED_ACTIONS.filter((a) => !contractDoc.includes(a));
check('every route appears in 03-api-contract.md', undocumented.length === 0,
  undocumented.join(', '));

console.log(`\n${checks - failures}/${checks} checks passed`);
if (failures) {
  console.error(`${failures} FAILED`);
  process.exit(1);
}
