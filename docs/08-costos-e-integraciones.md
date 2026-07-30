# 08 — Costos e integraciones

## Costo mensual del MVP

| Componente | Plan | Costo | Nota |
|---|---|---|---|
| Google Sheets + Drive | cuenta gratuita | **$0** | 15 GB compartidos, suficiente |
| Google Apps Script | gratuito | **$0** | cuotas en la tabla de abajo |
| Looker Studio | gratuito | **$0** | reportes y embebido ilimitados |
| Lovable | gratuito | **$0** | limitado en mensajes/día; ver nota |
| Hosting del frontend | Netlify / Vercel free | **$0** | o el subdominio de Lovable |
| WhatsApp vía `wa.me` | — | **$0** | abre el chat pre-escrito; el envío es manual |
| Gmail desde Apps Script | 100 correos/día | **$0** | suficiente para alertas |
| Google Calendar | gratuito | **$0** | agenda pública de clases |
| Escáner QR (`html5-qrcode`) | MIT | **$0** | corre en el navegador |
| **Total** | | **$0 / mes** | |

**Sobre Lovable:** el plan gratuito limita los mensajes de edición por día. Para
construir las 9 pantallas del MVP probablemente haga falta un mes del plan pago
(~USD 25) o repartir el trabajo en varias semanas. Una vez construido, el código
se exporta a GitHub y se puede seguir manteniendo sin Lovable — conviene
conectar el repo desde el primer día para no quedar amarrado.

**Costos que van a aparecer después:**

- Dominio propio (`almadetango.com`): ~USD 12/año.
- Pasarela de pagos (fase 3): sin costo fijo, ~2.9 % + IVA por transacción.
- WhatsApp Business API oficial (si el envío manual deja de escalar):
  ~USD 0.02–0.05 por conversación iniciada.

## Cuotas de Apps Script (cuenta gratuita)

| Recurso | Límite diario | Consumo estimado (150 alumnos) |
|---|---|---|
| Tiempo de ejecución de triggers | 90 min | ~5 min |
| Ejecuciones de Web App | sin límite duro | ~800/día |
| `UrlFetch` | 20 000 | ~0 |
| Correos vía `MailApp` | 100 | ~10 |
| Lecturas/escrituras de Sheets | sin límite documentado | dentro del rango |

Con 150 alumnos y ~60 check-ins diarios no se acerca a ningún techo. El límite
que primero se va a sentir no es de cuota sino de **latencia**.

## Integraciones — cuáles sí y cuáles no

### Sí, desde el MVP

**Google Calendar.** Un trigger crea los eventos de clase en un calendario
público de la academia. Los alumnos lo suscriben desde la agenda. Cero costo,
cero mantenimiento.

**Gmail / MailApp.** Alertas internas a dirección y recepción: resumen diario,
alumnos en riesgo, errores del sistema.

**Looker Studio.** Ya descrito en [`06`](06-comercial-y-contable.md).

**WhatsApp por `wa.me`.** El sistema genera el enlace con el mensaje ya escrito
y URL-encodeado; recepción lo toca y envía. No es automático, y esa es
justamente la ventaja en una comunidad pequeña: el mensaje sale de una persona.

```
https://wa.me/573001234567?text=Hola%20Marcela%2C%20te%20quedan%202%20clases...
```

**Copia de seguridad diaria.** Un trigger que duplica el spreadsheet a una
carpeta `Backups` de Drive y borra las copias de más de 30 días.

### Evaluar en fase 2

**n8n autohospedado** (licencia fair-code, gratis si se corre en un servidor
propio) o **Make** (1 000 operaciones/mes gratis) para orquestar flujos sin
código. Solo si los triggers de Apps Script se quedan cortos — al principio son
una capa extra de complejidad sin retorno.

**Google Forms** para inscripción de talleres y eventos: escribe directo a una
hoja, cero desarrollo.

**Telegram Bot** como canal de alertas al equipo. Gratis y sin cuotas, a
diferencia del correo.

### Deliberadamente descartadas

**WhatsApp Business API oficial** en el MVP: exige verificación de negocio,
proveedor (Twilio, 360dialog) y plantillas aprobadas. Semanas de trámite para
resolver algo que `wa.me` resuelve hoy.

**Airtable / Notion como base de datos**: los planes gratuitos limitan registros
y el equipo no los conoce. Sheets gana por adopción.

**Zapier**: 100 tareas/mes en el plan gratuito. Se agota en una semana.

**Firebase**: técnicamente sólido, pero suma un segundo modelo de datos sin
reemplazar a Sheets. Si se va a migrar, se migra a Supabase, que Lovable soporta
de forma nativa.

## Sobre datos personales

La academia va a manejar nombres, teléfonos, fechas de nacimiento e historial de
asistencia. En Colombia aplica la Ley 1581 de 2012 (habeas data). Lo mínimo
razonable:

- **Consentimiento explícito al inscribirse**, con la casilla registrada en
  `Alumnos.consentimientoDatos` y la fecha en `notas`.
- **Política de tratamiento de datos** publicada, aunque sea una página: qué se
  recoge, para qué, cuánto tiempo se conserva y a quién contactar.
- **Acceso restringido al spreadsheet**: solo dirección y recepción, con cuentas
  nominales, nunca una cuenta compartida.
- **Derecho de supresión**: si un alumno lo pide, se anonimiza su fila (nombre →
  `Alumno retirado`, teléfono y correo vacíos) conservando los registros
  contables, que sí deben preservarse.
- El **mural de rachas** requiere consentimiento aparte, porque es publicación
  del dato.

No es un requisito burocrático menor: es la diferencia entre una comunidad que
confía y una que se entera de que sus datos andan en una hoja compartida.
