# PREPROD-GATE-1 · P1 · B5b-0 — Preparación compatible previa a Spring Boot 4

Fecha: 2026-12-20 · Base: `master` `4704981e9bf9423aca681ee88ea3719b34e9ced8` · Rama: `feat/preprod-gate-1` · Plataforma **sin cambios**: Spring Boot 3.5.16 (Framework 6.2.19, Security 6.5.11, Jackson 2.21.10, Hibernate 6.6.53, Flyway 11.7.2, Testcontainers 1.21.4, Tomcat 10.1.63), Java 17, PostgreSQL 16 · Sin staging, commit, tags ni push.

## 1. Qué es y qué no es

B5b-0 es la etapa preparatoria propuesta en [B5a §11](PREPROD_GATE_1_B5A_SPRING_BOOT_4.md): cambios **compatibles con 3.5.16** que retiran riesgo antes del salto mayor. **No** actualiza Spring Boot, Jackson, Spring Security ni Testcontainers, **no** añade dependencias, **no** toca migraciones, contratos HTTP, lógica comercial, Auth/sesión, Nginx, imágenes productivas, workflows ni políticas. B5b-1 **no está autorizado**.

## 2. Estado inicial y respaldo

- HEAD `4704981e…`, rama `feat/preprod-gate-1` sin upstream, índice 0, stash 0, sin tags; las 34 entradas de `git status` y los **1723** archivos del árbol (SHA-256) coinciden con el estado final de B5a (`estado/arbol-final-sha256.txt`).
- Respaldos privados previos de B5a (evidencia y previo) verificados: 69 OK / 0 fallos y 11 OK / 0 fallos.
- Respaldo privado exclusivo nuevo, sin sobrescribir nada (fuera del repositorio): copia de `backend/src`, `pom.xml`, `Dockerfile`, runners de los gates y documentos a modificar (1036 archivos), inventario del árbol y línea base de Docker (imágenes, contenedores, volúmenes y redes, idéntica por Id a la del final de B5a), con manifiesto SHA-256.

## 3. Archivos modificados y justificación

| Archivo | Cambio | Justificación |
| --- | --- | --- |
| `backend/src/main/java/com/erppos/backend/erp/sales/application/usecase/ReceiptIntent.java` | `@JsonPropertyOrder` en `ReceiptIntent` (`receiptType`, `payload`) y en `Payload` (`documentType`, `billingSeriesId`, `customerName`, `customerDocument`) + Javadoc | R1/B-26: fija el orden que ya emitía 3.5.16 (orden de declaración) para que el texto hasheado no dependa del valor por defecto del serializador |
| `backend/src/main/java/com/erppos/backend/erp/security/adapter/security/SecurityConfig.java` | Bean `PathPatternRequestMatcherBuilderFactoryBean` + Javadoc | Security 6.5: los `requestMatchers(String…)` pasan a `PathPatternRequestMatcher` (por defecto en Security 7) en lugar de los deprecados Mvc/Ant. Reglas, métodos y permisos **sin cambios** |
| 15 clases de `backend/src/test` (`TestcontainersConfiguration`, `AbstractHttpIntegrationTest`, `AbstractSessionIntegrationTest`, `AuthSessionMigrationTest`, `BillingSeriesOptimisticConcurrencyMigrationIntegrationTest`, `CashCloseAttributionMigrationTest`, `CleanupHarness`, `CredentialMigrationIntegrationTest`, `FlywayHistoryContractIntegrationTest` (B5a), `SaleItemIdentitySnapshotMigrationTest`, `SaleOperationRecoveryMigrationTest`, `SalesListV2IntegrationTest`, `SensitiveActionMigrationIntegrationTest`, `UnitQuantityPolicyMigrationTest`, `LoopbackOnlyContainerBindingIntegrationTest`) | Solo la referencia de imagen: 17 literales `"postgres:16-alpine"` y `postgres:latest` → `TestImages.POSTGRES` (+ import) | B-23/H-B5a-5. Ninguna aserción cambia |
| `backend/src/test/java/com/erppos/backend/testcontainers/TestImages.java` | nuevo | Referencias únicas por digest (`POSTGRES`, `RYUK`) |
| `backend/src/test/resources/testcontainers.properties` | nuevo | `ryuk.container.image` por digest (mecanismo oficial de Testcontainers 1.x) |
| `backend/src/test/java/com/erppos/backend/testcontainers/PinnedTestImagesContractTest.java` | nuevo (4 pruebas) | Forma de los digests, Ryuk efectivo, ninguna prueba con etiqueta literal y, sobre Docker real, imágenes realmente ejecutadas y PostgreSQL 16.16 |
| `backend/src/test/java/com/erppos/backend/erp/sales/application/usecase/ReceiptIntentWireFormatTest.java` | nuevo (9 pruebas) | Fixtures heredados generados por la línea base: texto, bytes UTF-8, hash y JSONB, también bajo orden alfabético (simulación del valor por defecto de Jackson 3) |
| `backend/src/test/java/com/erppos/backend/integration/LegacyOperationReplayCompatibilityIntegrationTest.java` | nuevo (2 pruebas) | Replay de filas heredadas (hash y JSONB de la línea base) sobre servidor real y PostgreSQL |
| `backend/src/test/java/com/erppos/backend/integration/PathPatternRequestMatcherAdoptionIntegrationTest.java` | nuevo (1 prueba) | Inventario congelado de los matchers efectivos de la cadena |
| `frontend/e2e/qa/run-qa.mjs`, `frontend/e2e/qa/run-recovery.mjs` | `postgres:16-alpine` y `eclipse-temurin:17-jdk-jammy` → constantes por digest | B-23 en los gates oficiales (imágenes auxiliares); mismas identidades que acreditó B5a |
| Documentación: este informe, [QA](PREPROD_GATE_1_QA.md), [obligaciones](../deployment/PREPROD_GATE_1_OBLIGATIONS.md), `CURRENT_STATUS.md`, `DECISIONS_LOG.md` (D-035) | actualización | Registro de B5b-0; el informe de B5a no se reescribe |

`backend/src/main/resources` (incluidas V1–V34), `pom.xml`, `Dockerfile`s, Nginx, Angular, workflows y políticas: **sin cambios** en B5b-0.

## 4. JSON e `intent_hash`

**Contrato.** `intent_hash = SHA-256(origin + ":" + quoteId + ":" + json.writeValueAsString(ReceiptIntent))` (`SaleOperationApplicationService.prepare`); en cada repetición se recalcula y se compara con el almacenado. `receipt_intent` se guarda en **JSONB**, que reordena las claves: el texto persistido **no** es el texto hasheado, de modo que el hash solo se reproduce si el serializador emite exactamente el mismo texto. `request_hash` (`SaleRequestIdentity`) es canónico y no usa JSON.

**Objetos que intervienen en el hash:** solo `ReceiptIntent` y su `Payload` anidado; todos sus campos son `String`/`Long` (sin `BigDecimal`, fechas ni escalas monetarias en el texto hasheado). `command_snapshot` no interviene en el hash; su forma sigue congelada por las pruebas de B5a (B-26).

**Mecanismo.** `@JsonPropertyOrder` local a los dos tipos, con el orden observado en la línea base (orden de declaración). Sin canonicalización global, sin cambios en la configuración de Jackson, sin tocar el algoritmo ni el protocolo de idempotencia. Con Jackson 2.21.10 el texto emitido es **idéntico** al anterior (mismo orden).

**Fixtures heredados** (generados por una sonda sobre una copia de la línea base 3.5.16: Jackson 2.21.10, `SORT_PROPERTIES_ALPHABETICALLY=false`, mismo flujo que producción):

| Caso | `intent_hash` heredado |
| --- | --- |
| TICKET (sin payload) | `2945b8b75a979aec80c9ea683c297e7697836a4b633336222904888a4c26e662` (= literal de B5a) |
| RECEIPT, serie 990001 | `630a34916911602e49b4b0c89ec8c32a6c6e474c99b05c6b1e62b634caed1cad` |
| INVOICE, serie 990002, texto no ASCII y comillas escapadas | `fe1996e027bb236623fdf3f1d4559f80c8fc45d314a7a890ee7e32d0334566c2` |
| RECEIPT con nulos | `9eea271f5601ad2448474df57de9d7568059a02102885b6033c6672f93350d27` |

`ReceiptIntentWireFormatTest` comprueba el texto, los bytes UTF-8 (hex) y el hash de cada caso con el mapper por defecto **y** con un mapper con `SORT_PROPERTIES_ALPHABETICALLY` (el valor por defecto de Jackson 3), además de la lectura del JSONB heredado; un control sin anotación demuestra que el arnés sí detecta el reordenamiento. `LegacyOperationReplayCompatibilityIntegrationTest` reescribe por SQL tres operaciones con el `intent_hash` y el `receipt_intent` heredados y las repite con un JSON de cliente desordenado y con espacios: 201 `PREPARED`, sin reescribir la fila; otra identidad da 409 `OPERATION_CONTENT_MISMATCH`, y una fila hasheada sobre el texto alfabético (`58344b10…`) también da 409.

**Límite honesto.** Que `@JsonPropertyOrder` siga mandando en Jackson 3 (cuyas anotaciones continúan en `com.fasterxml.jackson.annotation`) es una **hipótesis** hasta B5b-1; la simulación alfabética de Jackson 2 lo respalda, pero B-26 solo se cierra con texto, hash y lectura bidireccional comprobados con el jar 4.x.

## 5. Spring Security: `PathPatternRequestMatcher`

**Inventario** (todos los matchers de autorización de la única `SecurityFilterChain`, leídos de `RequestMatcherDelegatingAuthorizationManager`):

| Regla | Línea base (3.5.16 sin bean) | Candidato B5b-0 |
| --- | --- | --- |
| `dispatcherTypeMatchers(ERROR)` | `DispatcherTypeRequestMatcher` | igual |
| `/api/v1/auth/login`, `/api/v1/auth/credential/discard`, `/actuator/health`, `/api/v1/health`, `/api/v1/health/**` | `DeferredRequestMatcher [Mvc …, Ant …]` (deprecados) | `PathPatternRequestMatcher` (mismo patrón) |
| `GET /api/v1/storefront/**` | `DeferredRequestMatcher` | `PathPatternRequestMatcher` `GET` |
| `anyRequest()` | `AnyRequestMatcher` (denegación/autenticación por defecto) | igual |

Mismos patrones, mismos métodos, mismos permisos y misma denegación por defecto; no se añadió ningún patrón. `AuthHttp` (filtro de sesión, `AntPathMatcher` de `spring-core` sobre la URI cruda) **no se modifica**: no es un API deprecado de Security y cambiarlo alteraría decisiones de la capa de sesión; su divergencia conocida sigue congelada y es del lado seguro: `GET /api/v1/%68ealth` es «protegida» para `AuthHttp` (más estricto, URI cruda) y la permite Security porque decodifica `/api/v1/health`, un recurso público (200 en servidor directo y a través de Nginx, igual en línea base y candidato); ninguna variante amplía el acceso a un recurso protegido. Cookies, sesión, revocación, CSRF (`csrfRequired()`, matcher propio) y CORS no cambian.

**Evidencia de equivalencia.**

- `PathPatternRequestMatcherAdoptionIntegrationTest`: inventario congelado (7 entradas). Sobre la línea base la misma lectura devuelve `DeferredRequestMatcher [Mvc … Ant …]`.
- Servidor real (Tomcat, sin MockMvc): `PublicRouteParityIntegrationTest` (51 sondas: barras finales, dobles barras, `;`, `.`/`..`, mayúsculas, codificación `%2e`/`%2f`/`%68`, métodos no permitidos) y `RoleAuthorizationMatrixIntegrationTest` (60 decisiones) **sin cambios de expectativa** y en verde.
- Control N4 (retirar el bean): solo falla el inventario estructural; las 51 sondas y las 60 decisiones siguen en verde con los matchers deprecados → equivalencia de comportamiento demostrada en ambos sentidos.
- **A/B a través del Nginx productivo local** (imagen `nginx:1.31.11-alpine@sha256:05bbdd39…` del `frontend/Dockerfile`, `nginx.production*.conf` y fragmentos reales, sin root, sistema de archivos de solo lectura, TLS **sintético**, backend real en `eclipse-temurin@sha256:beabb759…` y PostgreSQL por digest, red Docker efímera): las 51 sondas con el jar de la línea base y con el candidato dan **tablas idénticas (0 diferencias)** y **0 violaciones** (ningún destino protegido devolvió 2xx con JSON de la API). A través de Nginx, `/actuator/*`, `/error` y rutas no API las sirve la SPA (Nginx no las proxifica); los destinos protegidos responden 401/400.
- Gate oficial Auth (5/36/19) con el candidato (§8).

## 6. APIs deprecadas

Compilación con `-Dmaven.compiler.showDeprecation=true -Dmaven.compiler.showWarnings=true` de línea base y candidato:

| Clase | Elemento | Decisión |
| --- | --- | --- |
| **Relevante para Boot 4, tratada** | Selección implícita de `MvcRequestMatcher`/`AntPathRequestMatcher` en `requestMatchers(String…)` (deprecados en Security 6.5, retirados en 7) | Sustituida por `PathPatternRequestMatcher` (§5) |
| **Relevante para Boot 4, sin alternativa en 3.5** | `@AutoConfigureMockMvc` y `MockMvcPrint` (cambian de paquete en Boot 4); imports `com.fasterxml.jackson.databind` (Jackson 3 usa `tools.jackson`) | B5b-1 (adaptación mecánica). Adelantarlos exigiría dependencias de compatibilidad, prohibido en B5b-0 |
| **Aviso sin impacto** | `CompanyBillingProfileRequest.certificatePath()/certificatePassword()` (`@Deprecated` interno) usados por `BillingCompanyProfileController` (4 avisos) y «`@Deprecated` annotation has no effect» (2) | Contrato propio de facturación, independiente de Boot 4; no se toca |
| **Introducida y retirada en B5b-0** | `TestcontainersConfiguration.getRyukImage()` en la primera versión de `PinnedTestImagesContractTest` | Sustituida por `getEnvVarOrProperty("ryuk.container.image", null)` (no deprecada) antes de la pasada final; compilación de pruebas con **0 avisos** |
| **Limpieza opcional registrada** | `lombok` configurado sin uso (H-B5a-3) | Se mantiene; B5b-2/B5c |

Uso de API deprecada de Spring/Jackson/Hibernate/Testcontainers en `main` y en `test`: **0** (línea base y candidato final).

## 7. Imágenes de prueba (B-23)

| Uso | Referencia fijada | Identidad comprobada | Plataformas del índice |
| --- | --- | --- | --- |
| PostgreSQL de Testcontainers (17 contenedores en 15 clases + `TestcontainersConfiguration`) y de los gates Auth/Commercial | `postgres@sha256:e7642ac3e515e24afb33f63eb6a21f3326e4c0ae6110129f5ef206ee48502c93` | Docker Hub `library/postgres`, etiquetas `16-alpine` y `16.16-alpine` (2026-12-20); `PG_VERSION=16.16`, Alpine 3.25.1; mismo Id que registró el gate Commercial de B5a | `linux/amd64` `sha256:a21b89cba8b1…`, `linux/arm64/v8` `sha256:0c39272ad29a…` (y demás del índice oficial) |
| Ryuk (reaper de Testcontainers 1.21.4) | `testcontainers/ryuk@sha256:dd3f023a6ed7015b3f95a49ccd65a2daf0c56e681422c12952b19a810dfa6298` | Docker Hub `testcontainers/ryuk`, etiqueta `0.12.0` (la que usa 1.21.4 por defecto) | `linux/amd64` `sha256:23bdf8a389b2…`, `linux/arm64` `sha256:182a99ea9312…` |
| Java de los gates (backend E2E) | `eclipse-temurin@sha256:beabb759e6f9653c843958d1d1f5cecb881dfb85aa6081e2bef099ab1260344e` | `eclipse-temurin:17-jdk-jammy` **tal como lo usó B5a** (`JAVA_VERSION=jdk-17.0.19+10`, Ubuntu 22.04) | `linux/amd64` `sha256:004fc99f69bf…`, `linux/arm64/v8` `sha256:23300419b10e…` |

- **Equivalencia con B5a:** mismas imágenes que ejecutó B5a; no se cambiaron variantes ni versiones. La etiqueta `17-jdk-jammy` apunta hoy en el registro a otra imagen (`sha256:163b4478…`); fijar el digest **evita** ese cambio silencioso. `TestcontainersConfiguration` (solo la usa el lanzador de desarrollo `TestBackendApplication`) pasa de `postgres:latest` (PostgreSQL 18 en este host) a PostgreSQL 16.16: **decisión explícita** para alinear el desarrollo local con PostgreSQL 16 (B-23); se señala al propietario.
- **Funciona en local y en CI futura:** son digests de índice multiplataforma de Docker Hub; Testcontainers 1.21.4 aplica `ryuk.container.image` desde el classpath (registra el `WARN` de `ConfigurationFileImageNameSubstitutor`, esperado). Inventario de cada pasada completa (líneas «Creating container for image» de Testcontainers, contrastadas con `docker events`): 18 contenedores `postgres@sha256:e7642ac3…` y 1 `testcontainers/ryuk@sha256:dd3f023a…`, ninguno por etiqueta. **No acreditado en CI** (sin push).
- Imagen productiva de PostgreSQL, Alpine en producción, `backend/Dockerfile` y `frontend/Dockerfile`: **sin cambios**. Las imágenes del Dockerfile del runner (`node`, `playwright`) ya estaban fijadas por digest.

### Procedimiento de actualización de digests

1. Lote propio y autorizado; nunca junto con otro cambio funcional.
2. Resolver la etiqueta **exacta de parche** deseada (p. ej. `postgres:16.17-alpine`) con `docker buildx imagetools inspect <imagen>:<etiqueta>`; registrar el digest del índice, las plataformas y la fecha. Comprobar la procedencia (repositorio oficial o del proyecto Testcontainers) y la versión dentro de la imagen (`PG_VERSION`, `JAVA_VERSION`, etiqueta de Ryuk).
3. Sustituir el digest en `TestImages.java` (y `testcontainers.properties` para Ryuk) y en las constantes de `run-qa.mjs`/`run-recovery.mjs`, **en el mismo cambio**; ajustar la versión esperada en `PinnedTestImagesContractTest` si cambia el parche de PostgreSQL.
4. Ejecutar `PinnedTestImagesContractTest`, la verificación oficial completa y los gates; comparar identidades de prueba.
5. Al pasar a Testcontainers 2 (B5b-1): registrar el digest de **Ryuk 0.13.0** por este mismo procedimiento.

## 8. QA y controles negativos

Comandos oficiales en el host local (Windows 11, Docker Desktop 29.9.2 con almacén containerd, Temurin 17.0.18, Maven Wrapper sin conexión), con `DB_USERNAME`/`DB_PASSWORD` retiradas.

| Validación | Resultado |
| --- | --- |
| `./mvnw -o clean verify "-DargLine=-Dserver.address=127.0.0.1"` — candidato final congelado | `BUILD SUCCESS`, **1389** pruebas, 0 fallos / 0 errores / 0 omitidas, 137 clases, 368 s (una primera pasada, antes de retirar `getRyukImage()` de una prueba nueva, dio el mismo resultado: 1389, 360 s) |
| Comparación por identidad con B5a L1 (1373) | 0 identidades perdidas, 0 con estado cambiado, **16 nuevas** (todas PASS); el archivo de identidades de la pasada final es idéntico al de la primera (`aac3472d…`) |
| 18 pruebas de caracterización de B5a | PASS (sin cambios de aserción; solo la referencia de imagen en `FlywayHistoryContract…`) |
| Hash, replay heredado, matriz de roles (60), 51 rutas públicas, contratos HTTP/JSON, `Page`, multipart | PASS (dentro de la pasada completa) |
| PostgreSQL 16.16 y V1–V34 con checksums intactos | PASS (`PinnedTestImagesContractTest`, `FlywayHistoryContractIntegrationTest`: 34 checksums); `git diff` de `db/migration` vacío |
| Identidad del artefacto | JAR candidato frente a línea base: los **121** JAR de `BOOT-INF/lib` idénticos byte a byte (y mismos nombres que el candidato de B5a); solo cambian 3 entradas: `ReceiptIntent.class`, `ReceiptIntent$Payload.class`, `SecurityConfig.class` |
| A/B por Nginx productivo (51 sondas) | 0 diferencias, 0 violaciones (§5) |
| Gate Auth (`qa-toolchain launch auth`) | **PASS**: 5 PASS / 0 FAIL / 0 SKIPPED, setup 1, seguridad 36, hipótesis 19 (281 s); PostgreSQL y Java resueltos desde los digests fijados y ejecutados por Id |
| Gate Commercial (`qa-toolchain launch recovery`) | **PASS** 12/12 (164 s); `summary.versions.images`: postgres `sha256:e7642ac3…`, java `sha256:beabb759…` (las mismas de B5a); revisión `4704981e…` `dirty:true` |
| Autoprueba de los runners (`node --test "e2e/qa/*.test.mjs"`) | 217/217 con Node 22.23.4 |

**Controles negativos** (copia temporal idéntica al candidato; cada mutación se aplica, se ejecutan solo las clases que deben detectarla y se restaura; el árbol queda idéntico al candidato):

| Mutación | Detección |
| --- | --- |
| N1: retirar ambas `@JsonPropertyOrder` | `ReceiptIntentWireFormatTest` 4 fallos (simulación alfabética). Con Jackson 2 el texto no cambia, por eso replay y protocolo siguen en verde: la anotación protege el salto, no el presente |
| N2: invertir el orden de `ReceiptIntent` | WireFormat 4, LegacyReplay 1, OperationProtocol 3 fallos |
| N3: invertir el orden de `Payload` | WireFormat 3, LegacyReplay 1, OperationProtocol 1 fallos |
| N4: retirar el bean PathPattern | Inventario estructural falla; 51 sondas y 60 decisiones en verde (equivalencia) |
| N5: storefront para todos los métodos | Inventario + tabla de paridad (POST/PUT/OPTIONS de storefront 401 → 404) |
| N6: `anyRequest().permitAll()` | Paridad 2 fallos (`/actuator/info` anónimo → 500) + matriz de roles (anónimo 403 en lugar de 401) |
| N7: etiqueta móvil en una clase | `PinnedTestImagesContractTest` 1 fallo |
| N8: Ryuk por etiqueta | `PinnedTestImagesContractTest` 2 fallos |
| M1–M10 de B5a sobre el candidato B5b-0 (M1 adaptado: `alphabetic = true` en lugar del orden explícito) | **10/10 detectadas** por fallo de aserción (M1 3, M2 1, M3 1, M4 1, M5 1, M6 1, M7 1, M8 1, M9 5, M10 1 pruebas fallidas); ninguna por error de compilación |

N7 y N8 se repitieron tras retirar `getRyukImage()` (mismo resultado). Todas las detecciones son fallos de aserción, no errores de compilación.

## 9. Hallazgos

| Id | Estado tras B5b-0 |
| --- | --- |
| H-B5a-1 (errores de cliente en 500 genérico) | **Persistente**, sin cambios (B-24) |
| H-B5a-2 (contenido sobrante tras el JSON aceptado) | **Persistente**, sin cambios (B-24) |
| H-B5a-3 (`lombok` sin uso) | **Persistente** (B5b-2/B5c) |
| H-B5a-4 (`GET /api/v1/pos/products/snapshot` → 500) | **Diagnosticado, no corregido:** la sonda de B5a omitía el parámetro obligatorio `productIds`. Reproducido sobre la línea base: sin `productIds` → `MissingServletRequestParameterException`, sin `warehouseId` → ídem, `productIds=abc` → `MethodArgumentTypeMismatchException`; las tres terminan en el 500 genérico de `GlobalExceptionHandler` (misma familia que H-B5a-1). Con parámetros válidos responde **200** (cubierto por `CheckoutConfirmationIntegrationTest#snapshotIsReadOnlyAndUsesExistingPosPermissions`). No es un defecto del endpoint; su corrección es la decisión de B-24 |
| H-B5a-5 (imágenes de prueba con etiqueta móvil) | **Corregido en local** (B-23): todas por digest; CI pendiente |
| Nuevos | Ninguno. Observación: a través de Nginx, `GET /api/v1/health/x` y variantes también terminan en 500 genérico (H-B5a-1), igual en línea base y candidato |

## 10. Limitaciones y obligaciones

- Solo host local (Windows + Docker Desktop, almacén containerd); **sin CI oficial** (sin push ni PR): B-27.
- B-26 no se cierra: falta comprobar con el jar 4.x texto, hash y lectura bidireccional (B5b-1).
- Los efectos de Jackson 3, Security 7, Tomcat 11, Hibernate 7 y Testcontainers 2 siguen siendo **hipótesis** de B5a; B5b-0 no los acredita.
- La renovación de digests es manual (procedimiento §7); ningún mecanismo automático la vigila.
- El A/B por Nginx usa TLS y origen sintéticos y un `index.html` sintético (la SPA real no interviene en las rutas de la API).

## 11. Clasificación

- **B5b-0: PASS (local).** Se cumplen en local los criterios de salida de B5b-0 de B5a §11.2: 1373 identidades previas en verde más 16 nuevas, M1–M10 (M1 adaptado) detectadas, tabla de 51 rutas sin cambios, texto y hash heredados idénticos, 0 usos de API deprecada y gates verdes. No es CLOSED: falta la CI oficial (B-27) y la revisión independiente.
- **A-14:** FAIL (sin cambios). **P1:** PARTIAL. **PREPROD-GATE-1:** abierta; producción no está lista.
- B-23: implementado en local (CI pendiente). B-26 y B-27: abiertos.

## 12. Propuesta de B5b-1 (no ejecutada; requiere autorización expresa)

**Versión candidata:** Spring Boot **4.2.1** (Framework 7.1.1, Security 7.2.1, Jackson 3.1.9, Hibernate 7.4.18, Flyway 12.11.0, Tomcat 11.0.30, Testcontainers 2.0.5); **plan B 4.1.4**. Fechas de soporte por confirmar en spring.io (B-25).

**Alcance:** el de [B5a §11.2](PREPROD_GATE_1_B5A_SPRING_BOOT_4.md) (parent, starters, retirada de pins, Jackson 3 nativo, Testcontainers 2 con Ryuk 0.13.0 por digest, paquetes nuevos de pruebas), con el orden interno allí descrito.

**Aceptación (además de B5a §11.4):**

1. `ReceiptIntentWireFormatTest` y `LegacyOperationReplayCompatibilityIntegrationTest` **sin cambios de expectativa** con Jackson 3 nativo (sin `spring-boot-jackson2`): mismo texto, mismos bytes y mismos cuatro hashes heredados.
2. Prueba bidireccional nueva: filas escritas por el jar 4.x se repiten con el jar 3.5.16 (rollback) y viceversa (B-26).
3. `PathPatternRequestMatcherAdoptionIntegrationTest`: mismo inventario **sin** el bean (PathPattern por defecto en Security 7); el bean se retira solo si el inventario no cambia. 51 sondas y 60 decisiones sin cambios; A/B por Nginx idéntico.
4. `PinnedTestImagesContractTest` en verde con Ryuk 0.13.0 por digest; ninguna etiqueta móvil.
5. Identidades: las 1389 de B5b-0 sin pérdidas ni cambios de estado; V1–V34 con los mismos checksums; gates Auth y Commercial verdes; CI oficial verde antes de integrar.

**Rollback:** el lote es de código y dependencias, sin migraciones; revertir el lote (operación Git con autorización propia) devuelve a B5b-0, que es válido por sí mismo en 3.5.16. Con la prueba bidireccional, las operaciones de ensayo escritas por 4.x siguen siendo legibles por 3.5.16; sin datos reales basta recrear la base de ensayo.

## 13. Evidencia y reversión

- Evidencia sanitizada (respaldo privado fuera del repositorio): informe, parche, blobs (SHA-256 físico e identificador Git), fixtures y sonda, mutaciones, identidades de prueba, resúmenes de la verificación y de los gates, A/B por Nginx, herramientas, rollback y `MANIFEST.sha256` verificado. Respaldo previo: privado, fuera del repositorio.
- **Reversión de B5b-0** (sin operaciones Git): restaurar desde el respaldo previo `ReceiptIntent.java`, `SecurityConfig.java`, las 15 clases de prueba y los dos runners, y retirar los 6 archivos nuevos; el resultado es idéntico byte a byte al estado final de B5a.
