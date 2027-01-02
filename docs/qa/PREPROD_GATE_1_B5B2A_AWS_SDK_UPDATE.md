# PREPROD-GATE-1 · P1 · B5b-2a — Actualización controlada de AWS SDK

Fecha: 2026-12-21 · Base: `074ad92819899fc5e2cd40e217cc82a49d982ab9` (B5b-1, PR #109 en borrador, sin cambios) · Worktree `feat/preprod-gate-1-b5b1` · AWS SDK for Java v2 **2.25.70 → 2.61.3** · Java 17, Spring Boot 4.2.1 y pines de Jackson (B-28) **sin cambios** · Sin staging, commit, push, PR, merge ni tags.

## 1. Qué es y qué no es

Actualización de los módulos AWS (`s3`, `url-connection-client` y sus transitivos, todos en la misma versión) y retirada de los clientes HTTP por defecto que la aplicación no usa. **No** toca lógica comercial, migraciones V1–V34, `application.yaml`, Dockerfiles, Nginx, Angular, workflows, políticas ni excepciones de seguridad; **no** sustituye `UNPROCESSABLE_ENTITY`, no retira Lombok, conserva `commons-lang3` y `bcprov`, y **no** inicia B5b-2b, B5c, B6, B7 ni P2–P6. Un PASS local no declara R-1 remediado ni A-14 aprobado.

## 2. Selección de versión

| Versión | Maven Central | `jackson-core` sombreado (artefacto real) | Base Java de Trivy (2026-12-21 01:02 UTC) |
| --- | --- | --- | --- |
| 2.25.70 (línea base) | sí | 2.15.2 | indexada |
| **2.61.3 (elegida)** | sí (2026-12-17) | **2.21.8** | **indexada** (SHA-1 oficial) |
| 2.61.4 | sí (2026-12-18) | 2.21.8 (contenido idéntico byte a byte al de 2.61.3) | **no indexada** |
| 2.61.5 | **no** (publicada en GitHub el 2026-12-21; 404 en Central al comprobarlo) | 2.21.8 (POM del repositorio oficial) | — |

- Procedencia: SHA-1 de Central y firma PGP válida de «AWS SDKs and Tools» (clave `FEB9209F2F2F3F4664841E55AC107B386692DADD`, confianza no certificada por red de confianza) para `third-party-jackson-core` y `aws-sdk-java-pom` 2.61.3; `jackson-core` 2.21.8 de referencia firmado por su mantenedor. `PackageVersion` sombreado = 2.21.8; las 213 clases coinciden con `jackson-core` 2.21.8 salvo la reubicación de paquetes (0 cambios de código).
- **Por qué 2.61.3 y no 2.61.4:** misma mejora de seguridad (mismo `jackson-core` 2.21.8 sombreado, contenido idéntico) y, para los módulos usados, 2.61.4 solo añade un Javadoc y un endpoint de GovCloud de otro servicio. 2.61.4 aún no está en la base Java de Trivy y el JAR sombreado no trae `pom.properties`, así que el escáner oficial no lo identifica: el evaluador marca `COVERAGE_JAVA` (122/123) y el veredicto pasa a «evaluación incompleta o inválida». Con 2.61.3 la cobertura es completa (123/123). 2.61.5 solo actualiza Netty para `netty-nio-client` (excluido) y no está en Central. La rama principal del SDK sigue en Jackson 2.21.8. `aws-sdk-java-pom` 3.5.5 (anómalo) y las prerreleases quedan descartadas.

## 3. Cambios

| Archivo | Cambio |
| --- | --- |
| `backend/pom.xml` | `aws.sdk.version` 2.61.3 con nota de R-1; exclusiones de `apache5-client` y `netty-nio-client` en `s3` |
| `S3EcommerceImageStorageConfiguration.java` | La construcción del cliente pasa a un método `clientBuilder` del paquete (misma región y mismo `UrlConnectionHttpClient`); el bean no cambia |
| `S3EcommerceImageStorageLoopbackTest.java` (nueva) | Caracterización con el adaptador, la configuración y el cliente HTTP reales contra un servidor HTTP de loopback (10 pruebas) |
| `AwsSdkClasspathGuardTest.java` (nueva) | Guardas: único cliente HTTP del SDK = UrlConnection; SDK ≥ 2.61.3 y Jackson sombreado ≥ 2.21.8 (2 pruebas) |

## 4. Comportamiento del SDK (2.25.70 → 2.61.3, configuración de producción intacta)

| Aspecto | 2.25.70 | 2.61.3 |
| --- | --- | --- |
| Modo de reintento por defecto | `legacy`, 4 intentos ante 500 | `standard`, 3 intentos (`amz-sdk-request: max=3`) |
| Integridad del `PutObject` | el cliente compara el ETag con el MD5 y reintenta/falla si no coincide | trailer `x-amz-checksum-crc32` firmado (`STREAMING-AWS4-HMAC-SHA256-PAYLOAD-TRAILER`) que valida S3; el ETag ya no se comprueba |
| Errores 403 | `S3Exception` sin reintento | igual |
| Claves, metadatos (`x-amz-meta-checksum-sha256`), `Cache-Control`, `Content-Type`, firma SigV4 | — | sin cambios |
| `Expect: 100-continue` en `PutObject` | se envía | no se envía |

Las dos pruebas que caracterizaban la línea base (4 intentos y validación del ETag) fallaron con la versión nueva y se actualizaron al contrato nuevo; la versión de línea base queda archivada en el respaldo privado.

## 5. Dependencias (JAR productivo)

- Línea base: 137 bibliotecas. Tras la actualización (sin exclusiones): 142; 27 cambian de versión, desaparecen `apache-client`, `httpclient` 4.5.13 y `httpcore` 4.4.16, y aparecen `apache5-client`, `httpclient5`, `httpcore5`, `httpcore5-h2`, `retries`, `retries-spi`, `utils-lite` y `http-auth-aws-eventstream`. El cliente síncrono por defecto del SDK pasa a ser `apache5-client`; Netty (4.1.140 → 4.2.22) y httpclient5 quedan gestionados por el BOM de Boot.
- Tras las exclusiones: **123** (se retiran `apache5-client`, `httpclient5`, `httpcore5`, `httpcore5-h2`, `netty-nio-client` y 14 bibliotecas Netty). Ninguna otra dependencia las usa: en `main` solo las dos clases S3 usan el SDK, el cliente se fija siempre en `UrlConnectionHttpClient`, no hay clientes asíncronos y el JAR no contiene el módulo de cliente REST de Boot que autodetectaría httpclient5.
- Comprobación en tiempo de ejecución con exactamente las 123 bibliotecas: PUT, DELETE, 403, 500 y descubrimiento por defecto sin cliente explícito (resuelve UrlConnection); clases retiradas ausentes; sin errores de carga.

## 6. R-1 (jackson-core sombreado en `third-party-jackson-core`)

> **2026-12-25:** el SDK pasa a 2.61.7, que incluye la copia corregida (2.21.10). Lo que sigue describe 2.61.3. Resultado y condiciones de cierre: [QA §5.26](PREPROD_GATE_1_QA.md).

- De los cuatro avisos de `jackson-core` que afectaban a la copia sombreada 2.15.2, tres quedan corregidos con 2.21.8. **CVE-2026-142547 (GHSA-qfgh-52x5-cx93, corregido en 2.21.10) persiste.** Estado: **mitigado parcialmente, no resuelto**; riesgo residual abierto, sin VEX, excepción ni declaración de no aplicabilidad, y sin reconstruir ni parchear JAR de AWS.
- La alcanzabilidad se analizó de forma estática (bytecode de las 123 bibliotecas) y dinámica (una ejecución real); el detalle queda en el respaldo privado. Es evidencia acotada, no prueba: no cubre reflexión, otras configuraciones del SDK o del despliegue, futuras rutas de código ni la carga real. Con `provider=none` (por defecto) no se crea ningún cliente S3.
- Trivy identifica `third-party-jackson-core` por SHA-1 pero no asocia avisos de `jackson-core` a su contenido sombreado (tampoco reportó nada sobre 2.25.70, que tenía cuatro): la ausencia de alertas no garantiza la ausencia de vulnerabilidades en componentes sombreados.
- **Seguimiento:** (1) `AwsSdkClasspathGuardTest` impide volver a versiones anteriores; (2) en cada versión nueva del SDK, leer `jackson.version` del `aws-sdk-java-pom` de Maven Central y confirmar `PackageVersion` en el `third-party-jackson-core` real (la corrección exige ≥ 2.21.10); (3) vigilar las releases de `aws/aws-sdk-java-v2` y los avisos de FasterXML/jackson-core; (4) antes de adoptar una versión, comprobar que ya está en la base Java de Trivy (si no, el escaneo oficial marca `COVERAGE_JAVA`). A la fecha, ni la última versión publicada ni la rama principal del SDK incluyen 2.21.10.

## 7. QA (candidato congelado; blobs verificados antes y después)

| Verificación | Resultado |
| --- | --- |
| Caracterización S3 en la línea base 2.25.70 | 10/10 |
| Punto intermedio 2.61.3 sin exclusiones | S3 10/10; la guarda de classpath falla, como se espera (`apache5-client` y Netty presentes) |
| Candidato final | S3 10/10 y guardas 2/2, también con una trampa de proxy que bloquea cualquier HTTP fuera de loopback; credenciales, región y datos sintéticos, sin perfiles ni IMDS |
| Controles negativos | 11/11 mutantes detectados: regresión de versión, pérdida de exclusiones (3), contrato S3 (6) y región por defecto |
| `clean verify` | 1412 / 0 fallos; se conservan las 1400 identidades de B5b-1 y se añaden 12; advertencias sin cambios. Una pasada intermedia tuvo 1 error intermitente ajeno a AWS (colisión de una serie de facturación aleatoria en `FiscalIssuanceIsolationIntegrationTest`, patrón existente en `master`), registrado como hallazgo fuera de alcance sin corregir |
| Gates y escaneo | Ejecutados sobre una congelación previa que solo difería en un valor sintético de la prueba S3; el contenido del JAR productivo es idéntico (1427 entradas, 0 diferencias) |
| Gate Auth oficial | 5 PASS, setup 1, seguridad 36, hipótesis 19 (255 s) |
| Gate Commercial oficial | 12/12 (148 s) |
| Imagen productiva (`build-release.sh`) | `health` 200 con `provider=none` y con `provider=s3` en red interna sin salida; usuario no root, raíz de solo lectura, `cap-drop ALL`; JAR de la imagen = JAR local (123) |
| Escaneo oficial (Trivy 0.77.0; misma base para línea base y candidato) | Imagen backend 0/0/84/25 filas (0/0/46/10 CVE únicos), idéntica a la línea base: 0 corregidos, 0 nuevos. Total: 88 bloqueantes (PostgreSQL y lockfile, sin cambios). Cobertura Java 123/123. Único error de evaluación: `RELEASE_DIRTY` (candidato sin commit) |

`security-scan` seguirá en FAIL_POLICY por A-14; no se tocaron reglas, políticas ni excepciones.

## 8. Pendiente contra AWS real

Estilo de host virtual, TLS, credenciales reales, aceptación por S3 del trailer CRC32 y de la firma con trailer, y comportamiento con SSE-KMS no se pueden acreditar en loopback. S3 sigue deshabilitado por defecto (`provider=none`).

## 9. Reversión

Descartar el candidato sin publicar, o revertir sus cinco rutas: `pom.xml` (versión 2.25.70 sin exclusiones), la configuración S3, las dos pruebas nuevas y este documento. El parche inverso se comprobó en el respaldo privado contra una exportación limpia de la base.
