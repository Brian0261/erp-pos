# SEC-SESSION-2 · validación local y trazabilidad

La matriz conserva la validación local del candidato sobre 9806024 y su trazabilidad histórica. El PR #102 integró el candidato 99e80c86d5a3bdc67335abe7e696cc5be97e2669 como cff0e44238ce424c9bd97dc446e59ed981ed885f. El árbol integrado coincide con el candidato. La evidencia oficial posmerge se registra a continuación.

## Entornos y ejecución

- `mvnw.cmd -B clean verify` ejecuta JUnit y MockMvc con PostgreSQL 16 efímero. `AbstractSessionIntegrationTest` aporta contenedor y reloj de prueba. El transporte de `OwnSessionIntegrationTest` admite solo GET de sesiones propias y POST de revoke y revoke-others con identidad sintética. Rechaza catálogo, fiscalidad y cleanup. No modifica Auth no-write.
- `CleanupHarness` crea una base distinta, sin reutilización, con identidad de ejecución. Solo se importa en pruebas explícitas. No conectar datos importados, perfiles reales ni salida fiscal. La aplicación normal no contiene el controlador. La entrada Angular de fixtures se construye en un directorio distinto con transporte interceptado.
- El gate frontend existente ejecuta `run-sensitive-sessions.mjs` desde `run-focal.mjs`. Chromium, loopback y API simulada con lista cerrada por escenario. Los escenarios de sesiones admiten únicamente las escrituras esperadas sobre sesiones. Ninguna mutación de estos escenarios sale del navegador. El conjunto histórico permanece separado y lo valida su verificador por identidad. Sin grabación, volcado de cuerpos, trazas ni capturas de contraseñas.
- Auth y Commercial conservan los lanzadores, perfiles, filtros, límites e inventarios previos. El entorno hijo solo hereda rutas y variables de sistema necesarias para ejecutar las herramientas. Los runners comprueban de nuevo la identidad y el aislamiento. No compartir target de Maven entre empaquetados simultáneos.
- Para reproducción y comandos ver [VALIDATION_COMMANDS](../ai/VALIDATION_COMMANDS.md). No deshabilitar controles si el entorno heredado, la identidad de PostgreSQL o la preparación de herramientas son rechazados.

## Matriz local Q01–Q28

| ID | Garantía a comprobar | Evidencia primaria |
| --- | --- | --- |
| Q01 | Contexto y JAR ordinarios sin herramienta H-01 | Inspección de clases y ordinaryContextCannotExposeCleanup |
| Q02 | Bundle ordinario sin ruta activable | Inspección de JS, escenario ordinary y entrada cleanup-main separada |
| Q03 | V31→V32, límites, rollback tardío, contención y validación | SensitiveActionMigrationIntegrationTest |
| Q04 | Preservación de ámbitos de login, HMAC y concurrencia | LoginThrottleServiceTest, LoginThrottleInstancesIntegrationTest, LoginThrottleCleanupRaceIntegrationTest |
| Q05 | Capacidad reservada y liberación | LoginPermitGateTest, LoginThrottleOriginAndSaturationIntegrationTest |
| Q06 | Intentos durables, 72 bytes, 422, 429 y Retry-After | SensitiveActionAuthorizationIntegrationTest y escenario sessions |
| Q07 | BCrypt sin locks, cambio de contraseña, rol o revocación | Métodos concurrent*AfterBcrypt con una segunda conexión |
| Q08 | Vigencia interna acotada y rollback de un no-op | rollbackOnNoTransitionAndExpiredVerification |
| Q09 | Atomicidad de evidencia y estado, incluso tras insertar el evento | failureAfterAuditInsertRollsBackBothAndKeepsThrottle y auditFailureKeepsProductAndHistory |
| Q10 | Correlación, retención y rechazo de actionId cruzado | oneDurableTransitionWithActorOperationAndTargetBoundReceipt y activeInactiveDuplicateAndLostResponse |
| Q11 | Actual identificada por binding, ajena y actual excluidas | OwnSessionIntegrationTest |
| Q12 | 0, 1, 100 y 101 adicionales, cierre acotado y alta posterior | completeIsBoundedWithoutSilentPartialClosure |
| Q13 | Selección, duplicados, sesión terminada y sin Set-Cookie | foreignCurrentDuplicateAndIdempotentIndividual y respuestas MockMvc |
| Q14 | No ampliar la política de escritura de Auth | refusesEveryOtherWriteBeforeDispatch y Safety del runner histórico |
| Q15 | Alta fiscal concurrente, 428, ETag, 412 y ausencia ABA | BillingProfileOptimisticConcurrencyIntegrationTest |
| Q16 | Conservación de referencias fiscales y restricciones de ambiente | Suite de perfiles y controles fiscales históricos |
| Q17 | Marcador, pertenencia, firma de revisión y puerto directo | directPortForgedRevisionAndWrongDatabaseMarkerCannotMutate |
| Q18 | Impacto alterado con mismos IDs, coordinación con ventas y documentos | ProductCleanupPreviewIntegrationTest y PosRecoveryCoordinationIntegrationTest |
| Q19 | Cierre propio individual, seleccionado y colectivo, etiquetas sin colisiones | Navegador sessions y selection |
| Q20 | Contraseña efímera, teclado, Escape, volver a confirmar | Diálogo nativo, escenarios sessions, delete y uncertain, canario aleatorio |
| Q21 | Cambio de actor, respuestas antiguas y comprobación al volver | Vitest Auth y propietarios, escenario expired |
| Q22 | Perfil desconocido, error, revisión obsoleta y alta válida | profile, profileUnavailable y zoneless-mutation-notifications |
| Q23 | Eliminación elegible, bloqueo, alternativa de desactivación y permisos | delete, blocked y permissions |
| Q24 | Respuesta perdida, recibo, error 412 y ausencia de reenvío | uncertain y stale, contraste de contador de escrituras |
| Q25 | Responsive, tema, foco y semántica | Chromium 390 y 1366, ancho del diálogo, nombres accesibles, foco al cerrar y eliminar. No equivale a certificación WCAG completa |
| Q26 | Regresión de dinero, caja, draft, idempotencia y recuperación durable | PosMoneyPrecisionReproductionIntegrationTest, pruebas de coordinación, inventario POS y Commercial |
| Q27 | Cabeceras y aislamiento, H-1/H-2, controles de tooling | QA Safety, Auth, autopruebas y Nginx con build de producción |
| Q28 | Integridad del candidato, inventarios y mutaciones | Blobs antes/después, XML resumido, informe de foco, matriz externa y manifiesto |

## D6 · pruebas adicionales

`ProductDeletionIntegrationTest` cubre baja física de activo e inactivo, duplicados, código reutilizado con nuevo ID, cambio de identidad o versión, autorización, binding, CSRF, sesión retirada y denegación de lotes. Compara huellas de filas antes y después en tablas comerciales y comprueba la permanencia del evento. Para carreras, el escritor instala la FK real o cambia una fila con una conexión independiente. Una barrera espera al segundo participante en PostgreSQL. Se prueban ambos órdenes de preparación y eliminación, fallo al grabar referencias, cancelación, doble eliminación, bloqueo de outbox, histórico incompleto, esquema inesperado, fallo de borrado y fallo de auditoría.

[La matriz D6](SEC_SESSION_2_PRODUCTS.md) identifica las líneas y dependencias concretas. Las pruebas de movimiento de devolución representan la relación existente de inventario. No presuponen un módulo de devoluciones independiente. Las pruebas de ventas, compras y cotizaciones concurrentes crean su relación PostgreSQL con fixtures reales en la base efímera. El flujo de checkout completo permanece cubierto por su suite histórica.

## Mutaciones y evidencia

Se compilan variantes focales en directorios temporales separados del árbol de trabajo. Cada JVM de control emplea las clases de la candidata salvo la variante indicada. JUnit ejecuta las aserciones del caso seleccionado contra PostgreSQL efímero. Un error de compilación, arranque o infraestructura no cuenta como detección. Las comprobaciones de bloqueo se contrastan con el orden de carrera en que la lectura bajo lock es indispensable. La evidencia independiente conserva los identificadores, el resultado de control, la aserción y la explicación de cada caso.

En UM-01, alcanzar /login puede preceder la retirada del marcador registrada por AuthService. La prueba de menú espera en la misma cola FIFO de Web Locks que H-2 antes de leer el estado confirmado. La barrera no escribe, no dispara logout y conserva las aserciones de almacenamiento, identidad, CSRF, envío único y aviso final.

En la prueba de conservación del carrito del propietario se comprueba que ya existe la línea exacta antes de comparar el borrador anterior y posterior a la navegación. P1 exige las tres solicitudes simuladas originales antes de tomar la referencia del 5xx. En H-04 se espera la línea PREPARED tras actualizar el panel antes de verificar el recorrido de teclado, porque el resultado añade un control al final del diálogo. Las comprobaciones posteriores de igualdad, ausencia de reenvío y estado comercial permanecen intactas. No se introducen esperas fijas ni cambios de checkout.

El informe distingue pruebas nuevas, históricas reejecutadas, limitaciones locales y resultados oficiales. No se archivan formularios, datos de autenticación, volcados de tráfico, contraseñas ni trazas de ejecución crudas.

## Gate complementario de integración real

El lanzador Commercial ejecuta la prueba de sesiones sobre Chromium, Angular, Spring Boot y PostgreSQL 16. Las diez pruebas históricas conservan sus identidades. La prueba adicional se incorpora al inventario de `run-recovery.mjs` y al mismo verificador de ejecución, evidencias y cleanup. El runner Auth conserva su política no-write.

La cuenta adicional posee una caja y un producto sintéticos propios. `RecoverySessionQaPolicy` requiere la identidad de ejecución verificada por el proxy y acepta únicamente las rutas y métodos de la prueba, con el binding de esa cuenta. La validación adicional de los objetivos usa los DTO reales y deja la autorización, CSRF y comprobación de contraseña a la aplicación. El gate verifica los rechazos de ruta con query inesperada, cuenta distinta y objetivo ajeno. Se conserva el bloqueo de envío fiscal. Las pruebas eliminan los recursos efímeros identificados por ejecución.

El recorrido prueba revocación individual y colectiva desde **Mis sesiones**, contraseña incorrecta con 422, conflicto por un login posterior a la revisión y respuesta perdida tras un único envío al backend real cuya respuesta se descarta en el navegador. La prueba consulta el comprobante durable y verifica que Angular no vuelve a enviar el comando. Una página Chromium congelada permanece inactiva durante la revocación. El test controla los eventos de pérdida y recuperación de foco en los extremos del ciclo de vida para activar la comprobación real. La lectura devuelve 401 y se retira el estado visual. El carrito mantiene su borrador y otro contexto del mismo propietario recupera el ID `PREPARED` con su caja y snapshot. Un propietario distinto recibe 404. La distinción visual de D6 se comprueba con existencia, venta acreditada, histórico global y caída del servicio. En un 503 de la lectura se aplica la protección histórica de sesión y se muestra la opción de verificarla. La conciliación de una eliminación enviada se comprueba por separado. Se comprueba que las filas de venta, pago, movimiento y comprobante y el saldo mantienen los valores anteriores.

### Correspondencia con el diseño aprobado

La primera columna reproduce los identificadores del diseño P9 previo a Build. La columna de QA local indica las filas de la matriz de este documento cuando existe correspondencia directa. Las garantías que abarcan más de una fila se acreditan con la evidencia concreta indicada.

| P9 original | QA local | Evidencia de la garantía |
| --- | --- | --- |
| Q01. 0, 1, 100 y 101 sesiones adicionales | Q11–Q13, Q19 | `completeIsBoundedWithoutSilentPartialClosure`, inventario con cursor, interfaz que exige selección cuando el conjunto excede el límite, cierre real de 0 a 3 adicionales. |
| Q02. Login entre revisión y cierre total | Q12, Q19 | Comercial inicia otro Chromium independiente con el diálogo abierto y exige 409, con las tres sesiones todavía admitidas. |
| Q03. Sustitución, expiración o logout concurrentes | Q07, Q11, Q13, Q21 | `foreignCurrentDuplicateAndIdempotentIndividual`, admisión final y selector `replaced_by is null` de `JdbcOwnSessionStore`. Pruebas de reemplazo y concurrencia de sesión existentes. |
| Q04. Referencias abreviadas coincidentes | Q19 | Escenarios simulados con prefijo de UUID coincidente, etiqueta ampliada y objetivo inequívoco. |
| Q05. Objetivo ajeno, duplicado o actual | Q11–Q14 | Integración de sesiones propias, identidad distinta y objetivo ajeno en Commercial, DTO y conjunto exacto. |
| Q06. Contraseña incorrecta y 72 bytes | Q06, Q19–Q20 | Integración sensible valida UTF-8 y cuota. Commercial exige 422, campo vacío y ambas sesiones admitidas. |
| Q07. Retirada de ADMIN durante BCrypt | Q07 | `concurrentRoleRemovalAfterBcrypt` y carrera de rol en D6. |
| Q08. Cambio de contraseña durante BCrypt | Q07 | `concurrentPasswordChangeAfterBcrypt` exige 401 por versión y cero eventos. |
| Q09. Revocación durante espera de locks | Q07, Q08 | `permissionOrRevocationWinsBeforeResourceLock(false)`, barrera PostgreSQL con revocación abierta y cero efectos. |
| Q10. Uso doble o modificación de la comprobación | Q08, Q10, Q28 | Control USE y mutante M23. El efecto no altera la intención revisada. D6, perfil y recibos vinculan objetivo y revisión. |
| Q11. Saturación sensible y login | Q05 | `sensitiveWorkCannotMonopolizeLogin`, presupuesto y prioridad de la cola, M20. |
| Q12. Dos instancias y limpieza de throttle | Q04, Q06 | `LoginThrottleInstancesIntegrationTest`, `LoginThrottleCleanupRaceIntegrationTest`, ámbitos separados y límites persistentes. |
| Q13. Migración V31→V32 | Q03 | `SensitiveActionMigrationIntegrationTest`, rollback y backfill verificable. |
| Q14. Creaciones fiscales simultáneas | Q15 | `oneCreatorThenStaleRevisionAndAbsenceAbaAreRejected` y M13. |
| Q15. Perfil editado, desactivado o sustituido | Q15–Q16, Q22 | ETag con ambiente, ID y versión, ausencia y M13B. Revisión obsoleta no habilita guardar. |
| Q16. Fallo de consulta fiscal | Q22 | `profileUnavailable` exige 404 tipado para habilitar alta, servicio conserva el estado desconocido para red, 5xx y otras respuestas. |
| Q17. Falla la escritura de auditoría | Q09 | `auditFailureKeepsProductAndHistory`, M08. |
| Q18. Falla el efecto después de insertar evidencia | Q08–Q09 | `failureAfterAuditInsertRollsBackBothAndKeepsThrottle` y segunda validación antes de commit. |
| Q19. Interrupción posterior a commit | Q10, Q24, Q26 | Commercial pierde respuesta y confirma recibo por actor y operación. D6 confirma también ID histórico. |
| Q20. Repetición de actionId | Q10 | Clave actor/actionId, prueba de comprobante vinculado y M09. |
| Q21. Purga en entornos ordinarios | Q01–Q02, Q17 | Artefactos ordinarios, rutas excluidas, denegación sin aislamiento test-only. |
| Q22. Manipulación desde navegador | Q01–Q02, Q17, Q23 | H-01 y M10. La URL ordinaria carece de handler destructivo. Solo se construye el fixture desde un entry point independiente. |
| Q23. Identidad de BD o marcador incorrectos | Q14, Q17 | Controles de arranque y `directPortForgedRevisionAndWrongDatabaseMarkerCannotMutate`. |
| Q24. Cambio en el impacto de purga | Q17–Q18 | La huella HMAC de todas las filas cubre pagos, movimientos, líneas y operaciones. Se reconstruye bajo locks y se comprueba el rechazo real con los mismos IDs y contenido alterado, M15. |
| Q25. Carreras de purga | Q18, Q26 | `PosRecoveryCoordinationIntegrationTest`, checkout, caja, conversión y documento. |
| Q26. ABA, pestañas, cambio y pérdida | Q21, Q24, Q26–Q27 | Auth H-1/H-2, pruebas deliberadas de propietario, foco real de admisión backend, pérdida de respuesta y conservación de POS en Commercial. |
| Q27. Privacidad ante fallo sintético | Q20, Q27–Q28 | Canario de navegador, DTO write-only con representación redactada, test con credenciales de fixture y sin capturas de la nueva prueba. Evidencia de inventario y estados sanitizada. |
| Q28. Accesibilidad e incertidumbre | Q19–Q25 | Diálogo modal, navegación por teclado, foco, error y conciliación. El bloqueo global de D6 menciona el catálogo y preserva la opción de desactivar cuando corresponde. |


## Integración oficial · 2026-12-15

- [CI premerge](https://github.com/Brian0261/erp-pos/actions/runs/49562599420) y [Qodana](https://github.com/Brian0261/erp-pos/actions/runs/49562599422) PASS en el candidato. Revisión Codex completada sobre el head sin hallazgos ni conversaciones pendientes. La revisión automática tiene alcance limitado.
- [CI posmerge](https://github.com/Brian0261/erp-pos/actions/runs/49601996116) sobre cff0e44238ce424c9bd97dc446e59ed981ed885f, intento 1, full. Backend 1281/1281 sin omisiones, D6 27/27, frontend 1310/1310, Nginx real 38/38. Focal crítico 52/52 por identidad, 14 escenarios sensibles, sin reintentos. Billing series e internal note 6/6 cada uno.
- Auth 5/5 y setup 1/1, Safety 36/36, hipótesis H-1/H-2 19/19. Commercial 11/11, incluida revocación real con continuidad POS y recibo. Cleanup PASS en ambos entornos. Inventarios históricos preservados. qa:selftest 263 pruebas, 262 aprobadas, 0 fallos y una omisión histórica de propietario Maven que requiere root, acreditada localmente en Linux.
- La prueba de foco usa Chromium/CDP y eventos de ciclo de vida controlados. No acredita foco del gestor de ventanas. La QA local y las mutaciones pertenecen al candidato y se conservan en el respaldo previo. La aceptación residual se limita al cierre técnico.
