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

## Formato de petición

```jsonc
{
  "action": "checkin.crear",
  "apiKey":  "<clave de Config.API_KEY>",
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
{ "ok": false, "error": { "codigo": "SALDO_INSUFICIENTE", "mensaje": "..." } }
```

HTTP siempre responde 200; el estado real va en `ok`. Apps Script no permite
controlar el código de estado de forma confiable.

## Códigos de error

| Código | Significado |
|---|---|
| `API_KEY_INVALIDA` | clave ausente o incorrecta |
| `NO_AUTENTICADO` | token ausente, expirado o mal firmado |
| `SIN_PERMISO` | el rol no alcanza para la acción |
| `CREDENCIAL_INVALIDA` | teléfono o PIN incorrectos |
| `CUENTA_BLOQUEADA` | 5 intentos fallidos en 15 min |
| `NO_ENCONTRADO` | recurso inexistente |
| `CODIGO_QR_INVALIDO` | código rotativo vencido o falso |
| `FUERA_DE_VENTANA` | no hay clase abierta a esta hora |
| `YA_REGISTRADO` | el alumno ya marcó esta clase |
| `SALDO_INSUFICIENTE` | sin clases ni puntos disponibles |
| `DATOS_INVALIDOS` | validación de payload |

---

## Acciones

### Autenticación

#### `auth.login`
```jsonc
// in
{ "telefono": "573001234567", "pin": "4821" }
// out
{ "token": "…", "expiraEn": "2026-08-30T…", 
  "perfil": { "alumnoId": "AL-0042", "nombre": "Marcela", "rol": "ALUMNO" } }
```

#### `auth.verificar`
Valida el token guardado al abrir la app. Devuelve el mismo `perfil`.

#### `auth.cambiarPin`
`{ "pinActual": "4821", "pinNuevo": "9013" }`

---

### Alumno

#### `alumno.resumen`
La pantalla de inicio en una sola llamada — importa que sea una sola, porque
cada round-trip a Apps Script cuesta ~600 ms.

```jsonc
{
  "alumno": { "alumnoId": "AL-0042", "nombre": "Marcela Ríos", "nivel": "INTERMEDIO" },
  "clasesDisponibles": 5,
  "paquetes": [
    { "paqueteId": "PQ-0187", "nombre": "Paquete 8 clases",
      "saldo": 5, "total": 8, "vence": "2026-09-14", "diasParaVencer": 45 }
  ],
  "puntos": { "saldo": 340, "nivel": "PLATA", "puntosParaSiguienteNivel": 160 },
  "racha": { "semanasConsecutivas": 3, "asistenciasEsteMes": 6 },
  "ultimaAsistencia": "2026-07-28T19:05:00-05:00",
  "proximasClases": [ { "claseId": "…", "nombre": "…", "fecha": "…", "hora": "19:00" } ],
  "avisos": [ { "tipo": "VENCIMIENTO", "mensaje": "Tu paquete vence en 45 días" } ]
}
```

#### `alumno.historial`
`{ "desde": "2026-01-01", "hasta": "2026-07-30" }` → lista de asistencias con
clase, profesor y puntos ganados.

#### `alumno.actualizarPerfil`
Campos editables por el propio alumno: `email`, `fechaNacimiento`, `rol`,
`aceptaWhatsapp`.

---

### Check-in

#### `checkin.crear`
```jsonc
// in
{ "codigo": "384712" }            // del QR o dictado por recepción
// out
{ "asistenciaId": "AS-001204",
  "clase": { "nombre": "Tango salón intermedio", "hora": "19:00" },
  "clasesRestantes": 4,
  "puntosGanados": 10,
  "bonus": { "tipo": "RACHA", "puntos": 25, "mensaje": "¡4 semanas seguidas!" },
  "mensaje": "¡Bienvenida, Marcela! Te quedan 4 clases." }
```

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

#### `checkin.codigoActual` *(rol recepción)*
Devuelve el código rotativo vigente y sus segundos restantes, para pintar el QR.

---

### Recepción

| Acción | Payload | Qué hace |
|---|---|---|
| `recepcion.buscarAlumno` | `{ "q": "marce" }` | busca por nombre o teléfono |
| `recepcion.crearAlumno` | datos del alumno | genera `alumnoId` y PIN, devuelve el `wa.me` armado |
| `recepcion.venderPaquete` | `{ alumnoId, tipoPaqueteId, valorPagado, medio, referencia }` | crea `Paquete` + `Pago` + puntos por compra |
| `recepcion.checkinManual` | `{ alumnoId, claseId }` | check-in con `metodo = MANUAL` |
| `recepcion.anularAsistencia` | `{ asistenciaId, motivo }` | devuelve la clase y revierte los puntos |
| `recepcion.congelarPaquete` | `{ paqueteId, dias, motivo }` | corre el vencimiento |
| `recepcion.salaEnVivo` | — | quién marcó en la clase en curso |
| `recepcion.aprobarCanje` | `{ canjeId }` | descuenta puntos y baja stock |
| `recepcion.abrirClase` / `cerrarClase` | `{ claseId }` | cambia estado a `EN_CURSO` / `FINALIZADA` |

---

### Puntos

- `puntos.catalogo` → premios disponibles para el nivel del alumno.
- `puntos.solicitarCanje` `{ premioId }` → crea el canje en estado `PENDIENTE`;
  lo aprueba recepción en el mostrador.
- `puntos.movimientos` → libro mayor del alumno.

---

### Admin

- `admin.kpis` `{ "mes": "2026-07" }` → ingresos, ingreso diferido, activos,
  altas, bajas, ocupación por clase, top profesores.
- `admin.alumnosEnRiesgo` → sin venir hace ≥ `DIAS_RIESGO_FUGA` con saldo > 0.
- `admin.exportarContable` `{ "mes": "2026-07" }` → filas listas para el contador.

---

## Notas para el cliente en Lovable

- **Un único módulo `src/lib/api.ts`** con la función `call(action, data)`. Nada
  de `fetch` suelto en los componentes.
- Latencia esperada 400–900 ms: cada acción necesita estado de carga visible.
  Para el check-in, usar actualización optimista con reversión si falla.
- Cachear `alumno.resumen` 60 s en memoria; invalidar tras un check-in.
- Reintentar una sola vez ante error de red, nunca ante error de negocio.
- El `apiKey` va en el bundle del frontend, así que **no es un secreto**: solo
  filtra tráfico casual. La autorización real la da el `token` y el rol.
