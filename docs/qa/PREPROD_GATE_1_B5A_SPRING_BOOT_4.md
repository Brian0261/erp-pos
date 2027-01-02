# PREPROD-GATE-1 · P1 · B5a — Caracterización y preparación de la migración a Spring Boot 4

Estado (2026-12-20): **B5a PASS (local)** (§10). Este lote **no migra**: Spring Boot, Java, PostgreSQL, Angular, dependencias, BOM, imágenes y configuración de ejecución siguen **sin cambios**. Solo añade pruebas de caracterización (sobre 3.5.16), esta documentación y evidencia. **A-14 sigue FAIL, P1 PARTIAL y PREPROD-GATE-1 abierta**; B5a no aprueba excepciones, VEX, reclasificaciones ni cambios de política. Las operaciones Git no se ejecutaron (sin staging, commit, push, PR, merge ni tags).

Documentos relacionados: [QA §5.12](PREPROD_GATE_1_QA.md) · dossier B1 (interno, no publicado) · [obligaciones](../deployment/PREPROD_GATE_1_OBLIGATIONS.md) (B-23…B-27) · [DECISIONS_LOG D-034](../ai/DECISIONS_LOG.md).

## 1. Qué es y qué no es

Objetivo: dejar una **línea base reproducible del comportamiento actual** (Spring Boot 3.5.16) antes de una actualización mayor, y una propuesta fundamentada para B5b. «Comprobado» = leído en la fuente oficial o ejecutado aquí; «hipótesis» = se deduce de la documentación y **no** se ejecutó: las pruebas nuevas existen precisamente para convertirlas en hechos en B5b.

## 2. Fuentes (consultadas 2026-12-20; datos descargados tratados como no confiables)

| Fuente | Qué se verificó |
| --- | --- |
| spring.io (Spring Boot, avisos CVE-2026-47884 y CVE-2026-47890) | **4.2.1** es la última versión; Boot 4.2 exige Java 17–27, Maven 3.6.3+, Servlet 6.1/Tomcat 11, Framework ≥ 7.1.0. Los dos avisos de Spring MVC afectan a Framework 6.2.0–6.2.19 y 7.0.0–7.0.8; la corrección **OSS** es 7.0.9 (6.2.20 y 7.0.8.1 solo comerciales) |
| BOM publicados en Maven Central (3.5.16, 4.0.11, 4.1.4, 4.2.1) | Versiones gestionadas (tabla §3). Framework: 3.5.16 → 6.2.19 (afectada); 4.0.11 y 4.1.4 → 7.0.12; **4.2.1 → 7.1.1** (todas ≥ 7.0.9) |
| Wiki de Spring Boot (guía de migración 4.0; notas de versión 4.0, 4.1 y 4.2) | Starters nuevos, Jackson 3, `@MockBean`/`@SpyBean` eliminados, `MockMvc`/`TestRestTemplate` ya no automáticos en `@SpringBootTest`, forwarded headers unificados (4.2), `RestTemplate` deprecado (4.2). Las páginas «4.1/4.2 Migration Guide» no existen (devuelven la portada): sus notas de actualización están en las notas de versión |
| Notas de Spring Framework 7.0 y 7.1; guía «Preparing for 7.0» de Spring Security 6.5 | `HandlerMappingIntrospector` eliminado (7.1), MIME más estricto (7.1), `PathPatternRequestMatcher` por defecto (Security 7), bean de ensayo `PathPatternRequestMatcherBuilderFactoryBean` en 6.5 |
| Guía de migración de Jackson 3 | Cambios de valores por defecto (ver riesgo R1) |
| Guía de migración de Hibernate 7.0; notas de Flyway; notas de Testcontainers 2.0.0 | Sin cambio incompatible de Flyway 12 para código abierto/PostgreSQL (solo CLI, análisis de código y Redgate); Testcontainers 2: módulos con prefijo, clases reubicadas, JUnit 4 retirado, Ryuk 0.13.0 |
| endoflife.date (**fuente secundaria**; la tabla de spring.io no es legible en HTML) | Soporte OSS: Boot 4.2 → 2027-12-31; 4.1 → 2027-07-31; **4.0 → 2026-12-31**; 3.5 terminó 2026-06-30. **El propietario debe confirmarlo en spring.io** |

No se actualizó ninguna dependencia ni se descargó ningún artefacto de Maven distinto de los BOM (POM de solo lectura) para esta investigación.

## 3. Matriz de compatibilidad (3.5.16 → candidato 4.2.1; plan B 4.1.4)

Versiones gestionadas por cada BOM (`<*.version>` de Maven Central):

| Componente | 3.5.16 (actual) | 4.0.11 | 4.1.4 | **4.2.1** |
| --- | --- | --- | --- | --- |
| Spring Framework | 6.2.19 | 7.0.12 | 7.0.12 | **7.1.1** |
| Spring Security | 6.5.11 | 7.0.10 | 7.1.4 | **7.2.1** |
| Spring Data | 2025.0.13 | 2025.1.10 | 2026.0.4 | **2026.1.1** |
| Hibernate ORM / Validator | 6.6.53 / 8.0.3 | 7.2.26 / 9.0.3 | 7.4.18 / 9.1.6 | **7.4.18 / 9.1.6** |
| Jakarta Servlet / Persistence / Validation | 6.0 / 3.1 / 3.0 | 6.1 / 3.2 / 3.1 | 6.1 / 3.2 / 3.1 | **6.1 / 3.2 / 3.1** |
| Flyway | 11.7.2 | 11.14.1 | 12.4.0 | **12.11.0** |
| Testcontainers | 1.21.4 | 2.0.5 | 2.0.5 | **2.0.5** |
| Tomcat | 10.1.55 (pin del proyecto: 10.1.63) | 11.0.30 | 11.0.30 | **11.0.30** |
| Jackson (databind) / jackson-2-bom | 2.21.4 (pin: 2.21.10) / — | 3.1.9 / 2.21.9 | 3.1.9 / 2.21.9 | **3.1.9 / 2.21.9** |
| HikariCP | 6.3.3 | 7.0.2 | 7.0.2 | **7.1.0** |
| PostgreSQL JDBC | 42.7.11 (pin: 42.7.15) | 42.7.15 | 42.7.15 | **42.7.15** |
| Netty | 4.1.135 (pin: 4.1.142) | 4.2.22 | 4.2.22 | **4.2.22** |
| JUnit Jupiter / Mockito / json-path | 5.12.2 / 5.17.0 / 2.9.0 | 6.0.3 / 5.20.0 / 2.10.0 | 6.0.3 / 5.23.0 / 2.10.0 | **6.1.3 / 5.24.0 / 3.0.0** |
| Logback / SLF4J | 1.5.34 / 2.0.18 | 1.5.38 / 2.0.20 | 1.5.38 / 2.0.20 | **1.6.8 / 2.0.20** |

Matriz por área (cobertura: «B5a» = prueba nueva de este lote; «existente» = ya en el repositorio y reutilizada sin cambios):

| # | Área | Cambio relevante | Archivos / funciones afectados | Cobertura | Adaptación prevista | Estado |
| --- | --- | --- | --- | --- | --- | --- |
| 1 | **Jackson 2 → 3** (`tools.jackson`; las anotaciones siguen en `com.fasterxml.jackson.annotation`) | Por defecto: orden alfabético de propiedades (`SORT_PROPERTIES_ALPHABETICALLY`), `WRITE_DATES_AS_TIMESTAMPS` desactivado, `FAIL_ON_TRAILING_TOKENS` activado, `FAIL_ON_NULL_FOR_PRIMITIVES` activado, `FAIL_ON_UNKNOWN_PROPERTIES` desactivado, enums por `toString()`. `ObjectMapper` → `JsonMapper`; `JsonNode`: `fields()`/`asText()` renombrados | `SaleOperationApplicationService` (`encode`/`decode` y **hash de intención**), `CommercialOperationCoordinationAdapter` (`readTree`, `path`, `asText`, `asLong`), `AuthErrorWriter` (`writeValue`); anotaciones en 5 archivos; 62 archivos de prueba con `com.fasterxml.jackson` | B5a: `OperationProtocolContract…`, `HttpJsonContractCharacterization…` | Fijar el orden con `@JsonPropertyOrder` **antes** del salto (compatible con 3.5.x); renombres mecánicos en pruebas; decidir `spring-boot-jackson2` (puente obsoleto) solo si no se puede conservar el texto | Comprobado en la guía; efecto en INKTOY = hipótesis (R1). 0 enums con `toString()` propio (grep) |
| 2 | **Spring Security 6.5 → 7** | `PathPatternRequestMatcher` por defecto; `AntPathRequestMatcher`/`MvcRequestMatcher` no soportados; redirecciones relativas; plantillas de anotaciones por defecto | `SecurityConfig` (`requestMatchers(String…)`, CSRF propio, CORS, orden de filtros), `AuthHttp` (`AntPathMatcher` propio sobre la URI cruda, usado por `SessionCookieAuthenticationFilter` y `RequestOriginGuardFilter`), 140 `@PreAuthorize` (solo `hasRole`/`hasAnyRole`) | B5a: `PublicRouteParity…`, `RoleAuthorizationMatrix…`; existentes: `AuthHttpContract`, `AuthRbacCors`, `Csrf*`, `SessionRotationCsrf`, `ApiSecurityHeaders` | Ensayar PathPattern en 3.5.x (bean de Security 6.5) y alinear `AuthHttp`; revisar `CsrfTokenRepository`/`RequestHandler` propios | Comprobado en la guía; efecto = hipótesis (R2) |
| 3 | **Spring Framework 6.2 → 7.x** | `HttpHeaders` ya no es `MultiValueMap`; opciones `trailingSlashMatch`/`suffixPatternMatch` retiradas; `HandlerMappingIntrospector` eliminado (7.1); `Accept` inválido → 406 (7.1); límite de profundidad de binding; `SpringExtension` con ámbito de método (`@Nested`); CVE-2026-47884/47890 **corregidas** (≥ 7.0.9) | 33 `@RestController` y 3 `@RestControllerAdvice` (`GlobalExceptionHandler`); `RecoverySessionQaPolicy` (`HttpMessageConverter`) | B5a: `HttpJsonContract…`, `PublicRouteParity…`; existente: `GlobalExceptionHandlerTest` | Aceptar de forma consciente y documentada cualquier cambio de estado en los errores congelados (H-B5a-1) | Comprobado en las notas; efecto = hipótesis |
| 4 | **Tomcat 10.1 → 11 / Servlet 6.1** | Quitar el pin `tomcat.version` (la versión gestionada 11.0.30 puede ser anterior a parches ya aplicados: reescanear); multipart y `use-relative-redirects` por defecto | `backend/pom.xml` (propiedades), `application.yaml` (multipart 10 MB), cookie `SameSite=Strict` en `AuthHttp.sessionCookie` | B5a: `MultipartLimitContract…`; existentes: `AuthHttpContract`, gates Auth | Reescaneo Trivy del backend tras el salto | Hipótesis |
| 5 | **Hibernate 6.6 → 7.4 / JPA 3.2** | Validaciones de modelo; `ddl-auto: validate` actúa de canario | 38 entidades: 37 `@GeneratedValue(IDENTITY)`, 37 `@Enumerated(STRING)`, 3 `@Version`; 0 convertidores, 0 `nativeQuery`, 0 `@Type`/`@JdbcTypeCode`/`@Where`/`@Formula`; la lógica comercial usa `JdbcTemplate` | B5a: `FlywayHistoryContract…` (arranque sobre V34); existentes: toda la suite de integración | Ninguna prevista; vigilar el arranque | Hipótesis (riesgo acotado) |
| 6 | **Flyway 11.7.2 → 12.x** | Sin cambio incompatible para código abierto/PostgreSQL en las notas; **`spring-boot-starter-flyway` es obligatorio** (sin él no migra) | `pom.xml` (`flyway-core` + `flyway-database-postgresql`), `application.yaml` (placeholders `harden_default_seed_users*`) | B5a: `FlywayHistoryContract…` (34 checksums, arranque sobre esquema existente, control de checksum alterado) | Añadir el starter; ejecutar el contrato de checksums | Comprobado (notas); checksums = hipótesis hasta ejecutar |
| 7 | **Testcontainers 1.21 → 2.0** | Módulos `testcontainers-postgresql` y `-junit-jupiter`; `PostgreSQLContainer` en `org.testcontainers.postgresql`; JUnit 4 retirado; **Ryuk 0.13.0 (imagen nueva)** | 17 pruebas con `org.testcontainers`, `TestcontainersConfiguration` (`postgres:latest`), SPI `CreateContainerCmdModifier` y clase sombreada `CreateContainerCmdImpl` (`LoopbackOnlyPortBindings`, 54+1 pruebas) | Existentes: `LoopbackOnly*` | Renombres mecánicos; **fijar imágenes por digest** (B-23) y registrar el digest de Ryuk 0.13.0 | Comprobado (notas) |
| 8 | **Pruebas de Boot** | `@AutoConfigureMockMvc`/`MockMvcPrint` cambian de paquete (18 archivos); `@SpringBootTest` ya no da `MockMvc`; `@MockBean`/`@SpyBean`: 0 usos; `@MockitoBean`/`@MockitoSpyBean`: 10; JUnit 6, Mockito 5.24, json-path 3.0 | `HttpFixtureSupport`/`AbstractHttpIntegrationTest` y 62 archivos con `MockMvc` | Existentes (1355) + 18 de B5a | Importes y starter `spring-boot-starter-webmvc-test`; el contenido de las aserciones **no** debe cambiar | Comprobado en la guía |
| 9 | **Starters y Maven** | `spring-boot-starter-web` → `-webmvc`; starters «classic» como paso intermedio; Surefire 3.6.1, Compiler 3.16 | `backend/pom.xml`; `lombok` configurado y **sin ningún `import lombok`** (hallazgo H-B5a-3) | `clean verify` completo | Cambio de coordenadas; usar `spring-boot-properties-migrator` | Comprobado |
| 10 | **Spring Data / `Page`** | Spring Data 2025.0 → 2026.1 | `GET /api/v1/products` y `/inventory/stocks` devuelven `Page` directo; Angular lee `content`, `totalElements`, `totalPages`, `size`, `number` | B5a: `HttpJsonContract…` congela el sobre completo (11 claves) | Si cambia el sobre, adaptar el contrato **o** fijar el modo de serialización | Hipótesis (R6) |
| 11 | **HikariCP 6.3 → 7.1; Hibernate Validator 8 → 9** | Pool y validación | `HikariConnectionBudget`, `AuthSessionPoolExhaustion` | Existentes | Ninguna prevista | Hipótesis |
| 12 | **Pins del `pom.xml`** (`tomcat`, `jackson-bom`, `netty`, `postgresql`) | Los pins de 3.5.x no aplican en 4.x (`jackson-bom` 2.x sobre Jackson 3 rompe el árbol) | `backend/pom.xml:35-38` | Reescaneo | Retirarlos y reescanear (los overrides de remediación se conservan solo si siguen siendo necesarios) | Comprobado (versiones) |
| 13 | **Dependencias sin gestión de Boot** | POI 5.2.5, AWS SDK 2.25.70 (`s3` + `url-connection-client`), `webp-imageio` 0.1.6, `bcprov` 1.87 (Argon2 de Security; 0 imports directos) | `ecommerce` (S3, WebP), importación XLSX, credenciales | Existentes (`Ecommerce*`, `ProductImport*`, `Credential*`) | Validar con Tomcat 11/Netty 4.2 | Hipótesis |
| 14 | **Java 17** | Boot 4.2 admite 17–27 | host de pruebas Temurin 17.0.18; imagen de runtime Temurin 17.0.21 (jammy) | — | Se mantiene; `jammy → noble` es lote aparte (D5) | Comprobado |

## 4. Riesgos priorizados para la migración

| Id | Riesgo | Por qué importa | Detector (B5a) |
| --- | --- | --- | --- |
| **R1** | **Hash de intención y JSON persistido.** `intent_hash = SHA-256(origen:quoteId:JSON(receiptIntent))` se calcula sobre el **texto** que emite el serializador. Si Jackson 3 ordena alfabéticamente (`payload` antes de `receiptType`), una operación PREPARED escrita antes del despliegue se rechazaría como `OPERATION_CONTENT_MISMATCH` al reintentarse | Cobro duplicado/incierto durante el despliegue; contrato de recuperación durable | `OperationProtocolContractIntegrationTest` (texto exacto, hash congelado, replay de fila «heredada», claves y tipos del `command_snapshot` que consume V32) |
| **R2** | **Paridad de rutas públicas.** `AuthHttp` usa `AntPathMatcher` sobre la URI cruda mientras `SecurityConfig` usa los matchers de Spring Security; Security 7 cambia a PathPattern. Se observó que `/api/v1/%68ealth` es público para Security (decodificado) pero «protegido» para `AuthHttp` | Un cambio de normalización podría abrir o cerrar rutas | `PublicRouteParityIntegrationTest` (51 variantes sobre servidor real) + `RoleAuthorizationMatrixIntegrationTest` (60 decisiones) |
| **R3** | Starter de Flyway ausente o checksums alterados | Sin starter no hay migración; un checksum distinto rompe el arranque con datos reales | `FlywayHistoryContractIntegrationTest` |
| **R4** | Cambio de defaults de Jackson en entradas (`FAIL_ON_TRAILING_TOKENS`) y salidas (fechas, nulos, orden) | Contrato del cliente Angular y de integradores | `HttpJsonContractCharacterizationIntegrationTest` |
| **R5** | Pérdida de overrides de seguridad al retirar pins (Tomcat/Netty/Jackson) | Regresión de CVE ya corregidas | Reescaneo Trivy tras el salto (B5b) |
| **R6** | Serialización directa de `Page` de Spring Data | Angular depende de 5 campos | `HttpJsonContract…` (sobre de 11 claves) |
| **R7** | Errores de cliente que hoy salen como 500 pueden cambiar de estado con Framework 7 | Cambia el contrato observable (a mejor, pero sin decidirlo) | `HttpJsonContract…`, `MultipartLimitContract…` |
| **R8** | Testcontainers 2 y etiquetas móviles de imagen | Pruebas no reproducibles; Ryuk nuevo | B-23 |

## 5. Línea base de QA (3.5.16)

Entorno: Windows 11 Pro 10.0.26300; Temurin 17.0.18; Maven 3.9.14 (wrapper, `-o`); Docker Desktop 29.9.2 (iniciado para B5a y detenido al terminar); `DB_USERNAME`/`DB_PASSWORD` retiradas solo del proceso lanzador. PostgreSQL de las pruebas: `postgres:16-alpine`, digest del índice `sha256:e7642ac3e515e24afb33f63eb6a21f3326e4c0ae6110129f5ef206ee48502c93` (PostgreSQL 16.16, Alpine 3.25.1). En este host esa etiqueta **no existía** (solo `16.16-alpine`); se descargó explícitamente por la etiqueta que usan las pruebas y **no** se sustituyó por otra (ver B-23); al terminar se eliminó esa imagen por su ID exacto (era el único recurso de Docker creado por B5a: contenedores, redes y volúmenes quedaron como al inicio y `postgres:16.16-alpine` se conserva). Testcontainers 1.21.4, Ryuk 0.12.0 (imagen local).

| Ejecución | Comando | Resultado | Duración |
| --- | --- | --- | --- |
| **L0 · línea base** (copia prístina del repositorio: 1035 archivos con 0 diferencias SHA-256; sin las pruebas nuevas) | `./mvnw -o clean verify "-DargLine=-Dserver.address=127.0.0.1"` | `BUILD SUCCESS` · **1355** pruebas · 0 fallos, 0 errores, 0 omitidas · 127 clases | 371 s |
| **L1 · candidato** (L0 + las 6 clases nuevas) | ídem | `BUILD SUCCESS` · **1373** pruebas · 0/0/0 · 133 clases | 382 s |
| Las 6 clases nuevas, solo | `./mvnw -o test -Dtest=<6 clases>` | 18/18 | 47 s |
| Controles negativos M1–M10 (copia `b5a-mut`) | `./mvnw -o test -Dtest=<clase>` por mutación | 10/10 detectadas por fallo de aserción | 21–40 s c/u |
| Gate oficial **Auth** (`qa-toolchain.mjs launch auth`, copia de ejecución de ruta corta, idéntica byte a byte: 1723 archivos, 0 diferencias; Node 22.23.4, pnpm 12.19.0) | ejecutor oficial | **PASS**: 5 PASS / 0 FAIL / 0 SKIPPED; preparación 1; seguridad **36**; hipótesis **19** (H-1, H-2) con cookies reales; limpieza PASS | 295 s |
| Gate oficial **Commercial** (`qa-toolchain.mjs launch recovery`, misma copia) | ejecutor oficial | **PASS**: **12/12**; aislamiento (`network:none`) y limpieza PASS; envío fiscal denegado | 168 s |

**Equivalencia con la línea base.** (1) Comparación **por identidad** (`clase#método`): las 1355 identidades de L0 siguen en PASS en L1, ninguna desaparece, se añaden 18 (`baseline-test-identities.txt` sha256 `0645f660…`, `cand-test-identities.txt` sha256 `e1b77bb0…`). (2) El artefacto de producción no cambia: el agregado SHA-256 de `BOOT-INF/classes` (clases y recursos de la aplicación) es **idéntico** en L0 y L1 (`f927704f…`) y los 121 JAR de `BOOT-INF/lib` coinciden (Spring Boot 3.5.16, Framework 6.2.19, Security 6.5.11, Jackson 2.21.10, Hibernate 6.6.53, Flyway 11.7.2, HikariCP 6.3.3, Tomcat 10.1.63, PostgreSQL 42.7.15); el JAR en sí difiere solo por marcas de tiempo (`545fb8ad…` frente a `a72e8831…`). (3) `git diff HEAD -- backend/src/main` está vacío y `backend/pom.xml` y `backend/Dockerfile` conservan el SHA-256 del respaldo previo de B5a (candidato REMEDIATION/B4): B5a no modificó código funcional, `pom.xml`, `Dockerfile` ni configuración.

**Tipos de prueba** (no se usa el recuento absoluto como criterio): integración con MockMvc y PostgreSQL desechable (3 clases), integración con **servidor HTTP real** y cliente `java.net.http` (rutas públicas, multipart), contrato de migraciones con la API de Flyway sobre bases desechables, y **controles negativos por mutación** (no se cuentan como pruebas).

**Fallos.** Preexistentes: **0** en L0. Ambientales: ninguno en L0/L1 (el host solo exige `127.0.0.1` en el `argLine`, ya parte del comando oficial). Introducidos por B5a: ninguno en el código; durante la escritura de las pruebas nuevas hubo 6 ciclos de calibración de expectativas (observar → congelar con valores literales; p. ej. el replay devuelve 201 y no 200, el orden de `Allow` no es determinista y se compara como conjunto, el cierre de conexión del archivo de 10 MB + 1 KB se acepta como rechazo) y una primera versión de la prueba multipart se descartó por usar constantes no determinantes.

## 6. Pruebas nuevas (18) y regresiones que detectan

Seis clases en `backend/src/test/java/com/erppos/backend/integration/` (sin seguimiento de Git; **no** tocan código de producción). Todas esperan valores **literales** congelados desde el comportamiento observado en 3.5.16 (nunca derivados en la propia prueba), y los cambios de comportamiento previstos en B5b deben **revisarse** y no «regenerarse» sin decisión.

| Clase (pruebas) | Qué congela | Regresión que detecta |
| --- | --- | --- |
| `OperationProtocolContractIntegrationTest` (5) | Texto exacto del JSON de la intención y su `intent_hash` (hash literal de `POS:null:{"receiptType":"TICKET","payload":null}`), intención RECEIPT/INVOICE campo a campo en orden de declaración y normalizada, origen QUOTE, **replay de una operación persistida «por el despliegue anterior»** (se reescriben `intent_hash` y `receipt_intent` por SQL y la repetición devuelve el mismo 201; control negativo: otro importe → 409 `OPERATION_CONTENT_MISMATCH`), y el contrato del `command_snapshot` que consumen V32 y el detalle (`productId` numérico, `confirmedTotal` número, `receiptState`, `command` sin `source`) | Cambio del orden/nombres/tipos con que el serializador escribe la intención o el comando (R1) |
| `HttpJsonContractCharacterizationIntegrationTest` (5) | Forma JSON (nombres, tipos, nulos) de producto, almacén, cotización, caja, venta y stock; escalas numéricas por **texto crudo** (`10.50`, `2.000`); sobre `Page` de 11 claves y los 5 campos que lee Angular; leniencia de entrada (propiedad desconocida ignorada, **contenido sobrante tras el JSON aceptado**, cadena→`BigDecimal`, enum inválido → 400, `page=-1` acotado); errores 404/400/405/406/401 con cuerpo saneado; 7 errores de cliente que hoy terminan en 500 genérico sin filtrar internos | Cambio de defaults de Jackson (fechas, nulos, orden, trailing tokens), del sobre de `Page` o del estado de errores (R4, R6, R7) |
| `PublicRouteParityIntegrationTest` (2) | **51 sondas anónimas** sobre servidor real (HTTP, no `MockMvc`): variantes `//`, `;`, `%2e`, `%68`, mayúsculas, barra final, `..`, storefront GET vs mutaciones, login/discard, rutas protegidas. Tabla literal «estado + decisión del filtro público» e invariante: ninguna ruta protegida sirve contenido sin autenticar | Divergencia entre `AuthHttp` (`AntPathMatcher`), Spring Security (PathPattern en 7) y el firewall/Tomcat 11 (R2) |
| `RoleAuthorizationMatrixIntegrationTest` (1) | Matriz rol × ruta (ADMIN, SUPERVISOR, ALMACENERO, CAJERO y anónimo; 12 rutas, una o dos por cada uno de los 6 conjuntos de roles distintos de los 7 literales de `@PreAuthorize`; dos de ellos son el mismo conjunto en otro orden): 60 decisiones literales; el 403 no revela la expresión | Cambio en la semántica de `hasRole`/`hasAnyRole` o en el prefijo `ROLE_` (R2) |
| `FlywayHistoryContractIntegrationTest` (3) | Las **34 migraciones** con versión, tipo, script y checksum literales (V1 938196681 … V33 −1538103936, V34 917849558; `migrate()` ejecuta 34 y `validate()` pasa); arranque de la aplicación sobre un esquema V34 ya migrado **sin** tocar `flyway_schema_history`; **control negativo**: un checksum alterado (V17) hace fallar el arranque | Migración que cambia de checksum, starter de Flyway ausente, `validate` más estricto (R3) |
| `MultipartLimitContractIntegrationTest` (2) | Un archivo de 10 MB + 1 KB se rechaza **antes** de llegar al caso de uso (contador por proxy; el contenedor cierra la conexión o responde ≥ 400); uno inválido de 64 KB llega una vez y responde 500 genérico (congelado: H-B5a-1) | Cambio de límites de Tomcat 11/multipart o del orden de rechazo |

**Controles negativos (mutaciones).** En una copia de trabajo temporal (`b5a-mut`, **fuera** del repositorio) se aplicó una mutación a la vez sobre el código o la configuración, se ejecutaron solo las clases que deben detectarla y se restauró el archivo (el árbol final es idéntico, por SHA-256, al del candidato). Las 10 mutaciones fueron detectadas por **fallo de aserción** (no por error de compilación):

| Mutación | Simula | Resultado |
| --- | --- | --- |
| M1 `@JsonPropertyOrder(alphabetic = true)` en `ReceiptIntent` y `Payload` | Orden alfabético por defecto de Jackson 3 | **3 fallos** (hash del ticket, texto de RECEIPT/INVOICE, replay de operación heredada) |
| M2 `@JsonProperty("product_id")` en `productId` | Renombre de campo persistido | 1 fallo (contrato del `command_snapshot`) |
| M3 `@JsonFormat(shape = STRING)` en `confirmedTotal` | Cambio de tipo (número → cadena) | 1 fallo (`confirmedTotal` debe ser número) |
| M4 `spring.jackson.deserialization.fail-on-trailing-tokens: true` | Default de Jackson 3 | 1 fallo (leniencia: se esperaba 201 y se obtuvo 500) |
| M5 quitar `"/api/v1/health/**"` de `AuthHttp.PUBLIC_PATHS` | Divergencia de rutas públicas | 1 fallo (tabla de 51 decisiones) |
| M6 `@PreAuthorize("hasAnyRole('ADMIN','CAJERO')")` en `outbox-events` | Autorización más amplia | 1 fallo (matriz de roles) |
| M7 una línea de comentario en `V10__quotes_schema.sql` | Migración alterada | 1 fallo (historia de Flyway/checksum) |
| M8 límites multipart 10 MB → 50 MB | Límite de carga ampliado | 1 fallo (el archivo llegó al caso de uso) |
| M9 `write-dates-as-timestamps: true` | Default de fechas | **5 fallos** (todas las pruebas de forma JSON) |
| M10 `default-property-inclusion: non_null` | Omitir nulos | 1 fallo (forma de la cotización con `null`) |

Sin mutación, las 18 pruebas pasan (ejecución conjunta de las seis clases: 18/18, 47 s). Registro: carpeta `mutaciones/` del respaldo de evidencia de B5a (fuera del repositorio).

## 7. Hallazgos preexistentes (fuera de alcance; no se corrigen en B5a)

| Id | Hallazgo | Evidencia | Severidad | Acción sugerida |
| --- | --- | --- | --- | --- |
| H-B5a-1 | Errores de cliente terminan en **500 genérico** (`Unexpected error`, sin filtrar internos): JSON malformado, `Content-Type` no soportado, id no numérico, fecha inválida, JSON muy anidado, ruta autenticada inexistente, barra final, `Accept` inválido, archivo de importación inválido, `/actuator/health` sin actuator | `HttpJsonContract…#clientErrorsThatTodayEndAsGeneric500…`, `MultipartLimitContract…`, `PublicRouteParity…` (500 en `/api/v1/health/x`) | Baja–media (ruido operativo y de alertas; sin fuga de datos) | Fase de endurecimiento: mapear `HttpMessageNotReadable`, `HttpMediaTypeNotSupported`, `MethodArgumentTypeMismatch`, `NoResourceFound` a 400/415/404. Decidirlo **después** de B5b para no mezclar |
| H-B5a-2 | Contenido sobrante tras el JSON se acepta (201) | `…#lenientInputRulesOfTheCurrentSerializerAreCharacterized` | Baja | Decidir si se conserva al migrar (Jackson 3 lo rechaza por defecto) |
| H-B5a-3 | `lombok` configurado en `pom.xml` sin ningún uso | `grep import lombok` = 0 | Baja | Retirar en B5c |
| H-B5a-4 | `GET /api/v1/pos/products/snapshot` respondió **500** en una sonda sintética (no investigado; puede ser otra instancia de H-B5a-1, p. ej. un parámetro requerido ausente). Excluido de las pruebas para no congelar un comportamiento sin entender | Sonda desechable de B5a (`b5a-probe.txt`) | Por determinar | Investigar en un lote propio |
| H-B5a-5 | Imágenes de prueba con etiqueta móvil: `postgres:latest` (`TestcontainersConfiguration`) y `postgres:16-alpine` (14 archivos, uno de ellos el nuevo `FlywayHistoryContract…`). En este host la etiqueta `postgres:16-alpine` **no existía**; solo estaba `16.16-alpine` con un digest distinto del actual del registro | Ver §5 | Media (reproducibilidad) | B-23 |

## 8. Limitaciones

1. **Solo local.** Todo se ejecutó en el host (Windows 11 + Docker Desktop). La CI oficial de GitHub (Linux) **no** se ejecutó porque no hay push ni PR (B-27); sus resultados pueden diferir (p. ej. orden de `Allow`, comportamiento del firewall de Tomcat, EOL de los `.sql` si cambia el checkout: Flyway calcula el checksum por líneas, lo que se debe confirmar en CI).
2. **Caracterización, no norma.** Las pruebas nuevas congelan lo que el sistema **hace hoy**, incluidos defectos (H-B5a-1, H-B5a-2). Una diferencia en B5b es una señal que hay que **decidir**, no una prueba rota que se actualiza.
3. **Muestras, no exhaustivas.** 51 variantes de ruta y 12 rutas × 5 identidades (los 6 conjuntos de roles distintos que forman los 7 literales de `@PreAuthorize`, sin recorrer los 140 puntos de uso ni los métodos de escritura). Los controles negativos demuestran capacidad de detección para las mutaciones elegidas, no para cualquier regresión.
4. **Hipótesis sin ejecutar.** No se descargó ni ejecutó Spring Boot 4, Jackson 3, Security 7, Hibernate 7, Tomcat 11 ni Testcontainers 2 (solo se leyeron las fuentes oficiales y los BOM publicados). M1 simula el **orden alfabético** de Jackson 3 con una anotación; **no** prueba que Jackson 3 produzca ese texto en INKTOY. Lo que el repositorio ya demuestra es qué pruebas lo detectarían.
5. **Soporte.** Las fechas de fin de soporte de Boot/Framework provienen de una fuente secundaria (la tabla de spring.io no es legible en el HTML disponible): B-25.
6. **Cobertura aún faltante** (se recomienda en B5b-0, sin cambiar producción): serialización del `Page` con los parámetros de ordenación y de `@Version` ante colisión concurrente; contenido de `AuthErrorWriter` en las rutas de filtro (lo cubren `AuthHttpContract…` y los gates); prueba **bidireccional** de lectura de filas escritas por el jar nuevo con el viejo; MockMvc `HEAD`/`OPTIONS` por ruta; métodos de escritura de la matriz de roles; comportamiento ante `Accept`/`Content-Type` con parámetros.
7. **Rendimiento y carga** no se midieron (C3-A y C3-B siguen como en D-02). No se midió el arranque en frío de la imagen ni el consumo de memoria.
8. **Entorno compartido.** La copia de ejecución de los gates (ruta corta fuera del repositorio) es un recurso preexistente de fases anteriores; B5a solo lo sincronizó con el repositorio (byte a byte, 1723 archivos, 0 diferencias) y no lo borra.

## 9. Conservado sin cambios

A-14 **FAIL**; P1 **PARTIAL**; PREPROD-GATE-1 abierta; B1 PASS documental con sus pendientes (B-19…B-22, D1…D5 del dossier, evaluación específica de **CVE-2026-6653**, H25/H26/H28); B3 y B4 PASS (local); verificaciones reales de renovación TLS y coordinación del arranque (B-17, B-18); mediciones reales de RPO/RTO (C-01). **No** se aprobó ninguna excepción, VEX, reclasificación ni cambio de política; `policy.json`, `exceptions.json`, workflows, protecciones, secretos y credenciales reales no se tocaron.

## 10. Clasificación

**B5a: PASS (local), con límites explícitos.** Distinto de A-14, P1 y PREPROD-GATE-1, que no cambian.

Fundamento (cada punto con evidencia en este informe):

1. Estado inicial verificado y respaldo previo creado sin sobrescribir (QA §5.12; respaldo `…B5A-PRE-4704981`, 11 entradas, 0 fallos).
2. Investigación con fuentes oficiales y matriz de compatibilidad que separa lo **comprobado** (versiones de los BOM, guías, avisos de Spring) de la **hipótesis** (efecto concreto en INKTOY), §2–§4.
3. 18 pruebas de caracterización nuevas con valores literales y **10 controles negativos** detectados por fallo de aserción (§6).
4. Línea base oficial L0 en verde (1355), candidato L1 en verde (1373 por identidad, 0 perdidas) con el **mismo** artefacto de producción (clases y 121 JAR idénticos); gates oficiales Auth (5/36/19) y Commercial (12/12) en verde (§5).
5. Ningún cambio funcional, de dependencias, de configuración de ejecución ni de contrato; ninguna operación Git.

Por qué **no** es más que PASS (local) y **no** está CLOSED: la CI oficial no se ejecutó (B-27); las hipótesis de Jackson 3/Security 7/Tomcat 11/Hibernate 7 no se ejecutaron (se convertirán en hechos en B5b); los hallazgos H-B5a-1…5 siguen abiertos; y CLOSED exige los gates Git y de CI (AGENTS.md §11). **No** autoriza B5b ni ninguna migración: se detiene aquí a la espera de autorización expresa.

| Alcance | Estado |
| --- | --- |
| **B5a** (este lote) | **PASS (local)** |
| A-14 (puerta de escaneo) | **FAIL** (sin cambios) |
| P1 | **PARTIAL** (sin cambios) |
| PREPROD-GATE-1 | **abierta** |
| B1 / B3 / B4 | PASS documental / PASS (local) / PASS (local) (conservados) |
| B5b, B5c, B6, B7, P2–P6 | **no iniciados, no autorizados** |

## 11. Propuesta de ejecución de B5b (no ejecutada)

**Estado: propuesta. Nada de esto está autorizado ni se ejecutó.** Exige autorización expresa de B5b, y cada operación Git por separado.

### 11.1 Principios

1. **Dos pasos, no uno.** Primero se preparan, en 3.5.16 y con la misma batería, los cambios que son compatibles hacia atrás y retiran riesgo (B5b-0); después se hace el salto (B5b-1). Si B5b-1 falla, B5b-0 sigue siendo válido y reversible por separado.
2. **El contrato manda.** Las 18 pruebas B5a y las 1355 históricas no se tocan en su contenido; solo cambian importes, paquetes y coordenadas (adaptación mecánica). Una diferencia observable se resuelve **ajustando el código o la configuración de producción** hasta restaurar el comportamiento, o se eleva al propietario como cambio de contrato documentado; **nunca** relajando una aserción.
3. **Jackson 3 nativo, no puente permanente.** `spring-boot-jackson2` (obsoleto) solo se admite como instrumento de diagnóstico, nunca como solución, porque la detección de Jackson 2 desaparece en Framework 7.1/7.2.
4. **Sin datos productivos.** No hay base de datos productiva (instalación limpia); aun así el lote debe demostrar que el texto persistido de las intenciones y los snapshots es idéntico, para no crear una deuda de compatibilidad antes del primer cobro real.

### 11.2 Secuencia

| Etapa | Contenido | Entrada | Salida y criterio |
| --- | --- | --- | --- |
| **B5b-0** (en 3.5.16) | (a) Fijar de forma explícita el orden de `ReceiptIntent` y `Payload` (`@JsonPropertyOrder` en el orden actual) o un `JsonMapper` dedicado al texto hasheado: el texto y el hash **no cambian**; (b) ensayar el matcher PathPattern de Security 6.5 (`PathPatternRequestMatcherBuilderFactoryBean`) y alinear `AuthHttp` con él; (c) compilar con `-Xlint:deprecation` y retirar lo deprecado que Boot 4 elimina; (d) fijar por digest las imágenes de prueba (B-23) | B5a PASS; línea base 1355 + 18 | Mismas 1373 pruebas en verde; las mutaciones M1–M10 (adaptadas a los cambios de B5b-0) siguen siendo detectadas; tabla de 51 rutas **sin cambios** o con diferencias revisadas una a una |
| **B5b-1** (salto) | Parent 4.2.1 (plan B 4.1.4); retirar los pins `tomcat`/`jackson-bom`/`netty`/`postgresql`; starters `spring-boot-starter-webmvc`, `-flyway`, `-webmvc-test` (+ `-security-test` si procede); Testcontainers 2 (`testcontainers-postgresql`, `-junit-jupiter`); `tools.jackson` en main y pruebas; `@AutoConfigureMockMvc` y `MockMvcPrint` en su paquete nuevo | B5b-0 PASS | `clean verify` en verde; las 18 pruebas B5a sin cambio de expectativas; **primero** `FlywayHistoryContract…`, `OperationProtocolContract…` y `PublicRouteParity…` (detectan lo más caro) |
| **B5b-2** (limpieza, o B5c) | Retirar puentes y pins sobrantes, `lombok` sin uso (H-B5a-3) y `bcprov` si sigue sin importar; reescaneo Trivy del backend; `jammy → noble` solo en un lote aparte (D5) | B5b-1 PASS | Árbol de dependencias limpio de versiones forzadas; sin HIGH/CRITICAL de `spring-webmvc` |

Orden interno de B5b-1 (cada paso con compilación y su subconjunto de pruebas antes del siguiente): **1)** POM y starters → compilar main; **2)** Jackson (`SaleOperationApplicationService`, `CommercialOperationCoordinationAdapter`, `AuthErrorWriter`); **3)** arranque y Flyway sobre BD vacía y sobre BD V34; **4)** Security (`SecurityConfig`, `AuthHttp`, CSRF/CORS propios); **5)** JPA/Hibernate (`validate`); **6)** migración mecánica de las 62 clases de prueba; **7)** `clean verify`; **8)** gates oficiales.

### 11.3 Pruebas a repetir (no por recuento, sino por identidad)

- Las **1373** identidades (1355 históricas + 18 nuevas) con el comando oficial `./mvnw -o clean verify "-DargLine=-Dserver.address=127.0.0.1"` y comparación con la línea base (`test-identities.py`): ninguna puede pasar de PASS a otro estado, ninguna puede desaparecer.
- Gates oficiales **Auth** (5 PASS, 36 de seguridad, 19 hipótesis) y **Commercial** (12/12).
- Un contrato **bidireccional**: filas persistidas por el jar 3.5.16 se reproducen con el 4.2.1 (hecho en `OperationProtocolContract…`) y, para el rollback, filas escritas por el 4.2.1 se leen con el 3.5.16 (prueba que se añadiría en B5b).
- Reescaneo Trivy del backend (Framework ≥ 7.0.9 debe cerrar CVE-2026-47884 y CVE-2026-47890; **no** altera A-14 ni cambia la política) y arranque no-root de la imagen.
- Diff de contrato REST del frontend: `catalog.models.ts` e `inventory.models.ts` frente al sobre de `Page`; suite Angular solo si cambia el contrato.

### 11.4 Criterios de aceptación

1. 0 regresiones por identidad y 0 aserciones modificadas en las 18 + 1355 (salvo importes, paquetes y coordenadas).
2. `flyway validate` sin diferencias; V1–V34 con los mismos checksums; el esquema no cambia (ninguna migración nueva).
3. Mismos cuerpos, estados y cabeceras en las rutas del contrato; los cambios de estado de los errores congelados (H-B5a-1) se **listan** y los decide el propietario.
4. Gates Auth y Commercial verdes con el candidato congelado; CI oficial verde antes de integrar.
5. Trivy backend sin hallazgos HIGH/CRITICAL nuevos respecto a la línea base de B1 y sin los dos de Spring Framework.
6. Evidencia sanitizada archivada con manifiesto SHA-256.

### 11.5 Condiciones de parada

Detenerse y reportar `BLOCKED`/`FAIL` si: cambia el texto de `receipt_intent` o su `intent_hash` y no se puede restaurar con configuración; falla `flyway validate` o hace falta tocar una migración; una ruta protegida pasa a servir contenido anónimo o una pública a exigir sesión sin decisión; la autorización por rol difiere en cualquier celda de la matriz; aparece un HIGH/CRITICAL nuevo sin explicación; hay que modificar Angular, el contrato público de la API o el esquema; o para pasar una prueba habría que relajar una aserción.

### 11.6 Rollback

El lote es solo de código y configuración; el esquema no cambia. Rollback: revertir el lote (operación Git que también requeriría autorización), reconstruir con el digest de imagen anterior (jar `545fb8ad…`, `postgres` por digest sin cambio) y, si hubo filas escritas por el jar nuevo en entornos de ensayo, comprobar con la prueba bidireccional que el jar 3.5.16 las lee; en un entorno sin datos reales basta recrear la base de ensayo. Plan B si 4.2.x muestra regresiones no resolubles en B5b-1: 4.1.4 (soporte OSS hasta 2027-07-31, **fuente secundaria**).

### 11.7 Decisiones que quedan para el propietario

1. Confirmar en spring.io las fechas de soporte de 4.2 y 4.1 (fuente secundaria) y mantener 4.2.1 como destino (B-25).
2. ¿B5b-0 va como lote aparte (recomendado) o dentro de B5b?
3. Contrato de errores de cliente (H-B5a-1, B-24): decidir **después** de B5b si se corrigen los 500 genéricos y con qué estados.
4. Política de pruebas contra imágenes (B-23): fijar `postgres` por digest en las 15 clases y registrar el digest de Ryuk 0.13.0 en el salto a Testcontainers 2.

## 12. Archivos, evidencia y reversión

**Archivos de B5a** (sin seguimiento o modificados en el árbol de trabajo; ninguno staged ni commiteado):

| Archivo | Cambio | Justificación |
| --- | --- | --- |
| `backend/src/test/java/com/erppos/backend/integration/OperationProtocolContractIntegrationTest.java` | nuevo | Caracteriza protocolo de operación, `intent_hash` y snapshots (R1) |
| `…/HttpJsonContractCharacterizationIntegrationTest.java` | nuevo | Formas JSON, `Page`, leniencia y errores (R4, R6, R7) |
| `…/PublicRouteParityIntegrationTest.java` | nuevo | Paridad de rutas públicas sobre servidor real (R2) |
| `…/RoleAuthorizationMatrixIntegrationTest.java` | nuevo | Matriz de roles (R2) |
| `…/FlywayHistoryContractIntegrationTest.java` | nuevo | 34 checksums y arranque sobre V34 (R3) |
| `…/MultipartLimitContractIntegrationTest.java` | nuevo | Límite de carga (R7) |
| `docs/qa/PREPROD_GATE_1_B5A_SPRING_BOOT_4.md` | nuevo | Este informe |
| `docs/qa/PREPROD_GATE_1_QA.md` | §5.12, veredicto y hallazgos H-B5a-1…5 | Trazabilidad de QA |
| `docs/ai/CURRENT_STATUS.md` · `docs/ai/DECISIONS_LOG.md` (D-034) | entrada de estado y decisión | Historial de fases |
| `docs/deployment/PREPROD_GATE_1_OBLIGATIONS.md` | B-23…B-27 y resumen | Obligaciones nuevas |

No se tocó código de producción, `pom.xml`, `Dockerfile`, configuración, migraciones, frontend, workflows, políticas, secretos ni infraestructura. Los demás archivos copiados en el respaldo previo (`SECURITY_SCAN.md`, dossier B1, `pom.xml`) siguen idénticos por SHA-256.

**Evidencia** (fuera del repositorio, sin modificar originales, ACL restringida al usuario actual, con `MANIFEST.sha256` verificado): respaldo previo y respaldo de evidencia privados (informe, pruebas nuevas, parche de los documentos rastreados, blobs, mutaciones, resúmenes saneados de QA y de los gates, herramientas y reversión).

**Reversión.** Borrar las 6 clases de prueba y el informe nuevo, y restaurar los documentos modificados desde `files/` del respaldo previo (usar el respaldo previo y no `git checkout`: `CURRENT_STATUS.md` y `DECISIONS_LOG.md` llevan además cambios de lotes anteriores que **no** deben perderse). No hay cambios de datos, esquema ni configuración que revertir.
