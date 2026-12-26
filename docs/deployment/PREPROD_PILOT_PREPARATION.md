# Preparación del piloto: P4, P5 y P6 (PREPROD-GATE-1)

Estado (2026-12-25): **preparación; nada iniciado ni aprobado.** No añade funciones al ERP ni fija fecha. Reúne lo que se puede adelantar sin el VPS; los procedimientos que ya existen se enlazan y no se repiten.

**P** propietario · **C** contador · **O** operador · **T1/T2** titulares.

## 0 · Lo que falta de P2 a P6

Ninguna fase tiene PASS: preparar no es ensayar. **Bloquea** significa que sin ello no hay piloto.

| Fase | Tarea | Quién la hace | Qué espera | ¿Bloquea el piloto? |
| --- | --- | --- | --- | --- |
| P2 | R1 a R4, B-18 y B-20 en el servidor | Agente, con acceso autorizado | Grupos E y F | Sí |
| P2 | R5 y R6, altas nominales y pérdida de administradores | T1 y T2, con el agente | Dos personas | Sí |
| P2 | R7, turno sintético completo | Cajero y ADMIN, con el agente | Sesión 1 | Sí |
| P2 | R8, tres cortes y restauración desde S3 | Agente | Fase 12 | Sí: RPO |
| P2 | R9 en otro servidor | O, T1 y T2, con el agente | R1 a R8 y segundo VPS | Sí: RTO |
| P3 | Ráfaga y carga sostenida en el VPS-1 | Agente | Fase 12 | Sí, salvo decisión nominal |
| P3 | VPS-2 | Propietario | Que P3 falle por CPU o memoria | No |
| P4 | Preguntas fiscales (§2) | Contador | **Nada: puede ir ya** | Sí |
| P4 | Emisión `DISABLED` y sin salida hacia SUNAT en el servidor | Agente | Grupo E | Sí |
| P4 | Contingencia y conciliación ensayadas (§2) | T1 y propietario | ERP local; **puede ir ya** | Sí |
| P5 | Impresoras, lectores, navegadores y corte de red (§4) | Propietario | **Equipos: puede ir ya**; se repite por el túnel | Sí |
| P5 | Catálogo en la plantilla (§5) | Propietario | **Nada: puede ir ya**; se carga tras el GO | Sí |
| P5 | Conteo y stock inicial (§5) | Dos personas | GO e instalación limpia | Sí, el día del arranque |
| P6 | Diez alarmas recibidas por dos personas | Propietario y agente | Grupo F | Sí |
| P6 | Criterios de suspensión firmados y responsables (§6) | Propietario | **Nada: puede ir ya** | Sí |
| P6 | Destino de los registros (A-11) | Propietario | Una decisión | Sí, antes de abrir a clientes |
| P6 | Decisión por cada CVE sin corrección (B-19) | Propietario | B-20 en el servidor | Sí: A-14 |
| — | Una decisión nominal por cada riesgo residual (C-06): entre otros, MFA dentro del ERP, ASVS 7.2.4, R-7, R-8, R-15, C3-A/B y W1 | Propietario | Resultados de R1 a R9 y P3 | Sí la decisión; no el desarrollo |
| — | Copia lógica en un segundo proveedor (parte de B-04) | Propietario | Decidir si se aplaza mientras la retención de S3 esté activa | Sí la decisión; no la contratación |
| — | Contrato de errores (B-24) y registro propio de CloudTrail | — | — | No |

Lo que el agente puede hacer sin acceso, en cuanto tenga los datos del panel: proponer la región, rellenar las plantillas de AWS y del servidor, construir y escanear el release del día y preparar los datos sintéticos.

## 1 · Qué se puede adelantar ya

| Tarea | Quién | Depende de |
| --- | --- | --- |
| Responder las preguntas fiscales (§2) | P y C | Nada |
| Imprimir la hoja de contingencia y el cuaderno de caja (§2 y §3) | P | Nada |
| Comprar y probar impresora, lector y equipos con Chrome y Edge (§4) | P | Nada; el ERP local basta para el ancho, el corte y el modo teclado |
| Rellenar el catálogo en la plantilla oficial (§5) | P | Nada. Los datos reales **no** se cargan hasta el GO |
| Nombrar a quien atiende avisos y a quien concilia (§6) | P | Nada |
| Ensayar arqueo con diferencia, devolución y venta en contingencia | P y O | ERP local con datos sintéticos |

## 2 · Fiscal (P4)

InkToy **no emite**: `GET /api/v1/billing/issuance-status` debe responder `DISABLED`. Las boletas y facturas se hacen a mano en SUNAT Operaciones en Línea (SOL), con el [registro manual](SESSION_CUTOVER_RUNBOOK.md#registro-manual-de-comprobantes-sol-dp-2-a) ya aprobado.

| # | Pregunta, sin respuesta todavía | Quién |
| --- | --- | --- |
| 1 | Qué ventas exigen boleta individual y cuáles admiten resumen | C |
| 2 | Plazo para emitir si SOL no responde, y qué se entrega al cliente mientras | C |
| 3 | Si es válida la leyenda «Documento interno. No es comprobante de pago.» | C |
| 4 | Cómo se documenta una anulación o una devolución (nota de crédito) | C |
| 5 | Quién emite, quién concilia y a qué hora | P |

| Contingencia | Qué se hace |
| --- | --- |
| SOL no responde | La venta sigue en InkToy. Se anota en la hoja numerada: hora, venta, total y documento del cliente. Se emite al volver y se completa el registro |
| InkToy no responde | Hoja numerada con fecha, productos, cantidades, importes, medio de pago y responsable. **No** se repite un cobro cuya respuesta se perdió: primero se consulta la operación en el POS |
| Al volver InkToy | Una persona registra las ventas de la hoja, una a una, con una caja abierta; otra marca cada línea. Una línea sin marca no se cierra |

**Conciliación diaria:** ventas de InkToy = comprobantes emitidos en SOL + pendientes de la hoja. Toda diferencia se explica antes de cerrar el día.

## 3 · Caja

Los procedimientos vigentes son el [arqueo y cierre ordinario](SESSION_CUTOVER_RUNBOOK.md#arqueo-y-cierre-ordinario--qué-calcula-inktoy-y-qué-no), el [cierre administrativo](SESSION_CUTOVER_RUNBOOK.md#cierre-administrativo-de-caja-w1--procedimiento) y las [devoluciones](SESSION_CUTOVER_RUNBOOK.md#devoluciones--procedimiento-provisional).

| Situación | Acción |
| --- | --- |
| Se perdió la respuesta de un cobro | No repetir. «Verificar sesión» o consultar la operación; se cobra de nuevo solo si consta que no se registró |
| Se cayó la red a mitad del turno | El POS queda en «reconectando» y conserva el carrito. Si dura más de 5 min (propuesto), hoja de contingencia |
| El cajero no puede cerrar | Cierre administrativo por un ADMIN sin rol de cajero, con arqueo de dos personas |
| Se restauró la base | Tráfico cerrado; comparar cada caja, venta y existencia con el papel desde la hora de corte; nada se corrige con SQL |

InkToy no registra retiros ni devoluciones de efectivo: van al cuaderno y explican la diferencia del cierre.

## 4 · Equipos y dispositivos (P5)

| Equipo | Prueba | Mínimo |
| --- | --- | --- |
| Chrome y Edge actuales | Inicio de sesión, venta, cierre, sesión caducada | Cada caja |
| Impresora de tickets | 58 u 80 mm, corte, tildes, reimpresión, sin papel | 1 por local |
| Impresora A4 | Nota interna y reporte | 1 |
| Lector de códigos | Modo teclado, EAN-13, lectura doble rápida | 1 por caja |
| Red | Corte durante un cobro, datos del teléfono como respaldo, reconexión del túnel | Cada local |
| WireGuard | Alta, y baja en 15 min o menos | Cada equipo |

## 5 · Catálogo y stock inicial

1. Categorías y unidades creadas y activas.
2. Catálogo con la plantilla oficial `.xlsx` (`sku`, `barcode`, `name`, `description`, `category`, `unit`, `salePrice`, `active`): vista previa sin errores, confirmar, y comparar el número de productos y la suma de precios con el archivo. Revisar 20 a mano. Repetir el archivo: todo debe rechazarse por SKU existente. Cuidados: `barcode` con formato Texto (como número, Excel quita los ceros iniciales); categorías y unidades escritas igual que en el ERP, tildes incluidas; precio con punto y sin símbolo; y **sin productos inactivos**, porque el alta ignora la columna `active` (H-42).
3. Conteo físico con fecha y hora de corte, por dos personas y con las ventas detenidas.
4. Stock inicial por producto y almacén, solo por la pantalla oficial; la base impide repetirlo. No hay carga masiva: por encima de unas 200 combinaciones conviene decidirlo antes, porque sería una función nueva.
5. Reporte de existencias contra el conteo. Las diferencias se corrigen con ajustes con motivo.

## 6 · Avisos e incidentes (P6)

| Nivel | Ejemplos | Primera respuesta | Quién |
| --- | --- | --- | --- |
| 1 · Se detiene la venta | ERP caído, diferencia de cobro o stock sin explicar, acceso no autorizado | Hoja de contingencia; 15 min | O y P |
| 2 · Riesgo de pérdida | WAL sin proteger, copia fallida, disco al 85 % | 1 h | O |
| 3 · Aviso | Certificado, CPU, memoria | El mismo día | O |

1. Anotar hora, quién y qué se ve. No reiniciar todavía.
2. `journalctl -u inktoy-monitor -n 50`, `docker compose ps`, disco y último WAL protegido.
3. Si hay sospecha de intrusión: cerrar el tráfico, conservar los registros y revocar el dispositivo ([runbook §3](PREPROD_VPS_RUNBOOK.md#pérdida-o-compromiso-de-un-dispositivo)). No apagar el servidor.
4. Cerrar con causa, duración, datos afectados y qué lo evitará.

Los tiempos de respuesta son una propuesta, sin aprobar. Rutina: revisión diaria de 5 min (copia, avisos, disco, diferencias) y una restauración de prueba al mes.

**Suspender el piloto** ante: diferencia de caja, stock o cobro sin explicar; venta duplicada; WAL sin proteger más de 15 min; copia de más de 49 h; dos caídas en un día; acceso no autorizado; restauración fallida; aviso CRITICAL aplicable sin control. Suspender es cerrar el tráfico, sacar una copia y pasar a la hoja.

## 7 · Lista del piloto

- [ ] R1–R9 superados en el entorno real; RPO y RTO medidos.
- [ ] Rendimiento medido con los umbrales aprobados.
- [ ] Cada alarma recibida por dos personas.
- [ ] Emisión `DISABLED` comprobada en el servidor; respuestas del contador por escrito.
- [ ] Cuentas nominales; ADMIN y CAJERO en personas distintas; semillas inactivas.
- [ ] Impresoras, lectores, navegadores y corte de red probados en cada caja.
- [ ] Contingencia, arqueo con diferencia y devolución ensayados con el personal.
- [ ] Catálogo y stock conciliados.
- [ ] Frase de cifrado e identidad de recuperación probadas desde su custodia.
- [ ] Base sintética destruida e instalación limpia antes del primer dato real.

## 8 · GO / NO-GO

Propuesta para que la firme el propietario; no cambia ningún criterio aprobado.

| Criterio | GO | NO-GO |
| --- | --- | --- |
| Recuperación | RPO ≤ 5 min y RTO ≤ 4 h medidos; R9 completo | Alguno sin medir o fuera |
| Seguridad | A-14 PASS, o cada fila con decisión nominal vigente según la política | FAIL sin decisión. El permiso para ensayos sintéticos **no** vale aquí |
| Rendimiento | Criterios de P3 cumplidos o decisión nominal | Fuera de umbral sin decisión |
| Fiscal | Preguntas 1 a 5 respondidas por escrito | Alguna abierta |
| Operación | Lista del §7 completa y personas nombradas | Cualquier casilla vacía |
| Riesgos residuales | Una decisión por cada uno (C-06) | Aceptación en bloque |

Basta un NO-GO para no abrir. El GO lo firma el propietario y autoriza solo el piloto, no producción.
