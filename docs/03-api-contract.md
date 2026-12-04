# 03 — Contrato de API

El backend es un único Apps Script Web App desplegado como
*"Ejecutar como: yo"* / *"Quién tiene acceso: cualquier persona"*.

```
POST https://script.google.com/macros/s/{DEPLOYMENT_ID}/exec
```

**Todo va por POST**, incluidas las lecturas. Motivo: Apps Script no soporta
cabeceras personalizadas en peticiones `GET` desde el navegador sin disparar
preflight CORS que el runtime no maneja bien. Un solo endpoint que enruta por
`action` evita el problema por completo.

## Idioma del contrato

**Campos y códigos en inglés. Mensajes al usuario en español.**

| Elemento | Idioma | Ejemplo |
|---|---|---|
| Campos de petición y respuesta | inglés | `availableClasses` |
| Códigos de error | inglés | `INSUFFICIENT_BALANCE` |
| Claves del sobre de error | inglés | `code`, `message` |
| Enums inventados por el API | inglés | `NO_CLASSES`, `HIGH` |
| Enums almacenados en las hojas | español | `ACTIVO`, `SIN_PAQUETE`, `PLATA` |
| Mensajes de `message` | español | `"Te quedan 4 clases"` |
| **Nombres de acción** | **español** | `checkin.create` |

Los nombres de acción siguen en español a propósito: son identificadores de
enrutamiento, no campos de payload, y su traducción se decide junto con la
estrategia de versionado del API.

Los enums que vienen de las hojas se exponen tal cual. Traducirlos obligaría a
mantener dos vocabularios y a que recepción viera algo distinto de lo que ve el
alumno.

## Formato de petición

```jsonc
{
  "action": "checkin.create",
  "apiKey":  "<BACKEND_API_KEY de Script Properties>",
  "token":   "<token de sesión, salvo en auth.login>",
  "data":    { /* payload de la acción */ }
}
```

Content-Type: `text/plain;charset=utf-8` — sí, aunque el cuerpo sea JSON. Es lo
que evita el preflight CORS con Apps Script. El backend hace
`JSON.parse(e.postData.contents)`.

## Formato de respuesta

```jsonc
// éxito
{ "ok": true,  "data": { ... } }

// error
{ "ok": false, "error": { "code": "INSUFFICIENT_BALANCE", "message": "Te faltan 50 puntos" } }
```

HTTP siempre responde 200; el estado real va en `ok`. Apps Script no permite
controlar el código de estado de forma confiable.

`code` es estable y para la máquina. `message` está redactado para mostrarse al
usuario tal cual, en español.

## Códigos de error

Genéricos:

| Código | Significado |
|---|---|
| `UNAUTHORIZED` | token ausente, expirado o mal firmado |
| `FORBIDDEN` | el rol no alcanza para la acción |
| `NOT_FOUND` | recurso o acción inexistente |
| `VALIDATION_ERROR` | payload inválido |
| `INTERNAL_ERROR` | fallo inesperado del servidor |

Específicos del dominio — existen porque el cliente cambia de comportamiento
según cuál llegue:

| Código | Significado | Qué hace el cliente |
|---|---|---|
| `INVALID_API_KEY` | clave de API ausente o incorrecta | error de configuración, no mandar al login |
| `INVALID_CREDENTIALS` | teléfono o PIN incorrectos | quedarse en el login con el mensaje |
| `ACCOUNT_LOCKED` | 5 intentos fallidos en 15 min | bloquear el formulario 15 min |
| `INVALID_QR_CODE` | código rotativo vencido o falso | pedir el código nuevo |
| `CLASS_UNAVAILABLE` | no hay clase abierta a esta hora | explicar, no reintentar |
| `ALREADY_CHECKED_IN` | el alumno ya marcó esta clase | mensaje neutro, no es un error |
| `INSUFFICIENT_BALANCE` | puntos insuficientes para el canje | mostrar cuántos faltan |

No hay `PACKAGE_EXPIRED` ni `INVALID_REDEMPTION`: hoy ninguna ruta distingue
esos casos. Los paquetes vencidos simplemente no se eligen para consumo, y los
errores de canje caen en `NOT_FOUND`, `FORBIDDEN` o `INSUFFICIENT_BALANCE`.
Se agregarán cuando el comportamiento del cliente los necesite.

---

## Acciones

### Autenticación

#### `auth.login`
```jsonc
// in
{ "phone": "3000000000", "pin": "4821" }
// out
{ "token": "…", "expiresAt": "2027-01-06T…",
  "profile": { "id": "USR_…", "studentId": "STU_…",
               "firstName": "Estudiante", "lastName": "Prueba", "role": "STUDENT" } }
```

Lee la hoja `Users` (docs/02 §12). `role` es `STAFF | TEACHER | STUDENT`;
`studentId` solo viene para `STUDENT`. El teléfono se compara solo por
dígitos y sin el prefijo `57`. Si un mismo teléfono tiene varios usuarios
activos, el PIN decide la cuenta (y a igual PIN gana el rol más alto). Un
usuario con `active = FALSE` recibe `ACCOUNT_LOCKED`. El token se firma con la
Script Property `PLATFORM_TOKEN_SECRET` y dura 30 días (`STUDENT`) o 12 horas
(`STAFF`, `TEACHER`).

#### `auth.verify` *(roles: STAFF, TEACHER, STUDENT)*
Valida el token guardado al abrir la app. Devuelve `LoginResult` sin `token`:
`{ profile: { id, studentId, firstName, lastName, role }, expiresAt }`.

#### `auth.changePin` *(roles: STAFF, TEACHER, STUDENT)*
`{ "currentPin": "4821", "newPin": "9013" }` → `{ "ok": true }`. PIN de 4
dígitos para `STUDENT`, de 6 para `STAFF`/`TEACHER`.

---

### Alumno

#### `student.summary`
La pantalla de inicio en una sola llamada — importa que sea una sola, porque
cada round-trip a Apps Script cuesta ~600 ms.

```jsonc
{
  "student": { "studentId": "AL-0042", "firstName": "Marcela", "lastName": "Ríos",
               "level": "INTERMEDIO", "danceRole": "SEGUIDOR" },
  "availableClasses": 5,
  "packages": [
    { "packageId": "PQ-0187", "name": "Paquete 8 clases", "balance": 5, "total": 8,
      "expiresOn": "2026-09-14", "daysUntilExpiry": 45,
      "expired": false, "frozen": false }
  ],
  "points": { "balance": 340, "tier": "PLATA", "label": "Plata",
              "nextTier": "Oro", "pointsToNextTier": 160,
              "progress": 32, "discount": 0.05 },
  "streak": { "consecutiveWeeks": 3, "attendancesThisMonth": 6,
              "totalAttendances": 47 },
  "lastAttendance": "2026-07-28T19:05:00-05:00",
  "upcomingClasses": [
    { "classId": "CL-…", "name": "Tango salón intermedio", "date": "2026-08-03",
      "startTime": "19:00", "endTime": "20:30", "level": "INTERMEDIO",
      "teacher": "Ana", "capacity": 20, "attendeeCount": 12 }
  ],
  "notices": [
    { "type": "EXPIRING_SOON", "severity": "MEDIUM",
      "message": "Tu paquete vence en 5 días" }
  ]
}
```

`notices[].type`: `NO_CLASSES` | `EXPIRING_SOON` | `ANNIVERSARY`.
`notices[].severity`: `HIGH` | `MEDIUM` | `CELEBRATION`.

#### `student.history`
`{ "from": "2026-01-01", "to": "2026-07-30" }` →
`{ "total": 47, "items": [ { "attendanceId", "date", "className", "teacher",
"time", "points", "consumptionType", "status" } ] }`

#### `student.updateProfile`
Campos editables por el propio alumno: `email`, `birthDate`, `danceRole`,
`acceptsWhatsapp`. Cualquier otro campo se ignora en silencio.

---

### Check-in

#### `checkin.create`
```jsonc
// in
{ "code": "384712" }            // del QR o dictado por recepción
// out
{ "attendanceId": "AS-001204",
  "danceClass": { "classId": "CL-…", "name": "Tango salón intermedio", "time": "19:00" },
  "consumptionType": "PAQUETE",
  "remainingClasses": 4,
  "earnedPoints": 10,
  "bonus": { "type": "RACHA", "points": 25, "message": "¡4 semanas seguidas! +25 puntos" },
  "notice": null,
  "message": "¡Bienvenid@, Marcela! Te quedan 4 clases." }
```

`bonus` es `null` cuando no hubo hito de racha. `notice` trae texto solo cuando
el alumno marcó sin paquete; en ese caso `consumptionType` es `SIN_PAQUETE` y la
respuesta sigue siendo `ok: true`.

Secuencia en el backend, dentro de un `LockService.getScriptLock()`:

1. Validar token y código rotativo (ventana actual o anterior).
2. Buscar clase en estado `EN_CURSO` dentro de la ventana horaria.
3. Rechazar si ya existe `(alumnoId, claseId)` con `estado = VALIDA`.
4. Elegir paquete: activo, con saldo, vencimiento más próximo.
   Sin paquete → registrar con `tipoConsumo = SIN_PAQUETE` y devolver
   `ok: true` con un aviso, no un error.
5. Escribir `Asistencias`, incrementar `Paquetes.clasesUsadas`, marcar el
   paquete `AGOTADO` si llegó a cero.
6. Otorgar puntos base + bonus de racha si aplica.
7. Escribir en `Log`.

#### `checkin.currentCode` *(rol recepción)*
```jsonc
{ "code": "384712", "secondsRemaining": 47,
  "classInProgress": { "classId": "CL-…", "name": "…", "date": "2026-08-03",
                       "startTime": "19:00", "teacherId": "PR-01" } }
```
`classInProgress` es `null` si no hay ninguna clase abierta.

---

### Recepción

| Acción | Petición | Respuesta |
|---|---|---|
| `frontDesk.searchStudent` | `{ query }` | `{ results: [{ studentId, name, phone, status, level, availableClasses, points }] }` |
| `frontDesk.studentProfile` | `{ studentId }` | `{ student, availableClasses, points, streak, packages, attendances }` |
| `frontDesk.createStudent` | `{ firstName, lastName, phone, email?, birthDate?, danceRole?, level?, referredBy?, dataConsent, acceptsWhatsapp, notes? }` | `{ studentId, pin, whatsappUrl }` |
| `frontDesk.sellPackage` | `{ studentId, packageTypeId, amountPaid, paymentMethod, reference?, notes? }` | `{ packageId, paymentId, addedClasses, availableClasses, expiresOn, grantedPoints, whatsappUrl }` |
| `frontDesk.manualCheckin` | `{ studentId, classId? }` | igual que `checkin.create` |
| `frontDesk.voidAttendance` | `{ attendanceId, reason }` | `{ ok, availableClasses }` |
| `frontDesk.freezePackage` | `{ packageId, days, reason? }` | `{ packageId, newExpiryDate }` |
| `frontDesk.liveRoom` | — | `{ danceClass, total, attendees: [{ attendanceId, studentId, name, time, method, consumptionType, alert, remainingClasses }] }` |
| `frontDesk.openClass` / `frontDesk.closeClass` | `{ classId }` | `{ classId, status }` |
| `frontDesk.approveRedemption` | `{ redemptionId }` | `{ redemptionId, remainingBalance }` |

`pin` solo se devuelve al crear el alumno, una única vez. No se almacena en
claro ni se puede volver a consultar.

---

### Puntos

#### `loyalty.catalog`
```jsonc
{ "balance": 340,
  "tier": { "tier": "PLATA", "label": "Plata", "discount": 0.05,
            "earnedLast12Months": 460, "nextTier": "Oro",
            "pointsToNextTier": 340, "progress": 32 },
  "rewards": [
    { "rewardId": "PR-03", "name": "Clase suelta de regalo",
      "description": "…", "pointsCost": 350, "stock": 5,
      "minimumTier": "PLATA", "tierLocked": false,
      "affordable": false, "missingPoints": 10 }
  ] }
```

#### `loyalty.ledger`
`{ "balance": 340, "movements": [ { "movementId", "date", "points", "reason",
"description" } ] }` — `reason` usa el vocabulario almacenado
(`ASISTENCIA`, `RACHA`, `COMPRA`, `CANJE`, …).

#### `loyalty.requestRedemption`
`{ "rewardId": "PR-03" }` → `{ "redemptionId", "reward", "pointsCost", "message" }`.
Crea el canje en `PENDIENTE`; lo aprueba recepción en el mostrador.

---

### Agenda

`schedule.upcoming` `{ "days": 7 }` → `{ "classes": [ …toClassDto… ] }`

---

### Admin

#### `admin.kpis`
`{ "month": "2026-07" }` →
```jsonc
{ "month": "2026-07",
  "current":  { "cash", "recognizedRevenue", "cashByMethod", "cashByConcept",
                "activeStudents", "signups", "attendances", "classesDelivered",
                "packagesSold", "averageTicket", "revenuePerActiveStudent",
                "attendancesPerStudent" },
  "previous": { … mismo shape … },
  "deferredRevenue": { "amount": 4_820_000, "pendingClasses": 137 },
  "occupancyByClass": [ { "className", "sessions", "attendees", "capacity",
                          "averageAttendees", "occupancy" } ] }
```

#### `admin.studentsAtRisk`
`{ "days": 21, "total": 8, "students": [ { "studentId", "name", "phone",
"daysAbsent", "lastAttendance", "availableClasses", "whatsappUrl" } ] }`

#### `admin.exportAccounting`
`{ "month": "2026-07" }` → `{ "month", "total", "rows", "csv" }`.
Cada fila: `paymentId, date, student, concept, packageId, amount,
paymentMethod, reference, status`. Las cabeceras del CSV usan esos mismos
nombres en inglés.

---

### Clases (piloto)

Dominio nuevo para el piloto de asistencia controlado. Ver
`docs/02-modelo-datos-sheets.md` §11 para el modelo de datos completo
(`Salones`, `Confirmaciones`, `AsistenciaClase`, estados de asistencia).

#### `classes.roster` *(roles: profesor —solo sus propias clases—, recepción, admin)*
`{ "classId": "CL-…" }` →
```jsonc
{
  "class": { "classId", "name", "date", "startTime", "endTime", "level",
             "teacher", "capacity", "attendeeCount" },
  "room": { "roomId", "name", "floor", "capacity", "active" },   // null si la clase no tiene salón asignado
  "roster": [ { "attendanceId", "studentId", "studentName", "status",
                "markedAt", "method", "observation" } ],
  "expectedCount": 18,
  "confirmedCount": 15,
  "presentCount": 0
}
```
`roster[].status` es uno de `EXPECTED | CONFIRMED | PRESENT | ABSENT | LATE |
EXCUSED | CANCELLED`. `expectedCount` cuenta filas de `AsistenciaClase` no
`CANCELLED`; `confirmedCount` viene de `Confirmaciones` (independiente del
roster); `presentCount` cuenta `PRESENT`/`LATE` — las tres son métricas de
embudo separadas, ninguna se deriva de otra.

Un profesor (`role = PROFESOR`) solo puede consultar clases donde
`Profesores.usuarioId` (vía su sesión) coincida con `Clases.profesorId`;
cualquier otra clase responde `FORBIDDEN`.

**Solo lectura por ahora**: esta ruta no crea ni modifica filas en
`AsistenciaClase`/`Confirmaciones`. Escribir el roster (marcar todos
presentes, excepciones individuales, cerrar asistencia) llega en un commit
posterior.

---

### Registro público (piloto beta)

`registration.submit` y `registration.lookup` son públicas — `isPublic: true`,
sin token de sesión; la única puerta es el `apiKey` compartido (ver
[`Registration.gs`](../backend/apps-script/Registration.gs)).
`registration.recent` y `registration.detail` son vistas de Gestión y piden
token con rol `STAFF` (docs/09 §2).
Alcance de esta beta privada: sin datos de EPS/salud, sin datos
biométricos. `documentNumber` es la clave de deduplicación; una coincidencia
actualiza el Persona/Estudiante/ContactoEmergencia existente en vez de
crear uno nuevo. Cada envío agrega filas nuevas en `Consentimientos`
(nunca sobrescribe consentimientos previos) y en `Log`.

| Acción | Petición | Respuesta |
|---|---|---|
| `registration.submit` | `{ firstName, lastName, documentType, documentNumber, birthDate, phone, email?, currentProgram, emergencyContactName, emergencyContactRelationship, emergencyContactPhone, guardianFullName?, guardianDocumentType?, guardianDocumentNumber?, guardianPhone?, guardianEmail?, guardianRelationship?, consents }` | `{ ok, duplicate, personId, studentId, message }` |
| `registration.lookup` | `{ documentNumber }` | `{ found, personId, studentId }` — nunca datos personales |
| `registration.recent` | — | `[ …toRecentRegistrationDto_, hasta 20, más reciente primero… ]` |
| `registration.detail` | `{ studentId }` | `{ person, studentProfile, consents }` — usado por "Ver perfil" en Gestión |

`guardianRelationship` no se persiste todavía — ni `Personas` ni
`Consentimientos` tienen una columna para ello; `registration.detail`
siempre devuelve `guardianRelationship: null`. Ver `PROJECT_CONTEXT.md`.

---

### MVP de lanzamiento (docs/09)

Fuente de verdad de los DTOs: `docs/09-plan-mvp-lanzamiento.md` §6 (los
nombres de tipo de abajo son los de ese documento). Mappers en
[`Mappers.gs`](../backend/apps-script/Mappers.gs) (sección *MVP*), reglas
puras en [`Rules.gs`](../backend/apps-script/Rules.gs). Todas piden token;
roles solo `STAFF | TEACHER | STUDENT`.

- **TEACHER\*** = solo sesiones cuyo `teacherUserId` es el usuario del token
  (`sessions.list` filtra; `sessions.roster` y `attendance.mark` responden
  `FORBIDDEN`).
- **STUDENT\*** = se ignora `studentId` del input y se usa el del token.
- Toda ruta que escribe corre bajo `withLock_` y deja una fila en `Log`
  (`source = MVP_BACKEND`).
- Fechas `yyyy-MM-dd` (Bogotá), horas `HH:mm`, pesos enteros (`…Cop`).
- Rangos: `sessions.generate` ≤ 62 días, `sessions.list` ≤ 92,
  `account.payments` ≤ 366.

| Acción | Rol | Petición → Respuesta | Errores de dominio |
|---|---|---|---|
| `plans.list` | STAFF | — → `Plan[]` (activos primero) | — |
| `groups.list` | STAFF, TEACHER | — → `Group[]` (por día y hora) | — |
| `enrollment.search` | STAFF | `{ documentNumber }` → `EnrollmentCandidate` | — |
| `enrollment.complete` | STAFF | `CompleteEnrollmentInput` → `CompleteEnrollmentResult` | `CONSENT_REQUIRED`, `ALREADY_ENROLLED`, `GROUP_FULL`, `AMOUNT_MISMATCH` |
| `account.statement` | STAFF, STUDENT\* | `{ studentId }` → `AccountStatement` | — |
| `account.overdue` | STAFF | — → `OverdueRow[]` (más días de mora primero, luego nombre) | — |
| `account.markPaid` | STAFF | `MarkPaidInput` → `MarkPaidResult` | `ITEM_NOT_OPEN`, `AMOUNT_MISMATCH` |
| `account.voidItem` | STAFF | `VoidItemInput` → `AccountItem` | `ITEM_NOT_OPEN` |
| `account.payments` | STAFF | `{ fromDate, toDate }` → `CashReport` | — |
| `sessions.generate` | STAFF | `{ fromDate, toDate }` → `{ created, skipped }` | — |
| `sessions.create` | STAFF | `CreateSessionInput` → `SessionSummary` | — |
| `sessions.list` | STAFF, TEACHER\* | `{ fromDate, toDate }` → `SessionSummary[]` | — |
| `sessions.roster` | STAFF, TEACHER\* | `{ sessionId }` → `SessionRoster` | — |
| `sessions.addDropIn` | STAFF | `AddDropInInput` → `{ roster, receipt }` | `SESSION_NOT_SCHEDULED`, `SESSION_FULL`, `ALREADY_IN_ROSTER`, `AMOUNT_MISMATCH` |
| `sessions.addMakeUp` | STAFF | `AddMakeUpInput` → `{ roster }` | `SESSION_NOT_SCHEDULED`, `SESSION_FULL`, `ALREADY_IN_ROSTER`, `PLAN_NOT_VALID`, `MAKEUP_LIMIT_REACHED`, `LEVEL_MISMATCH` |
| `sessions.markNotGiven` | STAFF | `MarkNotGivenInput` → `MarkNotGivenResult` | `SESSION_NOT_SCHEDULED`, `ATTENDANCE_ALREADY_MARKED`, `INVALID_REPLACEMENT` |
| `attendance.mark` | TEACHER\*, STAFF | `MarkAttendanceInput` → `SessionRoster` | `SESSION_NOT_GIVEN`, `NOT_IN_ROSTER`, `SESSION_IN_FUTURE` |

**Códigos de error del MVP**

| Código | Significado | Qué hace el cliente |
|---|---|---|
| `CONSENT_REQUIRED` | `privacyNoticeAccepted` no es `true` | volver al paso del aviso |
| `ALREADY_ENROLLED` | el estudiante ya está `ACTIVE` o tiene plan vigente | abrir su estado de cuenta |
| `GROUP_FULL` | el grupo no tiene cupo | elegir otro grupo |
| `AMOUNT_MISMATCH` | el monto no es el precio (o el precio ajustado / la suelta / el cobro) | corregir el monto |
| `ITEM_NOT_OPEN` | el cobro ya está `PAID` o `VOID` | refrescar el estado de cuenta |
| `SESSION_NOT_SCHEDULED` | la sesión ya se dictó o no se dictó | refrescar la lista |
| `SESSION_FULL` | sin cupo en la sesión | elegir otra sesión |
| `ALREADY_IN_ROSTER` | el estudiante ya está en la lista | mensaje neutro |
| `PLAN_NOT_VALID` | sin plan vigente en la fecha de la reposición | ofrecer clase suelta |
| `MAKEUP_LIMIT_REACHED` | alcanzó el máximo mensual (si hay límite) | explicar |
| `LEVEL_MISMATCH` | reposición en otro nivel (si se exige mismo nivel) | elegir otra sesión |
| `ATTENDANCE_ALREADY_MARKED` | la sesión ya tiene marcas | no se puede declarar no dictada |
| `INVALID_REPLACEMENT` | el reemplazo no existe, es la misma o no está `SCHEDULED` | elegir otra |
| `SESSION_NOT_GIVEN` | la sesión se declaró no dictada | marcar en la de reemplazo |
| `NOT_IN_ROSTER` | un `studentId` de las marcas no está en la lista | refrescar la lista |
| `SESSION_IN_FUTURE` | la sesión es de una fecha futura | esperar al día |

**Comportamiento**

- `enrollment.search`: `found` = existe la Persona con esa cédula;
  `studentId` es `null` si no hay ficha en `Estudiantes` (llenar
  `/registro-estudiante` primero). `currentMembership` = última membresía
  `ACTIVE` (puede estar vencida: `validToday = false`).
- `enrollment.complete`: exige `studentStatus` `PENDING_REVIEW` o `INACTIVE`
  y ninguna membresía vigente hoy; plan y grupo activos; cupo (miembros del
  grupo sin contar `WITHDRAWN`); monto = `priceCop`, o `priceOverrideCop` con
  `overrideReason`. Escribe, en orden: `Consentimientos` (`PERSONAL_DATA`,
  `STAFF_ENROLLMENT`) → ítem `PLAN_FEE` `PAID` → `Payments` (`ENROLLMENT`) →
  `Memberships` (desde hoy, `PLAN_VALIDITY_DAYS` inclusivos) → `Estudiantes`
  `ACTIVE` → ítem siguiente `OPEN` (`dueDate = endsOn + 1`, precio de lista)
  → `Users` `STUDENT` si no existe → `Log`. `initialPin` (4 dígitos) solo se
  devuelve la vez que se crea el usuario; `null` si ya existía o la persona no
  tiene teléfono.
- `account.markPaid`: pago completo del ítem. Si es `PLAN_FEE`, la membresía
  anterior pasa a `SUPERSEDED`, se crea una nueva desde hoy con el mismo plan
  y grupo, y un `PLAN_FEE` siguiente `OPEN`. `concept`: `PLAN_FEE` →
  `MONTHLY_DUE`, `DROP_IN` → `DROP_IN`, `ADJUSTMENT` → `OTHER`.
- `account.voidItem`: `reason` obligatorio. Con `withdrawFromGroup: true` la
  membresía del ítem pasa a `WITHDRAWN`; si el estudiante queda sin
  membresías `ACTIVE`, pasa a `INACTIVE` (así puede volver a inscribirse en
  otro grupo).
- `account.payments`: recibos cuyo `receivedAt` (fecha Bogotá) cae en el
  rango, en orden de `receiptNumber`; `byMethod` trae siempre las 4 llaves.
- Recibos: `receiptNumber` entero consecutivo (máximo + 1) calculado bajo
  lock; `receiptLabel` = `RC-000123`.
- `sessions.generate`: una sesión por grupo activo y por fecha cuyo día
  coincide con `weekday`; las que ya existen (grupo + fecha) cuentan como
  `skipped`, así que repetirlo no duplica.
- Lista de una sesión: `INSCRITO` se deriva de `Memberships` (última
  membresía no `WITHDRAWN` del estudiante en ese grupo, iniciada en o antes
  de la fecha); `SUELTA`/`REPOSICION` vienen de `RosterEntries`. `alert` solo
  aplica a `INSCRITO` y refleja el saldo antes de esa clase.
- `sessions.addDropIn`: monto = `DROP_IN_PRICE_COP`; crea ítem `DROP_IN`
  `PAID`, pago `DROP_IN` y entrada `SUELTA`.
- `sessions.addMakeUp`: plan vigente en la fecha de la sesión de reposición;
  no descuenta. Las reposiciones copiadas desde una clase no dictada no
  cuentan para el límite mensual.
- `sessions.markNotGiven`: copia `INSCRITO`+`SUELTA`+`REPOSICION` a la de
  reemplazo como `REPOSICION` (`sourceSessionId` = la no dictada), sin validar
  vigencia y sin duplicados; sobre cupo procede con `overCapacity: true`.
- `attendance.mark`: idempotente — agrega una fila solo si cambia el estado
  del estudiante; la primera marca pasa la sesión a `GIVEN`. Descuenta solo
  `PRESENT` + `INSCRITO` + plan `PACKAGE` vigente con saldo; nunca bloquea:
  sin saldo o vencido registra `decremented = FALSE` y la lista muestra la
  alerta. Corregir una marca corrige el saldo (se deriva de la última fila).

---

## Notas para el cliente en Lovable

- **Un único módulo `src/lib/api.ts`** con la función `call(action, data)`. Nada
  de `fetch` suelto en los componentes.
- Latencia esperada 400–900 ms: cada acción necesita estado de carga visible.
  Para el check-in, usar actualización optimista con reversión si falla.
- Cachear `student.summary` 60 s en memoria; invalidar tras un check-in.
- Reintentar una sola vez ante error de red, nunca ante error de negocio.
- El `apiKey` va en el bundle del frontend, así que **no es un secreto**: solo
  filtra tráfico casual. La autorización real la da el `token` y el rol.
- Los valores de enum que vienen de las hojas (`ACTIVO`, `SIN_PAQUETE`, `PLATA`)
  llegan en español. Traducirlos para mostrar es trabajo del frontend.

## Dónde vive el mapeo

La traducción entre las columnas en español de las hojas y los campos en inglés
del API está toda en
[`backend/apps-script/Mappers.gs`](../backend/apps-script/Mappers.gs), en
funciones puras. Una fila de hoja que llegue al cliente sin pasar por un mapper
es una fuga de contrato.

Los nombres de campo están cubiertos por
[`backend/tests/contract.test.js`](../backend/tests/contract.test.js), que corre
con `node` sin dependencias.
