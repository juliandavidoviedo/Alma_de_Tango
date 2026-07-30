# 05 — Fidelidad y comunidad

El objetivo no es "gamificar". Es que la constancia se note y se celebre, porque
en tango la constancia es lo que produce bailarines — y bailarines es lo que
produce comunidad.

## Reglas de acumulación

Todos los valores viven en la hoja `Config` y se pueden ajustar sin tocar código.

| Motivo | Puntos | Regla |
|---|---|---|
| `ASISTENCIA` | **10** | por cada check-in válido |
| `RACHA` | **25** | al completar 4 semanas seguidas con ≥ 1 asistencia |
| `RACHA` | **80** | al completar 12 semanas seguidas |
| `COMPRA` | según `TiposPaquete.puntosPorCompra` | al registrar el pago |
| `REFERIDO` | **150** | cuando el referido compra su primer paquete |
| `CUMPLEANOS` | **50** | automático, el día del cumpleaños |
| `EVENTO` | **30** | asistencia a milonga o práctica de la casa |
| `EVENTO` | **100** | ayudar en un evento (montaje, recibir gente) — lo asigna admin |

**Expiración:** los puntos vencen a los **12 meses** de ganados. Un trigger
mensual escribe el movimiento `EXPIRACION` correspondiente y notifica 30 días
antes. Sin expiración, el pasivo de puntos crece sin control y el catálogo se
vuelve imposible de sostener.

## Niveles

Por **puntos acumulados en los últimos 12 meses**, no por saldo. Así el nivel
refleja actividad reciente y no se puede "guardar" indefinidamente.

| Nivel | Umbral | Beneficio permanente |
|---|---|---|
| 🥉 Bronce | 0 | acceso al catálogo básico |
| 🥈 Plata | 300 | 5 % de descuento en paquetes |
| 🥇 Oro | 800 | 10 % de descuento + entrada libre a prácticas |
| 💎 Diamante | 1 800 | 15 % + 1 clase privada al semestre + invitación a eventos cerrados |

Un alumno constante de 2 clases por semana suma ~90 puntos al mes por
asistencia, más rachas: llega a Plata en ~3 meses y a Oro cerca del año. Los
umbrales están calibrados para que **Oro se sienta ganado, no regalado**.

## Catálogo de premios (semilla)

| Premio | Puntos | Nivel mín. | Costo real para la academia |
|---|---|---|---|
| Café o aromática en la academia | 40 | Bronce | ~$2.000 |
| Entrada a la práctica del viernes | 120 | Bronce | marginal |
| Clase suelta de regalo | 350 | Plata | marginal (cupo existente) |
| Entrada a milonga de la casa | 400 | Plata | marginal |
| Camiseta Alma de Tango | 600 | Plata | ~$25.000 |
| Clase privada de 45 min | 1 200 | Oro | pago al profesor |
| 20 % de descuento en el próximo paquete | 1 500 | Oro | ~$56.000 |
| Cupo en taller de fin de semana | 2 000 | Diamante | marginal |

**Criterio para no quebrar:** el grueso del catálogo debe ser de costo marginal
— cupos que ya existen y estarían vacíos. Los premios de costo real (camiseta,
descuento) se ponen deliberadamente caros. Regla práctica: que el costo total de
premios canjeados no pase del **3 % de los ingresos del mes**; revisarlo en el
cierre y ajustar precios en puntos si se pasa.

## Mecánicas de comunidad

Lo que realmente construye comunidad no son los puntos, son estas cuatro cosas:

**1. El referido con doble premio.**
Quien trae gana 150 puntos; quien llega recibe su primera clase gratis. El campo
`referidoPor` ya está en `Alumnos` y recepción lo pregunta al inscribir. Es el
canal de adquisición más barato que va a tener la academia.

**2. Mural de rachas.**
Una pantalla pública en recepción (una ruta `/mural` en modo kiosco) con quienes
llevan más semanas seguidas este trimestre. Solo nombre de pila y semanas. Se
reinicia cada trimestre para que siempre haya alguien nuevo arriba. Requiere
consentimiento explícito al inscribirse; quien no quiera aparecer, no aparece.

**3. El aniversario de baile.**
Cada 3 de agosto, si esa fue la fecha de la primera clase, el portal saluda:
"Hoy cumples 2 años bailando en Alma de Tango" con el conteo de clases tomadas.
Sale del dato que ya está en `Alumnos.fechaRegistro`. Cuesta cero y es de lo que
más se comparte.

**4. Padrinazgo de principiantes.**
Un Oro o Diamante puede apadrinar a un alumno nuevo por un mes: gana 100 puntos
si el ahijado sigue viniendo al mes siguiente. Alinea el incentivo con la
retención y hace que los avanzados bailen con los nuevos, que es el problema
social clásico de toda milonga.

## Comunicaciones automáticas

Un trigger diario en Apps Script revisa y envía. Todas son **plantillas de
WhatsApp que se abren pre-escritas** para que recepción las mande con un clic
(la API oficial de WhatsApp Business no es gratis; `wa.me` sí).

| Disparador | Momento | Tono |
|---|---|---|
| Bienvenida | al inscribirse | PIN + cómo funciona el portal |
| Paquete por vencer | 7 días antes | recordatorio, sin presión |
| Paquete agotado | al llegar a 0 | "¿seguimos?" |
| En riesgo de fuga | 21 días sin venir con saldo > 0 | personal, del profesor, no de "la academia" |
| Cumpleaños | ese día | 50 puntos de regalo |
| Aniversario | ese día | conteo de clases |
| Subida de nivel | al cruzar el umbral | celebratorio |

Regla: **máximo un mensaje automático por alumno por semana**. Un CRM que
satura es un CRM que se silencia.
