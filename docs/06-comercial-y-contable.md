# 06 — Gestión comercial y contable

## El concepto que hay que entender: ingreso diferido

Cuando alguien paga $280.000 por 8 clases, ese dinero **no es ingreso todavía**.
Es un anticipo: la academia debe 8 clases. El ingreso se reconoce a medida que
las clases se dictan.

Esto importa por tres razones prácticas:

1. Un mes con muchas ventas de paquetes grandes **parece** excelente y puede
   estar escondiendo un servicio no prestado que hay que dictar igual.
2. Si un alumno se va con 5 clases sin usar, hay una obligación pendiente
   (moral, y según cómo esté redactado el reglamento, también legal).
3. La caja y la utilidad son cosas distintas, y confundirlas es la forma más
   común de que una academia se quede sin plata teniendo "buenos meses".

El sistema calcula, para cada cierre:

```
Ingreso diferido = Σ (clasesSaldo × valorPagado / clasesTotales)
                   sobre todos los paquetes ACTIVOS y no vencidos

Ingreso reconocido del mes = Σ (valorPagado / clasesTotales)
                             sobre cada asistencia VALIDA del mes
```

Las clases de paquetes vencidos sin usar se reconocen como ingreso en el mes del
vencimiento (deja de existir la obligación). Conviene que el reglamento interno
lo diga explícitamente.

## KPIs del cierre mensual

| Indicador | Cómo se calcula | Para qué sirve |
|---|---|---|
| **Caja del mes** | Σ `Pagos.monto` confirmados | cuánto entró de verdad |
| **Ingreso reconocido** | fórmula de arriba | rentabilidad real |
| **Ingreso diferido** | fórmula de arriba | pasivo por servicio pendiente |
| **Alumnos activos** | con ≥1 asistencia en 30 días | tamaño real de la comunidad |
| **Altas / bajas** | registros nuevos / activos que dejaron de serlo | crecimiento neto |
| **Churn mensual** | bajas ÷ activos al inicio | la métrica que más duele ignorar |
| **Ticket promedio** | caja ÷ paquetes vendidos | poder de precio |
| **Ingreso por alumno activo** | caja ÷ activos | monetización |
| **Ocupación por clase** | asistentes ÷ `cupoMax` | qué horarios sostener o cerrar |
| **Costo por clase** | pago a profesores ÷ clases dictadas | margen por clase |
| **Tasa de uso de paquete** | clases usadas ÷ vendidas | si es baja, hay fuga silenciosa |
| **Puntos canjeados** | Σ costo real de premios | que el programa no se desborde |

**Los dos que hay que mirar cada semana:** ocupación por clase y alumnos en
riesgo. Los demás son mensuales.

## Dashboard en Looker Studio

Gratis, se conecta directo al spreadsheet, se embebe en `/admin` con un iframe.

**Fuentes:** `_ResumenMensual`, `_ResumenAlumno`, `Asistencias`, `Pagos`,
`Clases`. Conviene conectar las hojas de resumen (no las crudas) para que el
reporte no recalcule millones de filas.

**Página 1 — Salud del negocio:** tarjetas de caja, ingreso reconocido, diferido
y activos; serie de tiempo de ingresos a 12 meses; barras de ingreso por medio
de pago; embudo de altas → primera compra → segunda compra.

**Página 2 — Operación:** mapa de calor de asistencia por día y hora (esta es la
vista que decide qué horarios abrir); ocupación por clase; asistencias por
profesor; distribución de niveles.

**Página 3 — Comunidad:** cohortes de retención por mes de ingreso, distribución
de niveles de fidelidad, top rachas, referidos por alumno.

**Página 4 — Contable:** tabla detallada de pagos del período, filtrable por
fecha, medio y concepto, exportable a CSV. Esta es la que se le pasa al contador.

## Cierre mensual — procedimiento

Debería tomar menos de 30 minutos.

1. **Día 1 del mes, automático:** un trigger de Apps Script congela el mes
   anterior escribiendo su fila en `_ResumenMensual` con todos los indicadores.
2. **Recepción revisa** la hoja `Pagos` del mes: que no haya `PENDIENTE`, que
   las referencias de transferencia estén completas.
3. **Conciliación:** comparar el total de `EFECTIVO` contra el arqueo de caja, y
   los totales de Nequi/Daviplata/transferencia contra los extractos.
   Las diferencias se registran como un `Pago` de ajuste con nota, nunca
   editando registros pasados.
4. **Revisar puntos canjeados** del mes contra el 3 % de los ingresos.
5. **Exportar** la página 4 de Looker Studio a CSV para el contador.
6. **Registrar los egresos** del mes (arriendo, profesores, servicios) — el MVP
   no los modela; llevarlos en una hoja aparte `Egresos` con las mismas columnas
   básicas y sumarlos manualmente. Modelarlos bien es trabajo de la fase 2.

> **Sobre facturación:** el MVP no emite facturas electrónicas ni maneja
> obligaciones DIAN. Genera el detalle de ingresos que el contador necesita. Si
> la academia está obligada a facturar electrónicamente, eso se resuelve con un
> proveedor autorizado por fuera de este sistema (Siigo, Alegra, Factus tienen
> planes económicos y API); la integración es candidata para fase 3.

## Decisiones que este sistema debería habilitar

Un dashboard que no cambia decisiones es decoración. Estas son las preguntas
concretas que la dirección debería poder responder al mes 2:

- ¿Qué horario cerramos y cuál duplicamos? → mapa de calor de ocupación.
- ¿Sube o baja el precio del paquete de 8? → ticket promedio + tasa de uso.
- ¿A quiénes llamamos esta semana? → lista de riesgo de fuga.
- ¿Qué profesor retiene mejor a los principiantes? → retención por cohorte
  cruzada con profesor.
- ¿El programa de puntos se paga solo? → churn de quienes canjean vs. quienes no.
