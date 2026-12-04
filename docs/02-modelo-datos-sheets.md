# 02 — Modelo de datos en Google Sheets

Un solo spreadsheet: **`Alma de Tango — CRM`**. Once hojas de datos más dos de
resumen.

Convenciones:

- La **fila 1 es el encabezado** con los nombres exactos de abajo. El backend
  lee por nombre de columna, no por índice, así que se pueden reordenar columnas
  sin romper nada — pero **no renombrar**.
- Los IDs son strings tipo `AL-0042`, `PQ-0187`. Nunca números de fila.
- Fechas en formato `YYYY-MM-DD`; timestamps en ISO 8601 con zona
  (`2026-08-03T19:32:10-05:00`).
- Montos en pesos colombianos, enteros, sin separadores.
- **Nada se borra.** Anular = poner `estado = ANULADO` y escribir el motivo.

---

## 1. `Alumnos`

| Columna | Tipo | Notas |
|---|---|---|
| `alumnoId` | string | `AL-0001`, autogenerado |
| `nombre` | string | |
| `apellido` | string | |
| `telefono` | string | E.164 sin `+`: `573001234567`. **Clave de login** |
| `email` | string | opcional |
| `fechaNacimiento` | date | para saludo de cumpleaños |
| `rol` | enum | `LIDER` \| `SEGUIDOR` \| `AMBOS` — sirve para balancear clases |
| `nivel` | enum | `INICIAL` \| `INTERMEDIO` \| `AVANZADO` |
| `fechaRegistro` | date | |
| `estado` | enum | `ACTIVO` \| `INACTIVO` \| `BLOQUEADO` |
| `pinHash` | string | `SHA-256(pin + salt)`. **Nunca el PIN en claro** |
| `pinSalt` | string | aleatorio por alumno |
| `puntosSaldo` | number | denormalizado; la verdad está en `Puntos` |
| `referidoPor` | string | `alumnoId` de quien lo trajo |
| `consentimientoDatos` | bool | habeas data, fecha en `notas` |
| `aceptaWhatsapp` | bool | |
| `notas` | string | texto libre para recepción |

## 2. `Paquetes`

Cada venta de clases es una fila. Un alumno puede tener varios activos.

| Columna | Tipo | Notas |
|---|---|---|
| `paqueteId` | string | `PQ-0001` |
| `alumnoId` | string | FK |
| `tipoPaqueteId` | string | FK a `TiposPaquete` |
| `clasesTotales` | number | |
| `clasesUsadas` | number | lo actualiza el backend en cada check-in |
| `clasesSaldo` | formula | `=clasesTotales - clasesUsadas` |
| `fechaCompra` | date | |
| `fechaVencimiento` | date | |
| `diasCongelado` | number | suma de congelamientos aplicados |
| `valorPagado` | number | COP |
| `estado` | enum | `ACTIVO` \| `AGOTADO` \| `VENCIDO` \| `CONGELADO` \| `ANULADO` |
| `vendidoPor` | string | `usuarioId` de recepción |
| `notas` | string | |

**Regla de consumo:** al hacer check-in se descuenta del paquete **activo con
vencimiento más próximo** que tenga saldo. Si no hay ninguno, el check-in se
registra igual con `tipoConsumo = SIN_PAQUETE` y queda en rojo en el tablero de
recepción para que lo resuelvan en el momento. Nunca se bloquea la entrada de
alguien que ya está en la puerta.

## 3. `TiposPaquete`

Catálogo editable por dirección sin tocar código.

| Columna | Tipo | Ejemplo |
|---|---|---|
| `tipoPaqueteId` | string | `TP-04` |
| `nombre` | string | `Paquete 8 clases` |
| `clases` | number | `8` |
| `precio` | number | `280000` |
| `vigenciaDias` | number | `60` |
| `puntosPorCompra` | number | `80` |
| `activo` | bool | |

Semilla sugerida: clase suelta (1 / 40 000 / 30 días), 4 clases (4 / 150 000 /
45 d), 8 clases (8 / 280 000 / 60 d), 12 clases (12 / 390 000 / 90 d), mensual
libre (999 / 320 000 / 30 d).

## 4. `Clases`

Instancias concretas, no plantillas. Las genera un trigger semanal a partir de
`Horarios`.

| Columna | Tipo | Notas |
|---|---|---|
| `claseId` | string | `CL-20260803-1900-TG1` |
| `fecha` | date | |
| `horaInicio` / `horaFin` | time | |
| `nombre` | string | `Tango salón intermedio` |
| `profesorId` | string | FK a `Profesores` |
| `nivel` | enum | |
| `cupoMax` | number | |
| `estado` | enum | `PROGRAMADA` \| `EN_CURSO` \| `FINALIZADA` \| `CANCELADA` |
| `asistentes` | number | contador denormalizado |

## 5. `Horarios`

Plantilla recurrente: `horarioId`, `diaSemana` (1–7), `horaInicio`, `horaFin`,
`nombre`, `profesorId`, `nivel`, `cupoMax`, `activo`.

## 6. `Asistencias`

El corazón del sistema. **Append-only.**

| Columna | Tipo | Notas |
|---|---|---|
| `asistenciaId` | string | `AS-000001` |
| `timestamp` | datetime | lo pone el backend |
| `alumnoId` | string | FK |
| `claseId` | string | FK |
| `paqueteId` | string | de dónde se descontó; vacío si `SIN_PAQUETE` |
| `metodo` | enum | `QR` \| `CODIGO` \| `MANUAL` |
| `tipoConsumo` | enum | `PAQUETE` \| `SIN_PAQUETE` \| `CORTESIA` \| `PRUEBA` |
| `registradoPor` | string | `alumnoId` o `usuarioId` |
| `puntosOtorgados` | number | |
| `estado` | enum | `VALIDA` \| `ANULADA` |
| `motivoAnulacion` | string | |

Anular una asistencia **no borra la fila**: marca `ANULADA`, devuelve la clase al
paquete y escribe un movimiento negativo en `Puntos`.

## 7. `Puntos`

Libro mayor de fidelidad. Append-only. El saldo es la suma.

| Columna | Tipo | Notas |
|---|---|---|
| `movimientoId` | string | `PT-000001` |
| `timestamp` | datetime | |
| `alumnoId` | string | |
| `puntos` | number | positivo gana, negativo canjea/ajusta |
| `motivo` | enum | `ASISTENCIA` \| `RACHA` \| `COMPRA` \| `REFERIDO` \| `CUMPLEANOS` \| `EVENTO` \| `CANJE` \| `AJUSTE` \| `EXPIRACION` |
| `referenciaId` | string | `asistenciaId`, `paqueteId`, `canjeId`… |
| `descripcion` | string | legible para el alumno |
| `autorizadoPor` | string | requerido si `motivo = AJUSTE` o `CANJE` |

## 8. `Premios` y `Canjes`

**`Premios`**: `premioId`, `nombre`, `descripcion`, `costoPuntos`, `stock`,
`nivelMinimo`, `activo`.

**`Canjes`**: `canjeId`, `timestamp`, `alumnoId`, `premioId`, `costoPuntos`,
`estado` (`PENDIENTE` \| `ENTREGADO` \| `RECHAZADO`), `aprobadoPor`.

El canje nace `PENDIENTE` y **no descuenta puntos todavía**: los descuenta
recepción al entregar el premio. Así nadie pierde puntos si cambia de opinión o
si el premio se agotó en el mostrador. Al aprobar se revalida el saldo, porque
pudo cambiar entre la solicitud y la entrega.

## 9. `Pagos`

Para el cierre contable. Un paquete puede tener más de un pago (abonos).

| Columna | Tipo | Notas |
|---|---|---|
| `pagoId` | string | `PG-0001` |
| `fecha` | date | |
| `alumnoId` | string | |
| `paqueteId` | string | vacío si es venta de otra cosa |
| `concepto` | enum | `PAQUETE` \| `MILONGA` \| `TALLER` \| `PRIVADA` \| `OTRO` |
| `monto` | number | |
| `medio` | enum | `EFECTIVO` \| `NEQUI` \| `DAVIPLATA` \| `TRANSFERENCIA` \| `DATAFONO` |
| `referencia` | string | número de transacción |
| `recibidoPor` | string | `usuarioId` |
| `estado` | enum | `CONFIRMADO` \| `PENDIENTE` \| `ANULADO` |

## 10. `Usuarios`, `Profesores`, `Config`, `Log`

- **`Usuarios`**: `usuarioId`, `nombre`, `telefono`, `rol`
  (`RECEPCION`/`ADMIN`/`PROFESOR`), `pinHash`, `pinSalt`, `activo`.
- **`Profesores`**: `profesorId`, `nombre`, `telefono`, `especialidad`,
  `formaPago` (`FIJO`/`POR_CLASE`/`PORCENTAJE`), `valor`, `activo`,
  **`usuarioId`** *(nueva, piloto — ver §11)*: FK a `Usuarios`, vincula al
  profesor con su identidad de login para poder filtrar "solo mis clases".
- **`Config`**: pares `clave` / `valor` / `descripcion`. Aquí viven las reglas de
  negocio editables: `PUNTOS_POR_ASISTENCIA`, `PUNTOS_RACHA_4`,
  `DIAS_RIESGO_FUGA`, `VENTANA_CHECKIN_ANTES_MIN`, `SECRETO_QR`, `API_KEY`,
  **`ATTENDANCE_CONSUMPTION_MODE`** *(nueva, piloto — ver §11)*.
- **`Log`**: `timestamp`, `nivel`, `usuario`, `accion`, `detalle`, `ip`.
  Todo lo que escribe el backend deja rastro aquí. El detalle de las
  transiciones de asistencia del piloto (estado anterior → nuevo, método,
  motivo) se empaqueta en `detalle` — no requiere columnas nuevas.

---

## 11. Piloto de asistencia por clase (controlado)

**Objetivo de negocio:** un profesor cierra la asistencia de una clase real en
menos de 60 segundos, sin pasar lista, y recepción/dirección ven de inmediato
el mismo resultado autoritativo. Ver `PROJECT_CONTEXT.md` para el objetivo
completo del piloto.

**Filosofía:** todo lo de esta sección es **aditivo**. Ninguna hoja ni columna
existente se renombra. `Asistencias`, `Paquetes` y `Puntos` (el libro de
consumo y fidelidad) no se tocan — el piloto opera en una capa separada y solo
llama a la lógica existente de consumo cuando se habilite explícitamente
(ver "Modo de consumo" abajo). Esto significa que **`Asistencias` deja de ser
la única fuente de verdad sobre quién asistió**: `AsistenciaClase` (nueva, más
abajo) es la fuente operativa del piloto; `Asistencias` sigue siendo,
exclusivamente, el libro de consumo de paquete/puntos.

### 11.1 `Salones` (nueva)

| Columna | Tipo | Notas |
|---|---|---|
| `salonId` | string | `SL-01` |
| `nombre` | string | `Salón 2` |
| `piso` | number | |
| `capacidad` | number | |
| `activo` | bool | |

### 11.2 `Clases` — columna nueva

- **`salonId`** *(nueva)*: FK a `Salones`. Opcional en `Horarios` /
  `Clases` existentes hasta que se asigne; no rompe clases ya generadas.

### 11.3 `Confirmaciones` (nueva)

Capa de **intención**, separada del resultado. Que un alumno confirme no
significa que asistió.

| Columna | Tipo | Notas |
|---|---|---|
| `confirmacionId` | string | `CF-000001` |
| `alumnoId` | string | FK |
| `claseId` | string | FK |
| `estado` | enum | `CONFIRMADA` \| `CANCELADA` |
| `confirmadoEn` | datetime | |
| `canceladoEn` | datetime | vacío si sigue confirmada |
| `canal` | enum | `APP` \| `RECEPCION` \| `PROFESOR` \| `WHATSAPP` |

### 11.4 `AsistenciaClase` (nueva)

La hoja operativa del piloto: una fila por (alumno, clase), con el estado del
**roster**, no del consumo. Nace en `EXPECTED` y transiciona hasta un estado
final.

| Columna | Tipo | Notas |
|---|---|---|
| `asistenciaClaseId` | string | `AC-000001` |
| `alumnoId` | string | FK |
| `claseId` | string | FK |
| `estado` | enum | ver estados abajo |
| `marcadoEn` | datetime | momento de la última transición |
| `validadoPor` | string | `usuarioId` de quien hizo el cambio |
| `metodo` | enum | `PROFESOR_MASIVO` (marcar todos presentes) \| `PROFESOR_MANUAL` (excepción individual) \| `RECEPCION_CORRECCION` \| `SISTEMA_CIERRE` (ausente automático al cerrar) |
| `observacion` | string | obligatoria si `metodo = RECEPCION_CORRECCION` |
| `creadoEn` | datetime | |
| `actualizadoEn` | datetime | |

**Nada se borra.** Una corrección es una nueva transición auditada en `Log`,
igual que en `Asistencias` — nunca se reescribe silenciosamente el historial.

**Idempotencia:** "marcar todos presentes" y el cierre de clase son
operaciones seguras de repetir — crean la fila `AsistenciaClase` si no existe
para un alumno del roster esperado, y actualizan la existente si ya la hay,
sin duplicar filas por alumno+clase. La unicidad de negocio es
`(alumnoId, claseId)`.

#### Estados

| Estado | Significado |
|---|---|
| `EXPECTED` | el alumno pertenece al roster esperado de la clase |
| `CONFIRMED` | el alumno confirmó explícitamente su intención de asistir |
| `PRESENT` | la asistencia fue validada |
| `ABSENT` | estaba esperado/confirmado y no asistió |
| `LATE` | la asistencia se validó después del umbral operativo de tardanza |
| `EXCUSED` | ausencia justificada explícitamente |
| `CANCELLED` | la intención de asistir se canceló antes de la clase |

```
EXPECTED → CONFIRMED → PRESENT
                     → ABSENT
                     → LATE
                     → EXCUSED
   \_________________→ CANCELLED   (antes de la clase)
```

**`EXPECTED` no se deriva exclusivamente de `Confirmaciones`.** Para este
primer piloto controlado, recepción siembra el roster esperado manualmente
(agrega filas `AsistenciaClase` en `EXPECTED` para los alumnos piloto de cada
clase, ver checklist en `PROJECT_CONTEXT.md`). `Confirmaciones` es una capa
independiente: cuando un alumno confirma, la fila correspondiente pasa de
`EXPECTED` a `CONFIRMED`, pero el roster esperado en sí no depende de que
exista una confirmación. Esto habilita medir **esperados > confirmados >
presentes** como tres métricas operativas separadas, no una derivada de otra.

### 11.5 Modo de consumo de paquete durante el piloto

Nueva clave en `Config`: **`ATTENDANCE_CONSUMPTION_MODE`**, valores
`OBSERVE` | `ENFORCE`.

- **`OBSERVE`** (valor inicial del piloto): `AsistenciaClase` es autoritativa
  a nivel operativo, pero cerrar una clase **no** descuenta paquete ni otorga
  puntos. `Asistencias`/`Paquetes`/`Puntos` quedan intactos durante la semana
  uno del piloto.
- **`ENFORCE`**: al cerrar la clase, cada alumno `PRESENT`/`LATE` reutiliza la
  lógica existente de consumo (la misma que ya usa el check-in por QR/manual)
  para escribir en `Asistencias` y otorgar puntos, sin duplicar lógica.

**No se activa `ENFORCE` hasta validar la exactitud del piloto en `OBSERVE`.**
El cambio de modo es una edición de una celda en `Config`, sin despliegue.

### 11.6 Nota de seguridad — exposición del Apps Script Web App

El backend se despliega con `access: ANYONE_ANONYMOUS` porque Apps Script
maneja mal el preflight CORS con otros esquemas de acceso — esto es una
**restricción de conectividad para que el proxy de Netlify Function pueda
llamarlo**, no la arquitectura de seguridad deseada. La URL del Web App y el
`BACKEND_API_KEY` viven únicamente en variables de entorno server-side de
Netlify; el navegador nunca los recibe. La autorización real la dan la
`API_KEY` de backend, la sesión (token HMAC) y los chequeos de rol en
`Code.gs` — no la anonimidad o no del endpoint. Esto debe revisarse antes de
un rollout de producción más amplio (ver tabla de decisiones en
`PROJECT_CONTEXT.md`).

---

## 11. Piloto de registro beta (`/registro-estudiante`) — spreadsheet separado

**Este spreadsheet no es el mismo** descrito en las secciones 1–10 (ese aún
no se ha creado). El piloto de registro público vive en su propio Google
Sheet — el ID está en Script Properties como `SPREADSHEET_ID`, nunca en
código — con sus propias 5 hojas, cabeceras en **inglés** (no en español,
a diferencia de todo lo anterior en este documento) porque están pensadas
para calzar 1:1 con los tipos TypeScript del frontend:

- **`Personas`**: `personId`, `documentType`, `documentNumber`, `firstName`,
  `lastName`, `birthDate`, `phone`, `email`, `status`, `source`,
  `formVersion`, `createdAt`, `updatedAt`. Una persona menor de edad NO
  guarda los datos de su acudiente aquí — el acudiente es su propia fila de
  `Personas`, referenciada desde `Consentimientos.guardianPersonId`.
- **`Estudiantes`**: `studentId`, `personId`, `program`, `studentStatus`,
  `joinedAt`, `createdAt`, `updatedAt`. Un `StudentProfile` activo por
  persona en este piloto.
- **`ContactosEmergencia`**: `emergencyContactId`, `personId`, `fullName`,
  `relationship`, `phone`, `createdAt`, `updatedAt`.
- **`Consentimientos`**: `consentId`, `personId`, `consentType`, `accepted`,
  `acceptedAt`, `policyVersion`, `captureChannel`, `guardianPersonId`,
  `createdAt`. Cinco filas por envío (una por tipo de consentimiento),
  siempre agregadas — nunca se sobrescribe un consentimiento anterior.
- **`Log`**: `logId`, `entityType`, `entityId`, `action`, `actedBy`,
  `source`, `timestamp`, `metadata` — esquema distinto al `Log` de la
  sección 10; `Registration.gs` nunca escribe en ese `log_()` viejo.

**Vacío deliberado (beta privada):** sin EPS/datos de salud, sin datos
biométricos — ninguna hoja tiene columna para ello. **Gap conocido:**
`guardianRelationship` (madre/padre/acudiente) lo pide el formulario pero
ninguna hoja tiene dónde guardarlo todavía — ver `PROJECT_CONTEXT.md`.

IDs: `PER_<uuid>`, `STU_<uuid>`, `EMG_<uuid>`, `CON_<uuid>`, `LOG_<uuid>` —
no dependen del número de fila, a diferencia de los IDs secuenciales
(`AL-0042`) del resto de este documento.

---

## 12. MVP de lanzamiento — hojas nuevas en el spreadsheet piloto

Especificación: `docs/09-plan-mvp-lanzamiento.md` §3. Viven en el **mismo**
spreadsheet piloto del §11 (registro beta), con sus mismas convenciones:
cabeceras camelCase en inglés, IDs `PREFIX_<uuid>` (`newId_`), fechas
`yyyy-MM-dd`, horas `HH:mm`, timestamps ISO de Bogotá, pesos enteros
(`…Cop`), booleanos `TRUE/FALSE`. Se crean con `setupMvpSheets()` (editor de
Apps Script, idempotente: crea las que falten y agrega al final las
cabeceras que falten, sin mover ni borrar nada). Ninguna hoja nueva tiene
columnas de salud (EPS) ni biométricas.

| Hoja | Prefijo | Cabeceras exactas | Mutabilidad |
|---|---|---|---|
| `Users` | `USR_` | `userId, personId, role, displayName, phone, pinHash, pinSalt, active, createdAt, updatedAt` | Mutable: `pinHash`, `pinSalt`, `active`, `updatedAt` |
| `Plans` | `PLN_` | `planId, name, planType, classesIncluded, priceCop, validityDays, active, createdAt` | Catálogo editado a mano |
| `Groups` | `GRP_` | `groupId, name, level, weekday, startTime, endTime, room, teacherUserId, capacity, active, createdAt, updatedAt` | Catálogo editado a mano |
| `Memberships` | `MEM_` | `membershipId, studentId, planId, groupId, status, startsOn, endsOn, classesIncluded, paymentId, createdBy, createdAt, updatedAt` | Mutable solo `status`, `updatedAt` |
| `Sessions` | `SES_` | `sessionId, groupId, date, startTime, endTime, room, teacherUserId, capacity, status, replacementSessionId, notGivenReason, createdBy, createdAt, updatedAt` | Mutable: `status`, `replacementSessionId`, `notGivenReason`, `updatedAt` |
| `RosterEntries` | `ROS_` | `rosterEntryId, sessionId, studentId, attendeeType, sourceSessionId, paymentId, addedBy, createdAt` | **Append-only** |
| `Attendance` | `ATT_` | `attendanceId, sessionId, studentId, attendeeType, status, membershipId, decremented, markedBy, markedAt` | **Append-only** (gana la última fila por sesión + estudiante) |
| `AccountItems` | `ACI_` | `accountItemId, studentId, membershipId, itemType, description, amountCop, dueDate, periodStart, periodEnd, status, paymentId, voidReason, createdAt, updatedAt` | Mutable solo `status`, `paymentId`, `voidReason`, `updatedAt` |
| `Payments` | `PAY_` | `paymentId, receiptNumber, externalReceiptRef, studentId, accountItemId, concept, amountCop, method, reference, receivedBy, receivedAt` | **Append-only** |

**Enums**: `role` `STAFF|TEACHER|STUDENT`; `planType`
`MONTHLY_UNLIMITED|PACKAGE`; `weekday` `MON..SUN`; `Memberships.status`
`ACTIVE|SUPERSEDED|WITHDRAWN`; `Sessions.status` `SCHEDULED|GIVEN|NOT_GIVEN`;
`attendeeType` `INSCRITO|SUELTA|REPOSICION`; `Attendance.status`
`PRESENT|ABSENT`; `itemType` `PLAN_FEE|DROP_IN|ADJUSTMENT`;
`AccountItems.status` `OPEN|PAID|VOID`; `concept`
`ENROLLMENT|MONTHLY_DUE|DROP_IN|OTHER`; `method` `CASH|BANK_TRANSFER|CARD|QR`.

**Llenado a mano (Gestión)**
- `Plans`: `classesIncluded` solo para `PACKAGE` (vacío en
  `MONTHLY_UNLIMITED`); `validityDays` vacío = 30.
- `Groups`: `weekday` en inglés de tres letras (`MON`); `startTime`/`endTime`
  como texto `19:00`; `teacherUserId` = `userId` de un usuario `TEACHER` (o
  `STAFF`) de `Users`.
- `Users`: no se escribe a mano — `STAFF`/`TEACHER` con
  `createStaffUserFromProperty()` (ver `Setup.gs`), `STUDENT` lo crea
  `enrollment.complete`. `pinHash`/`pinSalt` nunca se editan.

`setupMvpSheets()` deja como **texto plano** las columnas de fecha y hora
(`date`, `startsOn`, `endsOn`, `dueDate`, `periodStart`, `periodEnd`,
`startTime`, `endTime`) y `Users.phone`, para que Sheets no las convierta en
fechas/números. Si alguien las cambia, el backend igual las normaliza al
leer (`dateIso_`, `timeText_`), pero las horas convertidas por Sheets pueden
correrse si la zona horaria del spreadsheet no es `America/Bogota`.

**Derivados, no almacenados**
- `INSCRITO` de una sesión = última membresía no `WITHDRAWN` de cada
  estudiante, si es de ese grupo y su primera membresía en el grupo empezó en
  o antes de la fecha. `RosterEntries` guarda solo `SUELTA`/`REPOSICION`.
- Clases usadas = filas `PRESENT` con `decremented = TRUE` (la última por
  sesión + estudiante) de esa membresía; no hay contador.
- Mora = días desde `dueDate` de un ítem `OPEN`.
- `receiptNumber` = máximo + 1, calculado bajo lock; `RC-000123` es solo
  formato. `externalReceiptRef` admite el número de un talonario físico.

**Hojas existentes**: `Estudiantes` se actualiza (`studentStatus`,
`joinedAt`, `updatedAt`); `Consentimientos` recibe filas con
`captureChannel = STAFF_ENROLLMENT`; `Log` sigue append-only y ahora es el
destino de todo el backend (`audit_()`/`log_()` en `Lib.gs` usan su esquema;
`source = MVP_BACKEND` para las rutas del MVP, `BACKEND` para el log
operativo). No se agregan columnas a hojas existentes.

---

## Hojas auxiliares de resumen

Dos hojas que alimentan Looker Studio sin obligarlo a recorrer las tablas
crudas.

**`_ResumenAlumno`** — **solo fórmulas**, se recalcula sola. Una fila por
alumno: saldo total de clases, próximo vencimiento, última asistencia, días sin
venir, asistencias en 30 días, puntos, nivel de fidelidad y una bandera
`EN_RIESGO`. Al ser fórmulas, sigue funcionando aunque el script esté caído.

**`_ResumenMensual`** — la **escribe el script** en el cierre mensual
(`cierreMensual()`), porque el ingreso reconocido y el diferido no se calculan
razonablemente con fórmulas de hoja. Columnas:

`mes`, `caja`, `ingresoReconocido`, `ingresoDiferido`, `alumnosActivos`,
`altas`, `asistencias`, `clasesDictadas`, `paquetesVendidos`, `ticketPromedio`,
`efectivo`, `transferencia`, `generadoEl`.

Volver a ejecutar el cierre sobre un mes ya escrito lo sobrescribe, no lo
duplica.

## Validaciones a configurar en la hoja

Con *Datos → Validación de datos*, para que las ediciones manuales no rompan el
modelo:

- Listas desplegables en todas las columnas `estado`, `rol`, `nivel`, `medio`,
  `motivo`, `metodo`, `tipoConsumo`, y (piloto) `AsistenciaClase.estado`,
  `AsistenciaClase.metodo`, `Confirmaciones.estado`, `Confirmaciones.canal`.
- `telefono`: expresión regular `^57[0-9]{10}$`.
- Formato condicional: paquetes con `clasesSaldo <= 1` en ámbar, `VENCIDO` en
  rojo, alumnos `EN_RIESGO` en rojo en `_ResumenAlumno`.
- Proteger las columnas `pinHash`, `pinSalt` y toda la hoja `Log` contra edición.
- `AsistenciaClase`: unicidad de negocio `(alumnoId, claseId)` — no hay forma
  nativa de forzarla en Sheets, así que la valida el backend antes de
  insertar (crear vs. actualizar, ver §11.4).
