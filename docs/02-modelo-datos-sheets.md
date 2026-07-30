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
  `formaPago` (`FIJO`/`POR_CLASE`/`PORCENTAJE`), `valor`, `activo`.
- **`Config`**: pares `clave` / `valor` / `descripcion`. Aquí viven las reglas de
  negocio editables: `PUNTOS_POR_ASISTENCIA`, `PUNTOS_RACHA_4`,
  `DIAS_RIESGO_FUGA`, `VENTANA_CHECKIN_ANTES_MIN`, `SECRETO_QR`, `API_KEY`.
- **`Log`**: `timestamp`, `nivel`, `usuario`, `accion`, `detalle`, `ip`.
  Todo lo que escribe el backend deja rastro aquí.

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
  `motivo`, `metodo`, `tipoConsumo`.
- `telefono`: expresión regular `^57[0-9]{10}$`.
- Formato condicional: paquetes con `clasesSaldo <= 1` en ámbar, `VENCIDO` en
  rojo, alumnos `EN_RIESGO` en rojo en `_ResumenAlumno`.
- Proteger las columnas `pinHash`, `pinSalt` y toda la hoja `Log` contra edición.
