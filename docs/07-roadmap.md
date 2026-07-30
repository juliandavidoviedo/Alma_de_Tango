# 07 — Roadmap

Estimaciones para **una persona trabajando medio tiempo**, apoyada en Lovable
para el frontend. El cuello de botella no es programar: es la carga inicial de
datos y el cambio de hábito de recepción.

---

## Semana 1 — Datos y backend

**Objetivo:** que exista una API funcionando contra la hoja real.

- [ ] Crear el spreadsheet con las 10 hojas y sus encabezados exactos
      ([`02`](02-modelo-datos-sheets.md)).
- [ ] Cargar catálogos: `TiposPaquete`, `Profesores`, `Horarios`, `Premios`,
      `Config`.
- [ ] Migrar el padrón actual de alumnos. **Esta es la tarea que más tiempo
      toma y siempre se subestima**: los datos vienen de un cuaderno o de un
      Excel desordenado, faltan teléfonos y hay duplicados. Reservar 6–8 horas
      reales y hacerlo con el recepcionista al lado.
- [ ] Cargar los paquetes vigentes con su saldo real al día del corte. Firmar
      ese corte con la dirección: de aquí en adelante manda el sistema.
- [ ] Pegar el Apps Script, configurar `Config`, desplegar como Web App.
- [ ] Probar todos los endpoints con `curl` o Postman.
- [ ] Configurar validaciones y formato condicional en la hoja.

**Criterio de aceptación:** `auth.login`, `alumno.resumen` y `checkin.crear`
responden correctamente contra datos reales, verificado desde fuera del editor.

---

## Semana 2 — Portal del alumno

- [ ] Prompts 0 a 6 de [`04`](04-prompts-lovable.md).
- [ ] Login, inicio, check-in, puntos, agenda.
- [ ] PWA instalable, probada en un Android viejo y en un iPhone.
- [ ] Prueba con **3 alumnos reales**, presencialmente, sin ayudarlos. Mirar
      dónde dudan y arreglar eso antes de seguir.

**Criterio:** un alumno que nunca vio la app marca asistencia en menos de 30
segundos sin que nadie le explique nada.

---

## Semana 3 — Recepción y dirección

- [ ] Prompts 7 y 8.
- [ ] Pantalla de QR rotativo en la tablet de recepción.
- [ ] Venta de paquetes, check-in manual, anulaciones.
- [ ] Dashboard de Looker Studio, las 4 páginas.
- [ ] Triggers de Apps Script: generación semanal de clases, cierre mensual,
      expiración de puntos, alertas diarias.
- [ ] **Operación en paralelo**: una semana entera registrando en el sistema
      *y* en el cuaderno, comparando al cierre de cada día. Es tedioso y es
      innegociable — es lo que da confianza para apagar el cuaderno.

**Criterio:** al final de la semana, sistema y cuaderno coinciden 5 días
seguidos.

---

## Semana 4 — Lanzamiento

- [ ] Ajustes surgidos de la operación en paralelo.
- [ ] Mensaje de lanzamiento por WhatsApp a todos los alumnos con su PIN.
- [ ] Cartel con el QR y el instructivo en recepción, a la altura de los ojos.
- [ ] Sesión de 30 minutos con el recepcionista sobre el panel.
- [ ] Documento de una página con los procedimientos manuales de contingencia
      (qué hacer si se cae internet: anotar en papel y cargar después).
- [ ] Apagar el cuaderno.
- [ ] Monitoreo diario la primera semana; revisar la hoja `Log`.

**Criterio de éxito del MVP** — a 4 semanas de lanzado:

- ≥ 60 % de asistencias autorregistradas
- cierre contable en < 30 min
- ≥ 40 % de alumnos activos entran al portal semanalmente
- cero reclamos de saldo sin resolver

---

## Fase 2 — Consolidación (meses 2–3)

Priorizada por lo que la operación va a pedir sola:

1. **Reserva de cupo con lista de espera.** Lo van a pedir apenas se llene una
   clase. Requiere `Reservas` y una política de no-show (¿se cobra la clase si
   reservó y no fue? — decidir antes de construir).
2. **Egresos y nómina de profesores.** Cerrar el círculo contable: hoy solo se
   modelan ingresos. Liquidación automática por clase dictada.
3. **Portal del profesor.** Ver su agenda, sus asistentes, su liquidación.
4. **Mural de rachas** en modo kiosco.
5. **Recordatorio automático de clase** 3 horas antes.
6. **Historial de nivel del alumno** con notas del profesor sobre su progreso.

## Fase 3 — Escala (meses 4–6)

- **Migración a Supabase** si se cruzan los umbrales de
  [`01`](01-arquitectura.md). Sheets se conserva como espejo de lectura.
- **Pagos en línea** con Wompi o Bold (pasarelas colombianas, sin costo fijo,
  comisión por transacción).
- **Facturación electrónica** vía Alegra o Siigo.
- **Venta de talleres y milongas** con inscripción en línea.
- **App de eventos** para milongas: cupos, entradas con QR.
- **Segmentación y campañas**: mensajes por segmento en lugar de por disparador.

---

## Riesgos y mitigaciones

| Riesgo | Probabilidad | Mitigación |
|---|---|---|
| Recepción vuelve al cuaderno | **Alta** | Involucrarlo desde el día 1; que el panel le ahorre trabajo visiblemente; la semana en paralelo |
| Alumnos mayores no adoptan el portal | Alta | El check-in manual nunca desaparece; el QR se puede escanear desde la cámara nativa |
| Datos iniciales sucios | Alta | Semana 1 con corte firmado por dirección |
| Se comparte el QR y se marcan clases desde casa | Media | Código rotativo de 90 s + ventana horaria + auditoría en `Log` |
| Apps Script se queda corto en concurrencia | Media | `LockService` + umbral de migración definido |
| El programa de puntos se vuelve caro | Media | Tope del 3 % de ingresos, revisión mensual, expiración a 12 meses |
| Dependencia de una sola persona técnica | Media | Toda la lógica documentada acá; Sheets legible sin código |
| Pérdida o corrupción del spreadsheet | Baja | Copia automática diaria a Drive con trigger; historial de versiones de Sheets |
