# 01 — Arquitectura

## Stack elegido

```
┌─────────────────────────────────────────────────────────┐
│  FRONTEND — Lovable (React + Vite + Tailwind + shadcn)  │
│  Desplegado en el dominio gratuito de Lovable o Netlify │
│  PWA instalable                                          │
└───────────────────────┬─────────────────────────────────┘
                        │  HTTPS / JSON  (fetch)
                        │  header: X-Api-Key
┌───────────────────────▼─────────────────────────────────┐
│  BACKEND — Google Apps Script Web App (doGet / doPost)  │
│  Valida, calcula saldos y puntos, escribe con LockService│
└───────────────────────┬─────────────────────────────────┘
                        │  SpreadsheetApp
┌───────────────────────▼─────────────────────────────────┐
│  DATOS — Un Google Spreadsheet, 10 hojas                │
│  Legible y editable a mano por recepción                │
└───────────────────────┬─────────────────────────────────┘
                        │
        ┌───────────────┼────────────────┐
        ▼               ▼                ▼
  Looker Studio    Gmail/Resend     Google Calendar
   (dashboard)      (alertas)      (agenda pública)
```

## La decisión importante: Sheets vs. Supabase

Lovable trae integración nativa con **Supabase** (Postgres + Auth + Storage), y
es técnicamente el camino más sólido. Aun así, **para este MVP recomiendo
Sheets + Apps Script**, y quiero ser explícito sobre por qué y sobre qué se paga
por esa elección.

**A favor de Sheets:**

- El recepcionista ya vive ahí. La curva de aprendizaje es cero y, cuando algo
  raro pase (un pago mixto, un alumno invitado, una clase de cortesía), va a
  poder arreglarlo a mano sin llamar a nadie. Esto es lo que hace que el sistema
  sobreviva al mes 3.
- Costo real 0, sin tarjeta, sin proyecto que expire.
- Looker Studio se conecta directo, sin ETL.
- La dirección puede auditar todo sin credenciales técnicas.

**Lo que se paga por elegir Sheets — límites reales:**

| Límite | Valor | Cuándo duele |
|---|---|---|
| Ejecución de script | 6 min (cuenta gratuita) | Nunca, si las operaciones son puntuales |
| Llamadas URL Fetch / día | 20 000 | No aplica salvo integraciones externas |
| Concurrencia de escritura | Serializada con `LockService` | Si 15 personas escanean el QR en el mismo segundo, algunas esperan 1–3 s |
| Celdas por spreadsheet | 10 000 000 | ~ 5 años de operación |
| Latencia típica de lectura | 300–900 ms | Se nota, pero es tolerable en este uso |
| Sin transacciones reales | — | Mitigado con `LockService` + escritura append-only |

**Regla de migración:** cuando la academia pase de **~300 alumnos activos** o
**~150 check-ins diarios**, o cuando la latencia de check-in supere los 2 s de
forma consistente, se migra a Supabase. El modelo de datos de
[`02-modelo-datos-sheets.md`](02-modelo-datos-sheets.md) ya está normalizado
pensando en ese día: cada hoja se convierte en una tabla casi 1:1, y se puede
dejar un job que replique de Postgres a Sheets para que recepción y Looker
Studio no cambien de hábito.

## Autenticación

El público de una academia de tango incluye gente de 20 y de 70 años. Las
contraseñas son el punto donde se pierde la adopción.

**Alumno:** teléfono + PIN de 4 dígitos.
- El PIN se genera al inscribirse y se envía por WhatsApp con un `wa.me` link
  que arma el recepcionista de un clic.
- El backend guarda solo el **hash** del PIN (`SHA-256(pin + salt)`), nunca el
  PIN en claro.
- El login devuelve un token firmado (HMAC) con vigencia de 30 días, guardado en
  `localStorage`. Con eso el alumno entra una vez y no vuelve a escribir nada.
- Bloqueo tras 5 intentos fallidos en 15 minutos, registrado en `Log`.

**Recepción y dirección:** el mismo mecanismo pero con PIN de 6 dígitos y rol
`RECEPCION` / `ADMIN` en la hoja `Usuarios`. Vigencia de token de 12 horas.

> Un PIN de 4 dígitos no es seguridad fuerte, y no pretende serlo: lo único que
> protege es el saldo de clases de una persona, y recepción puede revertir
> cualquier movimiento. Para el panel de dirección, que sí ve dinero, el PIN es
> de 6 dígitos y el token expira el mismo día.

## Anti-fraude en el check-in

Un QR estático pegado en la pared se fotografía y se comparte por WhatsApp; al
mes siguiente hay gente descontando clases desde su casa. La mitigación:

1. Recepción abre la pantalla **"QR de clase"** en una tablet o en el computador.
2. La pantalla muestra un QR que codifica `claseId + código rotativo de 6
   dígitos`, y el código **cambia cada 90 segundos** (derivado con HMAC del
   secreto de la academia + ventana de tiempo, estilo TOTP).
3. El backend acepta el código de la ventana actual y la anterior (tolerancia de
   reloj).
4. Además valida que exista una clase en `Clases` con estado `EN_CURSO` y que la
   hora del check-in esté dentro de la ventana `inicio − 20 min … fin + 10 min`.
5. Un alumno no puede marcar dos veces la misma clase (índice único
   `claseId + alumnoId`).

Si no hay tablet, el plan B es que recepción dicte un código de 6 dígitos en voz
alta al empezar la clase; el alumno lo escribe en el portal. Misma validación.

## Estructura del proyecto Lovable

```
src/
  lib/api.ts            # cliente HTTP único contra el Apps Script
  lib/auth.ts           # token, sesión, guardas de ruta
  lib/format.ts         # fechas, moneda COP
  pages/
    Login.tsx
    alumno/
      Inicio.tsx        # saldo + próximo vencimiento + puntos
      CheckIn.tsx       # escáner QR / ingreso de código
      Historial.tsx
      Puntos.tsx        # saldo, movimientos, catálogo de premios
      Agenda.tsx
    recepcion/
      Tablero.tsx       # sala en vivo, check-in manual
      Venta.tsx         # vender paquete
      Alumno.tsx        # ficha, correcciones
      QRClase.tsx       # pantalla del QR rotativo
    admin/
      Dashboard.tsx     # embebe Looker Studio + KPIs propios
  components/ui/        # shadcn
```

## Zona horaria

Todo el sistema opera en `America/Bogota`. El Apps Script se configura con esa
zona en `appsscript.json`; el frontend nunca envía fechas locales del dispositivo
para operaciones de negocio — el timestamp lo pone siempre el backend.

## Arquitectura del MVP de lanzamiento (diciembre 2026)

> Esta sección manda sobre las anteriores donde haya diferencia. La sección "Estructura del proyecto Lovable" es histórica: el frontend real es React escrito a mano (ver `docs/10`, D-02).

```
Navegador / PWA  (React 19 + TS + Vite + Tailwind v4, Netlify)
   │  POST /.netlify/functions/api   {action, token, data}
   ▼
Proxy Netlify Function  — agrega la clave compartida del lado servidor
   │  POST {action, apiKey, token, data}
   ▼
Apps Script Web App  — doPost → tabla ROUTES (48 rutas dominio.verbo)
   │  Rules.gs (reglas puras) · Mappers.gs (única frontera de DTO) · withLock_ en escrituras
   ▼
Google Sheets piloto — hojas de registro + 9 hojas del MVP
```

**Capas y responsabilidades**

| Capa | Archivo(s) | Regla |
|---|---|---|
| Router | `Code.gs` | Una ruta = un handler; `isPublic` solo para el pre-registro; el resto exige token y rol. |
| Dominio | `Enrollment.gs`, `Account.gs`, `Sessions.gs`, `Registration.gs` | Orquestan lectura/escritura; toda escritura dentro de `withLock_`. |
| Reglas | `Rules.gs` | Funciones puras sin Apps Script: vigencia, elegibilidad de reposición, descuento, mora, recibos. Probadas en Node. |
| DTO | `Mappers.gs` | Única frontera entre filas de hoja y JSON de la API. |
| Infraestructura | `Lib.gs`, `MvpCommon.gs` | Único lugar que toca `SpreadsheetApp`; caché de tablas por ejecución. |
| Arranque | `Setup.gs` | Crea hojas con encabezados (idempotente) y usuarios de personal sin dejar el PIN en el repo. |

**Decisiones de modelo**
- Los inscritos de una sesión se derivan de `Memberships`; `RosterEntries` solo guarda sueltas y reposiciones.
- Las clases usadas se calculan desde `Attendance` (no hay contador): corregir una marca corrige el saldo.
- `Attendance`, `RosterEntries` y `Payments` son de solo agregar; `AccountItems` solo cambia de estado.
- Recibos consecutivos calculados bajo el lock y mostrados como `RC-000001`.

**Roles:** `STAFF` (Gestión y dirección), `TEACHER`, `STUDENT`. Login por teléfono + PIN contra la hoja `Users`; token firmado con un secreto en Script Properties.

**Frontend:** el adaptador `src/lib/api` alterna `mock` (demo en memoria, por defecto) y `pilot` (proxy real) con `VITE_APP_MODE`. Los DTO del MVP viven en `mvp-types.ts` y reflejan `docs/09` §6. Las rutas protegidas redirigen a `/ingresar` solo en modo piloto.

**Pruebas:** 406 verificaciones sin dependencias (contrato, rutas congeladas, reglas puras y flujos de punta a punta sobre una hoja en memoria). En frontend: typecheck, lint y build en ambos modos. Falta una prueba de humo con Playwright contra el piloto desplegado.

**Límites conocidos:** el techo de Sheets (`docs/10`, D-01), la concurrencia serializada por `LockService` y la latencia de Apps Script. Son los primeros puntos a medir el día del lanzamiento.
