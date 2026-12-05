# 11 — Runbook de conexión: Google ↔ Apps Script ↔ Netlify (1 hora)

Objetivo de la sesión: dejar el backend del MVP corriendo en Google sobre la planilla piloto, conectado al frontend de Netlify, y hacer **una** prueba de punta a punta con datos sintéticos.

> Nunca pegues claves, PINs ni el secreto del token en un chat, un commit o un issue. Este repositorio es público.

---

## 1. Arquitectura de conexión

```
 Celular / computador
   │  https://<preview>.netlify.app      (React, VITE_APP_MODE=pilot)
   ▼
 Netlify Function  /.netlify/functions/api
   │  agrega BACKEND_API_KEY (variable de entorno de Netlify, nunca llega al navegador)
   │  POST text/plain {action, apiKey, token, data}
   ▼
 Apps Script Web App  …/exec        (ejecuta como el dueño; acceso: cualquier usuario)
   │  verifica apiKey contra la Script Property BACKEND_API_KEY
   │  verifica el token de sesión firmado con PLATFORM_TOKEN_SECRET y el rol
   ▼
 Google Sheets piloto               (SPREADSHEET_ID en Script Properties)
   hojas de registro + Users, Plans, Groups, Memberships, Sessions,
   RosterEntries, Attendance, Payments, AccountItems
```

**Qué vive dónde (y debe coincidir)**

| Valor | Dónde vive | Regla |
|---|---|---|
| `SPREADSHEET_ID` | Script Properties | Ya existe. No se cambia. |
| `BACKEND_API_KEY` | Script Properties **y** Netlify | Mismo valor exacto en los dos lados. |
| `PLATFORM_TOKEN_SECRET` | Script Properties | Nuevo. Valor aleatorio largo. Solo en Google. |
| `APPS_SCRIPT_URL` | Netlify | URL completa terminada en `/exec`. |
| `VITE_APP_MODE` | Netlify | `pilot` solo en el contexto que vas a probar. |
| Proyecto de Google Cloud | Configuración de Apps Script | Proyecto estándar (no el "predeterminado"). |

---

## 2. Los pasos (con tiempos)

### Bloque A — Google Cloud (10 min)
1. En la consola de Google Cloud, abre el proyecto piloto que ya creaste.
2. **APIs y servicios → Biblioteca:** habilita **Google Apps Script API** y **Google Sheets API**. No requiere facturación.
3. **Pantalla de consentimiento de OAuth** (Google Auth Platform):
   - Tipo de usuario: **Externo**.
   - Nombre de la app, correo de soporte y de desarrollador: los tuyos.
   - Estado de publicación: **En producción** (sin verificación). En modo "Prueba", la autorización del dueño puede vencer a los 7 días y el Web App dejaría de responder.
4. Copia el **número** del proyecto (no el ID).

### Bloque B — Apps Script (15 min)
5. Editor de Apps Script → **Configuración del proyecto → Proyecto de Google Cloud → Cambiar proyecto** → pega el número del proyecto.
6. En la misma página, **Propiedades de la secuencia de comandos**:
   - Verifica que existen `SPREADSHEET_ID` y `BACKEND_API_KEY`.
   - Agrega `PLATFORM_TOKEN_SECRET`. Para generar el valor en tu terminal: `openssl rand -hex 32`.
7. En tu computador, en el repo backend:
   ```bash
   git checkout claude/alma-tango-crm-mvp-nf1u12
   git pull
   npm test                         # debe decir 406 checks passed en total
   npx @google/clasp push           # sube todos los .gs
   ```
8. En el editor, recarga la página. Elige la función **`setupMvpSheets`** y pulsa **Ejecutar**.
   - Pedirá autorización: *Revisar permisos → tu cuenta → Configuración avanzada → Ir a (no seguro) → Permitir*. Es tu propia app.
   - Resultado esperado: aparecen las 9 hojas nuevas con encabezados. Se puede volver a ejecutar sin daño.

### Bloque C — Datos mínimos de prueba (10 min) — solo datos sintéticos
9. **Usuarios de personal.** Por cada usuario:
   - Agrega la propiedad `SETUP_NEW_USER` con, por ejemplo:
     `{"phone":"3000000001","displayName":"Gestión Prueba","role":"STAFF"}`
   - Ejecuta **`createStaffUserFromProperty`**. El PIN de 6 dígitos aparece **una sola vez** en el registro de ejecución. Anótalo en un lugar seguro. La propiedad se borra sola.
   - Repite con un profesor de prueba: `{"phone":"3000000002","displayName":"Profe Prueba","role":"TEACHER"}`.
10. **Hoja `Plans`** (una fila por plan; el `planId` puede ser un texto legible):

    | planId | name | planType | classesIncluded | priceCop | validityDays | active | createdAt |
    |---|---|---|---|---|---|---|---|
    | PLN_MENSUAL | Mensual libre | MONTHLY_UNLIMITED | | 320000 | 30 | TRUE | hoy |
    | PLN_PAQ8 | Paquete 8 clases | PACKAGE | 8 | 280000 | 30 | TRUE | hoy |

11. **Hoja `Groups`** (copia el `userId` del profesor desde la hoja `Users`):

    | groupId | name | level | weekday | startTime | endTime | room | teacherUserId | capacity | active | createdAt | updatedAt |
    |---|---|---|---|---|---|---|---|---|---|---|---|
    | GRP_SALON_MAR | Tango salón | Intermedio | TUE | 19:00 | 20:30 | Salón 1 | USR_… | 20 | TRUE | hoy | hoy |

### Bloque D — Publicar y probar el backend solo (10 min)
12. **Implementar → Nueva implementación → Aplicación web.** Ejecutar como: **Yo**. Quién tiene acceso: **Cualquier usuario**. Copia la URL `/exec`.
13. Prueba directa desde tu terminal (reemplaza los valores entre `<>`; no los pegues en ningún chat):
    ```bash
    curl -sL -H "Content-Type: text/plain" \
      -d '{"action":"auth.login","apiKey":"<BACKEND_API_KEY>","data":{"phone":"3000000001","pin":"<PIN>"}}' \
      "<URL_EXEC>"
    ```
    Esperado: JSON con `"ok":true` y un `token`. Si recibes HTML de Google, el problema sigue en el Bloque A/B: detente y avísame.
14. Con ese token, prueba un listado:
    ```bash
    curl -sL -H "Content-Type: text/plain" \
      -d '{"action":"plans.list","apiKey":"<BACKEND_API_KEY>","token":"<TOKEN>","data":{}}' \
      "<URL_EXEC>"
    ```
    Esperado: tus dos planes.

### Bloque E — Netlify y prueba de punta a punta (15 min)
15. Netlify → sitio → **Configuración del sitio → Variables de entorno**:
    - `APPS_SCRIPT_URL` = la URL `/exec` nueva.
    - `BACKEND_API_KEY` = el mismo valor de Script Properties.
    - `VITE_APP_MODE` = `pilot`, **con alcance solo en "Deploy Previews"**, para que la demo pública siga intacta.
16. **Deploys → Trigger deploy → Clear cache and deploy site** (o vuelve a desplegar la vista previa del PR).
17. En la vista previa, desde el celular:
    1. `/ingresar` con el teléfono y PIN de Gestión de prueba.
    2. **Gestión → Academia → Inscribir estudiante:** inscribe a una persona ficticia, plan mensual, grupo de prueba, marca el consentimiento y cobra en efectivo.
    3. **Lista de clase:** genera las sesiones de la semana si te lo pide, abre la sesión, agrega una clase suelta.
    4. Sal y entra con el profesor de prueba en `/teacher`: marca asistencia.
    5. Revisa **Mensualidades** y **Caja**.
18. Abre la planilla y confirma filas nuevas en `Users`, `Memberships`, `Payments`, `AccountItems`, `Sessions`, `RosterEntries`, `Attendance` y `Log`.

---

## 3. Definición de "listo" al terminar la hora

- [ ] Proyecto estándar de Google Cloud vinculado; APIs habilitadas; consentimiento en producción.
- [ ] `PLATFORM_TOKEN_SECRET` creada; las tres Script Properties presentes.
- [ ] `clasp push` hecho y `setupMvpSheets` ejecutada: 9 hojas nuevas visibles.
- [ ] 1 usuario STAFF y 1 TEACHER de prueba creados; PINs guardados fuera del repo.
- [ ] 2 planes y 1 grupo de prueba cargados.
- [ ] Nueva implementación publicada; `curl` de `auth.login` devuelve JSON con token.
- [ ] Netlify con la URL nueva, la misma clave y modo piloto solo en vistas previas.
- [ ] Una inscripción, un pago, una clase suelta y una asistencia registradas desde la app y visibles en la planilla.

Si llegas solo hasta el `curl` del paso 13 con JSON correcto, el bloqueo principal quedó resuelto: lo demás es configuración.

## 4. Qué me envías al terminar (sin secretos)

- Hasta qué paso llegaste y qué falló, con el mensaje de error exacto (sin claves ni PINs).
- Si el `curl` devolvió JSON o HTML.
- Con eso verifico las filas de la planilla, ajusto lo que falle y dejamos la prueba automatizada.

## 5. Problemas frecuentes

| Síntoma | Causa probable | Qué hacer |
|---|---|---|
| `curl` devuelve HTML "No se pudo abrir el archivo" | Proyecto de Google Cloud predeterminado o implementación vieja | Revisa el paso 5 y crea una implementación **nueva** después de vincular el proyecto. |
| `UNAUTHORIZED` en `auth.login` | La `apiKey` no coincide | Copia otra vez `BACKEND_API_KEY` en Netlify y redespliega. |
| `INTERNAL_ERROR … PLATFORM_TOKEN_SECRET` | Falta la propiedad | Paso 6. |
| La app muestra "Respuesta inválida del backend" | `APPS_SCRIPT_URL` vieja o incompleta | Debe ser la URL completa terminada en `/exec`, y hay que redesplegar Netlify. |
| No aparecen grupos en la lista | `active` no es `TRUE` o `teacherUserId` no existe | Corrige la fila en `Groups`. |
| Cambié el código y no se refleja | `clasp push` no actualiza la implementación publicada | Crea una versión nueva de la implementación. |
