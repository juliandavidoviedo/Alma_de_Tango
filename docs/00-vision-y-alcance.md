# 00 — Visión y alcance del MVP

## El problema hoy

Toda la operación pasa por el recepcionista:

- El alumno **no sabe cuántas clases le quedan** sin preguntar.
- La asistencia se anota a mano; si el recepcionista no está, se pierde o se
  registra tarde.
- No hay memoria de la relación con el alumno: cuándo dejó de venir, qué estilos
  toma, con quién baila, cuánto ha pagado en el año.
- La contabilidad se arma a fin de mes reconstruyendo recibos.
- No hay ninguna mecánica que premie la constancia, que es exactamente lo que
  sostiene una academia de tango.

El costo real no es administrativo, es de **retención**. Un alumno que termina su
paquete y nadie lo nota se va en silencio.

## Los tres usuarios

### 1. El alumno / la alumna
Quiere saber, desde el celular, sin llamar a nadie:
- cuántas clases le quedan y hasta cuándo vencen
- registrar que llegó a clase (en 5 segundos, en la puerta)
- cuántos puntos tiene y para qué le alcanzan
- qué hay esta semana: clases, prácticas, milongas

### 2. El recepcionista
Quiere hacer menos, no aprender un sistema nuevo:
- vender un paquete y que quede registrado en 20 segundos
- ver quién está en la sala ahora mismo
- corregir una asistencia mal marcada
- **seguir viendo todo en una hoja de cálculo** cuando algo se sale del sistema

### 3. La dirección (dueños)
- cuánto entró este mes, cuánto está diferido (clases vendidas sin dictar)
- quién está en riesgo de fuga (sin venir hace 21+ días con clases disponibles)
- qué clase/profesor llena y cuál no
- exportable para el contador

## Alcance del MVP (4 semanas)

**Dentro:**

1. **Padrón de alumnos** — alta, datos de contacto, consentimiento de datos.
2. **Paquetes de clases** — venta, saldo, vencimiento, congelamiento.
3. **Autoasistencia con QR** — el alumno escanea el QR de recepción y descuenta
   una clase de su paquete. Validación anti-fraude por código rotativo.
4. **Portal del alumno** — saldo, historial, puntos, agenda de la semana.
5. **Panel de recepción** — venta de paquetes, check-in manual, lista de sala,
   correcciones.
6. **Programa de puntos** — acumulación automática por asistencia, racha,
   referidos y compra; catálogo de premios; canje aprobado por recepción.
7. **Dashboard comercial** en Looker Studio sobre las mismas hojas.
8. **Alertas** — paquete por vencer, alumno en riesgo de fuga, cumpleaños.

**Fuera del MVP (a propósito):**

- Pasarela de pagos en línea. Se registra el pago hecho por transferencia o
  efectivo; no se cobra dentro de la app.
- Reserva de cupo con lista de espera.
- App nativa. Es una web app instalable (PWA).
- Facturación electrónica / DIAN. Se exporta lo necesario para el contador.
- Multi-sede.
- Chat interno. Para eso ya está WhatsApp.

## Principios de diseño

1. **Sheets es la fuente de verdad y sigue siendo legible a mano.** Si la app
   muere, la academia sigue operando con la hoja abierta. Esto no es una
   limitación temporal, es un requisito.
2. **Cero fricción para el alumno.** Sin contraseñas largas, sin instalar nada,
   sin más de dos toques para marcar asistencia.
3. **El recepcionista nunca queda bloqueado.** Todo lo que hace el alumno lo
   puede hacer o deshacer recepción.
4. **Nada se borra.** Correcciones y anulaciones son registros nuevos con
   `estado = ANULADO`, no `DELETE`. La auditoría contable lo exige.
5. **Cada punto ganado tiene un motivo trazable** en la hoja de movimientos.

## Criterio de éxito del MVP

A las 4 semanas de lanzado:

- ≥ 60 % de las asistencias se registran solas (alumno escanea, recepción no toca).
- 0 discusiones de "yo tenía una clase más" que no se resuelvan mirando el historial.
- El cierre contable del mes se arma en < 30 minutos.
- ≥ 40 % de los alumnos activos entraron al portal al menos una vez por semana.
