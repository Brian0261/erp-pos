# PREPROD-GATE-1 · P1 · B5b-1 — Migración controlada a Spring Boot 4.2.1

Fecha: 2026-12-21 · Base: commit publicado `78a193a8287e2d6dff0922facb4f9bd0d307309d` (árbol `8e2e447e…`, candidato B0–B5b-0 en 3.5.16; PR #108 en borrador, sin cambios) · Rama local nueva: `feat/preprod-gate-1-b5b1` (worktree separado, sin upstream) · Plataforma: Spring Boot **3.5.16 → 4.2.1**; Java 17, PostgreSQL 16 y Angular **sin cambios** · Sin staging, commit, push, PR, merge, tags ni borrado de ramas o worktrees. **Cierre focal (2026-12-21, §15):** decisiones del propietario sobre H-B5b-1-1/B-24 (contrato 400 de cuerpos ilegibles) y H-B5b-1-3 (Ryuk 0.14.0); clasificación final **PASS (local)**.

## 1. Qué es y qué no es

Migración del backend a Spring Boot 4.2.1 (B5a §11.2, B5b-1) con Jackson 3 nativo, Spring Security 7, Hibernate 7, Flyway 12, Tomcat 11 y Testcontainers 2, conservando contratos HTTP, lógica comercial, migraciones V1–V34, Auth y el JSON persistido de las operaciones. **No** toca lógica comercial, migraciones, Nginx, la imagen de PostgreSQL, Angular, workflows, políticas, protecciones, secretos ni excepciones de seguridad; **no** inicia B5b-2, B5c, B6, B7 ni P2–P6; **no** declara A-14 en PASS.

## 2. Estado inicial y respaldo

- HEAD `78a193a8…`, índice 0, stash 0, rama `feat/preprod-gate-1` = origen (0/0), solo el dossier privado de B1 sin seguimiento (no se movió ni se publicó). PR #108: **abierto, en borrador**, sin auto-merge, `head` = `78a193a`; `master` local = remoto = `4704981e…`.
- Respaldo previo exclusivo, fuera del repositorio (árbol de `backend`, `docs`, `frontend/e2e/qa`, `deploy/production/security`, `AGENTS.md`, estado Git/Docker, inventario SHA-256): 1299 entradas, manifiesto verificado con 0 fallos.
- **Línea base reproducida en el worktree nuevo** antes de cambiar nada: `clean verify` 1389 pruebas / 137 clases / 0 fallos (412 s), con las **mismas** identidades que B5b-0 (SHA-256 del listado idéntico). El JAR 3.5.16 se conservó como artefacto de reversión.

## 3. Versiones efectivas (JAR final)

| Componente | 3.5.16 (línea base) | 4.2.1 (candidato) |
| --- | --- | --- |
| Spring Framework | 6.2.19 | 7.1.1 |
| Spring Security | 6.5.11 | 7.2.1 |
| Spring Data JPA / Commons | 3.5.13 | 4.2.1 |
| Hibernate ORM / Validator | 6.6.53 / 8.0.3 | 7.4.18 / 9.1.6 |
| Flyway | 11.7.2 | 12.11.0 |
| Tomcat embebido | 10.1.63 | 11.0.30 |
| Netty (transitivo, sin uso en tiempo de ejecución) | 4.1.142 | 4.2.22 |
| Jackson | 2.21.10 (`com.fasterxml`) | **3.1.10** (`tools.jackson`) + anotaciones 2.21; **sin** `jackson-databind`/`jackson-core` 2.x |
| HikariCP / PostgreSQL JDBC | 6.3.3 / 42.7.15 | 7.1.0 / 42.7.15 |
| Logback / SLF4J | 1.5.34 / 2.0.18 | 1.6.8 / 2.0.20 |
| Testcontainers (solo pruebas) | 1.21.4 | 2.0.5 |
| AWS SDK, POI, bcprov | 2.25.70, 5.2.5, 1.87 | sin cambios |

JAR: 121 → 137 bibliotecas; 57 cambian de versión, 7 desaparecen (`spring-jcl`, módulos de Jackson 2, `jandex`, `hibernate-commons-annotations`) y 23 se añaden (módulos `spring-boot-*`, `jspecify`, `hibernate-models`, códecs Netty). **Pines:** se retiran `tomcat.version`, `netty.version` y `postgresql.version`, porque el BOM de 4.2.1 ya entrega la última versión de cada línea disponible en Maven Central (Tomcat 11.0.30, Netty 4.2.22) y el JDBC es idéntico al pin; el reescaneo (§9) confirma que no reaparece ningún hallazgo. Se **mantienen** `jackson-bom.version` 3.1.10 y `jackson-2-bom.version` 2.21.10 (B-28): el BOM de 4.2.1 gestiona 3.1.9 y 2.21.9, anteriores a la corrección de CVE-2026-142547.

**Procedencia de Spring Boot 4.2.1:** BOM y POM padre de Maven Central con SHA-256 y firma GPG verificados («Spring Builds (JAR Signing)», clave `928FBF39003C0425`; la confianza de la clave no está certificada por una red de confianza), y `api.spring.io` confirma 4.2.1 GA vigente y 4.1.4 GA (alternativa no necesaria).

## 4. Archivos modificados y justificación

88 archivos de código modificados y 1 nuevo (prueba) tras el cierre focal (antes: 86 y 0); migraciones, `application.yaml`, `Dockerfile`s, Nginx, Angular, workflows y políticas: **sin cambios**.

| Archivo(s) | Cambio | Justificación |
| --- | --- | --- |
| `backend/pom.xml` | Padre 4.2.1; `spring-boot-starter-web` → `-webmvc`; `flyway-core` → `spring-boot-starter-flyway` (Boot 4 ya no autoconfigura Flyway sin él); `-starter-test` → `-webmvc-test`; `spring-security-test` → `spring-boot-starter-security-test`; `junit-jupiter`/`postgresql` de Testcontainers → `testcontainers-junit-jupiter`/`testcontainers-postgresql`; `commons-lang3` solo en pruebas (el cliente Docker de Testcontainers 2.0.5 lo usa y el `commons-compress` 1.25.0 que impone POI no lo aporta; precisado en B5b-2b); pines retirados y de Jackson fijados (§3) | Starters modulares de Boot 4, B-28 |
| `SaleOperationApplicationService`, `CommercialOperationCoordinationAdapter`, `AuthErrorWriter` | Imports de `tools.jackson.databind` (+ `asText()` → `asString()` en el adaptador) | Jackson 3 |
| `SecurityConfig` | Se **retira** el bean `PathPatternRequestMatcherBuilderFactoryBean` de B5b-0 (+ import y Javadoc) | `PathPatternRequestMatcher` es el valor por defecto de Security 7; inventario idéntico (§6) |
| 80 archivos de `backend/src/test/java` (incluidos los cuatro de las filas siguientes) | Cambios **mecánicos**: paquetes de Jackson 3, `MockMvc` en `org.springframework.boot.webmvc.test.autoconfigure`, `PostgreSQLContainer` no genérico de Testcontainers 2, `asText/textValue/isTextual` → `asString/stringValue/isString` (≈290), `fieldNames()` → `propertyNames()`, `JacksonException` y `JsonMapper.builder().findAndAddModules()` | Compilación contra Boot 4; ninguna aserción esperada cambia |
| `ReceiptIntentWireFormatTest` | Los mapas «por defecto de Jackson 2» pasan al `JsonMapper` por defecto real de Jackson 3; el peor caso (`SORT_PROPERTIES_ALPHABETICALLY` con `SORT_CREATOR_PROPERTIES_FIRST` desactivado) sustituye al alfabético simple; prueba nueva (10 en total) que fija los valores por defecto de Jackson 3 y que `@JsonPropertyOrder` manda | B-26. Los textos, bytes y hashes esperados **no cambian** |
| `PinnedTestImagesContractTest` | La expresión que busca imágenes literales admite `new PostgreSQLContainer(...)` sin genéricos | Con Testcontainers 2 la forma no genérica habría escapado a la guarda (controles N7/N8, §8) |
| `TestImages`, `testcontainers.properties` | Ryuk por digest del índice de **0.14.0** (cierre focal; antes 0.13.0) | B-23 (§7, §15) |
| `GlobalExceptionHandler` | `handleCheckoutPayload` → `handleUnreadableBody`: los cuerpos de solicitud ilegibles por causa del cliente devuelven **400** con mensaje fijo y saneado (antes 500 genérico salvo el checkout) | H-B5b-1-1 / B-24, decisión del propietario (§15) |
| `GlobalExceptionHandlerTest` | 5 pruebas nuevas: 400 sin detalle del analizador, mensajes propios del checkout, rutas sensibles y Storefront sin cambios, 500 saneado para defectos internos y enrutado exclusivo de `HttpMessageNotReadableException` | §15 |
| `HttpJsonContractCharacterizationIntegrationTest` | La expectativa del contenido sobrante pasa de 201 a 400 «Invalid request body»; 3 casos (JSON malformado, fecha inválida, JSON muy anidado) salen de la congelación del 500 (quedan 4 familias congeladas); el resto de aserciones **no cambia** | Cambio contractual autorizado (§15) |
| `UnreadableRequestBodyContractIntegrationTest` (nueva, 5 pruebas) | Contrato 400 de extremo a extremo con PostgreSQL: válido y espacios aceptados, 10 formas de cuerpo ilegible, sin escrituras, checkout sin efectos ni contaminación, orden de las capas de seguridad, rutas de autenticación | §15 |
| `PathPatternRequestMatcherAdoptionIntegrationTest` | Solo Javadoc (el bean ya no existe); lista de reglas **sin cambios** | |

## 5. Jackson 3 nativo e `intent_hash`

Sin `spring-boot-jackson2`, sin `spring.jackson.use-jackson2-defaults`, sin relajar globalmente el JSON y sin tocar el algoritmo del hash, los registros históricos ni el protocolo de idempotencia.

- **`@JsonPropertyOrder` manda en Jackson 3** (sonda y `ReceiptIntentWireFormatTest`). Hallazgo: los *records* conservan el orden del constructor aunque Jackson 3 ordene alfabéticamente por defecto (`SORT_CREATOR_PROPERTIES_FIRST` activo), de modo que quitar la anotación **no** cambia el texto con los valores por defecto; la anotación sigue siendo la protección explícita frente a una configuración que desactive ese comportamiento (el peor caso de la prueba la exige: los controles N1 y M1 solo los detecta esa prueba).
- **Texto, bytes UTF-8 e `intent_hash`** de los 4 fixtures heredados (TICKET `2945b8b7…`, RECEIPT 990001 `630a3491…`, INVOICE `fe1996e0…`, RECEIPT con nulos `9eea271f…`) y la fila hasheada sobre el texto alfabético (`58344b10…`, que sigue dando 409): idénticos, con las mismas aserciones.
- **Diferencias de coerción de `JsonNode`** (solo afectan a filas JSONB mal formadas que la aplicación nunca escribe): `asString()` de `NullNode` devuelve `""` (Jackson 2 `asText()`: `"null"`); `asString()`/`asLong()` de contenedores, `asLong()` de la cadena `"x"` y de booleanos lanzan `JsonNodeException` (Jackson 2: `""`/0/1). El adaptador y las pruebas leen solo valores bien formados.

### Prueba bidireccional con los JAR reales (B-26)

Un solo PostgreSQL 16.16 desechable (digest, solo loopback, datos sintéticos) y los dos JAR **reales** como procesos distintos, uno a la vez: el 3.5.16 preparó 5 operaciones (TICKET, RECEIPT con identidad, INVOICE con texto no ASCII y comillas, RECEIPT sin identidad, cotización); el 4.2.1 las leyó, repitió (cuerpo original y con espacios), contradijo, completó, canceló y facturó; después el 4.2.1 escribió otras 5 y el 3.5.16 hizo lo mismo; cada JAR reinició sobre la base tocada por el otro.

- 132 comprobaciones, **0 fallos**: mismo `intent_hash`, mismo `receipt_intent` JSONB, mismo `command_snapshot` y mismos cuerpos 201 `PREPARED` escritos por una versión y por la otra; repetición idéntica sin reescribir la fila; contenido alterado → 409 `OPERATION_CONTENT_MISMATCH` en ambos sentidos; finalizar y cancelar entre versiones; reintento tras completar devuelve la misma venta; el borrador electrónico creado desde la intención congelada por la otra versión es idempotente y una identidad distinta se rechaza.
- **Sin duplicados:** 10 filas para 10 operaciones, una venta distinta por operación completada (6), 2 documentos electrónicos; estados finales 6 `COMPLETED` y 4 `CANCELLED`.
- **Flyway:** el historial V1–V34 (versión, checksum, éxito) queda idéntico tras el arranque de cada JAR sobre la base del otro.
- **Control negativo:** con un JAR mutante (`@JsonPropertyOrder` invertido en `ReceiptIntent`) la misma prueba falla (20 de 132: hashes distintos, repeticiones 409).
- Un primer ensayo del arnés falló por errores **del propio arnés** (endpoint y escala de importes de la conversión de cotización, estado leído antes de facturar); se corrigieron sin tocar el producto.

## 6. Spring Security 7

- **Inventario:** los 8 matchers de la única cadena son los mismos que en B5b-0 sin el bean (todos `PathPatternRequestMatcher`, denegación por defecto última); `AuthHttp` sin cambios. 51 sondas anónimas y 60 decisiones por rol: **sin diferencias**.
- **Nginx productivo local (A/B):** las 51 sondas atraviesan el Nginx de producción (imagen fijada, TLS sintético, sin root) hasta el JAR 3.5.16 y hasta el 4.2.1: **51/51 idénticas** (estado, tipo y quién responde) y 0 violaciones.
- Controles negativos: M5, N5 y N6 (una ruta pública sin método, `anyRequest().permitAll()`) y M6 (rol de más) detectados.

## 7. Persistencia y Flyway · Testcontainers 2

- **Flyway/Hibernate/JPA:** sin migraciones nuevas ni cambios en V1–V34 (`FlywayHistoryContractIntegrationTest` 3/3: versión, script y checksum de las 34); instalación limpia y arranque sobre una base ya en V34 (arnés bidireccional y producto en imagen); sin `repair` ni `clean`. M7 (comentario que altera un checksum) detectada.
- **B-23 · Ryuk:** Testcontainers 2.0.5 trae **Ryuk 0.14.0** por defecto (B5a supuso 0.13.0). Tras la decisión del propietario (cierre focal, §15) se fija **0.14.0** por digest del índice `sha256:7c1a8a9a47c780ed0f983770a662f80deb115d95cce3e2daa3d12115b8cd28f0` (linux/amd64 `f0456560…`, linux/arm64 `79e2fbed…`); la 0.13.0 acreditada antes (`sha256:31b31269…`) queda como retorno. PostgreSQL 16.16 por digest sin cambios; la imagen productiva de PostgreSQL y sus dependencias Debian no se tocaron (limitación de `apt` no fijado: sin cambios). N7, N8 y N9 (Ryuk con otro digest) detectadas con la 0.13.0; con la 0.14.0 `PinnedTestImagesContractTest` (4/4) comprueba el digest fijado y la ejecución real (§15).

## 8. QA

| Verificación | Resultado |
| --- | --- |
| `clean verify` (candidato) | Primera pasada (402 s): 1390 pruebas, 1 fallo (la expectativa del contenido sobrante, H-B5b-1-1). **Candidato final tras el cierre focal (377 s): 1400 pruebas, 138 clases, 0 fallos, 0 omitidas**; las **1389 identidades** de la línea base siguen presentes y en verde (0 quitadas, 0 con estado distinto) y hay 11 nuevas (1 de Jackson 3 y 10 del contrato 400; §15) |
| Pruebas de B5a, de B5b-0, gates de rutas, matriz de roles, multipart, Flyway, recuperación y replay heredado | Verdes (misma identidad que la línea base) |
| Contratos HTTP/JSON consumidos por Angular | `HttpJsonContractCharacterization…` **5/5** tras el cierre focal: solo cambió la expectativa autorizada del contenido sobrante (201 → 400) y la congelación de 3 casos del 500; las demás aserciones (coerción `salePrice:"3.5"` → `3.50`, enum desconocido → 400 con mensaje del contrato, acotado de paginación, forma de los errores 404/405/406/401) no se tocaron |
| Gate oficial Auth (Node 22.23.4, pnpm 12.19.0, copia de ruta corta) | **PASS** (repetido sobre el candidato final, 259 s; antes 276 s): 5 pruebas, 36 de seguridad, 19 hipótesis (como en la línea base). En la primera ejecución de B5b-1 un primer intento falló por el **entorno**, no por el candidato: `target/e2e-deps` de la copia de ruta corta conservaba JAR 3.5.x de fases anteriores mezclados con los 4.2.1 (`NoSuchMethodError` al arrancar el backend de QA); se limpió la salida de compilación de esa copia y se repitió |
| Gate oficial Commercial | **PASS 12/12** sobre el candidato final; 148 s (antes 180 s) |
| Arranque, healthcheck y persistencia de la **imagen productiva** (usuario 10001, sistema de archivos de solo lectura, `cap-drop ALL`, `no-new-privileges`) | Candidato final (Dockerfile del repositorio): `GET /api/v1/health` 200 a los 10 s; «Started BackendApplication in 8.697 s»; 34 migraciones aplicadas; anónimo `GET /api/v1/products` → 401; sin errores en el registro salvo el 500 saneado intencional de la sonda de ruta inexistente. **Sonda HTTP real (Tomcat 11) 17/17** del contrato 400 (§15) |
| Límites de multipart | `MultipartLimitContractIntegrationTest` 2/2; M8 detectada |
| Nginx A/B | 51/51 idénticas (§6) |
| Controles negativos (copia desechable) | N1, N2, N3, M1, M2, M3, M4u, M5, M6, M7, M8, M9d, M10, N5, N6, N7, N8, N9: **todos detectados**; D1 (diagnóstico) abajo. Cierre focal: **C1–C8, todos detectados** (§15) |

Notas de los controles: N1/M1 solo los detecta el peor caso de `ReceiptIntentWireFormatTest` (§5); M4 (activar `fail-on-trailing-tokens`) ya no aplica (es el valor por defecto de Jackson 3) y se sustituyó por M4u (`fail-on-unknown-properties`), detectada en otra aserción; M9 original (`spring.jackson.serialization.write-dates-as-timestamps`) ya no es una propiedad válida en Boot 4 (el contexto no arranca) y se sustituyó por M9d (`spring.jackson.datatype.datetime…`), detectada. **D1 (diagnóstico, no aplicado y no autorizado):** `spring.jackson.deserialization.fail-on-trailing-tokens: false` devolvía el 201; el propietario decidió **no** relajar Jackson 3 (§15) y el control C4 comprueba que esa relajación es detectada.

## 9. Escaneo de seguridad (mecanismo oficial, Trivy 0.77.0 por digest)

Mismo comando que el paso `image-backend` de `trivy-scan.sh` (sin red, solo lectura, sin capacidades, misma base de datos descargada con el mecanismo oficial), sobre dos imágenes construidas con el mismo `backend/Dockerfile` y los mismos argumentos: línea base 3.5.16 (commit `78a193a`) y candidato 4.2.1. Sin tocar Trivy, severidades ni excepciones (`exceptions.json` vacío).

| Imagen backend | CRITICAL | HIGH | MEDIUM | LOW |
| --- | ---: | ---: | ---: | ---: |
| 3.5.16 (línea base; coincide con la CI oficial del PR #108) | 2 | 0 | 86 | 25 |
| **4.2.1 (candidato)** | **0** | **0** | 84 | 25 |

- **Corregidos:** los 2 CRITICAL de `spring-webmvc` 6.2.19 (CVE-2026-47884 y CVE-2026-47890; corrección en ≥ 7.0.9, el candidato lleva 7.1.1) y 2 MEDIUM. **Nuevos:** 0. **Persistentes bloqueantes:** 0. CVE únicos bloqueantes del backend: 2 → 0.
- **B-28:** el JAR contiene `tools.jackson.core:jackson-core`/`jackson-databind` 3.1.10 y ningún `jackson-core`/`jackson-databind` 2.x; el escáner no reporta hallazgo de Jackson. Tomcat 11.0.30, Netty 4.2.22, AWS SDK 2.25.70 y bcprov 1.87 figuran sin hallazgos bloqueantes.
- Persisten **MEDIUM** conocidos: `commons-compress` 1.25.0 (vía POI 5.2.5, 2) y `poi-ooxml` 5.2.5 (1); no se tocaron.
- **Conciliación con la CI oficial del PR #108** (3.5.16, **no** del candidato): 90 bloqueantes (backend 2, PostgreSQL 67 = 1 CRITICAL + 66 HIGH, lockfile completo 21); el historial local de B3/B4 (88 / 65) se conserva como histórico. Con el backend en 0, el total derivado es **≈ 88** (67 + 21), una **estimación**, no un reescaneo integral ni una CI del candidato. Los hallazgos de PostgreSQL (CVE-2026-154739, CVE-2026-154740 y los demás) y los del lockfile **persisten** y siguen como obligación de B7. **A-14 sigue FAIL.**

## 10. Hallazgos, riesgos y limitaciones

| ID | Hallazgo | Estado |
| --- | --- | --- |
| H-B5b-1-1 | Con Jackson 3 el contenido sobrante tras el JSON (`{"name":…} {"x":1}`) ya no se tolera y terminaba en el 500 genérico saneado de H-B5a-1/H-B5a-2 (antes 201). | **Resuelto en el cierre focal (§15):** se mantiene el rigor de Jackson 3 y toda la familia «cuerpo de solicitud ilegible» responde **400** saneado. La expectativa de caracterización se actualizó de forma explícita y justificada |
| H-B5b-1-2 | `HttpStatus.UNPROCESSABLE_ENTITY` y `ResponseEntity.unprocessableEntity()` quedan deprecados en Framework 7 (`GlobalExceptionHandler`, `SaleOperationController`, pruebas, `CleanupHarness`). Se dejan **tal cual**: cambiar la constante puede alterar la frase de razón («Unprocessable Entity» / «Content») que viaja en el campo `error` del cuerpo | **Diferido a B5b-2** por decisión del propietario; sin cambios en el campo `error` ni en los contratos 422 |
| H-B5b-1-3 | Ryuk: la versión por defecto de Testcontainers 2.0.5 es 0.14.0 (§7) | **Resuelto en el cierre focal (§15):** 0.14.0 fijada por digest |
| H-B5b-1-4 | `commons-lang3` de prueba obligatorio: Testcontainers 2.0.5 lo usa y lo espera vía `commons-compress` 1.28.0, pero POI 5.2.5 impone 1.25.0, que solo lo declara en `test`. **Precisado en B5b-2b** (la incidencia #11771 citada antes trata de otra clase y se cerró sin corrección) | Revisar al actualizar POI o `commons-compress` |
| H-B5b-1-5 | Observación del cierre focal: la autorización es por método (`@PreAuthorize`) y Spring MVC resuelve y valida el cuerpo **antes** de invocar el método; un rol sin permiso que envía un cuerpo ilegible o inválido recibe 400; con un cuerpo válido, 403. No hay ejecución, escritura ni dato expuesto. Es el orden estándar de MVC. **Precisado en B5b-2b** (comparación A/B de los JAR 3.5.16 y 4.2.1 en la revisión independiente): para ese rol, el contenido sobrante daba 403 en 3.5.16, y el cuerpo malformado, de tipo incompatible o vacío daba 500 | Baja; fuera de alcance, sin corrección |
| Persisten | H-B5a-1 **salvo la familia de cuerpos ilegibles** (queda abierto: `Content-Type` no soportado, id no numérico, ruta autenticada inexistente, barra final, `Accept` inválido, archivo de importación inválido, parámetro obligatorio ausente: H-B5a-4), H-B5a-3 (`lombok` sin uso), hallazgos de PostgreSQL y lockfile (B7), `apt` sin fijar en la imagen de PostgreSQL | Sin cambios; fuera de alcance |

Riesgos residuales: el entorno **no** es CI (Windows + Docker Desktop; B-27); la confianza de la clave GPG de Spring no está certificada por una red de confianza; la evidencia bidireccional usa datos sintéticos y los JAR locales (el JAR 3.5.16 se reconstruye con marcas de tiempo no deterministas, de modo que su SHA-256 externo difiere del de B5b-0 sin diferencia de contenido).

## 11. Rollback

Probado en lo verificable en local: (1) el JAR 3.5.16 y su imagen se conservaron; (2) el código de la línea base es el commit `78a193a8…` (intacto); el candidato es un conjunto de cambios sin confirmar cuyo parche, blobs y manifiesto SHA-256 quedan en el respaldo privado, y revertirlo equivale a restaurar el árbol de ese commit; (3) **ambas versiones leen las operaciones persistidas por la otra** (§5), de modo que volver a 3.5.16 con operaciones `PREPARED` escritas por 4.2.1 no produce `OPERATION_CONTENT_MISMATCH` ni duplica ventas; (4) el esquema PostgreSQL no cambia, pero no es la prueba: la prueba es la de (3). Una transacción comercial confirmada nunca se descarta con el rollback.

## 12. Clasificación

- **B5b-1: PASS (local).** Con las decisiones del propietario implementadas, la verificación completa del candidato final es 1400/1400 (sin pérdida de ninguna de las 1389 identidades previas), los gates Auth y Commercial pasan, la imagen productiva arranca y cumple el contrato 400 con una sonda HTTP real, el escaneo mantiene 0 bloqueantes en el backend y no hay regresiones no autorizadas (las únicas diferencias de contrato son las autorizadas: contenido sobrante y cuerpos ilegibles, 201/500 → 400). **No es CLOSED:** falta la CI oficial del candidato (B-27), A-14 es FAIL y PREPROD-GATE-1 sigue abierta.
- **A-14:** FAIL (el backend queda sin bloqueantes; PostgreSQL y lockfile persisten). **P1:** PARTIAL. **PREPROD-GATE-1:** abierta; producción no está lista.
- B-23: implementado en local con Ryuk 0.14.0 (CI pendiente). B-24: **parcial**: resuelta la familia de cuerpos ilegibles; las demás familias de error de cliente siguen en 500 saneado. B-25: 4.2.1 evaluada en local y sin bloqueos (4.1.4 no necesaria). B-26: PASS en local. B-27 y la CI del candidato: pendientes. B-28: PASS en local (JAR de la imagen final y escaneo).

## 13. Publicación para la CI oficial y B5b-2 (no iniciados; requieren autorización expresa)

**Antes de B5b-2** hay que obtener la CI oficial del candidato (B-27). Propuesta, a ejecutar solo con autorización de cada operación Git: (1) crear la rama `feat/preprod-gate-1-b5b1` en el remoto desde el worktree, con **un solo commit** sobre `78a193a8…` que incluya los 88 archivos de código modificados, la prueba nueva y los documentos (excluyendo el dossier privado de B1, que no pertenece a esta rama); (2) abrir un PR **en borrador** distinto del #108 (que no se modifica); (3) leer la CI sin reintentos hasta que termine y comparar `backend`, `frontend`, `e2e-auth`, `e2e-commercial` y `security-scan` con la CI del PR #108; (4) sin merge, tags ni cambios de workflows, políticas o protecciones. Se espera que `security-scan` siga en rojo por PostgreSQL y el lockfile (A-14 FAIL) y que el backend pase a 0 bloqueantes.

**B5b-2** (después): limpieza (retirar `lombok` sin uso, el puente `commons-lang3` cuando se corrija Testcontainers aguas arriba, comprobar `bcprov`), tratamiento de las constantes `UNPROCESSABLE_ENTITY` deprecadas (H-B5b-1-2), reescaneo integral con el mecanismo oficial y actualización de las tablas de obligaciones. `jammy → noble` y la actualización de PostgreSQL (B7) quedan fuera, en lotes aparte.

## 14. Evidencia

Respaldo privado fuera del repositorio (informe, parche, blobs, identidades de prueba antes/después, arnés y resultados bidireccionales, controles negativos, A/B de Nginx, escaneos de ambas imágenes, resúmenes de los gates, herramientas y `MANIFEST.sha256` verificado) y un segundo respaldo del cierre focal (respaldo previo de los pendientes, parche y blobs finales, identidades de las 1400 pruebas, controles C1–C8, gates, identidad real de Ryuk, sonda HTTP de la imagen, escaneo final, prueba de rollback y manifiesto). No se publican en este repositorio los informes completos de Trivy ni el detalle por CVE.

## 15. Cierre focal (2026-12-21)

Decisiones del propietario implementadas sin staging, commit, push ni PR: (1) H-B5b-1-1/B-24: mantener el rigor de Jackson 3 y responder **400** a los cuerpos de solicitud ilegibles por causa del cliente, sin aceptar el 500 ni relajar `fail-on-trailing-tokens`; (2) H-B5b-1-2: diferida a B5b-2; (3) H-B5b-1-3: Ryuk 0.14.0 por digest.

**Respaldo previo.** Antes de editar se verificaron los 91 archivos del candidato PARTIAL por SHA-256 contra el registro (0 divergencias) y se creó un respaldo exclusivo de los pendientes (94 entradas, manifiesto verificado 94/94). Repositorio principal, `master` y PR #108 sin cambios.

**Causa raíz del 500.** El convertidor de Jackson 3 de Spring MVC 7.1.1 (`AbstractJacksonHttpMessageConverter`, comprobado en el bytecode) envuelve cualquier `JacksonException` de lectura —JSON malformado o truncado, contenido sobrante, tipo incompatible, fecha inválida, anidamiento excesivo— en `HttpMessageNotReadableException` y solo los `InvalidDefinitionException` (defecto de definición de tipos del servidor) en `HttpMessageConversionException`, su superclase. `GlobalExceptionHandler` tenía un único manejador de `HttpMessageNotReadableException` que devolvía 400 solo para las rutas de checkout (`/api/v1/sales`, `/api/v1/sales/operations…`, `/api/v1/quotes/{id}/convert-to-sale`) y delegaba el resto en el manejador genérico, que responde 500 saneado. No es una regresión de Jackson 3: ya ocurría con JSON malformado en 3.5.16 (H-B5a-1); Jackson 3 solo añadió el contenido sobrante a esa misma ruta. `AuthController` ya tenía su propio asesor (400 `INVALID_REQUEST`) y las rutas sensibles su 400 «Sensitive request failed».

**Contrato 400 implementado** (`handleUnreadableBody`): checkout → 400 «Invalid checkout request format» (sin cambios); rutas sensibles y Storefront → tratamiento previo; resto → **400 Bad Request** con `message` fijo **«Invalid request body»** y la envoltura de siempre (`timestamp`, `status`, `error`, `message`, `path`, `traceId`), que los 10 módulos de mensajes de error de Angular muestran como «Solicitud inválida: Invalid request body» (ejecutados sin modificar con la respuesta real; el 500 conserva «Unexpected error»). El registro WARN contiene método, ruta y nombres de clase de la excepción, **nunca** su mensaje ni el cuerpo (verificado en el registro de la imagen). Nada más se mapea a 400: `HttpMessageConversionException`, errores de escritura y cualquier otra excepción siguen en 500 saneado; no se tocó `application.yaml` ni la configuración de Jackson.

**Alcance corregido y pendiente (B-24 parcial).** Corregida solo la familia de lectura del cuerpo (JSON malformado/truncado, contenido sobrante, tipo incompatible, fecha inválida en un miembro, anidamiento excesivo, cuerpo ausente). Siguen en 500 saneado, congeladas: `Content-Type` no soportado, id no numérico, ruta autenticada inexistente, barra final, `Accept` inválido, archivo de importación inválido y parámetro obligatorio ausente (H-B5a-4).

**Pruebas.** `UnreadableRequestBodyContractIntegrationTest` (5, PostgreSQL real): válido, con espacios finales/iniciales y con propiedad desconocida → 201; 10 formas ilegibles (sobrante JSON y texto, dos documentos, malformado, truncado, arreglo y cadena en lugar de objeto, tipo de miembro erróneo, anidamiento de 1100, cuerpo vacío) y fecha inválida → 400 con envoltura exacta, mensaje fijo, sin ecos ni internos y **sin escrituras** (conteos de categorías, operaciones, ventas, pagos, movimientos de inventario, cajas y existencias idénticos); prepare/confirmación/conversión de cotización con sobrante o truncados → 400 del checkout, sin operación, venta, pago, movimiento ni cambio de caja o stock, y la misma operación enviada después se prepara y confirma **una sola vez**; anónimo y CSRF inválido → mismo estado con cuerpo válido o roto (la seguridad decide primero); rol sin permiso → 403 con cuerpo válido, 400 con cuerpo roto y sin escritura (H-B5b-1-5); login con sobrante → 400 `INVALID_REQUEST` sin eco de credenciales y ruta sensible → «Sensitive request failed». `GlobalExceptionHandlerTest` (+5): 400 sin detalle del analizador, mensajes del checkout, rutas sensibles y Storefront sin cambios, 500 saneado para `IllegalStateException`/`HttpMessageConversionException`/`HttpMessageNotWritableException` y enrutado exclusivo de `HttpMessageNotReadableException` al manejador nuevo (resolución real de Spring). La congelación del 500 conserva 4 familias.

**Controles negativos del cierre (copia desechable, los 8 detectados):**

| Control | Mutación | Detectado por |
| --- | --- | --- |
| C1 | El manejador vuelve a delegar en el genérico (500) | pruebas de contrato 400, caracterización y unitaria |
| C2 | Mapeo indiscriminado: también `HttpMessageConversionException` | prueba de enrutado (unitaria) |
| C3 | Filtra el texto del analizador en `message` | unitaria, caracterización y contrato |
| C4 | `fail-on-trailing-tokens: false` (la relajación no autorizada) | caracterización, login, orden de seguridad, 400 sin escrituras y checkout |
| C5 | Deja de delegar en rutas sensibles y Storefront | unitaria y rutas de autenticación |
| C6 | Pierde el mensaje propio del checkout | unitaria y checkout |
| C7 | Cambia el estado a 422 | unitaria, caracterización, contrato y orden de seguridad |
| C8 | Todo error no controlado pasa a 400 | unitarias de 500 saneado y congelación del 500 |

**Ryuk 0.14.0.** Procedencia: etiqueta `testcontainers/ryuk:0.14.0` de Docker Hub (organización `testcontainers`), publicada en el repositorio `moby-ryuk` el 2025-09-26 (no es preliminar); digest del índice `sha256:7c1a8a9a…` (coincide con el SHA-256 del manifiesto bruto descargado); plataformas linux/amd64 `f0456560…` y linux/arm64 `79e2fbed…` (más ppc64le y 386). `RyukContainer` de Testcontainers 2.0.5 referencia `ryuk:0.14.0` (es su valor por defecto). Efectivamente ejecutada: el contenedor de la sesión real tuvo `Config.Image` y `Image` iguales al digest fijado, puerto 8080 enlazado solo a 127.0.0.1, el socket de Docker como único montaje y modo privilegiado (como lo crea Testcontainers); `PinnedTestImagesContractTest` (4/4) y `LoopbackOnlyContainerBindingIntegrationTest` pasan en la pasada completa; tras ella no quedaron contenedores propios. PostgreSQL, Temurin y las demás imágenes acreditadas no cambian. Retorno: restaurar `sha256:31b31269…` en las dos referencias.

**Evidencia reutilizada.** La prueba bidireccional (132 comprobaciones), la comparación Nginx A/B (51 sondas con cuerpos `{}` válidos), los controles N/M y la lista de 137 bibliotecas siguen siendo válidos: el cambio solo altera cómo se informa un cuerpo ilegible en la capa de errores HTTP; no toca el texto, el `intent_hash`, el JSONB ni las reglas de acceso, y las pruebas congeladas de esas garantías pasan en la pasada completa. Se rehizo: pasada completa, gates, imagen, escaneo y prueba de rollback.

**QA del candidato final.** Pasada completa 1400/1400 (377 s) sin pérdida de identidades y con los blobs del candidato idénticos antes y después (89 archivos); Auth 5/36/19 y Commercial 12/12 PASS; imagen del Dockerfile del repositorio endurecida (usuario 10001, solo lectura, `cap-drop ALL`, `no-new-privileges`) con la sonda HTTP real **17/17** (válido y espacios → 201, 6 formas ilegibles → 400 saneado, vacío → 400, anónimo → 401, login → 400 `INVALID_REQUEST`, ruta inexistente → 500 saneado congelado, sin categorías creadas por los rechazos); sin contenido de solicitud en el registro.

**Seguridad.** El JAR de la imagen final tiene las mismas 137 bibliotecas que el candidato anterior (0 diferencias): `tools.jackson.core` `jackson-core`/`jackson-databind` 3.1.10, ningún `jackson-core`/`jackson-databind` 2.x (B-28 preservada), Spring Framework 7.1.1, Security 7.2.1, Tomcat 11.0.30. Trivy 0.77.0 por digest, mismo comando y misma base (2026-12-21 13:07 UTC): imagen final **0 CRITICAL / 0 HIGH / 84 MEDIUM / 25 LOW**, idéntica a la del candidato anterior (109 hallazgos únicos, 0 nuevos); los 2 CRITICAL de Spring Framework (CVE-2026-47884/47890) siguen corregidos. La cifra de ≈ 88 bloqueantes totales sigue siendo una **estimación**, no un reescaneo integral ni una CI del candidato. **A-14: FAIL.**

**Rollback.** Sobre el árbol exportado del commit base, el parche del candidato final reproduce los blobs del candidato y su reversión restaura los de la base (prueba en el respaldo del cierre); ambas versiones siguen leyendo las operaciones persistidas por la otra (§5, sin cambios en esa garantía).
