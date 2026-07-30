# 04 — Prompts para Lovable

Orden de ejecución. **No pegar todo junto**: Lovable trabaja mejor con
incrementos verificables. Después de cada prompt, probar en el preview antes de
seguir.

Antes de empezar, en Lovable: crear proyecto en blanco (React + Vite +
Tailwind + shadcn, que es el default) y **desactivar la integración con
Supabase** — este proyecto no la usa.

---

## Prompt 0 — Fundación visual y estructura

> Vamos a construir el portal web de **Alma de Tango**, una academia de tango en
> Bogotá. Es una PWA móvil-primero: la mayoría de usuarios entra desde el
> celular, de pie en la puerta de la academia, a veces con poca luz.
>
> **Identidad visual:** elegante y cálida, no corporativa. Fondo oscuro
> (`#12100E`), acentos en vino/burdeos (`#8C2F39`) y dorado envejecido
> (`#C9A227`), texto en crema (`#F2EBE3`). Tipografías: `Playfair Display` para
> títulos, `Inter` para el resto. Bordes suaves, sombras profundas, mucho aire.
> Que se sienta un salón de baile de noche, no un software de gestión.
>
> **Accesibilidad, no negociable:** contraste mínimo AA, tamaño base de fuente
> 17px, áreas táctiles de mínimo 48×48px. Hay alumnos de más de 65 años.
>
> Crea el layout base con navegación inferior de 4 pestañas para el alumno
> (Inicio, Asistir, Puntos, Agenda), rutas vacías por ahora, un `ThemeProvider`
> y los tokens de color en `tailwind.config`. Configura la PWA con manifest e
> ícono para que se pueda "agregar a pantalla de inicio".

---

## Prompt 1 — Cliente de API y sesión

> Crea `src/lib/api.ts`: un cliente único contra un backend de Google Apps
> Script. Un solo endpoint, todo por POST, se enruta con un campo `action`.
>
> ```ts
> const API_URL = import.meta.env.VITE_API_URL;
> const API_KEY = import.meta.env.VITE_API_KEY;
>
> export async function call<T>(action: string, data: unknown = {}): Promise<T>
> ```
>
> Requisitos:
> - Cuerpo: `{ action, apiKey, token, data }`, serializado a JSON.
> - Header `Content-Type: text/plain;charset=utf-8` — **es obligatorio así**,
>   evita el preflight CORS que Apps Script no maneja.
> - El `token` sale de `localStorage` bajo la clave `adt_token`.
> - La respuesta siempre llega con HTTP 200; el éxito está en el campo `ok`. Si
>   `ok === false`, lanzar un `ApiError` con `codigo` y `mensaje`.
> - Si el código es `NO_AUTENTICADO`, limpiar el token y redirigir a `/login`.
> - Un solo reintento ante fallo de red (no ante error de negocio), con 1s de
>   espera.
>
> Crea también `src/lib/auth.tsx`: un `AuthProvider` con contexto que guarda el
> perfil, expone `login(telefono, pin)`, `logout()`, y un componente
> `<RutaProtegida rol="ALUMNO|RECEPCION|ADMIN">` que redirige si no cumple.
> Al montar la app, llamar `auth.verificar` para rehidratar la sesión.

---

## Prompt 2 — Login

> Pantalla `/login`, centrada, mínima. El logo de Alma de Tango arriba.
>
> Dos campos: teléfono (con `+57` fijo a la izquierda, teclado numérico,
> formateo visual `300 123 4567`) y PIN de 4 dígitos con 4 casillas separadas
> que avanzan solas al escribir y aceptan pegado.
>
> Botón grande "Entrar". Estado de carga en el botón. Los errores se muestran
> como texto bajo el formulario, en lenguaje humano: `CREDENCIAL_INVALIDA` →
> "El teléfono o el PIN no coinciden"; `CUENTA_BLOQUEADA` → "Demasiados
> intentos. Espera 15 minutos o pídele ayuda a recepción".
>
> Enlace discreto abajo: "¿No tienes PIN? Pídelo en recepción."
>
> Tras login exitoso, redirigir según rol: `ALUMNO` → `/`, `RECEPCION` →
> `/recepcion`, `ADMIN` → `/admin`.

---

## Prompt 3 — Inicio del alumno *(la pantalla más importante)*

> Ruta `/`. Una sola llamada: `alumno.resumen`.
>
> Jerarquía visual, de arriba abajo:
>
> 1. **Saludo** — "Hola, Marcela" en Playfair, grande.
> 2. **La tarjeta del saldo**, protagonista absoluta: un número enorme (72px,
>    dorado) con las clases disponibles y debajo "clases disponibles". Si es 0,
>    en vino con el texto "Pasa por recepción para recargar". Si es 1, el texto
>    dice "clase disponible", en singular.
> 3. **Vencimiento**: "Vence el 14 de septiembre · faltan 45 días". Si faltan
>    ≤ 7 días, badge ámbar; si ya venció, badge rojo.
> 4. **Botón "Registrar asistencia"** de ancho completo, alto 56px, que lleva a
>    `/asistir`.
> 5. **Fila de puntos**: saldo, nivel actual (Bronce/Plata/Oro/Diamante) con su
>    color, y una barra de progreso hacia el siguiente nivel.
> 6. **Racha**: si hay semanas consecutivas, mostrarlas con un ícono de llama y
>    el texto "3 semanas seguidas". Si no hay racha, omitir la sección entera —
>    no mostrar "0 semanas", eso desmotiva.
> 7. **Próximas clases**: 3 tarjetas horizontales deslizables.
>
> Skeletons durante la carga, nunca un spinner en blanco. Pull-to-refresh.
>
> Si el alumno tiene 0 clases y 0 paquetes activos, la pantalla cambia de tono:
> tarjeta de saldo reemplazada por un llamado cálido a volver, con el horario de
> recepción y un botón de WhatsApp.

---

## Prompt 4 — Registrar asistencia

> Ruta `/asistir`. Es la pantalla que se usa de pie, con abrigo puesto. Dos
> toques como máximo.
>
> Al entrar, pedir permiso de cámara y abrir el escáner de QR a pantalla
> completa (usa `html5-qrcode` o `@zxing/browser`). Recuadro guía centrado,
> texto breve arriba: "Apunta al código de recepción".
>
> Debajo del escáner, siempre visible, la alternativa: "O escribe el código" con
> 6 casillas numéricas. Muchos celulares viejos no tienen cámara usable y esto
> no puede ser un callejón sin salida.
>
> Al detectar o escribir el código, llamar `checkin.crear`.
>
> **Éxito:** transición a pantalla completa de confirmación, fondo dorado suave,
> un check animado, "¡Listo, Marcela!", el nombre de la clase, y "Te quedan 4
> clases". Si hubo bonus de racha, mostrarlo como una segunda línea celebratoria
> con confeti discreto. Vibración corta del dispositivo. Volver solo a `/`
> después de 4 segundos o al tocar.
>
> **Errores, cada uno con su mensaje y su salida:**
> - `YA_REGISTRADO` → "Ya registraste esta clase" en tono neutro, no alarmante.
> - `CODIGO_QR_INVALIDO` → "Ese código ya expiró, pide el nuevo a recepción".
> - `FUERA_DE_VENTANA` → "No hay ninguna clase abierta en este momento".
> - Sin paquete: el backend responde `ok: true` con aviso. Mostrar la
>   confirmación igual pero en ámbar: "Registrado. No tienes clases disponibles,
>   acércate a recepción."

---

## Prompt 5 — Puntos y premios

> Ruta `/puntos`, dos pestañas.
>
> **Mi saldo:** tarjeta con el número de puntos, el nivel actual y la barra de
> progreso. Debajo, el historial de movimientos (`puntos.movimientos`): fecha,
> descripción, y el monto en verde si suma o vino si resta.
>
> **Premios:** grilla de tarjetas de `puntos.catalogo`. Cada una con nombre,
> descripción, costo en puntos y botón "Canjear". Si no alcanzan los puntos, el
> botón queda deshabilitado y muestra cuántos faltan. Si el premio exige un
> nivel superior, mostrar un candado con el nivel requerido.
>
> Al canjear: diálogo de confirmación → `puntos.solicitarCanje` → mensaje
> "Solicitud enviada. Muéstrale esta pantalla a recepción para reclamarlo",
> con un código de canje grande y legible.

---

## Prompt 6 — Agenda

> Ruta `/agenda`. Los próximos 7 días agrupados por día, cada clase en una
> tarjeta con hora, nombre, profesor y nivel. Resaltar las del nivel del alumno.
> El día de hoy va primero y marcado. Solo lectura en el MVP — no hay reservas.

---

## Prompt 7 — Panel de recepción

> Rutas bajo `/recepcion`, protegidas por rol. Diseño **de escritorio**, denso e
> informativo — acá el uso es en computador y prima la velocidad, no la
> elegancia.
>
> **Tablero** (`/recepcion`): tres columnas.
> - Izquierda: clase en curso, con botón grande "Abrir clase" / "Cerrar clase" y
>   el **QR rotativo** en tamaño grande, con una barra que muestra los segundos
>   hasta el próximo cambio y el código en dígitos debajo (para dictarlo).
>   Refrescar con `checkin.codigoActual` cada 30 s.
> - Centro: lista en vivo de quién ha marcado, con hora, nombre y saldo
>   restante. Fila en rojo si marcó sin paquete. Auto-refresco cada 20 s.
> - Derecha: buscador de alumnos, siempre enfocado al cargar. Al escribir 2+
>   caracteres, buscar con debounce de 300 ms.
>
> **Ficha de alumno** (`/recepcion/alumno/:id`): datos, paquetes con su saldo y
> vencimiento, últimas 20 asistencias con botón "Anular" (pide motivo), puntos,
> y botones "Vender paquete" y "Check-in manual".
>
> **Venta** (`/recepcion/venta`): elegir alumno → elegir tipo de paquete de un
> selector que muestra precio y vigencia → monto (prellenado con el precio,
> editable para descuentos) → medio de pago → referencia. Al confirmar, mostrar
> resumen con las clases y el vencimiento resultantes, y un botón que abre
> WhatsApp con el mensaje ya escrito para el alumno.
>
> **Alta de alumno**: formulario corto (nombre, apellido, teléfono, rol, nivel,
> consentimiento de datos). Al guardar, mostrar el PIN generado en grande y un
> botón de WhatsApp con el mensaje de bienvenida y el PIN.

---

## Prompt 8 — Panel de dirección

> Ruta `/admin`, solo rol ADMIN. Escritorio.
>
> Arriba, seis tarjetas de KPI del mes en curso (`admin.kpis`): ingresos, clases
> dictadas, alumnos activos, altas, bajas, e **ingreso diferido** (clases
> vendidas y no dictadas — es plata cobrada que todavía se debe en servicio).
> Cada tarjeta con la variación contra el mes anterior en verde o rojo.
>
> Debajo, dos secciones:
> - **Alumnos en riesgo** (`admin.alumnosEnRiesgo`): tabla con nombre, días sin
>   venir, clases que le sobran, y un botón de WhatsApp por fila con un mensaje
>   cálido ya redactado.
> - **Dashboard embebido**: un `<iframe>` a un reporte de Looker Studio, con la
>   URL en una variable de entorno.
>
> Botón "Exportar mes" que llama `admin.exportarContable` y descarga un CSV.

---

## Prompt 9 — Pulido final

> Repasa toda la app y arregla:
> - Estados vacíos con ilustración y texto útil en cada lista.
> - Manejo de offline: banner "Sin conexión" y cola de reintento para el
>   check-in.
> - Todos los textos en español de Colombia, tuteo, cálido pero no informal.
> - Fechas en formato `3 de agosto`, montos como `$ 280.000`.
> - Que ninguna llamada al API quede sin estado de carga ni de error.
> - Revisa contraste y tamaños táctiles en móvil.

---

## Variables de entorno

En Lovable, *Project Settings → Environment Variables*:

```
VITE_API_URL=https://script.google.com/macros/s/AKfyc.../exec
VITE_API_KEY=<el valor de Config.API_KEY>
VITE_LOOKER_URL=https://lookerstudio.google.com/embed/reporting/...
VITE_WHATSAPP_RECEPCION=573001234567
```

## Cuando Lovable se atasque

- Si insiste en agregar Supabase: decirle explícitamente *"no uses Supabase, el
  backend es un Apps Script externo, solo consume `src/lib/api.ts`"*.
- Si el `fetch` falla con CORS: casi siempre es que cambió el `Content-Type` a
  `application/json`. Debe ser `text/plain;charset=utf-8`.
- Pedir cambios de una pantalla a la vez. Los prompts que tocan 5 archivos
  producen regresiones.
