# Alma de Tango — CRM MVP

CRM ligero para la academia **Alma de Tango**: control de paquetes de clases,
autogestión de asistencia por parte del alumno, programa de fidelidad por puntos
y reportería comercial/contable — construido sobre **Google Sheets** como base de
datos y **Lovable** como frontend, con integraciones de costo cero.

## Idea en una frase

> El recepcionista deja de ser el único que sabe cuántas clases te quedan.

## Documentación

**Empieza por [`PROJECT_CONTEXT.md`](PROJECT_CONTEXT.md)** — estado vivo del
proyecto: decisiones vigentes, hitos cerrados, siguiente hito, riesgos y TODO.

| Doc | Contenido |
|---|---|
| [`docs/00-vision-y-alcance.md`](docs/00-vision-y-alcance.md) | Problema, usuarios, alcance del MVP y qué queda fuera |
| [`docs/01-arquitectura.md`](docs/01-arquitectura.md) | Stack, decisión Sheets vs. Supabase, límites reales y plan de migración |
| [`docs/02-modelo-datos-sheets.md`](docs/02-modelo-datos-sheets.md) | Las 10 hojas, columnas, tipos y reglas de integridad |
| [`docs/03-api-contract.md`](docs/03-api-contract.md) | Endpoints del backend Apps Script que consume Lovable |
| [`docs/04-prompts-lovable.md`](docs/04-prompts-lovable.md) | Prompts listos para pegar en Lovable, pantalla por pantalla |
| [`docs/05-fidelidad-y-comunidad.md`](docs/05-fidelidad-y-comunidad.md) | Reglas de puntos, niveles, premios y mecánicas de comunidad |
| [`docs/06-comercial-y-contable.md`](docs/06-comercial-y-contable.md) | Ingresos diferidos, KPIs, dashboard Looker Studio, cierre mensual |
| [`docs/07-roadmap.md`](docs/07-roadmap.md) | 4 semanas de MVP + fases 2 y 3, con criterios de aceptación |
| [`docs/08-costos-e-integraciones.md`](docs/08-costos-e-integraciones.md) | Qué es gratis de verdad, cuotas y cuándo se rompe |

## Backend

[`backend/apps-script/`](backend/apps-script/) — Google Apps Script Web App que
expone Sheets como API JSON. Copiar y pegar en el editor de Apps Script del
spreadsheet. Ver [`backend/apps-script/README.md`](backend/apps-script/README.md).

## Estado

Fase de planeación. Nada desplegado todavía.
