# Backend — Google Apps Script

API JSON sobre el spreadsheet de Alma de Tango.

## Archivos

| Archivo | Contenido |
|---|---|
| `appsscript.json` | manifiesto (zona horaria, permisos) |
| `Code.gs` | `doPost`, router de acciones, respuesta uniforme |
| `Lib.gs` | acceso a hojas por nombre de columna, IDs, config, log |
| `Auth.gs` | login por teléfono + PIN, tokens HMAC, roles |
| `Students.gs` | resumen, historial, perfil |
| `CheckIn.gs` | código rotativo tipo TOTP y registro de asistencia |
| `Loyalty.gs` | acumulación, niveles, catálogo y canjes |
| `FrontDesk.gs` | alta de alumnos, venta, correcciones, sala en vivo |
| `Admin.gs` | KPIs, riesgo de fuga, exportación contable |
| `Triggers.gs` | generación de clases, cierre mensual, alertas, respaldo |
| `Mappers.gs` | funciones puras: fila de hoja (español) → DTO del API (inglés) |

## Convención de idioma

**Código y contrato en inglés. Datos y usuario en español.**

| Capa | Idioma | Ejemplo |
|---|---|---|
| Funciones, variables, constantes, comentarios | inglés | `recordAttendance_` |
| Nombres de archivo | inglés | `FrontDesk.gs` |
| Campos de petición y respuesta del API | inglés | `availableClasses` |
| Códigos de error | inglés | `INSUFFICIENT_BALANCE` |
| Claves del sobre de error | inglés | `code`, `message` |
| Enums inventados por el API | inglés | `NO_CLASSES`, `HIGH` |
| Nombres de hoja y de columna | español | `Alumnos`, `clasesUsadas` |
| Valores de enum en las hojas | español | `ACTIVO`, `SIN_PAQUETE` |
| Claves de `Config` | español | `PUNTOS_POR_ASISTENCIA` |
| **Nombres de acción del API** | **español** | `checkin.crear` |
| Mensajes al usuario | español | `'Te quedan 4 clases'` |

Los nombres de acción quedaron en español a propósito: son identificadores de
enrutamiento y se traducen junto con la estrategia de versionado del API.

### La frontera

`Mappers.gs` es el único lugar donde convive el vocabulario de las hojas con el
del API. Un objeto literal mezcla ambos idiomas solo cuando escribe a una hoja:
la clave es el nombre de la columna (español), el valor viene de una variable
en inglés.

> **Una fila de hoja que llegue al cliente sin pasar por un mapper es una fuga
> de contrato.** Los DTO además descartan `_row`, el cursor interno.

## Pruebas de contrato

```bash
node backend/tests/contract.test.js
```

Corre sobre Node pelado, sin dependencias ni framework: carga `Lib.gs` y
`Mappers.gs` en un sandbox con un stub mínimo de `Utilities` y verifica los
nombres de campo de cada DTO. Si alguien renombra una clave, esto falla antes
que el frontend.

## Instalación

1. Crear el spreadsheet con las hojas de [`../../docs/02-modelo-datos-sheets.md`](../../docs/02-modelo-datos-sheets.md).
2. En el spreadsheet: **Extensiones → Apps Script**.
3. Crear un archivo por cada `.gs` de esta carpeta y pegar el contenido.
4. En **Configuración del proyecto**, marcar *"Mostrar el archivo de manifiesto
   `appsscript.json`"* y pegar el manifiesto.
5. Llenar la hoja `Config` (ver abajo).
6. Ejecutar `instalarTriggers()` una vez desde el editor y autorizar los permisos.
7. **Implementar → Nueva implementación → Aplicación web**:
   - Ejecutar como: **yo**
   - Quién tiene acceso: **cualquier persona**
8. Copiar la URL `/exec` a `VITE_API_URL` en Lovable.

> Cada vez que se cambie el código hay que crear una **nueva versión** de la
> implementación; editar el script no actualiza la URL desplegada por sí solo.

## Hoja `Config` — valores requeridos

| clave | valor de ejemplo | descripción |
|---|---|---|
| `API_KEY` | `adt_9f3k2...` | filtro de tráfico casual |
| `SECRETO_TOKEN` | cadena aleatoria de 40+ chars | firma los tokens de sesión |
| `SECRETO_QR` | cadena aleatoria de 40+ chars | deriva el código rotativo |
| `PUNTOS_POR_ASISTENCIA` | `10` | |
| `PUNTOS_RACHA_4` | `25` | |
| `PUNTOS_RACHA_12` | `80` | |
| `PUNTOS_REFERIDO` | `150` | |
| `PUNTOS_CUMPLEANOS` | `50` | |
| `DIAS_RIESGO_FUGA` | `21` | |
| `VENTANA_CHECKIN_ANTES_MIN` | `20` | |
| `VENTANA_CHECKIN_DESPUES_MIN` | `10` | |
| `VIGENCIA_TOKEN_DIAS_ALUMNO` | `30` | |
| `VIGENCIA_TOKEN_HORAS_STAFF` | `12` | |
| `MESES_EXPIRACION_PUNTOS` | `12` | |
| `EMAIL_ALERTAS` | `direccion@...` | destino del resumen diario; vacío lo desactiva |

Generar los secretos con:

```js
function generarSecreto() {
  Logger.log(Utilities.getUuid() + Utilities.getUuid());
}
```

## Prueba rápida

```bash
curl -sS -L -X POST "$URL" \
  -H 'Content-Type: text/plain;charset=utf-8' \
  -d '{"action":"auth.login","apiKey":"...","data":{"telefono":"573001234567","pin":"4821"}}'
```

El `-L` es necesario: Apps Script responde con un redirect a `googleusercontent.com`.

## Nota de seguridad

`API_KEY` viaja en el bundle del frontend, así que **no es un secreto**.
`SECRETO_TOKEN` y `SECRETO_QR` sí lo son y nunca salen del backend. Los PIN se
guardan solo como `SHA-256(pin + salt)`. Proteger las columnas `pinHash` y
`pinSalt` contra edición y lectura por terceros en los permisos de la hoja.
