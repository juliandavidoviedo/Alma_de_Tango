# Registro de decisiones para revisión con el CTO

Formato corto tipo ADR. Cada decisión dice qué se decidió, por qué, qué se descartó y su estado.
Estados: **Vigente** (aplicada), **Propuesta** (por aprobar), **Revisar** (pide segunda opinión).

Detalle técnico del MVP: `docs/09-plan-mvp-lanzamiento.md`. Contexto canónico: `PROJECT_CONTEXT.md`.

---

## D-01 · Google Sheets como base de datos del piloto — Vigente / Revisar
- **Decisión:** la planilla piloto es la fuente de verdad durante el piloto.
- **Por qué:** la dirección y Gestión pueden ver y corregir los datos sin ser técnicos; costo cero.
- **Descartado:** Netlify Blobs (la academia no podría administrarlo); Postgres gestionado (prematuro para el piloto).
- **Límite conocido:** del orden de 300 estudiantes activos y 150 asistencias diarias antes de migrar.
- **Para el CTO:** ¿umbral y disparador concreto para migrar a Postgres? ¿Mantener la hoja como vista de solo lectura después?

## D-02 · Apps Script como backend, detrás de un proxy en Netlify — Vigente
- **Decisión:** un único `doPost` con tabla de rutas `dominio.verbo`; el navegador nunca habla directo con Apps Script.
- **Por qué:** sin servidor que mantener; el secreto compartido queda del lado servidor.
- **Riesgo abierto:** el Web App no respondía a llamadas externas. Hipótesis: el proyecto de Google Cloud "predeterminado". Acción: vincular un proyecto estándar y redesplegar (paso humano, día 1).

## D-03 · La inscripción la hace Gestión — Propuesta
- **Decisión:** Gestión inscribe, asigna plan y grupo, deja constancia del aviso de privacidad y cobra. El formulario público pasa a ser **pre-registro** (estado pendiente) que Gestión completa.
- **Por qué:** un solo responsable de la lista de cada grupo y de las finanzas.
- **Pendiente:** forma válida de aceptación del aviso de privacidad cuando captura un tercero (firma o aceptación en pantalla del titular). Requiere revisión legal.

## D-04 · Tipos de asistente en la lista de clase — Propuesta
- **Decisión:** cada entrada de lista es `INSCRITO`, `SUELTA` o `REPOSICION`.
- **Reglas:** la clase suelta se cobra y nunca descuenta paquete; la reposición exige plan vigente en la fecha y cupo, y no descuenta; solo `INSCRITO` con paquete descuenta.
- **Pendiente:** máximo de reposiciones por mes y si deben ser del mismo nivel.

## D-05 · Clase que no se dio — Propuesta
- **Decisión:** la sesión pasa a `NOT_GIVEN` (nadie descuenta), Gestión elige la sesión de reposición y todos los confirmados se copian como `REPOSICION`. El aviso a estudiantes es manual (WhatsApp) en el MVP.

## D-06 · Mensualidades y estado de cuenta — Propuesta
- **Decisión:** saldo por estudiante con ítems pendientes ordenados por días de mora; Gestión marca pagado. Sin cobro automático ni notificaciones automáticas en el MVP.

## D-07 · Fuera del MVP — Vigente
- Reservas de eventos por zona, pagos en línea (PSE/Nequi), notificaciones automáticas, multi-academia. Pasan a la semana 2 o después.

## D-08 · Datos sensibles — Vigente
- Sin datos de salud (EPS) ni biométricos en el piloto. Solo datos sintéticos hasta tener el texto legal definitivo y el responsable del tratamiento confirmado.
- Consentimientos como filas de solo agregar, con versión de política y canal de captura.

## D-09 · Repositorios públicos — Revisar (urgente)
- **Hecho:** los dos repositorios están públicos en GitHub. No contienen secretos ni datos de estudiantes.
- **Recomendación:** hacerlos privados antes de cargar datos reales o compartir con otras academias. Lo hace el dueño de la cuenta.

## D-10 · Forma de trabajo con agentes de IA — Vigente
- Un orquestador y agentes por área (backend y frontend) con propiedad de archivos separada, contrato de API escrito antes de codificar y pruebas de contrato que congelan las rutas.
- Nada se integra a `main` sin aprobación del dueño del producto.
- **Para el CTO:** ¿qué controles extra pondría (tipos compartidos generados, revisión obligatoria, CI)?

---

## Preguntas abiertas para la sesión con el CTO
1. ¿Sheets + Apps Script aguanta un operador escribiendo todo el día y profesores marcando asistencia a la vez? ¿Qué prueba de carga mínima?
2. ¿Modelo contable: ítems de estado de cuenta o un libro de movimientos (ledger) desde el inicio?
3. ¿Autenticación mínima aceptable antes de manejar cobros reales?
4. ¿Decisión que deba tomarse hoy para no cerrar la puerta a multi-academia?
5. ¿Monitoreo y respaldo con costo cero desde el día 1?
