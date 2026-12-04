# 09 — Plan de implementación MVP (lanzamiento en 5 días)

Especificación técnica para operar Alma de Tango con la plataforma real en una
semana. Es la fuente de verdad del contrato entre el agente backend y el agente
frontend durante el MVP: cambiar un DTO = cambiar primero este documento.
Repo público: sin IDs de spreadsheet/script, URLs ni credenciales; datos de
ejemplo sintéticos.

## 1. Alcance

**Dentro (semana 1)**
1. Inscripción por Gestión: buscar por cédula → completar el pre-registro
   (`studentStatus = PENDING_REVIEW`) → plan + grupo → aviso de privacidad
   como consentimiento capturado por staff (`captureChannel = STAFF_ENROLLMENT`)
   → cobro con recibo → estudiante `ACTIVE` en el roster del grupo.
2. Pagos registrados por staff, recibo consecutivo; vigencia 30 días desde la
   aprobación (constante).
3. Estado de cuenta por estudiante; morosos ordenados por días de mora; marcar
   pagado.
4. Roster por sesión con `INSCRITO | SUELTA | REPOSICION` (suelta pagada,
   reposición solo con plan vigente y cupo; ninguna descuenta).
5. Asistencia por el profesor; descuenta solo paquete + `INSCRITO`.
6. Clase no dictada: `NOT_GIVEN`, nadie descuenta, los confirmados pasan como
   `REPOSICION` a la sesión de reemplazo; aviso manual por WhatsApp.
7. Roles `STAFF`, `TEACHER`, `STUDENT` sobre el login teléfono + PIN existente.

**Fuera (semana 2+)**: reservas de eventos por zona, pagos en línea
(PSE/Nequi), notificaciones automáticas, multi-tenant, anulación de pagos en la
UI, retiro formal de estudiantes, reportes nuevos de dirección. **Sin datos de
salud (EPS) ni biométricos** en hojas nuevas.

## 2. Qué se reutiliza del backend actual

| Rutas actuales | Veredicto | Motivo |
|---|---|---|
| `auth.login`, `auth.verify`, `auth.changePin` | **Reusar**, re-apuntadas | Hoy leen `Usuarios`/`Alumnos`/`Config`, que no existen en el spreadsheet piloto. Se re-apuntan a la hoja nueva `Users`; el secreto del token pasa a Script Properties (decisión #14) y las vigencias a constantes. Mismo nombre de ruta y misma forma de respuesta. |
| `registration.submit`, `registration.lookup` | **Reusar** sin cambios | Son el pre-registro público. |
| `registration.recent`, `registration.detail` | **Reusar**, con `roles: ['STAFF']` | Ya existe login real; son vistas de Gestión. Requiere tocar `routes.test.js`. |
| `frontDesk.*`, `checkin.*`, `loyalty.*`, `student.*`, `admin.*`, `schedule.upcoming`, `classes.roster` | **No se usan en el MVP** | Dependen de `Alumnos`, `Paquetes`, `Asistencias`, `Clases`, `Config`, `Salones` (modelo CRM de `docs/02` §1–10). Reusarlas arrastraría ese modelo completo. Se quedan en `ROUTES` (lista congelada) pero el frontend MVP no las llama. |

Helpers reutilizables: `withLock_`, `newId_`, `readTable_`, `findIn_`,
`appendRow_`, `updateRow_`, `findPersonaByDocument_`, `hashPin_`/`generatePin_`.
Auditoría: helper `audit_()` en `Lib.gs` con el esquema piloto de `Log`
(generaliza `writeRegistrationLog_`); `log_()` se adapta a ese esquema.

## 3. Modelo de datos — hojas nuevas en el spreadsheet piloto

Convenciones de `docs/02` §11: cabeceras camelCase en inglés, IDs
`PREFIX_<uuid>` (`newId_`), fechas `yyyy-MM-dd`, timestamps ISO Bogotá, pesos
enteros (`...Cop`), `TRUE/FALSE`. Se crean con `setupMvpSheets_` (idempotente).

| Hoja | Prefijo | Cabeceras exactas | Mutabilidad |
|---|---|---|---|
| `Users` | `USR_` | `userId, personId, role, displayName, phone, pinHash, pinSalt, active, createdAt, updatedAt` | Mutable: `pinHash`, `pinSalt`, `active`, `updatedAt` |
| `Plans` | `PLN_` | `planId, name, planType, classesIncluded, priceCop, validityDays, active, createdAt` | Catálogo editado a mano |
| `Groups` | `GRP_` | `groupId, name, level, weekday, startTime, endTime, room, teacherUserId, capacity, active, createdAt, updatedAt` | Catálogo editado a mano |
| `Memberships` | `MEM_` | `membershipId, studentId, planId, groupId, status, startsOn, endsOn, classesIncluded, paymentId, createdBy, createdAt, updatedAt` | Mutable solo `status`, `updatedAt` |
| `Sessions` | `SES_` | `sessionId, groupId, date, startTime, endTime, room, teacherUserId, capacity, status, replacementSessionId, notGivenReason, createdBy, createdAt, updatedAt` | Mutable: `status`, `replacementSessionId`, `notGivenReason`, `updatedAt` |
| `RosterEntries` | `ROS_` | `rosterEntryId, sessionId, studentId, attendeeType, sourceSessionId, paymentId, addedBy, createdAt` | **Append-only** |
| `Attendance` | `ATT_` | `attendanceId, sessionId, studentId, attendeeType, status, membershipId, decremented, markedBy, markedAt` | **Append-only** (la última fila por sesión+estudiante gana) |
| `AccountItems` | `ACI_` | `accountItemId, studentId, membershipId, itemType, description, amountCop, dueDate, periodStart, periodEnd, status, paymentId, voidReason, createdAt, updatedAt` | Mutable solo `status`, `paymentId`, `voidReason`, `updatedAt` |
| `Payments` | `PAY_` | `paymentId, receiptNumber, externalReceiptRef, studentId, accountItemId, concept, amountCop, method, reference, receivedBy, receivedAt` | **Append-only** |

Hojas existentes: `Estudiantes` se actualiza (`studentStatus`, `joinedAt`,
`updatedAt`); `Consentimientos` y `Log` siguen append-only. Ninguna columna
nueva en hojas existentes.

**Enums**: `role` `STAFF|TEACHER|STUDENT`; `planType`
`MONTHLY_UNLIMITED|PACKAGE`; `weekday` `MON..SUN`; `Memberships.status`
`ACTIVE|SUPERSEDED|WITHDRAWN`; `Sessions.status` `SCHEDULED|GIVEN|NOT_GIVEN`;
`attendeeType` `INSCRITO|SUELTA|REPOSICION`; `Attendance.status`
`PRESENT|ABSENT`; `itemType` `PLAN_FEE|DROP_IN|ADJUSTMENT`;
`AccountItems.status` `OPEN|PAID|VOID`; `concept`
`ENROLLMENT|MONTHLY_DUE|DROP_IN|OTHER`; `method` `CASH|BANK_TRANSFER|CARD|QR`.

**Por qué así (mínimo justificado)**
- `Memberships` separa plan + grupo + fechas del pago; roster del grupo =
  última membresía no `WITHDRAWN` por estudiante.
- `INSCRITO` se **deriva** de `Memberships`, no se materializa por sesión;
  `RosterEntries` guarda solo `SUELTA`/`REPOSICION`. Una inscripción nueva
  aparece sola en sesiones futuras.
- Clases usadas **no es contador**: se deriva de `Attendance` (última fila
  `PRESENT` con `decremented = TRUE`); corregir una marca corrige el saldo.
- `AccountItems` = estado de cuenta (cargos); `Payments` = caja; cada pago salda
  un ítem. `receiptNumber` es entero calculado bajo lock; `RC-000123` es solo
  formato; `externalReceiptRef` admite talonario físico.

## 4. Rutas

Todas: `withLock_` = sí si escriben. Errores genéricos (`UNAUTHORIZED`,
`FORBIDDEN`, `NOT_FOUND`, `VALIDATION_ERROR`) aplican siempre; abajo solo los
de dominio. `TEACHER*` = solo sesiones donde `teacherUserId` = usuario del token.
`STUDENT*` = ignora `studentId` del input y usa el del token.

| Acción | Rol | Entrada → Salida (DTOs §6) | Errores de dominio | Lock | Estado |
|---|---|---|---|---|---|
| `auth.login` | público | `{phone, pin}` → `LoginResult` | `INVALID_CREDENTIALS`, `ACCOUNT_LOCKED` | no | reusada |
| `auth.verify` | todos | — → `LoginResult` sin token | — | no | reusada |
| `auth.changePin` | todos | `{currentPin, newPin}` → `{ok}` | `INVALID_CREDENTIALS` | sí | reusada |
| `registration.recent` / `.detail` | STAFF | sin cambios | — | no | reusada |
| `plans.list` | STAFF | — → `Plan[]` | — | no | nueva |
| `groups.list` | STAFF, TEACHER | — → `Group[]` | — | no | nueva |
| `enrollment.search` | STAFF | `{documentNumber}` → `EnrollmentCandidate` | — | no | nueva |
| `enrollment.complete` | STAFF | `CompleteEnrollmentInput` → `CompleteEnrollmentResult` | `CONSENT_REQUIRED`, `ALREADY_ENROLLED`, `GROUP_FULL`, `AMOUNT_MISMATCH` | sí | nueva |
| `account.statement` | STAFF, STUDENT* | `{studentId}` → `AccountStatement` | — | no | nueva |
| `account.overdue` | STAFF | — → `OverdueRow[]` | — | no | nueva |
| `account.markPaid` | STAFF | `MarkPaidInput` → `MarkPaidResult` | `ITEM_NOT_OPEN`, `AMOUNT_MISMATCH` | sí | nueva |
| `account.voidItem` | STAFF | `VoidItemInput` → `AccountItem` | `ITEM_NOT_OPEN` | sí | nueva |
| `account.payments` | STAFF | `{fromDate, toDate}` → `CashReport` | — | no | nueva |
| `sessions.generate` | STAFF | `{fromDate, toDate}` → `{created, skipped}` | — | sí | nueva |
| `sessions.create` | STAFF | `CreateSessionInput` → `SessionSummary` | — | sí | nueva |
| `sessions.list` | STAFF, TEACHER* | `{fromDate, toDate}` → `SessionSummary[]` | — | no | nueva |
| `sessions.roster` | STAFF, TEACHER* | `{sessionId}` → `SessionRoster` | — | no | nueva |
| `sessions.addDropIn` | STAFF | `AddDropInInput` → `{roster, receipt}` | `SESSION_NOT_SCHEDULED`, `SESSION_FULL`, `ALREADY_IN_ROSTER`, `AMOUNT_MISMATCH` | sí | nueva |
| `sessions.addMakeUp` | STAFF | `AddMakeUpInput` → `{roster}` | `SESSION_NOT_SCHEDULED`, `SESSION_FULL`, `ALREADY_IN_ROSTER`, `PLAN_NOT_VALID`, `MAKEUP_LIMIT_REACHED`, `LEVEL_MISMATCH` | sí | nueva |
| `sessions.markNotGiven` | STAFF | `MarkNotGivenInput` → `MarkNotGivenResult` | `SESSION_NOT_SCHEDULED`, `ATTENDANCE_ALREADY_MARKED`, `INVALID_REPLACEMENT` | sí | nueva |
| `attendance.mark` | TEACHER*, STAFF | `MarkAttendanceInput` → `SessionRoster` | `SESSION_NOT_GIVEN`, `NOT_IN_ROSTER`, `SESSION_IN_FUTURE` | sí | nueva |

17 rutas nuevas → 48 en `ROUTES`. Los roles viejos (`ALUMNO`, `RECEPCION`, …)
quedan en las rutas viejas; las nuevas usan solo `STAFF|TEACHER|STUDENT`.

**Flujos clave (backend)**
- `enrollment.complete`: valida estudiante (`PENDING_REVIEW`/`INACTIVE`, sin
  membresía vigente), plan y grupo activos, cupo, aviso aceptado, monto = precio
  (o `priceOverrideCop` + `overrideReason`). Escribe: `Consentimientos`
  (`PERSONAL_DATA`, `STAFF_ENROLLMENT`) → ítem `PLAN_FEE` `PAID` → `Payments`
  → `Memberships` (desde hoy) → `Estudiantes` `ACTIVE` → ítem siguiente `OPEN`
  (`dueDate = endsOn + 1`) → `Users` `STUDENT` si no existe (PIN una sola vez)
  → `Log`. Sin pre-registro, Gestión llena `/registro-estudiante` primero.
- `account.markPaid` (`PLAN_FEE`): paga, membresía anterior `SUPERSEDED`,
  nueva desde hoy en el mismo grupo, siguiente `PLAN_FEE` `OPEN`.
  `account.voidItem` con `withdrawFromGroup` marca la membresía `WITHDRAWN`.
- `sessions.markNotGiven`: copia INSCRITO+SUELTA+REPOSICION a la de reemplazo
  como `REPOSICION` (`sourceSessionId`), sin validar vigencia (falla de la
  academia), sin duplicados; sobre cupo procede con `overCapacity: true`.
- `attendance.mark`: idempotente, agrega filas solo si cambia el estado; la
  primera marca pasa la sesión a `GIVEN`. Nunca bloquea (decisión #6): sin
  saldo o plan vencido registra `decremented = FALSE` y el roster alerta.

## 5. Reglas de negocio (funciones puras, `backend/apps-script/Rules.gs`)

Sin `SpreadsheetApp` ni `now_()` interno (la fecha entra por parámetro).
Constantes configurables en un solo objeto (preguntas §10):

```js
var MVP_RULES = { PLAN_VALIDITY_DAYS: 30 /*Q1*/, DROP_IN_PRICE_COP: 40000 /*ejemplo, Q2*/,
  MAX_MAKEUPS_PER_MONTH: null /*sin límite, Q3*/, MAKEUP_SAME_LEVEL: false /*Q3*/,
  RECEIPT_PREFIX: 'RC-', RECEIPT_PAD: 6, RECEIPT_START: 1 /*Q4*/ };
```

| Función | Regla |
|---|---|
| `membershipEndsOn_(startsOn, validityDays)` | `startsOn + validityDays − 1` (30 días calendario inclusivos). |
| `isMembershipValidOn_(m, dateIso)` | `m.status !== 'WITHDRAWN'` y `startsOn ≤ date ≤ endsOn`. |
| `classesRemaining_(m, plan, latestAttendance)` | `null` si `MONTHLY_UNLIMITED`; si no, `classesIncluded − #(PRESENT ∧ decremented)` de esa membresía, mínimo 0. |
| `shouldDecrement_(attendeeType, plan, m, dateIso, remaining, status)` | `true` solo si `status = PRESENT`, `INSCRITO`, `PACKAGE`, membresía vigente en la fecha y `remaining > 0`. `SUELTA`/`REPOSICION` nunca. |
| `makeUpEligibility_(ctx)` | `{ok, reason}`; razones en orden: `SESSION_NOT_SCHEDULED`, `ALREADY_IN_ROSTER`, `PLAN_NOT_VALID` (vigente en la fecha de la sesión de reposición), `SESSION_FULL`, `MAKEUP_LIMIT_REACHED` (si límite ≠ null), `LEVEL_MISMATCH` (si `MAKEUP_SAME_LEVEL`). |
| `dropInEligibility_(ctx)` | `SESSION_NOT_SCHEDULED`, `ALREADY_IN_ROSTER`, `SESSION_FULL`. |
| `daysOverdue_(dueDate, today)` | `max(0, días(today − dueDate))`. |
| `sortOverdue_(rows)` | `daysOverdue` desc, luego `fullName` asc. |
| `nextReceiptNumber_(existing)` | `max(existing) + 1`, o `RECEIPT_START` si vacío; ignora no numéricos. |
| `formatReceipt_(n)` | `'RC-' + pad(n, 6)` → `RC-000042`. |
| `latestAttendance_(rows)` | última fila por (`sessionId`, `studentId`) según `markedAt`. |
| `groupRoster_(memberships)` | última membresía por estudiante en el grupo, excluye `WITHDRAWN`. |
| `rosterAlert_(m, plan, dateIso, remaining)` | `PLAN_EXPIRED` / `NO_CLASSES_LEFT` / `null`. |

## 6. DTOs compartidos (TypeScript, fuente de verdad)

Frontend: `src/lib/api/mvp-types.ts` (re-exportado desde `types.ts`). Backend:
solo `Mappers.gs` (`toPlanDto_`, `toMembershipDto_`, `toReceiptDto_`, …).

```ts
export type AuthRole = 'STAFF' | 'TEACHER' | 'STUDENT';
export interface LoginResult { token: string; expiresAt: string;
  profile: { id: string; studentId: string | null; firstName: string; lastName: string; role: AuthRole } }
export type PlanType = 'MONTHLY_UNLIMITED' | 'PACKAGE';  export type AttendanceMark = 'PRESENT' | 'ABSENT';
export type Weekday = 'MON' | 'TUE' | 'WED' | 'THU' | 'FRI' | 'SAT' | 'SUN';
export type MvpPaymentMethod = 'CASH' | 'BANK_TRANSFER' | 'CARD' | 'QR';
export type PaymentConcept = 'ENROLLMENT' | 'MONTHLY_DUE' | 'DROP_IN' | 'OTHER';
export type AccountItemType = 'PLAN_FEE' | 'DROP_IN' | 'ADJUSTMENT';  export type AccountItemStatus = 'OPEN' | 'PAID' | 'VOID';
export type SessionStatus = 'SCHEDULED' | 'GIVEN' | 'NOT_GIVEN';  export type AttendeeType = 'INSCRITO' | 'SUELTA' | 'REPOSICION';
export type RosterAlert = 'PLAN_EXPIRED' | 'NO_CLASSES_LEFT' | null;
export interface Plan { planId: string; name: string; planType: PlanType; classesIncluded: number | null;
  priceCop: number; validityDays: number; active: boolean }
export interface Group { groupId: string; name: string; level: string; weekday: Weekday; startTime: string;
  endTime: string; room: string; teacherUserId: string; teacherName: string; capacity: number;
  enrolledCount: number; active: boolean }
export interface MembershipSummary { membershipId: string; planId: string; planName: string; planType: PlanType;
  groupId: string; groupName: string; status: 'ACTIVE' | 'SUPERSEDED' | 'WITHDRAWN'; startsOn: string;
  endsOn: string; validToday: boolean; daysLeft: number; classesIncluded: number | null;
  classesUsed: number; classesRemaining: number | null }
export interface EnrollmentCandidate { found: boolean; studentId: string | null; personId: string | null;
  fullName: string | null; phone: string | null; studentStatus: 'PENDING_REVIEW' | 'ACTIVE' | 'INACTIVE' | null;
  isMinor: boolean; hasPrivacyConsent: boolean; currentMembership: MembershipSummary | null }
export interface PaymentInput { amountCop: number; method: MvpPaymentMethod; reference?: string;
  externalReceiptRef?: string }
export interface Receipt { paymentId: string; receiptNumber: number; receiptLabel: string; studentId: string;
  studentName: string; concept: PaymentConcept; description: string; amountCop: number;
  method: MvpPaymentMethod; reference: string | null; externalReceiptRef: string | null;
  receivedBy: string; receivedAt: string }
export interface AccountItem { accountItemId: string; studentId: string; itemType: AccountItemType;
  description: string; amountCop: number; dueDate: string; periodStart: string | null;
  periodEnd: string | null; status: AccountItemStatus; daysOverdue: number; paymentId: string | null;
  receiptLabel: string | null }
export interface CompleteEnrollmentInput { studentId: string; planId: string; groupId: string;
  privacyNoticeAccepted: true; policyVersion: string; payment: PaymentInput;
  priceOverrideCop?: number; overrideReason?: string }
export interface CompleteEnrollmentResult { studentId: string; studentStatus: 'ACTIVE';
  membership: MembershipSummary; receipt: Receipt; nextDue: AccountItem; initialPin: string | null }
export interface AccountStatement { studentId: string; fullName: string;
  studentStatus: 'PENDING_REVIEW' | 'ACTIVE' | 'INACTIVE'; currentMembership: MembershipSummary | null;
  items: AccountItem[]; openBalanceCop: number; overdueBalanceCop: number }
export interface OverdueRow { accountItemId: string; studentId: string; fullName: string; phone: string | null;
  groupName: string | null; description: string; amountCop: number; dueDate: string; daysOverdue: number }
export interface MarkPaidInput { accountItemId: string; payment: PaymentInput }
export interface MarkPaidResult { item: AccountItem; receipt: Receipt; membership: MembershipSummary | null;
  nextDue: AccountItem | null }
export interface VoidItemInput { accountItemId: string; reason: string; withdrawFromGroup?: boolean }
export interface CashReport { receipts: Receipt[]; totalCop: number; byMethod: Record<MvpPaymentMethod, number> }
export interface SessionSummary { sessionId: string; groupId: string | null; groupName: string | null;
  date: string; startTime: string; endTime: string; room: string; teacherUserId: string;
  teacherName: string; capacity: number; attendeeCount: number; status: SessionStatus;
  replacementSessionId: string | null }
export interface RosterAttendee { studentId: string; fullName: string; attendeeType: AttendeeType;
  rosterEntryId: string | null; sourceSessionId: string | null; attendance: AttendanceMark | null;
  classesRemaining: number | null; alert: RosterAlert }
export interface SessionRoster { session: SessionSummary; attendees: RosterAttendee[]; capacityLeft: number }
export interface CreateSessionInput { groupId?: string; date: string; startTime: string; endTime: string;
  room: string; teacherUserId: string; capacity: number }
export interface AddDropInInput { sessionId: string; studentId: string; payment: PaymentInput }
export interface AddMakeUpInput { sessionId: string; studentId: string; sourceSessionId?: string }
export interface MarkNotGivenInput { sessionId: string; reason: string; replacementSessionId: string }
export interface MarkNotGivenResult { session: SessionSummary; replacement: SessionRoster;
  copiedCount: number; overCapacity: boolean }
export interface MarkAttendanceInput { sessionId: string; marks: { studentId: string; status: AttendanceMark }[] }
```

**Superficie del cliente** (idéntica en `mock-api.ts` y `pilot-api.ts`; la
verificación de forma existente lo hace cumplir): `api.auth.{login, verify,
changePin}`, `api.catalog.{plans, groups}`, `api.enrollment.{search, complete}`,
`api.account.{statement, overdue, markPaid, voidItem, payments}`,
`api.sessions.{list, generate, create, roster, addDropIn, addMakeUp,
markNotGiven}`, `api.attendance.mark`. Errores: se lanza `Error('<CODE>: <msg>')`
como hoy; la UI ramifica por el prefijo `CODE`.

## 7. Frentes de trabajo y propiedad de archivos

Cada archivo tiene un solo dueño. `docs/09` es de solo lectura para ambos
agentes; los cambios de contrato pasan por el tech lead. Sincronización única:
§4 y §6. El frontend construye contra `mock-mvp.ts` desde el día 1.

**Agente backend — repo `Alma_de_Tango`**
- Nuevos (`backend/apps-script/`): `Rules.gs`, `Enrollment.gs`, `Account.gs`,
  `Sessions.gs` (incluye `plans.list`, `groups.list`, `attendance.mark`),
  `Setup.gs` (funciones de editor `setupMvpSheets_`, `createStaffUser_`; no son
  rutas); `backend/tests/rules.test.js`.
- Modificados: `Code.gs` (ROUTES), `Auth.gs` (`Users`, secreto por Script
  Property, vigencias constantes), `Lib.gs` (`ensureSheet_`, `audit_`, `log_`
  al esquema piloto), `Mappers.gs` (mappers nuevos al final), `routes.test.js`,
  `contract.test.js`, `package.json` (`test:rules`), `docs/02` (§12),
  `docs/03` (sección MVP), `PROJECT_CONTEXT.md` (al cierre).
- No toca: el repo frontend. `SpreadsheetApp` solo en `Lib.gs`.

**Agente frontend — repo `juliandavidoviedo-alma-platform-demo`**
- Nuevos: `src/lib/api/{mvp-types,mock-mvp,session}.ts` (token en
  `sessionStorage` con try/catch), `src/components/RequireRole.tsx`,
  `src/pages/login/Login.tsx`, `src/pages/gestion/mvp/{EnrollmentPanel,
  AccountPanel,SessionsPanel,CashPanel}.tsx`, `src/pages/teacher/TeacherToday.tsx`,
  `src/pages/student/StudentAccount.tsx`.
- Modificados (mínimo): `types.ts` (re-export), `mock-api.ts` y `pilot-api.ts`
  (namespaces nuevos; `callAction` adjunta el token), `index.ts`, `Gestion.tsx`
  (pestaña que monta los paneles), `App.tsx` (`/ingresar`, `/teacher`, guardas
  por rol), `StudentHome.tsx` (enlace a estado de cuenta).
- No toca: el repo backend ni `netlify/functions/api.ts` (ya reenvía `token`).

## 8. Plan de pruebas

**Backend (`npm test`, Node sin dependencias)**
- `rules.test.js` (nuevo; carga `Lib.gs` + `Rules.gs` en `vm`): tabla de casos
  por función de §5. Mínimos: vigencia día 30 válido / día 31 no;
  `shouldDecrement_` en las 3×2 combinaciones tipo/plan + plan vencido + saldo
  0; reposición sin plan, sin cupo, duplicada, con límite y con nivel; mora 0
  si la fecha es futura; recibo con lista vacía, con huecos y con basura; orden
  de morosos con empates.
- `contract.test.js`: cada mapper nuevo devuelve exactamente las llaves de §6.
- `routes.test.js`: lista congelada + 17 nuevas, todas documentadas en
  `docs/03`; ninguna nueva `isPublic`; roles nuevos solo `STAFF|TEACHER|STUDENT`;
  `registration.recent/detail` con rol `STAFF`.
- Comandos permanentes de `PROJECT_CONTEXT.md` (sintaxis, grep de `SpreadsheetApp`).

**Frontend**: `npm run typecheck`, `npm run lint`, `npm run build` con
`VITE_APP_MODE=demo` y `=pilot` (la verificación de forma falla si los
adaptadores divergen); recorrido manual en modo demo de los 6 flujos.

**Integración (día 5)**: despliegue de prueba sobre una copia del spreadsheet
con datos sintéticos. Guion: login staff → inscribir "Estudiante Prueba Uno"
(cédula ficticia) → recibo `RC-000001` → generar sesiones → suelta y
reposición → login profesor → marcar → `NOT_GIVEN` con reemplazo → moroso
visible tras adelantar `dueDate` en la copia. **Después**: el mismo guion como
smoke de Playwright en modo demo.

## 9. Checklist por día

**Día 1 — base**
- [ ] Humano: vincular el proyecto de Apps Script a un proyecto estándar de
  Google Cloud y volver a desplegar (nueva versión). Cargar las Script
  Properties necesarias (sin valores en el repo).
- [ ] Backend: `Rules.gs` + `rules.test.js` verde; `Lib.gs` (`ensureSheet_`,
  `audit_`); `Setup.gs`; `Auth.gs` sobre `Users`.
- [ ] Humano: correr `setupMvpSheets_` desde el editor; la academia llena
  `Plans` y `Groups`; crear usuarios STAFF/TEACHER con `createStaffUser_`.
- [ ] Frontend: `mvp-types.ts`, `mock-mvp.ts`, `session.ts`, `Login.tsx`,
  `RequireRole.tsx`, namespaces en ambos adaptadores (typecheck verde).

**Día 2 — inscripción**
- [ ] Backend: `plans.list`, `groups.list`, `enrollment.search/complete`,
  `account.statement`; mappers + contrato; `docs/02` §12.
- [ ] Frontend: `EnrollmentPanel` (cédula → candidato → plan/grupo → aviso →
  pago → recibo + PIN inicial) contra mock.

**Día 3 — sesiones y asistencia**
- [ ] Backend: `sessions.generate/create/list/roster/addDropIn/addMakeUp`,
  `attendance.mark`.
- [ ] Frontend: `SessionsPanel` (roster con tipo y alertas, suelta/reposición)
  y `TeacherToday` (marcar en un toque, guardar en lote).

**Día 4 — cartera y clase no dictada**
- [ ] Backend: `account.overdue/markPaid/voidItem/payments`,
  `sessions.markNotGiven`; `docs/03` completo; `npm test` verde.
- [ ] Frontend: `AccountPanel` (morosos, marcar pagado), `CashPanel` (cierre
  del día), `StudentAccount`; "no dictada" con selector de reemplazo y texto
  para copiar a WhatsApp.

**Día 5 — integración y salida**
- [ ] Backend desplegado; frontend en modo `pilot` contra la copia; guion §8;
  corrección de bugs; `PROJECT_CONTEXT.md` actualizado.
- [ ] Respaldo del spreadsheet real, usuarios reales, 30 min de capacitación a
  Gestión y profesores, arranque.

## 10. Preguntas abiertas (dirección / CTO)

1. **Vigencia**: ¿30 días calendario inclusivos? Si pagan con mora, ¿el periodo
   arranca el día del pago (regla actual) o en el vencimiento original?
2. **Clase suelta**: precio real (ejemplo 40.000 COP); ¿varía por nivel?
3. **Reposiciones**: ¿máximo por mes? (hoy sin límite) ¿Mismo nivel obligatorio?
   (hoy no) ¿Aplican también a planes de paquete?
4. **Recibos**: ¿consecutivo del sistema o talonario físico? Prefijo y número
   inicial. Facturación electrónica fuera del MVP.
5. **Descuentos y abonos parciales**: el MVP exige pago completo (o precio
   ajustado con motivo). ¿Se necesitan abonos?
6. **Reemplazo sobre cupo** al trasladar una clase no dictada: hoy se permite
   con aviso. ¿Correcto?
7. **Corrección de pagos**: ¿quién anula un pago mal registrado y cómo?
8. **Estudiantes**: ¿entregar PIN en la semana 1? Menores usan el teléfono del
   acudiente.
9. **Dirección**: ¿basta `STAFF` o hace falta un rol aparte para reportes?
10. **Ventana del profesor** para marcar/corregir: hoy sin límite desde el día
    de la sesión.
11. Columna `relationship` en `Consentimientos` (vacío conocido del acudiente):
    ¿se aprueba?
12. **Paquetes**: clases por plan; ¿las no usadas se pierden al vencer? (supuesto: sí)
