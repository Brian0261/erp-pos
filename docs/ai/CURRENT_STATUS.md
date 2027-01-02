# Current Status - InkToy ERP/POS

## Estado actual

### PREPROD-GATE-1 · grupo A cerrado y fase 2 lista para la ventana · A-14 FAIL · 2026-12-25

Sobre `d87b6c33` (PR #109 en borrador, sin integrar); solo documentación. **Grupo A en PASS:** huella confirmada por la consola KVM e inventario sin fallos. No es un PASS de seguridad: SSH sigue aceptando contraseñas desde internet hasta la fase 5. **Fase 2 reordenada:** comprobación previa, menú de arranque y rescate antes de actualizar. Fases 2 a 13 sin ejecutar; nada cambiado en el VPS ni creado en AWS. Hallazgo H-42: la importación ignora `active`. R-1 y B-28 corregidos, sin cerrar. **A-14 FAIL**; P1 y P2 PARTIAL; PREPROD-GATE-1 abierta. Detalle en [QA §5.28](../qa/PREPROD_GATE_1_QA.md) y [orden del bloque 4](../deployment/PREPROD_BLOCK4_EXECUTION.md).

### PREPROD-GATE-1 · CI corregida y acceso al servidor preparado · PASS (local) · A-14 FAIL · 2026-12-25

Sobre `cb9f0a8d` (PR #109 en borrador, sin integrar). **Corregida la prueba que dejó `ci` en rojo:** dependía del orden de ejecución; el producto no cambia. **VPS-1 entregado:** el propietario activó la verificación en dos pasos y entró por la consola; falta comprobar la huella por SSH y ejecutar el inventario (grupo A). Ensayado en local que el firewall (fase 5) puede ir antes que las llaves FIDO2 (fase 4), que siguen siendo obligatorias. Nada configurado en el VPS ni creado en AWS. R-1 y B-28 corregidos, sin cerrar: el índice de Trivy no ha cambiado. **A-14 FAIL**; P1 y P2 PARTIAL; PREPROD-GATE-1 abierta. Detalle en [QA §5.27](../qa/PREPROD_GATE_1_QA.md) y [orden del bloque 4](../deployment/PREPROD_BLOCK4_EXECUTION.md).

### PREPROD-GATE-1 · AWS SDK 2.61.7 y bloque 4 listo para autorizar · PASS (local) · A-14 FAIL · 2026-12-25

Sobre `1b4eaf42` (PR #109 en borrador, sin integrar). **R-1 y B-28 corregidos, sin cerrar:** el SDK de AWS 2.61.7 trae la copia de Jackson corregida; faltan la CI oficial y un escaneo oficial con cobertura Java completa, porque el índice de Trivy aún no conoce esa versión. Mientras tanto `security-scan` dirá «evaluación incompleta». Los 26 CVE de PostgreSQL siguen sin corrección publicada: **A-14 FAIL**, sin excepciones. Nada configurado en el VPS ni creado en AWS; RPO y RTO sin acreditar. **Lo siguiente es el servidor real:** la [guía del propietario](../deployment/PREPROD_OVH_FIRST_ACCESS.md), los [grupos A a H](../deployment/PREPROD_BLOCK4_EXECUTION.md#grupos-que-se-autorizan-por-separado) y lo que [falta de P2 a P6](../deployment/PREPROD_PILOT_PREPARATION.md#0--lo-que-falta-de-p2-a-p6). Detalle en [QA §5.26](../qa/PREPROD_GATE_1_QA.md).

### PREPROD-GATE-1 · H-32 corregido y transición a la infraestructura real · PASS (local) · A-14 FAIL · 2026-12-24

Sobre `14ed6b0e` (PR #109 en borrador, sin integrar; `ci` y Qodana en verde). **H-32 corregido:** tras un arranque de PostgreSQL, una escritura espera como máximo 61 s hasta archivarse, no 300 s; la comprobación de salud ya no acepta el servidor temporal de la primera inicialización (H-38). **RPO y RTO siguen sin acreditar** hasta restaurar desde S3. Listos el [procedimiento de AWS](../deployment/PREPROD_AWS_PROCEDURE.md), con comprobación real de permisos, y la [preparación del piloto](../deployment/PREPROD_PILOT_PREPARATION.md). Nada configurado en el VPS ni creado en AWS. Los 26 CVE de PostgreSQL siguen sin corrección publicada: **A-14 FAIL**, sin excepciones. Existe ya un SDK de AWS que corrige R-1 y B-28; falta autorizarlo. P1 y P2 PARTIAL; PREPROD-GATE-1 abierta. Detalle en [QA §5.25](../qa/PREPROD_GATE_1_QA.md) y [orden del bloque 4](../deployment/PREPROD_BLOCK4_EXECUTION.md).

### PREPROD-GATE-1 · Observabilidad de P6 y preparación del bloque 4 · PASS (local) · A-14 FAIL · 2026-12-24

Sobre `551c53ef` (PR #109 en borrador, sin integrar; `ci` y Qodana en verde). **VPS-1 contratado; nada configurado ni validado en él, y nada creado en AWS.** Escrito y probado en local el publicador de métricas para CloudWatch, con diez alarmas y tres identidades de permisos mínimos. Al ensayar el orden real de instalación se corrigieron defectos que habrían aparecido en el servidor (H-33 a H-36) y tres del monitor. **H-32 abierto:** tras cada arranque de PostgreSQL el primer archivado forzado tarda 5 min. `security-scan`: **79 filas** (1 CRITICAL, 78 HIGH), por un aviso nuevo; sin excepciones. **A-14 FAIL**; R-1 y B-28 abiertos; P1 y P2 PARTIAL; PREPROD-GATE-1 abierta. Detalle en [QA §5.24](../qa/PREPROD_GATE_1_QA.md) y [orden del bloque 4](../deployment/PREPROD_BLOCK4_EXECUTION.md).

### PREPROD-GATE-1 · Cierre local previo al VPS e infraestructura OVHcloud + AWS · PASS (local) · A-14 FAIL · 2026-12-23

Sobre `2056c297` (PR #109 en borrador, sin integrar). **B-18 corregido:** `migrate.sh` espera con límite al PostgreSQL definitivo y cierra toda la ventana del migrador ante cualquier fallo. **H-31 corregido:** `validate-config.sh` rechaza un certificado y una clave que no son pareja. **Decisión del propietario:** OVHcloud como servidor principal y AWS para copias, métricas, avisos y control de costos; nada contratado ni creado. Quedan abiertos R-1, B-28 y todo lo que exige el VPS. **A-14 FAIL**; P1 y P2 PARTIAL; PREPROD-GATE-1 abierta. Detalle en [QA §5.23](../qa/PREPROD_GATE_1_QA.md) y [runbook §5.1 y §6](../deployment/PREPROD_VPS_RUNBOOK.md).

### PREPROD-GATE-1 P1/P2 · Bloque 3: cierre correctivo local · PASS (local) · A-14 FAIL · 2026-12-22

Sobre `b902c879` (PR #109 en borrador, sin integrar). **H-29 corregido:** las cuentas nominales de PostgreSQL se conectan con los permisos mínimos y R3, R5 y R6 pasan con los scripts oficiales, sin permisos manuales. **H-30 corregido:** el ejecutor de mantenimiento de credenciales no se podía construir desde Spring Boot 4. La construcción del backend usa la descarga de Maven con reintentos y verificación; la etapa local del frontend queda sin avisos HIGH (no afecta a A-14); la prueba fiscal intermitente es determinista. B-17 y B-18 ensayadas en local; lo real sigue pendiente. Las 75 filas de PostgreSQL no cambian y **no se aprobó ninguna excepción**. **A-14 FAIL**; P1 y P2 PARTIAL; PREPROD-GATE-1 abierta. Detalle en [QA §5.22](../qa/PREPROD_GATE_1_QA.md).

### PREPROD-GATE-1 P1 · B7 evaluación de seguridad y ensayos locales de P2 · A-14 FAIL · 2026-12-22

**B7 sobre el candidato congelado `f201c5ab`** (Angular 22 y pgBackRest 2.60.2, PR #109 en borrador, sin integrar): `security-scan` oficial en rojo por la política con **75 filas bloqueantes (1 CRITICAL, 74 HIGH)**, frente a 96. Las 21 retiradas eran de `tar`; no hay filas nuevas. Las 75 están en la imagen PostgreSQL y **ninguna tiene corrección publicada en Debian 13**. Backend, frontend y lockfiles: 0. **No se aprobó ni se aplicó ninguna excepción**: los expedientes B-19 y B-20 quedan listos, en privado, para la decisión del propietario. La `ci` de ese commit falló por una carrera de una prueba (nota interna), ajena a la aplicación; se corrige en el commit que añade esta entrada, sin tocar ningún artefacto de producción. **P2, ensayos locales con datos sintéticos:** R4, R5, R6, R7, R8 y un R9 preliminar superados. R5 descubrió que las cuentas nominales de PostgreSQL creadas con el script oficial no pueden conectarse (H-29, sin corregir). Los ensayos locales **no cierran P2**. **A-14 FAIL**; P1 PARTIAL; PREPROD-GATE-1 abierta. Detalle en [QA §5.21](../qa/PREPROD_GATE_1_QA.md).

### PREPROD-GATE-1 P1 · pgBackRest 2.60.2 · PASS (local) · CI oficial de B6c registrada · 2026-12-22

**B6c publicada** (`f9c2184d`, PR #109 en borrador, sin integrar): `ci` y Qodana en verde, sin pérdida de pruebas. Su `security-scan` **no produjo resultado**: el runner no pudo descargar Maven al construir las imágenes y se detuvo antes de escanear; no se relanzó. El último resultado oficial sigue siendo 96 filas (`698f3c59`). **pgBackRest 2.60.1 → 2.60.2** (D-043): única línea de infraestructura que cambia, ensayada de forma aislada antes de tocar el Dockerfile. Conserva PostgreSQL 16.16, Debian 13, V1–V34 y sus checksums, roles, SCRAM/TLS y objetivos RPO/RTO. **El beneficio es preventivo**: corrige fallos de restauración a una línea de tiempo y de retención que no se reprodujeron con nuestra configuración, y no retira ningún hallazgo de seguridad (imagen PostgreSQL: 75 filas antes y después, en local). **A-14 FAIL**; P1 PARTIAL; PREPROD-GATE-1 abierta; la CI de este cambio no se registra en esta entrada. Detalle en [QA §5.20](../qa/PREPROD_GATE_1_QA.md) y D-043.

### PREPROD-GATE-1 P1 · B6c adopción de Angular 22 · PASS (local) · CI oficial de B6b registrada · 2026-12-22

**B6b publicada** (`698f3c59`, PR #109 en borrador, sin integrar): `ci` y Qodana en verde; `security-scan` en rojo por la política con **96 filas bloqueantes (1 CRITICAL, 95 HIGH)**. El aumento desde 88 está solo en la imagen PostgreSQL y procede de avisos publicados después; B6b no añade ni retira filas. **B6c** adopta Angular 22.3.4 y Angular CLI 22.3.2 (D-042, que revoca D4 solo para esta adopción): `tar`, `pacote` y `node-gyp` dejan de instalarse y las **21 filas HIGH** del lockfile desaparecen por corrección real (escaneo local con la misma base: 21 → 0). Se conserva el comportamiento de la aplicación: estrategia de detección de cambios explícita en los 87 componentes, mismo transporte HTTP y ninguna función nueva. QA local: Vitest 1406/1406 con las mismas identidades, foco crítico 52/52, foco completo 264/264, autopruebas 314/314 en Linux, Nginx 38/38 y 46/46, Auth (5/36/19) y Commercial (12/12). El navegador automatizado no valida cajas ni periféricos reales. **A-14 sigue en FAIL** por la imagen PostgreSQL; B-28 y R-1 abiertos; P1 PARTIAL; PREPROD-GATE-1 abierta; la CI de B6c no se registra en esta entrada. Detalle en [QA §5.19](../qa/PREPROD_GATE_1_QA.md) y D-042.

### PREPROD-GATE-1 P1 · B6b control verificable sobre `tar` · PASS (local) · CI oficial de B6a registrada · 2026-12-22

**B6a publicada** (`d63e077f`, PR #109 en borrador, sin integrar): `ci` y Qodana en verde; `security-scan` en rojo por la política con **88 filas bloqueantes (1 CRITICAL, 87 HIGH)**, frente a las 90 de `fdb25001`. **B6b** añade a `qa:selftest` un control estático ([`tar-exposure.mjs`](../../frontend/e2e/qa/tar-exposure.mjs)) que falla si cambian las condiciones que hoy limitan la exposición del paquete npm `tar`: su ausencia en producción y en la imagen, la cadena de dependencias evaluada, las restricciones de instalación y las herramientas que se ejecutan. **No corrige ni descarta ningún aviso**: las 21 filas HIGH de `tar` siguen abiertas. Validado sobre `d63e077f` antes de publicar: Windows sin fallos y Linux 312/312; mutaciones detectadas por la aserción esperada. Sin cambios en código funcional, dependencias, lockfile, Dockerfiles, workflows ni políticas. **B6c** (Angular 22) es solo una evaluación experimental en copia desechable: no se adopta y D4 sigue vigente. **B7a** es un expediente privado y no equivale al reescaneo integral de B7. B-28 y R-1 siguen abiertos; **A-14 FAIL**; P1 PARTIAL; PREPROD-GATE-1 abierta; el resultado de la CI de B6b no se registra en esta entrada. Detalle en [QA §5.18](../qa/PREPROD_GATE_1_QA.md) y D-041.

### PREPROD-GATE-1 P1 · B6a actualización focal de `parse5` y `probe-image-size` · PASS (local) · 2026-12-21

Sobre `fdb25001` (mismo worktree y rama), validado en local antes de publicar (en ese momento sin staging, commit ni push); la publicación en el PR #109 se autorizó después, sin merge ni tags. Solo cambia `frontend/pnpm-lock.yaml`: `parse5` 8.0.1 → 8.1.1 y `probe-image-size` 7.4.0 → 7.5.0 (arrastran `entities` 8.1.0 → 9.0.0 y retiran `stream-parser`); `package.json`, `pnpm-workspace.yaml`, Dockerfiles y `tar` sin cambios. Instalación congelada limpia, `dist` e imagen productiva idénticos, Vitest 68 archivos y 1406 pruebas en verde con las mismas identidades, autopruebas y suite focal crítica en verde. Con el mismo Trivy y la misma base (local, **no es CI**): lockfile completo 23 → 21 filas HIGH/CRITICAL, lockfile de producción 0 → 0, imagen del frontend 0 → 0. **A-14 sigue FAIL**; P1 PARTIAL; PREPROD-GATE-1 abierta; el resultado de la CI oficial del candidato publicado no se registra en esta entrada. B6b, B6c, B7a, B7 y P2–P6 **no están autorizados**. Detalle en [QA §5.17](../qa/PREPROD_GATE_1_QA.md) y D-040.

### PREPROD-GATE-1 P1 · B5b-2a y B5b-2b publicados con CI oficial; B5c absorbida · 2026-12-21

`9139101d` (B5b-2a, AWS SDK 2.61.3) y `fdb25001` (B5b-2b, sin APIs 422 obsoletas ni Lombok) están publicados en el PR #109 (en borrador, **sin integrar**; PR #108 intacto). CI oficial de ambos: `ci` y Qodana en verde; `security-scan` en rojo por la política. Último resultado oficial (`fdb25001`): **90 filas bloqueantes (1 CRITICAL, 89 HIGH)**. El propietario reconoce **B5c absorbida** por B5b-2a y B5b-2b, sin lote adicional y sin aprobar riesgos residuales (entre ellos, la copia sombreada de Jackson del AWS SDK). `master` (`4704981e`) no contiene este trabajo: sigue en Spring Boot 3.5.14, sin `deploy/production/`, sin `security-scan.yml` y sin los overrides ni las actualizaciones de dependencias del candidato. Detalle en [QA §5.16](../qa/PREPROD_GATE_1_QA.md) y D-039.

### PREPROD-GATE-1 P1 · B5b-1 cierre focal: contrato 400 de cuerpos ilegibles y Ryuk 0.14.0 · PASS (local) · 2026-12-21

Sobre el candidato PARTIAL de B5b-1 (mismo worktree y rama locales `feat/preprod-gate-1-b5b1`, base `78a193a8…`, PR #108 en borrador sin cambios), **sin staging, commit, push, PR, merge ni tags**. Decisiones del propietario implementadas: (1) se mantiene el rigor de Jackson 3 y los cuerpos de solicitud ilegibles (contenido sobrante, JSON malformado o truncado, muy anidado, fecha inválida, ausente) responden **400** «Invalid request body» (`GlobalExceptionHandler.handleUnreadableBody`; causa raíz del 500: el manejador de `HttpMessageNotReadableException` solo cubría el checkout y delegaba el resto en el genérico); el resto de errores sigue en 500 saneado y no se relajó Jackson; (2) `UNPROCESSABLE_ENTITY` deprecado: diferido a B5b-2; (3) Ryuk 0.14.0 fijado por digest del índice `sha256:7c1a8a9a…` (la versión por defecto de Testcontainers 2.0.5), verificado en ejecución. Verificación completa del candidato final: **1400 pruebas, 0 fallos** (1389 identidades previas intactas y 11 nuevas); Auth (5/36/19) y Commercial (12/12) PASS; imagen productiva con sonda HTTP real 17/17; 8 controles negativos nuevos detectados; escaneo de la imagen backend 0 CRITICAL / 0 HIGH (misma base y mismo Trivy); JAR sin Jackson 2 (`jackson-core`/`databind`) y con Jackson 3.1.10 (B-28). **B-24 parcial** (solo la familia de cuerpos ilegibles); **A-14 sigue FAIL**; P1 PARTIAL; PREPROD-GATE-1 abierta; falta la CI oficial del candidato (B-27). B5b-2, B5c, B6, B7 y P2–P6 **no están autorizados**; la publicación requiere autorización expresa. Detalle en [PREPROD_GATE_1_B5B1_SPRING_BOOT_4_MIGRATION.md](../qa/PREPROD_GATE_1_B5B1_SPRING_BOOT_4_MIGRATION.md) (§15), [QA §5.15](../qa/PREPROD_GATE_1_QA.md) y D-038.

### PREPROD-GATE-1 P1 · B5b-1 migración controlada a Spring Boot 4.2.1 · PARTIAL (local; antes del cierre focal) · 2026-12-21

Sobre el commit publicado `78a193a8…` (PR #108 en borrador, sin cambios), en un worktree y una rama locales nuevos (`feat/preprod-gate-1-b5b1`), **sin staging, commit, push, PR, merge ni tags**. Spring Boot 3.5.16 → 4.2.1 (Framework 7.1.1, Security 7.2.1, Hibernate 7.4.18, Flyway 12.11.0, Tomcat 11.0.30, Testcontainers 2.0.5); Jackson 3.1.10 nativo con `jackson-bom` y `jackson-2-bom` fijados (B-28); pines de Tomcat, Netty y PostgreSQL retirados; bean de `PathPatternRequestMatcher` de B5b-0 retirado con inventario, 51 sondas y 60 decisiones idénticos; Java 17, PostgreSQL 16, Angular, V1–V34, lógica comercial, Nginx, workflows y políticas **sin cambios**. Verificación completa: **1390 pruebas, 1 fallo** (1388 de las 1389 identidades previas en verde): Jackson 3 ya no tolera contenido sobrante tras el JSON (201 → 500 genérico saneado; B-24) y su expectativa no se cambió sin decisión del propietario. Gates Auth (5/36/19) y Commercial (12/12) PASS; **prueba bidireccional con los JAR reales 3.5.16 ↔ 4.2.1: 132 comprobaciones sin diferencias** (texto, `intent_hash`, JSONB, sin duplicados); Nginx productivo A/B idéntico; imagen productiva sin root en verde; 18 controles negativos detectados. Escaneo de la imagen backend (mismo Trivy y base): 2 CRITICAL de Spring Framework → **0 bloqueantes**; CI oficial del PR #108 (3.5.16): 90 bloqueantes / 67 de PostgreSQL (88/65 histórico); total derivado ≈ 88, **estimación**. **A-14 sigue FAIL** (PostgreSQL y lockfile, B7), P1 PARTIAL, PREPROD-GATE-1 abierta. Pendiente de decisión del propietario: contrato del contenido sobrante (B-24), constantes `UNPROCESSABLE_ENTITY` deprecadas y Ryuk 0.13.0 frente a 0.14.0. **B5b-2 no está autorizado.** Detalle en [PREPROD_GATE_1_B5B1_SPRING_BOOT_4_MIGRATION.md](../qa/PREPROD_GATE_1_B5B1_SPRING_BOOT_4_MIGRATION.md), [QA §5.15](../qa/PREPROD_GATE_1_QA.md) y D-037.

### PREPROD-GATE-1 P1 · Publicación controlada del candidato (B0–B5b-0) y CI de referencia previa a B5b-1 · 2026-12-21

Autorizada para obtener la CI oficial antes de B5b-1: un único commit en `feat/preprod-gate-1`, push sin force y PR **en borrador** contra `master`; sin merge, tags, despliegues ni cambios de workflows, políticas, protecciones o secretos. Partida verificada: HEAD `4704981e…` = `origin/master`, rama ausente del remoto, índice 0, sin stash y árbol idéntico (SHA-256) al inventario final de B5b-0. **Diferencias intencionales respecto del candidato B5b-0: solo documentales** (el dossier por CVE de B1 no se publica y queda en un respaldo privado verificado; sus referencias y el contenido derivado se sustituyeron por resúmenes, estados y obligaciones; se retiraron rutas personales y nombres de respaldos privados; B-25 verificada documentalmente y B-28 nueva para CVE-2026-142547). Código, dependencias, configuración, pruebas y migraciones: idénticos. **A-14 sigue FAIL**, P1 PARTIAL, PREPROD-GATE-1 abierta; B-26/B-27 abiertos; resultados de CI: se registran al observarlos (PR e informe de la tarea). **B5b-1 no está autorizado.** Detalle en [QA §5.14](../qa/PREPROD_GATE_1_QA.md) y D-036.

### PREPROD-GATE-1 P1 · B5b-0 preparación compatible previa a Spring Boot 4 · PASS (local) · 2026-12-20

Sobre la base `4704981e…` y el candidato B5a, sin staging, commit, tags ni push y **sin actualizar** Spring Boot 3.5.16, Jackson 2, Security 6.5, Testcontainers 1.21.4, Java 17, PostgreSQL 16 ni Angular. Cambios compatibles: `@JsonPropertyOrder` explícito en `ReceiptIntent`/`Payload` (texto, bytes e `intent_hash` idénticos; 4 fixtures heredados generados por la línea base, también bajo orden alfabético, y replay de filas heredadas); `PathPatternRequestMatcher` en `SecurityConfig` (mismas reglas; 51 sondas, 60 decisiones y A/B por el Nginx productivo local sin diferencias; `AuthHttp` sin cambios); 0 usos de API deprecada de terceros; imágenes de prueba (PostgreSQL 16.16, Ryuk 0.12.0, Temurin de los gates) por digest, B-23 implementado en local. Verificación oficial **1389/1389** por identidad (1373 de B5a + 16), gates Auth (5/36/19) y Commercial (12/12) PASS; controles negativos detectados; JAR: solo cambian 3 clases, dependencias idénticas; V1–V34 intactas. H-B5a-4 diagnosticado (parámetro obligatorio ausente → 500 genérico, familia H-B5a-1); H-B5a-5 corregido en local. **A-14 sigue FAIL**, P1 PARTIAL, PREPROD-GATE-1 abierta; B-26/B-27 abiertos; CI pendiente. **B5b-1 no está autorizado.** Detalle en [PREPROD_GATE_1_B5B0_PREPARATION.md](../qa/PREPROD_GATE_1_B5B0_PREPARATION.md) y [QA §5.13](../qa/PREPROD_GATE_1_QA.md).

### PREPROD-GATE-1 P1 · B5a caracterización y preparación de la migración a Spring Boot 4 · PASS (local) · 2026-12-20

Sobre la base `4704981e…`, sin staging, commit, tags ni push y **sin migrar**: Spring Boot 3.5.16, Java 17, PostgreSQL 16, Angular, dependencias, BOM, imágenes y configuración siguen igual. Se añadieron 6 clases de prueba de caracterización (18 pruebas): protocolo de operación y `intent_hash`, formas JSON y `Page`, 51 rutas públicas sobre servidor real, matriz de roles, 34 checksums de Flyway y límite multipart, todas con valores literales y 10 controles negativos por mutación (10/10 detectados). Línea base oficial `clean verify`: 1355/1355 (371 s); candidato: **1373/1373** (382 s) por identidad, con el mismo artefacto de producción (clases y 121 JAR idénticos); gates oficiales Auth (5/36/19) y Commercial (12/12) PASS. Matriz de compatibilidad 3.5.16 → 4.2.1 (comprobado/hipótesis) y propuesta de B5b en dos etapas (B5b-0 en 3.5.16, B5b-1 salto, B5b-2 limpieza). Riesgo principal: `intent_hash` depende del texto JSON y Jackson 3 ordena alfabéticamente por defecto. Hallazgos H-B5a-1…5 (errores de cliente en 500 genérico, contenido sobrante tras el JSON aceptado, `lombok` sin uso, `GET /api/v1/pos/products/snapshot` → 500 en una sonda, imágenes de prueba con etiqueta móvil) y obligaciones B-23…B-27. **A-14 sigue FAIL**, P1 PARTIAL, PREPROD-GATE-1 abierta; B1/B3/B4 conservados; sin excepciones ni VEX. **B5b no está autorizado.** CI oficial pendiente. Detalle en [PREPROD_GATE_1_B5A_SPRING_BOOT_4.md](../qa/PREPROD_GATE_1_B5A_SPRING_BOOT_4.md) y [QA §5.12](../qa/PREPROD_GATE_1_QA.md).

### PREPROD-GATE-1 P1 · B1 clasificación por CVE de los hallazgos HIGH/CRITICAL pendientes · PASS documental · 2026-12-20

Solo documentación sobre la base `4704981e…` (sin staging, commit, tags ni push; sin cambios de dependencias, Dockerfiles, compose, aplicación ni políticas). Inventario reconstruido: **88 filas** (backend 2, `lock-all` 21, PostgreSQL 65; 3 CRITICAL y 85 HIGH; 44 identificadores únicos), **no** un escaneo integral (escaneos del 2026-12-18 al 2026-12-20 con la misma base de Trivy). Clasificación con evidencia: C2 2 filas (Spring, corrige B5), C4 46 filas / 16 CVE (componente o precondición ausente en el artefacto), C5 40 filas / 26 CVE (21 `tar` de la cadena de compilación y 5 de Debian 13; aplicables con controles compensatorios), sin C6 ni C7; **ninguna** tiene corrección compatible hoy. Los dictámenes dependen de controles de ejecución y de red que deben conservarse (B-20). **A-14 sigue FAIL**, P1 PARTIAL, B3/B4 PASS (local) conservados; no hay excepciones ni aprobaciones. Pendiente de decisión del propietario: cómo reflejar C4/C5 en la puerta (B-19), autorizar B5, enfoque de B6 y reescaneo integral en B7. El análisis detallado por CVE es un documento interno que no se publica (respaldo privado fuera del repositorio); resumen en [QA §5.11](../qa/PREPROD_GATE_1_QA.md).

### PREPROD-GATE-1 P1 · B4 cierre focal (clave TLS, inicio de sesión real, SNI y recarga) · PASS (local) · 2026-12-20

Sobre la base `4704981e…`, sin staging ni commit y solo con datos, PKI y cuentas sintéticos. (1) `validate-config.sh` exige ahora el contrato exacto de la clave de Nginx (`101:101`, `0400`; antes aceptaba 35 de 4096 modos y cualquier GID): la barrida completa acepta 1 modo y 1 combinación UID:GID, con pruebas estáticas y una conductual en Linux con los scripts oficiales. (2) Un inicio de sesión real a través de la **imagen final de Nginx `101:101`** sobre la pila real (15/15: cookie `__Host-` `HttpOnly; Secure; SameSite=Strict`, CSRF, vinculación, 403 por rol, cierre de sesión que invalida, sin puertos internos en cabeceras). (3) La comprobación de SNI desconocido ya no termina en `|| true` y exige la alerta TLS fatal sin certificado (falso negativo anterior demostrado); la recarga se prueba con un certificado renovado **sintético** y **no** acredita una renovación real. Verificador oficial 46/46; `qa:selftest` 297/297 en Linux. Primer fallo de `migrate.sh` reproducido (arranque en frío sin esperar a PostgreSQL); no se modificó. **Pendiente de validación real (B-17, B-18):** renovación de certificados y reaplicación de permisos, clave y certificado finales en el VPS, exposición y firewall, mecanismos de despliegue. A-14 sigue en FAIL, P1 en PARTIAL y PREPROD-GATE-1 abierta ([QA §5.10](../qa/PREPROD_GATE_1_QA.md), [D-032](DECISIONS_LOG.md)).

### PREPROD-GATE-1 P1 · B4 Nginx sin privilegios root (puertos internos 8080/8443) · PASS (local) · 2026-12-20

Sobre la base `4704981e…`, sin staging ni commit y solo con datos y PKI sintéticos. El proceso maestro de Nginx deja de ser root: la etapa `production` de `frontend/Dockerfile` declara `USER 101:101`, una configuración principal propia (`frontend/nginx.production.main.conf`) mueve PID, bloqueo y temporales a `/tmp`, Nginx escucha en 8080/8443 (los puertos publicados siguen siendo 80/443 y el firewall no cambia) y el servicio `frontend` del compose pierde sus cuatro capacidades (`cap_drop ALL`, ninguna añadida) y sus tres `tmpfs`, que se reducen a `/tmp`. La clave TLS de Nginx pasa a `101:101` `0400` (`apply-secret-permissions.sh`, exigido por `validate-config.sh`); tras cada emisión o renovación de certificado debe repetirse `apply-secret-permissions.sh`. `port_in_redirect off` impide que las redirecciones propias de Nginx expongan el puerto interno. **DS-0002 desaparece del escaneo de la imagen** (mismo Trivy fijado y mismo snapshot de bases; es la única diferencia con la imagen anterior; sin cambio de política, reglas ni excepciones). Con el verificador oficial (46 comprobaciones), la pila real del compose (12 comprobaciones, migración V1→V34 real) y la comparación antes/después (29/29 con backend sintético y 20/20 con el backend real) todos los procesos corren como 101:101 con `CapEff=0` y los contratos externos no cambian ([Runbook §8](../deployment/PREPROD_VPS_RUNBOOK.md), [QA §5.9](../qa/PREPROD_GATE_1_QA.md)). Estimación derivada de bloqueantes de A-14: ≈ 88 (no es un reescaneo integral, corresponde a B7); **A-14 sigue en FAIL** y P1 en PARTIAL. PREPROD-GATE-1 no está cerrada; B1, B5, B6 y B7 no se iniciaron.

### PREPROD-GATE-1 P1 · B3 imagen PostgreSQL 16 sobre Debian 13 «Trixie» · PASS (local) · 2026-12-18

Sobre la base `4704981e…`, sin staging ni commit y solo con datos sintéticos. El Dockerfile de `deploy/production/postgres/` adopta la variante T2 de B2: base `postgres:16-trixie` por digest, PostgreSQL 16.16, pgBackRest 2.60.1, `gosu` y GnuPG retirados (`apt` verifica con `sqv`) y el material `snakeoil` de la base retirado del sistema de archivos final. Las garantías de B2 se conservan (identidad no root, SCRAM, TLS ≥ 1.2, V1→V34 con checksums, roles V33 y matriz de privilegios idéntica, pgBackRest, PITR, fallo de archivado, healthcheck). Restauración lógica entre Debian 12 y Debian 13 ensayada en ambos sentidos con ventana de mantenimiento; un canario de unicidad demostró que `pg_restore` sin `--exit-on-error` dejaría la base sin un índice único, y que la restauración física exige `REINDEX` y comprobación de unicidad: **no se autoriza el intercambio de directorios de datos entre familias con datos reales** ([Runbook §7.1](../deployment/PREPROD_VPS_RUNBOOK.md), [QA §5.8](../qa/PREPROD_GATE_1_QA.md)). Seguridad de la imagen: 92 → 65 filas HIGH/CRITICAL y 38 → 21 CVE únicos, ninguna con versión corregida publicada; **A-14 sigue en FAIL** y P1 en PARTIAL. RPO ≤ 5 min, RTO ≤ 4 h y PITR 14 días siguen **pendientes de medición real**. Las capas de la base conservan la clave `snakeoil` (fuera de alcance). PREPROD-GATE-1 no está cerrada; B1 y B4–B7 no se iniciaron.

### PREPROD-GATE-1 P1 local · remediación de vulnerabilidades · PARTIAL · 2026-12-18

Sobre la base `4704981e…` y sin staging ni commit. Tras la remediación compatible (Spring Boot 3.5.16 y overrides del BOM, overrides de pnpm, imagen PostgreSQL sin `gosu` y no root, BusyBox de Nginx) el candidato pasa de **222 a 116** hallazgos HIGH/CRITICAL bloqueantes (5 CRITICAL, 111 HIGH; 107 corregidos, 4 nuevos por un aviso publicado entre escaneos): **sigue en FAIL de política en A-14** y no se añadió ninguna excepción ni se relajó la política. Persisten 2 CRITICAL de Spring MVC (solo corrige Spring Framework 7), 21 de `tar` (cadena de compilación, solo 8.x), 92 de Debian 12 en PostgreSQL (sin versión corregida) y la mala configuración de Nginx maestro root ([QA §5.7](../qa/PREPROD_GATE_1_QA.md)). El mecanismo de scan queda en `P1_LOCAL_READY_FOR_INDEPENDENT_REVIEW` con puerta previa al despliegue reescrita, evidencia pública agregada, control de versión del JRE y `actionlint` sin errores; no se ejecutó en GitHub Actions. Regresión: backend 1355, frontend 1406, 139 del mecanismo, gates oficiales Auth y Commercial PASS y ensayos de PostgreSQL con la imagen remediada. Firewall H-16/H-17 corregido en el repositorio; la exposición efectiva no está acreditada hasta el VPS. P1 real, P2–P6 y la integración siguen pendientes; PREPROD-GATE-1 no está cerrada.

### PREPROD-GATE-1 P1 · security scan persistente · PARTIAL · 2026-12-18

Sobre la base `4704981e…` y sin commit: Trivy v0.77.0 fijado por digest (firma cosign verificada), workflow `security-scan.yml` y evaluador de política en `deploy/production/security/` ([SECURITY_SCAN](../deployment/SECURITY_SCAN.md)); 89/89 pruebas positivas y negativas, escaneo real de extremo a extremo y tres escenarios negativos reales; 203/203 de regresión focal. **Línea base del candidato: FAIL de política (222 HIGH/CRITICAL; 0 secretos)** con cobertura e identidad completas ([QA §5.6](../qa/PREPROD_GATE_1_QA.md)); A-14 sigue bloqueando. No se ejecutó en GitHub Actions, no es check requerido y no se aplicó ninguna corrección ni excepción. P1 real, P2–P6 y la integración siguen pendientes; PREPROD-GATE-1 no está cerrada.

### PREPROD-GATE-1 P0–P1 local · P0 PASS · P1_LOCAL_READY_FOR_COMMIT · P1_ENTORNO_REAL_PENDIENTE · 2026-12-17

Base `master` `4704981e9bf9423aca681ee88ea3719b34e9ced8`, rama `feat/preprod-gate-1`, **sin commit**. P0: matriz de 41 obligaciones en [PREPROD_GATE_1_OBLIGATIONS](../deployment/PREPROD_GATE_1_OBLIGATIONS.md). P1 local: infraestructura como código en [deploy/production](../../deploy/production/README.md) (imágenes por digest, backend sin root, PostgreSQL 16 privado con identidades independientes y PITR con pgBackRest, Nginx productivo, firewall único, WireGuard/SSH, monitor), validada en un entorno desechable y sintético ([PREPROD_GATE_1_QA](../qa/PREPROD_GATE_1_QA.md)); operación en [PREPROD_VPS_RUNBOOK](../deployment/PREPROD_VPS_RUNBOOK.md). Candidato de infraestructura: OVHcloud VPS-1 **condicional** (VPS-2 alternativa), **sin contratar**. Pendientes que bloquean la habilitación real: proveedor, dominio y certificado, dispositivos y titulares, destino de copias, escaneo de vulnerabilidades del backend y de las imágenes (BLOCKED: herramienta no autorizada) y la medición de P3. P2–P6 **no se ejecutaron**; C3-A sigue **no concluyente** y C3-B **FAIL — ACCEPTED_RESIDUAL_FOR_INTEGRATION**; R-3 queda documentado, **no resuelto**. PREPROD-GATE-1 **no está cerrada** y la producción **no está lista**.

### COMM-RECOVERY-2 · CLOSED_WITH_ACCEPTED_RESIDUAL · 2026-12-17

Base `d2297bf043b07d8e62bf72e74f082d727f1c883c`, integrada en `master` mediante [PR #106](https://github.com/Brian0261/erp-pos/pull/106) (squash `cca3b09e4cb2062ce55ed69dba19187806bc0d59`, padre `d2297bf…`, árbol `d03f5020894aef00eabc85e623e5186c284586fc`, idéntico al del head validado `e04092b350c5c31ae4eb1f80a1989175ec7f30a1`). [CI premerge](https://github.com/Brian0261/erp-pos/actions/runs/49989860166) del head: backend, frontend, e2e-auth, e2e-commercial y Qodana PASS, con ejecución efectiva verificada en los logs. [CI técnica posmerge](https://github.com/Brian0261/erp-pos/actions/runs/49991219520) sobre el SHA integrado: los cuatro required checks PASS (backend 1.355 pruebas, Vitest 1.406, Nginx 38, Commercial 12/12 con aislamiento y limpieza, Auth 5/setup 1/Safety 36/hipótesis 19). **El cierre no equivale a producción lista**: PREPROD-GATE-1, el despliegue y el piloto siguen pendientes y sus obligaciones se conservan íntegras.

Contexto del piloto: uso en la papelería del propietario, unas 5–6 personas, perímetro privado, usuario y contraseña, sin emisión electrónica desde InkToy (boletas y facturas manuales en SUNAT Operaciones en Línea). Decisiones del propietario DP-1 B (cierre administrativo W1 solo para ADMIN sin CAJERO), DP-2 A (registro manual controlado de comprobantes SOL) y DP-3 A (leyenda en la nota interna) en [DECISIONS_LOG](DECISIONS_LOG.md).

Incorpora: aislamiento fiscal fail-closed (solo `local` y `qa` simulan; `GET /api/v1/billing/issuance-status`), supervisión de cajas R0/R1, cierre administrativo W1 con V34 aditiva (`closed_by_user_id`, `close_mode`, `close_reason`), estados y diálogo W1 en `/caja`, POS y facturación que no ofrecen emisión integrada sin capacidad confirmada (tras L0, el menú oculta series y configuración tributaria y ambas pantallas avisan que configurar no habilita la emisión), leyenda «Documento interno. No es comprobante de pago.» en los tres formatos de la nota interna y etiquetas de conciliación del reporte de caja. Contratos en la [adenda de la API](../api/SALE_OPERATION_RECOVERY_API.md); procedimientos, V34, arqueo, salidas de dinero y devoluciones en el [runbook](../deployment/SESSION_CUTOVER_RUNBOOK.md).

Validación (detalle y límites en [COMM_RECOVERY_2_QA](../qa/COMM_RECOVERY_2_QA.md)): backend 1.355 pruebas sin fallos (CI oficial) con PostgreSQL 16; Vitest 1.406; `tsc` y build de producción; foco crítico 52, foco completo 264, autopruebas 263, nota interna 6, series 6, Nginx 38; Auth oficial PASS del candidato del Build (5, setup 1, Safety 36, hipótesis 19); Commercial oficial PASS 12 de 12 con el escenario W1, repetido tras L0 sobre el candidato final; diez mutaciones focales detectadas.

Riesgos residuales principales: sin contraseña contextual en W1 (evaluación en PREPROD-GATE-1), acoplamiento preexistente de Auth con el fallo de la lectura de capacidad (caracterizado en L0: conservador y recuperable), salidas de dinero y devoluciones fuera de InkToy (procedimiento del runbook), reporte por snapshot diferido, historial legado no exhaustivo en R1, leyenda DP-3 provisional, registro SOL manual, hallazgo H16 (BAJA, no aplicado) y todas las obligaciones de PREPROD-GATE-1 (V34 entra en el ensayo de corte y recuperación). C3-B sigue en `FAIL — ACCEPTED_RESIDUAL_FOR_INTEGRATION` y C3-A no se declara concluyente.

Roadmap: SEC-HEADERS-1, SEC-SESSION-2, SEC-CREDENTIAL-1 y **COMM-RECOVERY-2** cerradas → **PREPROD-GATE-1** (siguiente, no iniciada) → despliegue y piloto productivo controlado. Después del lanzamiento: FISCAL-RECOVERY-1 (obligatoria antes de habilitar emisión integrada), SEC-MFA-1 (condicional), MAINT-QUALITY-1 y mejoras avanzadas justificadas. Obligaciones que PREPROD-GATE-1 conserva de esta fase: V34 en el ensayo de corte y recuperación; aislamiento fiscal efectivo y sin datos fiscales simulados utilizables en el piloto; procedimiento SOL y conciliación externa; validación de arqueo y devoluciones; dispositivos e impresoras reales; validación tributaria de la leyenda; evaluación de contraseña contextual en W1; límites de la supervisión histórica; además de C3-A (validación concluyente), C3-B (**FAIL — ACCEPTED_RESIDUAL_FOR_INTEGRATION**, representativo), capacidad, disponibilidad y recuperación, V31–V33, D6, backfill y outbox, TLS, HSTS y perímetro privado, MFA de infraestructura, separación del Storefront y la diferencia ASVS 7.2.4 y R-15.

Incidentes de la revisión y la CI previas a la integración, resueltos y registrados sin borrar evidencia ([detalle en QA](../qa/COMM_RECOVERY_2_QA.md)): (1) **P2 de Codex en V34**: el CHECK de atribución aceptaba combinaciones parciales por la lógica de tres valores; corregido en la propia V34 con `IS TRUE` (commit `09ebc02`, sin V35, V34 no estaba integrada ni aplicada a ningún entorno persistente), con rojo/verde, matriz de 18 combinaciones, `INSERT` y `UPDATE`, SQLSTATE 23514; el hilo se respondió con la evidencia y se resolvió; el runbook conserva obligatoria la exclusión de escritores antiguos antes del piloto. (2) **Prueba de auditoría no determinista** ([CI `09ebc02`](https://github.com/Brian0261/erp-pos/actions/runs/49981971207), backend 1.354 con 1 fallo): `AuthAuditLoggingIntegrationTest` alteraba el último carácter del secreto y una credencial no canónica no llegaba a `TOKEN_MISMATCH` (1 de 16); corregida con una alteración determinista y canónica (commit `a58e463`), sin cambios productivos. (3) **Fallo de coordinación del layout** ([CI `a58e463`](https://github.com/Brian0261/erp-pos/actions/runs/49985171968), Vitest 1.396 de 1.402): `coordinatedRequest` esperaba 2.000 turnos (~20–25 ms) un Web Lock real que solo estaba ocupado; diagnosticado y reproducido de forma causal, defecto de QA corregido en el helper y su prueba (commit `e04092b`), sin cambios productivos ni reruns. Quedó como riesgo residual que el retardo concreto del runner de GitHub no se observó directamente. Los respaldos de cada corrección están en `InkToyBackups`; el definitivo es `COMM-RECOVERY-2-COMPLETE-CLOSEOUT`.

### SEC-CREDENTIAL-1 · CLOSED_WITH_ACCEPTED_RESIDUAL · 2026-12-16

Base `9595cefdad97fcc72bdb423c43adab81c2ac17ef`, integrada en `master` mediante [PR #104](https://github.com/Brian0261/erp-pos/pull/104) (squash `d98b4204742f07a02ca75699940f6b31691aaac3`). El cambio incorpora V33, contraseñas nuevas Argon2id, lectura BCrypt de transición, racha durable, alta y recuperación administrativas controladas y rotación formal por cambio de contraseña o cierre efectivo de otras sesiones propias. La aceptación se limita a la integración técnica y al cierre; no autoriza producción.

Resultado histórico al 2026-12-16, previo a la decisión del propietario. B1 **PASS**, B2 **FAIL** por C3-B y B3 **PARTIAL**. El candidato retenido midió 201,94 ms con cuentas distintas y 205,28 ms con una sola cuenta, frente al máximo de 200 ms. El gate Auth agotó el tiempo de arranque. Commercial pasó los diez recorridos históricos y dejó pendiente el cierre de la prueba dedicada de credenciales.

Continuidad al 2026-12-16, previa al commit. Auth **PASS** con 5 pruebas, setup 1, Safety 36 e hipótesis 19, y Commercial **PASS** con 11 de 11, incluido el escenario dedicado de credenciales y PREPARED. Aislamiento y limpieza pasaron en ambos y el runner no se modificó. El tiempo de arranque de Auth no se reprodujo: el backend arrancó en unos 42–46 s frente al sondeo de 90 s en tres corridas limpias. Las hipótesis H-2 no se habían ejecutado antes y fallaban por dos defectos de sus especificaciones, corregidos solo en `session-h2.no-write.spec.ts` y `session-h2-logout.no-write.spec.ts`. No cambió código de producción, parámetro criptográfico, permiso ni criterio de aceptación.

C3-B estaba en **FAIL** y el estado global en **BLOCKED** antes de la decisión del propietario. Con ráfagas de ocho logins el baseline ya mide 185–195 ms frente al máximo de 200 ms, y el candidato añade entre 4 y 12 ms en las campañas diagnósticas y 14,5–18,8 ms en la retenida. Con el protocolo histórico de carga sostenida, tres campañas diagnósticas dieron un delta de +20 a +45 ms frente al presupuesto de 30 ms. La causa y las opciones constan en [Decisiones](DECISIONS_LOG.md). La decisión del propietario figura a continuación.

Decisión del propietario del 2026-12-16. C3-B queda registrado como **FAIL — ACCEPTED_RESIDUAL_FOR_INTEGRATION**: el incumplimiento original se conserva y no pasa a PASS. La aceptación excepcional se limita a la integración técnica y al cierre de SEC-CREDENTIAL-1, no autoriza producción y traslada la resolución definitiva a PREPROD-GATE-1 ([decisión](DECISIONS_LOG.md), [runbook](../deployment/SESSION_CUTOVER_RUNBOOK.md)). La rotación del CSRF quedó acreditada por `SessionRotationCsrfIntegrationTest` en el cambio propio de contraseña y en el cierre remoto efectivo. Cierre técnico: `CLOSED_WITH_ACCEPTED_RESIDUAL`. Commit único `703e8bb8580bca4c0bd50a44726625e302bd9b9d` (padre 9595cef, árbol `66ce4a3abbe639690f979426f2107fa1e621b1e0`), integrado en `master` como `d98b4204742f07a02ca75699940f6b31691aaac3`. CI premerge sobre el head: backend 1.301 pruebas con 0 fallos (incluidas las 2 CSRF), frontend con focal crítico 52/52, e2e-commercial 11/11 con aislamiento y limpieza PASS, Qodana sin problemas nuevos. `e2e-auth` falló en el intento 1 por un timeout de descarga de pnpm y pasó en el intento 2 (job `153866084590`): 5 PASS, setup 1, Safety 36, hipótesis 19 y limpieza PASS. La revisión automatizada de Codex no reportó hallazgos; no hubo revisión humana obligatoria y no se realizó auditoría de seguridad externa. CI posmerge sobre `master` (run `49923970673`): backend, frontend, e2e-auth y e2e-commercial en éxito. No se repitió la campaña C3-B.

La decisión del propietario conserva la comprobación contextual del perfil tributario y D6 sin rotación, renovación de TTL ni cookie. La diferencia de ASVS 7.2.4 permanece pendiente en PREPROD-GATE-1. El roadmap autorizado es SEC-CREDENTIAL-1 → COMM-RECOVERY-2 → FISCAL-RECOVERY-1 → PREPROD-GATE-1 → despliegue y piloto → SEC-MFA-1 diferida. La ejecución, el corte y las obligaciones preproductivas se detallan en el [runbook](../deployment/SESSION_CUTOVER_RUNBOOK.md).

### SEC-SESSION-2 · CLOSED_WITH_ACCEPTED_RESIDUAL · 2026-12-15

Integración técnica por [PR #102](https://github.com/Brian0261/erp-pos/pull/102), squash cff0e44238ce424c9bd97dc446e59ed981ed885f. Candidato 99e80c86d5a3bdc67335abe7e696cc5be97e2669, árbol aprobado c0c6d95d45d528193a1540039ba6d07a62d9d166. [CI técnica posmerge](https://github.com/Brian0261/erp-pos/actions/runs/49601996116) PASS con clasificación full. La revisión Codex del candidato terminó sin hallazgos y Qodana premerge pasó. La revisión automática tiene alcance limitado.

D1–D6 cubren sesiones propias, comprobación contextual de contraseña, cuota y capacidad reservada, auditoría durable, perfil tributario versionado, retirada de H-01 del artefacto ordinario y eliminación individual de productos elegibles con referencias durables V32. Ver [ADR-007](../adr/core/CORE-ADR-007-acciones-sensibles.md), [QA](../qa/SEC_SESSION_2_QA.md) y [matriz D6](../qa/SEC_SESSION_2_PRODUCTS.md).

La aceptación residual se limita a integración y cierre técnico. Persisten el posible bloqueo global por históricos incompletos, la medición preproductiva de backfill y outbox, las limitaciones de revocación entre dispositivos y foco CDP, el horizonte de conciliación, XSS activo y ausencia de MFA. La diferencia ASVS 7.2.4 sigue abierta con SEC-MFA-1 y PREPROD-GATE-1. Se preservan las obligaciones de corte V32 y todas las condiciones preproductivas. No hay autorización de producción ni inicio de SEC-MFA-1.

### [Histórico al cierre de SEC-HEADERS-1] Estado del 2026-12-14 — SHA técnico integrado `fef3e7fe8c8f620548298f11583fdc314a5e4a09` (cierre de SEC-HEADERS-1)

Base verificada en Git (`git cat-file`) y en las ejecuciones de CI de cada push a `master` (consulta de solo lectura, sin reejecuciones). Los registros de fase que siguen se conservan como **históricos o superados**; el estado `CLOSED_WITH_ACCEPTED_RESIDUAL` de las cinco fases fue autorizado expresamente por el usuario (corrección focal precommit de SEC-HEADERS-1), la aceptación residual concedida para integrar no equivale a aceptación para producción y nada de esto habilita producción.

| Fase | PR y SHA completo en `master` | CI posmerge (push a `master`) | Estado |
| --- | --- | --- | --- |
| SEC-SESSION-1C | #92 `f25de32fb98cef2911d8aee8288571367870f02f` | 48720654047 (success) | CLOSED_WITH_ACCEPTED_RESIDUAL |
| SEC-SESSION-1D | #93 `da184ff32a1518a004ce649b67623f9d9b096a0b` | 48911549884 (success) | CLOSED_WITH_ACCEPTED_RESIDUAL |
| COMM-RECOVERY-1 | #94 `04c642aec2954f92efd5785d4973bc2b2d18af04` | 48938544817 (success) | CLOSED_WITH_ACCEPTED_RESIDUAL |
| SEC-CASH-AUTHZ-1 | #95 `016539dee00cdb085b37487599b418d29f4a681b` | 49053054568 (success) | CLOSED_WITH_ACCEPTED_RESIDUAL |
| CI-RESILIENCE-2A-OBS-RETIRE | #96 `bcd80f5bf68e407032071eea3fddd95c238b4345` | 49124722153 (success) | CLOSED_WITH_ACCEPTED_RESIDUAL |
| SEC-HEADERS-1 (CSP, cabeceras y T4) | #97 `fe29719562f5d1bc4891a02f3e6375438d7c22b5`, #98 `7f423c37c74e0c9d1f3ae33ae2b44539eeaa16d3`, #99 `82ca83f1a840cdd04cdb28744f9040fe84cc7e98`, #100 `fef3e7fe8c8f620548298f11583fdc314a5e4a09` | #97 49158178557 (failure), #98 49191277823 (failure), #99 49224292027 (failure, 2 intentos), **#100 49380089626 (success)** | CLOSED_WITH_ACCEPTED_RESIDUAL (T4 PASS, 2026-12-14) |

**Backend vigente:** Spring Boot 3.5 con sesiones opacas persistidas en PostgreSQL, cookie `HttpOnly` (`__Host-`), protección CSRF, vinculación de sesión, revocación en servidor y RBAC con autorización por recurso en el backend (por ejemplo, las cajas por propietario). **JWT retirado** (SEC-SESSION-1D). Las menciones a JWT en las secciones históricas de este archivo describen el estado de su fecha.

**Riesgos: estado histórico de 1C frente al estado efectivo tras 1D.**

- R-1 (credencial extraíble de `localStorage` por XSS): **mitigado** por la cookie `HttpOnly`; persiste el riesgo de acciones con la sesión activa si hay XSS. SEC-HEADERS-1 reduce la superficie con CSP, no la elimina.
- R-8 (sustitución de credencial): la mitigación con limitación de 1C es histórica; el reemplazo atómico con único ganador quedó acreditado en 1D.
- R-15 (respuesta de logout tardía): limitación aceptada, conservada.
- R-2 y R-10 (fuerza bruta, bloqueo malicioso, MFA, límite de fallos consecutivos): residuos conservados (SEC-MFA-1).
- ASVS 7.2.4: el PARCIAL es el estado histórico de 1C. **No se traslada automáticamente a 1D ni se declara cumplimiento ASVS/NIST.**

**Gate preproductivo (PREPROD-GATE-1), pendiente y obligatorio antes de cualquier uso productivo:** C3-A concluyente (1C); regímenes de rollback B y C tras V31; restablecimiento controlado de contraseñas de más de 72 bytes y evaluación de Argon2id (con SEC-MFA-1); Storefront real y separación de hosts; **TLS, HSTS, redirección HTTP→HTTPS, responsabilidad del perímetro, cabeceras reenviadas confiables y ausencia de cabeceras duplicadas** (CORE-ADR-006 asignó HSTS a SEC-HEADERS-1; su activación efectiva se traslada aquí, sin `includeSubDomains` ni `preload` automáticos); Firefox, Safari e impresoras físicas; humo combinado de navegador con el backend real.

Hoja de ruta congelada: SEC-HEADERS-1 → SEC-SESSION-2 → SEC-MFA-1 → COMM-RECOVERY-2 → FISCAL-RECOVERY-1 → PREPROD-GATE-1 → despliegue y piloto. **Estado histórico de esa fecha.** SEC-HEADERS-1 cerrada y SEC-SESSION-2 pendiente de autorización en ese momento.

### SEC-HEADERS-1 — CLOSED_WITH_ACCEPTED_RESIDUAL (2026-12-14)

- Estado: **cerrada** con T4 PASS. Cierre técnico en `master` `fef3e7fe8c8f620548298f11583fdc314a5e4a09` (PR #100, integrado por squash el 2026-12-14 20:03 UTC; base `82ca83f1a840cdd04cdb28744f9040fe84cc7e98`). El estado fue autorizado expresamente por el usuario; **no habilita producción, no declara conformidad ASVS/NIST y no afirma que CSP elimine el XSS**.
- Integraciones y CI reales (SHA completos):

| PR | Head publicado | SHA integrado en `master` | CI premerge (PR) | CI posmerge (push a `master`) |
| --- | --- | --- | --- | --- |
| #97 | `f64b7e33d2634fe1df08dc08d207689a09d18427` | `fe29719562f5d1bc4891a02f3e6375438d7c22b5` | 49152685762 (success) | 49158178557 (failure: gate Auth, prueba 3 de H-2; causa sin atribuir) |
| #98 | `2f5ebd63515b25e32b603aef8a8a049a95311383` | `7f423c37c74e0c9d1f3ae33ae2b44539eeaa16d3` | 49189542908 (success) | 49191277823 (failure: `QA_TRANSITION_NO_LOGOUT_ANSWER`; corregido en #99) |
| #99 | `875c8fb6ba7f20d6e4b5cafb149f27b0d6f75475` | `82ca83f1a840cdd04cdb28744f9040fe84cc7e98` | 49222864874 (success) | 49224292027 (failure en los intentos 1 y 2: bootstrap de Maven de `e2e-commercial` con HTTP 429; Commercial no se ejecutó) |
| #100 | `c47bdab1d03209d623225a52c8d3ce07d9877d49` | `fef3e7fe8c8f620548298f11583fdc314a5e4a09` | 49378008107 (success) | 49380089626 (success, intento 1, sin rerun) |

- **T4 PASS:** la CI oficial posmerge sobre el SHA técnico `fef3e7f` (run 49380089626, evento push a `master`, clasificación `full`, intento 1) pasó con `backend`, `frontend`, `e2e-auth` y `e2e-commercial` en success y con Commercial efectivamente ejecutado. Los runs históricos 49158178557, 49191277823 y 49224292027 conservan su resultado fallido; no se reejecutó ninguno y el permiso excepcional de rerun focal no se utilizó.
- Gates efectivos (idénticos en la CI del PR #100 y en la posmerge sobre `fef3e7f`): `backend`, `frontend`, `e2e-auth` y `e2e-commercial` en success; paso «Verify security headers on real Nginx» en success; Auth `5 PASS / 0 FAIL / 0 SKIPPED; setup 1 PASS; safety 36 PASS; hypotheses 19 PASS` (H-1 y H-2, con la regresión permanente de H-2 dentro del inventario del gate; el log oficial agrega el total y no la nombra por separado); Commercial `10/10 tests PASS`; limpieza de los entornos aislados PASS en ambos gates. `qa:selftest` (frontend): **263 pruebas, 262 aprobadas, 1 omitida, 0 fallidas** en cada ejecución; la única omisión es el control de propietario ajeno de las autopruebas de Maven, que exige root y fue acreditado localmente (72/72 en Ubuntu 24.04 y 26.04 como root); **no se presenta como ejecutado en CI**.
- Evidencia real de la caché de Maven (alternativa B, D-026): la entrada se guardó y se reutilizó de verdad en el PR y en `master`; `e2e-auth` y `e2e-commercial` no descargaron la distribución en ninguna de las dos ejecuciones. Tabla por job en [QA de la caché verificada](../qa/SEC_HEADERS_1_T4_MAVEN_CACHE_QA.md). Revisión de Codex completada sobre `c47bdab` sin hallazgos (no es una auditoría de seguridad independiente), Qodana en success, cero conversaciones.
- Riesgos residuales aceptados **solo para integración y cierre de SEC-HEADERS-1**: causas históricas de los fallos de Auth sin atribuir (runs 49158178557 y 49191277823); sesión nueva que permanece viva hasta caducar tras perder su cookie; dependencia de `request.headerValue` con comportamiento fail-closed; contrato de `finish()` acotado por el timeout de la prueba; deuda de tipado E2E documentada; riesgos de CSP (`'unsafe-inline'` en `style-src`), PDF y compatibilidad; origen exacto del HTTP 429 no determinado; dependencia de Maven Central con caché fría y entre una y tres descargas iniciales satisfactorias sin contar reintentos; posible evicción de la caché; entradas corruptas e inmutables que requieren invalidación autorizada (`v1` → `v2` o eliminación); dependencia del servicio oficial de GitHub Actions Cache; omisión del control de propietario ajeno en runners no root. Son riesgos aceptados, no defectos resueltos.
- **PREPROD-GATE-1 sigue obligatorio** con todas sus obligaciones (véase el gate preproductivo de arriba): TLS real, HSTS, redirección HTTP→HTTPS, responsabilidad del perímetro, cabeceras reenviadas confiables, ausencia de duplicados, Firefox y Safari, impresoras físicas, humo combinado navegador/Nginx/backend real, C3-A concluyente, regímenes de rollback B y C, separación efectiva de hosts con Storefront y demás requisitos vigentes.
- **Estado histórico del 2026-12-14.** SEC-SESSION-2 estaba pendiente de autorización.

### [Histórico, superado] SEC-HEADERS-1 — CSP y cabeceras de seguridad — candidato local corregido (2026-12-13)

- Estado: candidato en la rama `feat/sec-headers-1` (base `bcd80f5bf68e407032071eea3fddd95c238b4345`), **sin staging, commit, push ni PR**. Tras la corrección focal precommit el veredicto local es **READY_FOR_COMMIT**: las garantías locales están acreditadas y no queda ninguna decisión de seguridad pendiente (los gates remotos y de preproducción siguen pendientes). No es READY_FOR_MERGE ni CLOSED, no habilita producción y no declara conformidad ASVS/NIST ni que CSP elimine el XSS. Evidencia, con su origen (nueva, reutilizada por blob, histórica, solo remota, preproducción), en [SEC_HEADERS_1_QA](../qa/SEC_HEADERS_1_QA.md): backend 1239/1239 (reutilizada por blob: ningún archivo de backend cambió), Vitest 1310/1310, `qa:selftest` 222/222, `e2e:focal` 262/262, crítico 52/52, billing-series 6/6, internal-note 6/6, comprobación HTTP sobre Nginx real 38/38; mutantes de `worker-src` 7/7, de activos 2/2 y del destino del runner 9/9.
- Qué cambia (infraestructura de frontend, QA, un activo derivado para el PDF y un test de backend; **`src/main` del backend, `SecurityConfig`, Auth, comercial, DB/Flyway, REST y Storefront intactos**): un snippet canónico único de cabeceras de la SPA (`frontend/nginx-security-headers.conf`, copiado fuera de `conf.d`), `nginx.conf` con herencia explícita de `add_header`, política propia de `/api/`, `server_tokens off` y protección también de los errores generados por Nginx (400, 403, 413, 414, 502, 504); imagen de Nginx fijada por versión y digest; `optimization.styles.inlineCritical: false` en producción (el HTML ya no lleva estilos ni `onload` en línea; comparado con el baseline: capturas idénticas píxel por píxel en login, dashboard y chunks diferidos, en claro y oscuro).
- CSP de la SPA (validada sobre el build real): `default-src 'none'; script-src 'self'; script-src-attr 'none'; style-src 'self' 'unsafe-inline'; img-src 'self'; font-src 'self'; connect-src 'self' blob:; frame-src blob:; worker-src 'none'; object-src 'none'; base-uri 'self'; form-action 'self'; frame-ancestors 'none'`, más `X-Content-Type-Options: nosniff`, `X-Frame-Options: DENY`, `Referrer-Policy: same-origin` y `Permissions-Policy`. API: `default-src 'none'; base-uri 'none'; form-action 'none'; frame-ancestors 'none'`. Excepciones (las del plan aprobado): `'unsafe-inline'` solo en `style-src` y `blob:` en `connect-src` y `frame-src`.
- **`worker-src 'none'` restaurado.** El candidato anterior llevaba `worker-src blob:` (desviación no ratificada) porque pdfkit decodifica los píxeles de un PNG con canal alfa en un Worker creado desde un Blob. Ahora el A4 usa un único activo derivado (`logo-inktoy-pdf.png`: el logo oficial sobre blanco, RGB sin alfa; el original y los logos de login y layout no cambian) y el recorte térmico se exporta como JPEG (el canvas siempre exporta PNG con alfa). Resultado medido: 0 Workers y 0 violaciones CSP en la vista previa, la apertura, la impresión y la descarga en A4, ticket de 80 mm y ticket de 58 mm; PDF inspeccionado (papel, una imagen sin máscara de transparencia, texto decodificado) y presentado por el visor; el A4 renderizado es idéntico píxel por píxel salvo la hora de generación y los tickets difieren como máximo 1/255.
- **Runner de Nginx real restringido:** `verify-nginx-headers.mjs --base-url` solo admite literales de loopback canónicos, solo GET y HEAD, sin seguir redirecciones; `--allow-host` se eliminó. Sin solicitudes a staging, producción ni servicios externos.
- Mejoras técnicas diferidas (sin fase propia ni fecha; no alteran la hoja de ruta congelada): CSP estricta con nonces o hashes, Trusted Types y retirar `'unsafe-inline'` de `style-src`.
- HSTS no se emite (el Nginx de la imagen no termina TLS): pasa a PREPROD-GATE-1, junto con TLS, redirección HTTP→HTTPS, responsabilidad del perímetro, cabeceras reenviadas confiables y ausencia de duplicados, Firefox, Safari e impresoras físicas.
- Riesgos residuales: `style-src 'unsafe-inline'` (inyección de CSS), confianza en los blobs de la propia aplicación, JPEG con pérdida (máx. 1/255) en el logo térmico y copia derivada del logo que debe mantenerse en paso con el original (una prueba por píxel lo exige). Un fallo aislado de `AuthAuditLoggingIntegrationTest` (`TOKEN_MISMATCH`) en una corrida del Build no se reprodujo y no se atribuye; si reaparece en una corrida requerida o en la CI oficial se diagnosticará antes de autorizar el merge.
- Pendiente: gates Git autorizados, CI oficial con los cuatro required checks (incluido el paso «Verify security headers on real Nginx», no ejecutado en remoto) y verificación posmerge.

### Registros históricos de fases previas (superados por el estado vigente)

**[Histórico, superado] SEC-CASH-AUTHZ-1 — candidato local en `fix/sec-cash-authz-1` (2026-12-12).** Ya integrada: PR #95. L0 `STATIC_CONFIRMED — BASELINE_HTTP_REPRODUCTION_NOT_EXECUTED`. Detalle por propietario salvo lectura supervisada, cierre exclusivamente propio y reporte financiero denegado a todo actor con CAJERO. Véase [QA del candidato y gates pendientes](../qa/SEC_CASH_AUTHZ_1_QA.md).

**[Histórico] SEC-SESSION-1D — integrado en `master` mediante el PR #93 (squash `da184ff32a1518a004ce649b67623f9d9b096a0b`, estado MERGED verificado con `gh pr view 93`, 2026-12-12 01:15 UTC). Registro de la fase previa a la integración (2026-12-11, candidato READY_FOR_COMMIT en la rama `feat/sec-session-1d`):** Cookie opaca + CSRF + sustitución con único ganador + throttle durable implementados y acreditados con PostgreSQL real y navegador real; JWT retirado. Verde sobre el candidato: backend completo con Testcontainers (105 clases, **1156 pruebas, 0 fallos**), Vitest (1227), `tsc`, `ng build`, `e2e:focal`/crítico, `qa:selftest`, billing-series e internal-note, los **runners oficiales Auth (safety 19, gate 5 + setup 1, hipótesis H-1/H-2 13) y Commercial (10/10)**, **29 de 29 mutaciones de seguridad detectadas** (M08 resuelto con una prueba permanente de orden de bloqueo; M22–M25 nuevas) y el simulacro de corte (39 PASS y 2 resultados negativos esperados: tras V31 no hay rollback solo de código y una restauración directa tras reabrir tráfico pierde escrituras posteriores). Decisiones tomadas: rollback inexistente tras V31 **aceptado solo para integración, no para producción**; cabecera `X-Inktoy-Csrf` ratificada con condiciones; rechazo de contraseñas de más de 72 bytes aprobado; ruta inexistente → 500 preexistente (mantenimiento posterior). Segunda tanda precommit: P1 (carrera `attempt()`/`deleteStale()`) reproducida y corregida *fail-closed* en `JdbcLoginThrottleStore`, H-1 completado con señuelo `tienda.localhost` IPv4/IPv6, H-2 completado con login/logout concurrentes en navegador real (hipótesis 13 → 18, residual R-15), runbook §7.2-B precisado, mutaciones 32/32 y runners Auth/Commercial revalidados. **Pendiente tras la integración:** el gate preproductivo obligatorio (regímenes de rollback B y C, restablecimiento controlado de contraseñas largas, evaluación de Argon2id con SEC-MFA-1); T4 y los gates Git quedaron cubiertos por el merge del PR #93 (el detalle de los checks no se reverificó en COMM-RECOVERY-1). No habilita producción; sin conformidad ASVS/NIST. Véase [CORE-ADR-006](../adr/core/CORE-ADR-006-sesion-por-cookie-opaca.md), [SEC_SESSION_1D_QA](../qa/SEC_SESSION_1D_QA.md) y [SESSION_CUTOVER_RUNBOOK](../deployment/SESSION_CUTOVER_RUNBOOK.md) §7.

Proyecto en estado pre-piloto con MVP funcional, estabilizado y con validaciones tecnicas/QA documentadas.

### CI-RESILIENCE-2A-OBS-RETIRE — [histórico] READY_FOR_COMMIT local (2026-12-13), integrado después en el PR #96

- Estado: validado localmente en la rama `fix/ci-resilience-2a-obs-retire` (base `016539dee00cdb085b37487599b418d29f4a681b`). Sin push, PR, merge, tag ni rerun remoto. Veredicto y evidencia en [CI_RESILIENCE_2A_OBS_RETIRE_QA](../qa/CI_RESILIENCE_2A_OBS_RETIRE_QA.md). No es CLOSED y no habilita producción.
- Qué cambia (solo CI, pruebas y configuración de pruebas; `src/main`, Auth, comercial, DB/Flyway, REST y Storefront intactos): bootstrap de Maven con reintentos acotados, `Retry-After` y barrido del grupo de `timeout` tras fallo o cancelación; observador APT retirado; pools de pruebas con `minimum-idle=2`/`idle-timeout=10000` (máximo 10) y guardias del presupuesto de conexiones; servicios efímeros de las pruebas solo en loopback mediante un SPI de Testcontainers.
- Evidencia local: backend 1235/1235 en dos ordenaciones (1174 históricas + 61 nuevas, 0 SQLSTATE 53300; picos PostgreSQL HTTP 22/23 y sesiones 19/21 frente a 93/73 del baseline); `qa:selftest` 116/116 con las 31 pruebas Maven; frontend, Auth (1/5/19/18) y Commercial (10/10) acreditados en la corrida de QA.
- Compatibilidad de `timeout`: en uutils 0.10.0 (Ubuntu 26.04 local) el KILL final de `timeout -k` no llega al grupo; el barrido lo cubre. Proveedor de `timeout` en el runner de GitHub no demostrado.
- Límites y pendientes locales: los picos de PostgreSQL son muestreados; WSL sin acreditar; la caché de Maven sigue diferida (**[posterior]** reevaluada tras el incidente HTTP 429 del run 49224292027 e integrada en el PR #100; véase SEC-HEADERS-1 arriba y D-026).
- Pendiente de CI oficial (gate premerge, `ubuntu-latest`): ejecución efectiva de las 31 pruebas Maven dentro de `qa:selftest` con el `timeout` y el `unzip` reales del runner; el `unzip` real ya está acreditado localmente, pero no en el runner; compatibilidad efectiva del supervisor y aislamiento Linux. Después: los cuatro required checks y verificación posmerge.
- [Histórico] Siguiente fase congelada al momento del registro: SEC-HEADERS-1 (ya en candidato local; véase arriba).

### COMM-RECOVERY-1 — reconciliación durable en el cliente — candidato (2026-12-11)

- Estado: candidato en la rama `fix/comm-recovery-1` (base `da184ff32a1518a004ce649b67623f9d9b096a0b`), sin staging, commit, push ni PR. Veredicto y evidencia en [COMM_RECOVERY_1_QA](../qa/COMM_RECOVERY_1_QA.md). No es CLOSED y no habilita producción.
- Qué cambia (solo frontend; backend, endpoints, DB, Flyway, Auth, guards, infraestructura, Storefront y `.env` intactos): D1 salir de una operación ya completada conserva el contexto y avisa «No vuelvas a cobrarla»; D2 ningún fallo incierto afirma que la venta o la conversión falló (lista permitida mínima de respuestas definitivas; sin reintentos); D3 `RESULT_UNAVAILABLE` se presenta como venta registrada con detalle retirado; D4 caja original cerrada solo si lo prueba su lectura; D5 acción explícita «Consultar ventas recientes»; D7 contrato documentado sin JWT.
- Límites: PREPARED no prueba la ausencia de un checkout en vuelo; el doble cobro manual tras pérdida total de información se reduce, no se elimina; COMM-RECOVERY-2 (continuidad supervisada, D6) es solo una propuesta y no se inició; sin conformidad ASVS/NIST.
- Pendiente: push/PR autorizados por separado, CI oficial con los cuatro required checks y verificación posmerge. Siguiente fase propuesta (no iniciada): SEC-CASH-AUTHZ-1 (posible BOLA/IDOR en `GET /cash-registers/{id}`, severidad por validar).

### SEC-SESSION-1C — revocación efectiva de sesiones en servidor — candidato en integración (2026-12-10)

- Estado: candidato en la rama `fix/sec-session-1c` (base `d337d03fbf6af2e99afaca736210267facfb06dd`), publicado mediante un PR hacia `master` tras la aceptación residual expresa del usuario (solo para integración; no autoriza producción; sin merge). **No está CLOSED**: exige gates Git autorizados, CI oficial y verificación posmerge (T4). No se afirma conformidad ASVS integral ni POS listo para producción.
- Qué cambia: PostgreSQL es la autoridad de sesión (arquitectura D, [CORE-ADR-005](../adr/core/CORE-ADR-005-revocacion-efectiva-de-sesiones.md)): `auth_sessions`, `users.security_version` con trigger y `auth_security_events` (migración `V30`), revocación individual (`POST /api/v1/auth/logout`) y global (incremento de versión, sin `UPDATE` masivo), caducidad absoluta (máx. 60 min) e inactividad (15 min), touch ≤ 1 por minuto y sesión fuera de la petición, roles en vivo, cuota de 60 inicios por usuario y hora, retención 30/365 días con limpieza acotada, perfil JWT HS256 estricto (`typ`, `iss`, `aud`, `sub` = UUID, `sid`) y `JWT_SECRET` obligatorio sin valor por defecto. Correcciones: F-1 (cuenta deshabilitada → 401 genérico), F-2, F-3 (`TraceIdFilter` con orden explícito) y H-1 (fallo de persistencia → 503/500, nunca 401); `LoginRequest.toString()` redactado (filtraba la contraseña en el log DEBUG).
- Operación: re-login obligatorio sin ventana legada (D1); separación de claves K1/K2/K3/K4 (D8); runbook [SESSION_CUTOVER_RUNBOOK.md](../deployment/SESSION_CUTOVER_RUNBOOK.md) **no ejecutado en ningún entorno real**; validado solo con el simulacro aislado `SessionCutoverSimulationIntegrationTest` (claves sintéticas).
- Frontend: `signOut(expected)` con revocación en servidor, resultado confirmado/401/sin confirmar y aviso en Login; el aviso de fallo local no dice que cerrar el navegador borre `localStorage` (desviación deliberada del texto aprobado en la enmienda). Un cierre pedido desde una vista obsoleta (otra pestaña instaló otra identidad) ya no retira ni revoca la identidad nueva (`'superseded'`, sin redirección). Un inicio de sesión sobre una credencial almacenada revoca esa credencial sustituida con su propio bearer tras instalar la nueva; si no se confirma, aviso accesible ligado a la instancia, sin cerrar la sesión nueva (detalle en CORE-ADR-005).
- Pruebas definitivas: backend `./mvnw test` completo **1049 pruebas, 0 fallos, 0 errores, 0 omitidas** tras la corrección P2 (+7 sobre las 1042 de `bbb53f2`; 1031 en el candidato anterior a la corrección focal; +11 de la corrección: 2 del buffer, 5 de PostgreSQL —actividad pendiente, orden entre instancias, commit real, transacción del llamador y compatibilidad de locks—, 2 de concurrencia, 1 de contrato 405 y 1 de agotamiento del pool). Reutilizadas (blobs del backend, de la configuración y del contrato intactos): backend 1042 y simulacro de corte. Candidato final de la corrección de sustitución (congelado antes de la pasada integral): frontend unitarias **1214 en 58 suites** (antes 1183/57), `tsc` de aplicación y de specs y build de producción sin errores, `qa:selftest` 101/101 (0 omitidas), focal crítico **44/44** (42 + 2: sustitución confirmada y cierre desde vista obsoleta) y focal completo **245/245** (242 + 3). Gates oficiales **reejecutados** sobre ese candidato: Auth 5 PASS / 0 FAIL / 0 SKIPPED, setup 1 y safety 15, y Commercial 10/10 (copia de raíz corta verificada idéntica al árbol del repositorio; la evidencia lleva el sello `d337d03` con `dirty: true`). Simulacro de corte `SessionCutoverSimulationIntegrationTest` 5/5 (incluido y verde en la suite backend completa). Correcciones de la revisión: instante de actividad real en el buffer, `GET`/`PUT`/`PATCH`/`DELETE /auth/logout` → 405 con `Allow: POST` (antes 500), identidad de prueba histórica renombrada y pruebas de transacción, agotamiento de pool y orden de locks.
- Rendimiento (C3): **C3 original: FAIL en login durable y NO CONCLUYENTE en admisión** (primera campaña sobre disco de contenedor, fdatasync medido 2,9 ms: login 1,16×/1,27× con medianas verdaderas y CV de admisión del 22–41 %; sobre tmpfs 1,04×/1,07× en login y 0,91–1,01× en admisión). **Enmienda autorizada de C3 (2026-12-10)** sin reducir la durabilidad: C3-A (admisión) conserva p95 ≤ 1,10× y el criterio de CV < 10 % por grupo con almacenamiento durable como referencia (tmpfs no lo sustituye); C3-B sustituye el límite relativo solo para el login por un **presupuesto de ingeniería provisional de InkToy** (no atribuible a OWASP, NIST ni a un estándar de latencia): p95 del candidato ≤ 200 ms e incremento ≤ 30 ms frente al baseline comparable, sin errores, sin pérdida de durabilidad, sin agotamiento del pool, sin deadlocks ni esperas de lock descontroladas. La enmienda no convierte en PASS el resultado original. Campaña focal única (definida antes de ejecutarse; PostgreSQL 16 en contenedor con CPU 2 y 1 GB sobre almacenamiento **durable**, JVM `-Xms512m -Xmx512m`, BCrypt coste 10 en ambas bases, 3 rondas de calentamiento y 10 medidas con orden alternado 5/5, 4000 peticiones por escenario y ronda con concurrencia 16, logins 120 y 60 con concurrencia 8; touch válido 1500/1500 sesiones por ronda con drenaje de 182–494 ms; 0 errores en ambos lados): **C3-A (admisión, mediana del p95 de las rondas, candidato frente a baseline)**: `/auth/me` 8,00 frente a 8,60 ms (0,930×; CV 14,7 % candidato y 5,0 % baseline), petición con touch 8,24 frente a 8,89 ms (0,926×; CV 23,4 % y 14,7 %) y petición sin touch 8,52 frente a 8,87 ms (0,961×; CV 19,6 % y 47,1 %, con dos rondas del baseline en 22–23 ms). Como el CV de al menos un grupo supera el 10 % exigido, **los tres escenarios son NO CONCLUYENTES** aunque las medianas queden bajo 1,10× (intervalo bootstrap del 95 % del cociente, solo informativo: 0,85–1,12, 0,81–1,13 y 0,55–1,09). **C3-B (login durable)**: usuarios distintos p95 69,21 → 77,73 ms (+8,53 ms; 1,123× original; p99 70,7 → 79,5 ms; 119 → 107 logins/s) y mismo usuario p95 69,89 → 88,00 ms (+18,11 ms; 1,259× original; p99 71,1 → 100,8 ms; 113 → 102 logins/s); máximo del p95 por ronda 107,5 y 96,6 ms; 0 errores, 0 deadlocks (`pg_stat_database`), 0 esperas de lock superiores a 200 ms registradas por PostgreSQL y ningún `touch_*` ni error de adquisición de conexión en el log de la aplicación. **C3-B: PASS** frente a su presupuesto provisional (el CV del candidato en el login mixto fue 11,8 %, pero el presupuesto es absoluto y el margen es amplio). Fuentes probables del ruido que impide concluir C3-A: episodios esporádicos del anfitrión (rondas aisladas con p95 de 14–23 ms en un solo lado; un escritorio con carga ajena, dos JVM, PostgreSQL y el generador de carga en el mismo equipo), efecto de orden (la segunda aplicación medida en una ronda es 10–20 % más rápida; el orden alternado lo compensa, no lo elimina) y, en la campaña anterior, JIT sin estabilizar (resuelto con 3 calentamientos). No se ejecutarán más campañas ni optimizaciones: se recomienda repetir C3-A en infraestructura representativa y aislada (CPU fijada, más de 30 rondas) antes de producción. Las mediciones previas (tmpfs y disco) se conservan como evidencia complementaria. Nota metodológica: el script de la primera campaña imprimía la mediana superior de cada grupo (ratios 1,17×/1,28×); con la mediana verdadera son 1,16×/1,27×. **Decisión del usuario (2026-12-10).** C3-A queda **PARTIAL, aceptado excepcionalmente solo para la integración de SEC-SESSION-1C**; no se acepta como PASS ni para producción. No se declara ausencia demostrada de regresión: las medianas (0,930×, 0,926× y 0,961×), sus intervalos de confianza y los CV se conservan tal como se midieron. El criterio técnico no cambia (p95 del candidato ≤ 1,10× el baseline, variabilidad dentro del criterio acordado, almacenamiento durable y sin errores inesperados) y la obligación pasa al gate previo a producción. C3-B queda **PASS** frente al presupuesto aprobado; el descenso aproximado del 10 % del throughput de login (119 → 107 y 113 → 102 logins/s) es un resultado observado en el equipo de desarrollo, no una capacidad productiva acreditada. C3 original: no satisfecho completamente (login durable fuera del límite relativo original; admisión no concluyente).
- Corrección P2 (PR #92, 2026-12-10, local): la admisión evalúa la vigencia con el instante tomado **después** de leer la fila (`SessionAdmissionService.java`), de modo que una espera por conexión no admite una sesión vencida durante ella; una sola consulta y una sola lectura del reloj. +4 pruebas unitarias y +3 de integración (espera real de pool, 401 sin ejecutar el controlador comercial ni `touch`); rojo sobre `bbb53f2`, verde después, mutación detectada. Verificado: backend completo 1049/1049, gate Auth 5 PASS (setup 1, safety 15), gate Commercial 10/10; frontend sin cambios (evidencia de `bbb53f2` reutilizada). Sin staging, commit ni push; la conversación de Codex sigue sin resolver. Detalle en [CHANGE_CONTROL.md](CHANGE_CONTROL.md).
- Límites y diferidos (D9): sin lista/cierre de sesiones por el usuario (ASVS 7.5.2 no satisfecho; 7.4.5 solo por runbook SQL), sin límite de tasa general, cookies `HttpOnly`, gestión de claves/KMS ni MFA; el bearer en `localStorage` sigue expuesto a XSS. SEC-SESSION-1D, COMM-RECOVERY-1 y CI-RESILIENCE-2A-OBS-RETIRE no se iniciaron. **ASVS 7.2.4 es PARCIAL**: cada login emite un `sid` nuevo y el frontend revoca la credencial sustituida con su propio bearer tras instalar la nueva (R-8 mitigado con limitación), pero esa llamada no garantiza la terminación atómica ante pérdida de conexión, cierre del navegador o falta de confirmación, y una sesión emitida cuyo login se perdió en tránsito no es revocable por el cliente; la exposición máxima la fija la caducidad absoluta (la inactividad solo cierra una credencial que deja de usarse); aceptado por el usuario exclusivamente para integrar 1C, y la terminación efectiva de la sesión sustituida ligada al servidor es requisito obligatorio de planificación y resolución de SEC-SESSION-1D. Registro de riesgos con responsables y gate previo a producción: [CORE-ADR-005](../adr/core/CORE-ADR-005-revocacion-efectiva-de-sesiones.md).
- Cambios de configuración: `.env.example` sin valor de `JWT_SECRET` (el valor de ejemplo anterior se rechaza al arrancar); `.env` y secretos reales no se tocaron. Documentos y entradas: [CHANGE_CONTROL.md](CHANGE_CONTROL.md), [DECISIONS_LOG.md](DECISIONS_LOG.md).
- Pendiente: gates Git autorizados, CI oficial con los cuatro required checks y verificación posmerge (T4); validación del gate previo a producción (C3-A concluyente incluido). SEC-SESSION-1C no está CLOSED.

### SEC-SESSION-UX-1 — CLOSED (2026-12-10)

- Estado: CLOSED. PR [#91](https://github.com/Brian0261/erp-pos/pull/91) integrado mediante squash, SHA `d337d03fbf6af2e99afaca736210267facfb06dd` (padre `d2d6118`). CI run 48609437693 (intento 1) en success; focal crítico 40/40, Auth 3/3 y Commercial 10/10. No se afirma POS listo para producción.
- Defectos (severidad MEDIA): P1, al retirar una vista protegida o un diálogo por una transición de sesión (lectura 5xx o de transporte, cambio de identidad, verificación de permisos) el foco quedaba en `<body>`; P2, el botón «Verificar sesión» se retira mientras se verifica y el foco se perdía en cada reintento. Causa: `layout.component.ts` alterna contenido y estado sin gestionar el foco (B4 retira la vista a propósito). Los textos y la retirada de la vista de B4 son intencionales y no cambian.
- Solución: solo presentación y accesibilidad en `LayoutComponent`. Sigue el último foco dentro de `main`, `app-confirm-dialog` o un modal (`focusin`) y, en `afterEveryRender`, si ese elemento se desconectó por la transición y el foco cayó a `<body>`, lo lleva al estado de sesión (`p[role=status][data-session-state][tabindex=-1]`) o, ya autorizado el contenido, a `<main tabindex="-1">`. No actúa en la carga inicial, ni si el foco está en la barra lateral, el encabezado o un control que el usuario enfocó después, ni cuando la pantalla fijó su propio foco; no emite solicitudes ni usa temporizadores. CSS: `:focus-visible` con contorno de 2 px (`--color-text-primary`).
- Seguridad e integridad: sin cambios en `canRenderContent`, `AuthService`, guards, interceptor, login, backend, contratos ni lógica comercial. Fail-closed, ownership, descarte de respuestas tardías y retirada de datos de la identidad anterior se mantienen. El POS conserva carrito y operación `PREPARED` y no emite escrituras.
- Pruebas: 7 unitarias nuevas en `layout.component.spec.ts` (1125→1132 casos, 56 suites); 5 identidades E2E nuevas (`SEC-SESSION-UX-1 a failed read … 1440|390|320`, `… a 403 with changed roles …` y `SEC-SESSION-UX-1 POS withdrawn by an unverified read …`) y refuerzo, con identidad intacta, de `a session change withdraws the void view and its dialog …` (ahora con dos perfiles sintéticos distintos —id, usuario y correo— resueltos por bearer) y de la prueba del POS (compara línea, cantidad, precio, descuento, propietario y la operación `PREPARED` antes y después de la verificación). Inventario focal 232→237 y crítico 37→40 (A/C 1440, D y B promovido). Con la capa baseline las 6 pruebas E2E que afirman foco fallan por foco inactivo y 231 pasan; con el candidato pasan. El autotest `does not depend on a fixed number of tests` ahora elimina `pos-cart-revalidation` (sin identidades críticas) porque `pos-workspace` pasó a tener una identidad crítica.
- Fuera de alcance, registrados sin crear fases: P3 (deep link perdido en arranque en frío con 503 y ausencia del aviso de sesión expirada en arranque en frío con 401, ambos en `roleGuard`), devolución del foco al buscador del POS tras el remontaje y propagación de cambios de rol sin HTTP 403 (SEC-SESSION-1C/1D).
- Límites: solo Chromium; sin lectores de pantalla, Firefox, Safari ni dispositivos físicos; no es una auditoría WCAG integral. Con ratón el navegador no muestra el anillo de foco (`:focus-visible`).
- Pendiente: ninguno propio; P3, el foco del buscador del POS y la propagación de roles se abordan en SEC-SESSION-1C/1D (véase abajo).

### POS-CART-RENDER-1 — CLOSED (2026-12-10)

- Estado: CLOSED. PR [#90](https://github.com/Brian0261/erp-pos/pull/90) integrado mediante squash, SHA `d2d61181a75feded95b759932fab5aa8f8ed0ff7` (padre `4277ca0`). CI previo al merge: run 48555629074 (`e56eefa`) y Qodana 48555628943 en success. CI posmerge: run 48557999505 sobre `d2d6118`. Attempt 1: `changes`, `backend`, `frontend` y `e2e-commercial` en success; `e2e-auth` falló por un HTTP 429 externo al descargar el Maven Wrapper en el paso de bootstrap, sin ejecutar el gate Auth; focal crítico 37/37 y Comercial 10/10 acreditados en ese attempt. Attempt 2 (`gh run rerun --failed`): `e2e-auth` en success con el gate Auth ejecutado (3 PASS / 0 FAIL / 0 SKIPPED; setup 1; seguridad 12) y resultado global SUCCESS. No se afirma que los otros cuatro jobs se ejecutaron de nuevo en attempt 2, porque no quedó demostrado. El incidente de resiliencia de Maven queda pendiente de evaluación en CI-RESILIENCE-2A-OBS-RETIRE. Evidencia: `InkToyBackups/POS-CART-RENDER-1-CLOSEOUT` y `POS-CART-RENDER-1-FINAL-CLOSEOUT`. No se afirma POS listo para producción.
- Defecto: en el carrito del POS, al insertar una línea mientras otra cambia el `value` de su `input` en la misma pasada de render, una línea existente podía quedar con caja 0×0, fuera del árbol de accesibilidad y sin foco, mientras seguía en el estado comercial y en el total y `COBRAR` seguía habilitado. Severidad HIGH (riesgo de cobrar líneas que el cajero no ve). El estado comercial (borrador, importes, total, modal de carrito completo) permaneció íntegro; solo la capa visual falló.
- Patrón asociado: `container-type: inline-size` repetido en cada `app-pos-cart-item`. La reproducción mínima sin Angular fallaba 20/20 en Chromium 149 y 159.0.8154.6 y 0/20 en Firefox 151 y WebKit 26.5; con un único contenedor ancestro, 0/20. Es un patrón de Blink asociado al fallo; el mecanismo interno exacto no se conoce y no consta confirmación del equipo de Chromium.
- Corrección: solo CSS. El contenedor pasa a ser uno compartido (`fieldset.cart-edit-group`, `container: pos-cart-lines / inline-size`) y las dos consultas `@container` de la línea (380 px y 260 px) se nombran `pos-cart-lines`. Sin cambios en lógica comercial, persistencia del carrito, `pos-page.component.ts`, backend, contratos ni dependencias. El contenedor con nombre funciona con la encapsulación emulada de Angular; no hizo falta alternativa anónima.
- Pruebas: 11 identidades nuevas `POS-CART-RENDER-1 …` (tres disparadores × 1440/390/320, umbrales 259/260/261 y 379/380/381 px, y edición bloqueada con recuperación tras liberar el bloqueo), añadidas a los inventarios focal completo (232 = 221 + 11) y crítico (37 = 26 + 11). Con los estilos del baseline, los 9 disparadores y la prueba de bloqueo fallan por «la línea 1 no es visible»; con el candidato pasan 11/11. Matriz de disparadores sin líneas ocultas en el candidato y geometría idéntica al baseline en 8 anchos. Unitarias 1125/56 archivos, `tsc` app y specs, build, `qa:selftest` 101/101, `e2e:focal:critical` 37/37 y `e2e:focal` 232/232. Chromium 159.0.8154.6 sobre la app completa: candidato sin fallos y baseline con fallos. Gates oficiales con PostgreSQL efímero sobre copia de raíz corta con blobs verificados antes y después: Auth 3 PASS / 0 FAIL / 0 SKIPPED (setup 1, seguridad 12) y Comercial 10/10 PASS con envío fiscal denegado y limpieza propia. Backend no ejecutado.
- Límites de la evidencia: la reproducción es determinista con `renderGate`, que fuerza la coincidencia de render; no se midió la frecuencia en uso real. Las capturas y comparaciones se hicieron en Chromium 149 (QA Linux) y 159 (host). No se verificó en dispositivos físicos. Los patrones equivalentes de contenedor repetido por elemento de lista con inserciones dinámicas deben evaluarse caso por caso; no se establece una regla general de arquitectura.
- T4 cumplido: validación operativa `full` PASS sobre el PR #90 con los cuatro required checks (`backend`, `frontend`, `e2e-auth`, `e2e-commercial`; app 15368) y CI posmerge satisfactorio tras el reintento descrito arriba. Los criterios T4 que figuraban como pendientes quedaron satisfechos.

### QA-REGRESSION-1 — CLOSED (2026-12-10)

- Lote A: CLOSED, PR [#87](https://github.com/Brian0261/erp-pos/pull/87), SHA integrado `b1c78659964c10b1f14cab48f34053b0c1ff7ef5`.
- Lote B: CLOSED, PR [#88](https://github.com/Brian0261/erp-pos/pull/88), SHA integrado `961e45b09c6a8211c11a7248ec3ee975977fbc08`. Integra autopruebas QA y el gate focal crítico en CI, con evidencia focal esquema 2 (26/26 escenarios críticos aprobados).
- Lote C: CLOSED (antes ADMIN_AND_DOCS_COMPLETE). La protección de `master` tiene cuatro required checks (`backend`, `frontend`, `e2e-auth`, `e2e-commercial`; app 15368). La validación operativa `docs_only` pasó con el PR documental [#89](https://github.com/Brian0261/erp-pos/pull/89), integrado como `4277ca0`. Detalle en el playbook, D-024 y CHANGE_CONTROL.
- Verificación operativa: OPERATIONAL_VERIFICATION_DOCS_ONLY PASS (PR #89) y OPERATIONAL_VERIFICATION_FULL PASS (PR #90, cuatro checks efectivos, app 15368). QA-REGRESSION-1 queda CLOSED; no se afirma POS listo para producción.

### VENTAS-RD-1 — CLOSED técnico (2026-11-07)

- Alcance: `GET /api/v2/sales` devuelve `PageResponse<SalesListItemResponse>` con paginación numerada `OFFSET/LIMIT` (tamaños 20, 50 y 100), orden `soldAt DESC, id DESC`, búsqueda por número comercial y filtros comerciales, temporales y documentales. Las fechas usan America/Lima. La consulta es de solo lectura y el conteo y la página comparten una lectura coherente. CAJERO queda limitado por propietario, incluso con roles combinados. Los contratos v1 se preservan. El frontend de VENTAS-RD-2 no está implementado.
- Integración: PR [#18](https://github.com/Brian0261/erp-pos/pull/18) integrada mediante squash, SHA `81ac4f31d35057af77be50497359b68dbbb5896d`, con diez archivos. `master` local, `origin/master` y `master` remoto están sincronizados en ese SHA, con divergencia 0/0. La rama `codex/ventas-rd-1-sales-query` permanece conservada.
- QA: CI postmerge [42392153391](https://github.com/Brian0261/erp-pos/actions/runs/42392153391) SUCCESS; backend 934/934 PASS, frontend, e2e-auth y e2e-commercial SUCCESS. El Build local aprobó 79 pruebas focales, incluidas 27 nuevas, con PostgreSQL Testcontainers aislado y validación de compatibilidad v1 y autorización.
- Documentación: [MATRIX_API_ENDPOINTS.md](../qa/MATRIX_API_ENDPOINTS.md) contiene el contrato REST v2 y sus validaciones. Su evidencia `PASS_LOCAL` corresponde a la validación previa al merge; la integración y CI postmerge quedan acreditados por la PR y el workflow enlazados arriba.
- Riesgos residuales: `OFFSET/LIMIT` puede encarecer páginas profundas y desplazar filas entre solicitudes; el filtro documental tuvo el mayor costo medido con datos sintéticos locales. No se acredita rendimiento productivo ni se requieren índices adicionales sin evidencia. Persiste el riesgo independiente de reconciliación fiscal posenvío: tras aceptación remota y fallo de persistencia el estado puede quedar `SENT/STARTED`; está prohibido el reenvío ciego. Fiscal PROD sigue bloqueado hasta acreditar recuperación segura con un proveedor real.

VENTAS-RD-1 está CLOSED técnico. No se afirma despliegue, uso productivo ni implementación de VENTAS-RD-2.

### VENTAS-RD-0 — CLOSED técnico (2026-11-07)

- Alcance cerrado: 0A preserva identidad e historial de pagos al actualizar o anular ventas; 0B aplica autorización documental por rol, operación, recurso y propietario; H1 separa la autorización de inicio de la finalización interna del intento fiscal previamente autorizado. El fixture H1 cierra sus cajas sintéticas y aísla las pruebas CI.
- Integración: PR [#16](https://github.com/Brian0261/erp-pos/pull/16) fusionada por squash en `master`, SHA `2dae071635afcbbda5502c12ddac18f0e50f403f`. `master` local y remoto quedaron sincronizados en ese SHA. La rama feature permanece conservada.
- QA postmerge: workflow [42346879786](https://github.com/Brian0261/erp-pos/actions/runs/42346879786) SUCCESS; backend 907/907 PASS; frontend, e2e-auth y e2e-commercial SUCCESS.
- Los cinco documentos oficiales de VENTAS-RD-0 están integrados en la PR. [QA canónica](../qa/VENTAS_RD_0_HARDENING_QA.md).
- Riesgo fiscal independiente pendiente: si el proveedor acepta y falla la persistencia local, el intento puede quedar `SENT/STARTED`. El reenvío ciego sigue bloqueado. La emisión fiscal en PROD permanece bloqueada hasta acreditar proveedor real y recuperación segura de resultados inciertos. Este riesgo no reabre VENTAS-RD-0.

VENTAS-RD-0 está CLOSED técnico. No se afirma despliegue ni operación fiscal productiva.

### Fase 3 — fechas comerciales: CLOSED técnico (2026-11-06)

- PR [#13](https://github.com/Brian0261/erp-pos/pull/13), integrada mediante
  squash en `master`: `cebeaf1797f38d53f2befea966aa6e8c5e6f52b0` (parent
  `1fa09913476f5382e90807b3e750a2fc69d69e10`). La rama feature fue conservada;
  esta actualización documental parte del squash remoto y no implica sincronizar
  ni modificar `master` local.
- CI de PR [42168183442](https://github.com/Brian0261/erp-pos/actions/runs/42168183442)
  y Qodana [42168183444](https://github.com/Brian0261/erp-pos/actions/runs/42168183444)
  terminaron SUCCESS sobre `5d7958b0db8b196e40446dbde413b09f6bf2fd25`. CI
  postmerge [42169893802](https://github.com/Brian0261/erp-pos/actions/runs/42169893802)
  terminó SUCCESS sobre el squash; backend, frontend, e2e-auth y e2e-commercial
  aprobaron.
- Consultas de Ventas y reportes seleccionados interpretan `from`/`to` como
  fechas America/Lima con inicio inclusivo y fin exclusivo. El KPI de hoy usa
  el día autoritativo del backend mediante GET `/api/v1/sales/today`; se mantienen
  permisos, aislamiento CAJERO y contratos de importes. Se preservan timestamps
  e históricos, sin backfill ni cambios monetarios o fiscales.
- La integración y validación técnica están cerradas; **no implica despliegue
  productivo**. Antes de producción debe acreditarse sincronización y supervisión
  del reloj backend. Sin conectividad/respuesta válida no se confirma información
  comercial actual ni se promete actualización exacta de medianoche sin conexión.
  Detalle: `docs/qa/FASE3_COMMERCIAL_DATES_QA.md` y
  `docs/qa/MATRIX_API_ENDPOINTS.md`. UX-POS-2 y las demás fases conservan su estado.

### UX-POS-2 — CLOSED técnico tras integración y CI postmerge (2026-11-05)

- PR [#11](https://github.com/Brian0261/erp-pos/pull/11) integrada mediante squash en `master`:
  `870a26798325e87b0ce240b35ad5680216f20100`. La rama local `master` quedó
  sincronizada con `origin/master` en ese SHA; la rama feature se conservó.
- Alcance integrado: reorganización responsive del POS (búsqueda, resultados,
  carrito y cabecera), checkout/pagos, entrega posventa, operaciones pendientes,
  accesibilidad/foco y validación de precios. Se preservaron recuperación durable,
  idempotencia, pagos/descuentos/vuelto, stock, caja/almacén y actor; se corrigió
  la pérdida de contexto entre compras A/B y se mantuvo separada la confirmación
  comercial del estado fiscal.
- P2-A permite revalidar precios conservando pagos inválidos y bloquea el cobro
  hasta corregirlos; P2-B muestra confirmación y enlace tras recuperación verificada,
  sin repetir el cobro ni reemplazar una compra posterior. Ambas conversaciones
  de revisión quedaron resueltas.
- Validación: CI de PR #11 [run 42045385692](https://github.com/Brian0261/erp-pos/actions/runs/42045385692)
  y Qodana #19 PASS; CI postmerge [run 42056943272](https://github.com/Brian0261/erp-pos/actions/runs/42056943272)
  PASS para backend, frontend, e2e-auth y e2e-commercial. QA local focal y E2E
  comerciales/responsive acreditados en la PR; no se repitieron para este registro.
- Estado: implementación integrada y validada técnicamente; **no implica despliegue
  productivo**. No se acredita emisión fiscal productiva ni validación física de
  impresión térmica 58/80 mm. UX-POS-2 no habilita ni inicia otra fase.

### POS-RECOVERY-HARDENING-A — integrado en `master` mediante el PR #7 (squash `4756669c69f4f974fe46a8e37956be337ed78501`, 2026-10-25)

- Base `77c53fa3c4b33f3dff5271559409edd56a3f772a`, rama local
  `feat/pos-recovery-hardening-a` en su worktree independiente.
- Preparacion durable obligatoria POS/cotizaciones, descubrimiento paginado por propietario,
  reanudacion explicita y cancelacion terminal sobre `sale_operations`. V28 aditiva;
  hash checkout-v1 y tombstones preservados. Comprobantes, caja, anulacion y purga coordinados.
- QA focal acreditada: 339 casos backend distintos entre ejecuciones pertinentes,
  0 FAIL/ERROR/SKIPPED; ultimo `verify` de 110 casos PASS tras ajustes finales.
  Angular: 158 PASS y build PASS. Evidencia y limites en
  `docs/qa/POS_RECOVERY_HARDENING_A_QA.md`; contrato en `docs/api/SALE_OPERATION_RECOVERY_API.md`.
- Estado vigente: integrado mediante el PR #7 (MERGED, verificado con `gh pr view 7`); el registro
  `PASS — POS_RECOVERY_A_LOCAL_QA` / `READY_FOR_A_COMMIT_APPROVAL` de 2026-10-21 es histórico.
  No implica despliegue productivo. B (continuidad administrativa) y nuevas fases fiscales
  continúan fuera de alcance. El futuro despliegue requiere corte coordinado de clientes y
  backend para impedir escritores antiguos sin preparacion. Interpretación de respuestas
  en el cliente: COMM-RECOVERY-1.

## Estado ecommerce SEO-first

- Fase 0 documental ecommerce cerrada a nivel de decisiones: ECOM-ADR-001 al ECOM-ADR-019 existen y estan aprobados para la futura tienda online SEO-first.
- `docs/ecommerce/PRELIMINARY_ECOMMERCE_CONTRACTS.md` existe y queda como contrato preliminar aprobado para fases posteriores.
- `docs/qa/PHASE0_ECOMMERCE_VALIDATION_CHECKLIST.md` existe y queda revisado/cerrado mediante seccion de cierre formal, sin validar codigo funcional porque Fase 0 es documental.
- Fase 1C del modulo ecommerce admin interno quedo cerrada funcional y documentalmente: perfiles online, detalle/editor, marcas ecommerce y categorias online implementados y auditados; build frontend exitoso; QA manual ligero sin bloqueantes conocidos.
- El backend ecommerce admin ya cuenta con soporte interno para perfiles online, marcas, categorias, slugs/metadata/assets/precio online segun alcance Fase 1B/1C.
- Fase 2A Storefront publico SEO-first Discovery & Contracts quedo cerrada documentalmente con commit `9fc65ca docs: start phase 2a storefront discovery`.
- Fase 2B Public Catalog API Design cerrada documentalmente con diseno de endpoints, DTOs publicos, errores seguros, reglas SEO y checklist QA de diseno.
- Fase 2C implementacion backend read-only completada funcionalmente y pusheada. Commits:
  - `3236e02 feat(storefront): add public API security baseline`
  - `d247106 feat(storefront): add public products listing`
  - `65a2921 feat(storefront): add public product detail by slug`
  - `4c6e1c6 feat(storefront): add public categories listing`
  - `abc4809 feat(storefront): add public category detail by slug`
  - `d5ab5ea feat(storefront): add public sitemap JSON source`
- Endpoints publicos read-only implementados y testeados:
  - `GET /api/v1/storefront/catalog/products` — listado paginado de productos publicados.
  - `GET /api/v1/storefront/catalog/products/{slug}` — detalle de producto por slug.
  - `GET /api/v1/storefront/catalog/categories` — listado de categorias online activas.
  - `GET /api/v1/storefront/catalog/categories/{slug}` — detalle de categoria por slug.
  - `GET /api/v1/storefront/seo/sitemap` — fuente JSON para sitemap futuro.
- Tests focalizados de Fase 2C: 52 tests, 0 failures, BUILD SUCCESS.
- Full backend suite verde tras correccion de deuda QA: `mvn test`, 348 tests, 0 failures, 0 errors, BUILD SUCCESS.
- Arquitectura hexagonal estricta mantenida: controllers, DTOs publicos separados, use cases, ports, adapters, proyecciones de dominio.
- Sitemap implementado como endpoint JSON (`/api/v1/storefront/seo/sitemap`), no como `sitemap.xml` real.
- NO se implemento: `sitemap.xml` real, Next.js, Storefront publica, filtros `categorySlug`, marcas publicas, checkout, pagos, delivery, Merchant Center, pedidos online, stock reservado.
- NO se toco: frontend Angular, Flyway/DB, Docker, `.env`, secretos, dependencias, POS, ventas, caja, facturacion, inventario.
- Deuda QA preexistente resuelta: `ProductCleanupPreviewIntegrationTest` corregida en commit `eb56641 fix(test): make billing series fixture idempotent`. La causa era un helper privado `insertElectronicDocument` que no respetaba el constraint `uq_billing_series_doc_type_environment_active` al intentar insertar siempre una billing_series activa `RECEIPT`/`LOCAL` sin reutilizar una existente. Se agrego metodo `findOrCreateBillingSeries` find-or-create para hacer el fixture idempotente. `mvn test` completo ahora pasa: 348 tests, 0 failures, 0 errors, BUILD SUCCESS.
- Fase 2D Storefront Architecture Decision & SEO Delivery Plan iniciada como fase documental/arquitectonica.
- Fase 2D crea/actualiza documentacion para ADR Storefront Next.js, plan delivery SEO-first y checklist QA documental.
- Fase 2D no crea Next.js, no crea `storefront/`, no instala dependencias, no implementa `sitemap.xml` real y no toca codigo funcional.
- Restricciones vigentes en Fase 2D: no frontend Angular, no backend funcional, no Flyway/DB, no Docker, no `.env`, no secretos, no dependencias, no POS/ventas/caja/facturacion/inventario, no AWS/staging, no checkout/pagos/pedidos/stock reservado/delivery/Merchant Center.
- Modulos protegidos para Fase 1A y preparacion Fase 1: POS, inventario, ventas, caja y facturacion no deben modificarse.
- AWS/staging no debe tocarse hasta que exista una fase local estable y validada.
- Confirmado: no se toco codigo funcional en esta fase documental.

## Deudas tecnicas cerradas (segun documentacion actual)

- BT-001: una sola caja OPEN por usuario.
- BT-002: bloqueo de doble conversion concurrente de cotizacion.
- BT-003: stock inicial unico por producto/almacen.
- BT-004: hardening/control de usuarios seed.
- BT-006 Fase 1: endpoints /api/v2 con contrato paginado estable.
- BT-007A/B: limites seguros en reportes.
- BT-008: CORS configurable por ambiente.
- BT-009: validaciones de integracion HTTP/RBAC/DB real.
- BT-010: documentacion tecnica alineada.

## Deudas diferidas

- BT-005: despacho automatico de outbox desde modulos de negocio.
- BT-006 (frontend): migrar consumidores Angular de /api/v1 a /api/v2.
- BT-007C: indices/tuning avanzado de reportes con metricas reales.

## Estado frontend

- Branding InkToy aplicado.
- Sidebar avanzado operativo (grupos, compacto/expandido, scroll interno, logout fijo).
- Modo claro/oscuro con persistencia local.
- Rutas protegidas y experiencia RBAC validadas en QA.
- Frontend desplegado via Nginx con proxy /api.
- Stock de Inventario actualizado a `ProductAutocompleteComponent` compartido con `filterMode=true`, `disabled` reactivo, búsqueda editable por Producto, `Buscar` manual, auto-filtrado por Almacén y limpieza visual final sin `Todos` ni resumen inferior redundante.
- Ajustes de stock optimizado en frontend: autocomplete compartido, layout estable, almacén por nombre, cantidad decimal controlada con maximo 1 decimal, confirmacion propia y reset limpio post-success.
- ProductAutocompleteComponent compartido consolidado en Inventario con `disabled` reactivo y `filterMode` opt-in para pantallas filtro editables sin romper el comportamiento selector por defecto.
- Transferencias migrado a lista/carrito operativo con autocomplete compartido, lookup server-side, navegación teclado, item activo sombreado, almacenes por nombre, tabla alineada Producto/Cantidad/Accion y confirmacion propia.
- Kardex enriquecido: backend devuelve nombres operativos de producto/almacen; frontend usa autocomplete compartido, fechas locales, paginacion server-side, tabla alineada con wrappers internos y un solo Limpiar global.
- Proveedores rediseñado como pantalla de mantenimiento centrada en tabla principal con drawer/modal local reutilizable para crear/editar, confirmaciones del sistema para desactivar/reactivar y tabla compacta sin ID visible.
- Órdenes de compra rediseñadas completo en 5 fases (frontend-only, sin cambios backend/endpoints): Fase 1 listado con columna `Orden`, almacén por nombre y ConfirmDialogService; Fase 2 nueva orden con ProductAutocompleteComponent, tabla tipo carrito y sanitización cantidad/costo; Fase 3 edición alineada con nueva orden; Fase 4 detalle con fechas Intl.DateTimeFormat, moneda Intl.NumberFormat, tabla colgroup y badge de estado; Fase 5 recepción con summary-grid, tabla de pendientes, input decimal sanitizado, validación inline y ConfirmDialogService.
- Cotizaciones rediseñadas completo en 5 fases (frontend-only, sin cambios backend/endpoints): Fase 1 listado con columna `Cotización`, estados traducidos, moneda/fechas Intl y ConfirmDialogService; Fase 2 nueva cotización con ProductAutocompleteComponent, tabla tipo carrito, cantidades/descuentos sanitizados y validación de subtotal; Fase 3 edición alineada con nueva cotización y `syncSelectedToInput` opt-in; Fase 4 detalle con badges, historial y tablas alineadas; Fase 5 conversión con resumen compacto, almacén por nombre, pagos traducidos y ConfirmDialogService.
- Catalogo/Productos optimizado: busqueda multi-token en listado paginado, filtros reorganizados por prioridad, tabla compacta y acciones estables sin recorte.
- POS con draft persistente frontend (`sessionStorage`) y UX afinada: rehidratacion por usuario/caja, Enter/Buscar unificados, búsqueda textual sin almacén, validacion de almacén para agregar/cobrar, select operativo por nombre y botones Agregar uniformes.
- POS polish visual cerrado con PASS: estado de caja compacto, empty state del carrito compacto y limpieza explícita de búsqueda con accion `Limpiar búsqueda`; validaciones `build`, `e2e:no-write` y `e2e:no-write:headed` en PASS.
- Cierre de polish POS/E2E documentado en `docs/qa/POS_SEARCH_FEEDBACK_E2E_QA.md`: feedback de búsqueda/resultados refinado, mensaje de sin stock con nombre/SKU, helper E2E alineado y runtime fresco en `127.0.0.1:4201`; build y E2E no-write en PASS.
- Cierre de polish POS cart density/hierarchy documentado en `docs/qa/POS_CART_DENSITY_HIERARCHY_QA.md`: carrito mas compacto, fila operativa `Cant./Dscto./SUBTOTAL/Quitar` alineada, modal `Carrito completo` alineado al panel y correccion del microdesfase vertical entre `SUBTOTAL` y `Quitar`; build y E2E no-write en PASS.
- Cierre de polish POS checkout modal UX documentado en `docs/qa/POS_CHECKOUT_MODAL_UX_QA.md`: modal `Cobrar venta` mas ancho y en 2 columnas, `Checkout de cobro` eliminado, validacion progresiva para Factura, contrato E2E actualizado a elementos operativos reales; build y E2E no-write en PASS.
- Detalle de comprobante electronico elevado a UX empresarial: cards key-value compactas, progreso electronico con contraste mejorado, XML tecnico colapsable, historial descendente, tabla de items simplificada mostrando nombre real + SKU + codigo de barras; sin ID tecnico visible; sin ProductService lookup frontend; backend expone `productName`/`sku`/`barcode` en items de comprobante sin tocar DB/Flyway ni endpoints.
- Emitir comprobante pendiente rediseñado a UX empresarial: header operativo sin MVP, cards key-value compactas, Tipo/Serie alineados con helper persistente, copy contextual por tipo de comprobante, tabla de items con nombre real + SKU + codigo, montos PEN, sin ID tecnico visible; flujo de contingencia sin alterar reglas tributarias ni contratos.
- Hardening Fase 1 del ciclo tributario posterior: LOCAL/BETA operan como simulacion controlada; PROD bloquea firma/envio cuando no existe proveedor tributario real ni firma XML real, evitando `ACCEPTED` simulado en produccion.
- Hardening Fase 2 de series y correlativos: unica serie activa por documentType+environment (409 si duplica); currentNumber tratado como proximo correlativo a emitir (bloquea si <= maxIssuedNumber con mensaje de negocio); validacion defensiva en `createFromSale()` bloquea emision antes de crear documento/incrementar correlativo; migracion Flyway V16 con indice unico parcial `active=true` por `document_type+environment`; tests 32 OK, build OK; inconsistencia historica detectada y corregida manualmente: B001/LOCAL tenia current_number=1 y max_issued=2, se corrigio desde UI Series a currentNumber=3 (proximo correlativo) y la serie quedo INACTIVA; trazabilidad historica preservada; no se modificaron datos automaticamente.
- Fiscal production safety hardening completado: `BillingRuntimeSafetyPolicy` centraliza reglas runtime por ambiente; PROD bloquea `createFromSale()` antes de consumir correlativo si no existen provider fiscal real y firma XML real; PROD bloquea firma con signer no productivo y envio con provider no productivo; `MockElectronicBillingProviderAdapter` no devuelve `ACCEPTED` para documentos PROD; LOCAL/BETA mantienen simulacion controlada; `./mvnw test` backend completo OK (476 tests, 0 failures). No implementa SUNAT/PSE/OSE real, UBL SUNAT completo, firma digital real, CDR, PDF fiscal, QR, notas ni bajas. No se tocaron `.env`, secretos ni certificados reales.
- Fiscal secrets DB/API foundation completado: Flyway V21 agrega referencias fiscales (`certificate_secret_ref`, `certificate_password_secret_ref`, `provider_secret_ref`, `certificate_alias`, `secret_provider`) sin modificar migraciones V11/V16; API acepta refs y metadata segura, y `CompanyBillingProfileResponse` ya no expone `certificatePath` ni `certificatePassword`; backend no mapea ni persiste `certificatePassword` plano, limpia el campo legacy al guardar perfiles, rechaza `certificatePassword`/`certificatePath` directos en PROD y exige refs seguras para perfiles PROD activos; Angular Configuracion tributaria usa refs write-only y metadata segura. Validaciones: `./mvnw -Dtest=BillingApplicationServiceTest test` OK (41 tests), `./mvnw test` OK (482 tests), `npm run build` frontend OK. No implementa secret manager real, resolver de secretos, firma digital real, PSE/OSE/SUNAT real, CDR, PDF/ticket fiscal, QR, notas ni bajas; no se tocaron `.env`, secretos ni certificados reales.
- Fiscal secret resolver mock/local completado: se agrego `FiscalSecretResolverPort` y `LocalFiscalSecretResolverAdapter` no productivo para resolver solo placeholders seguros en LOCAL/BETA (`LOCAL_NOOP_CERT`, `LOCAL_NOOP_CERT_PASSWORD`, `LOCAL_NOOP_PROVIDER`, `BETA_SANDBOX_REF`, `BETA_SANDBOX_CERT_PASSWORD`, `BETA_SANDBOX_PROVIDER`); el resolver no lee `.env`, archivos, certificados, passwords, keystores ni claves privadas, no devuelve secretos reales y falla siempre en PROD con mensaje claro. `BillingRuntimeSafetyPolicy` ahora exige provider, signer y resolver productivos para considerar PROD listo, por lo que la emision real sigue bloqueada. Tests focalizados: `./mvnw -Dtest=BillingApplicationServiceTest test` OK (49 tests). No se toco frontend ni DB/Flyway en esta fase; no se implemento secret manager real, SUNAT/PSE/OSE, firma real, CDR, XML UBL SUNAT completo, PDF/ticket fiscal, QR, notas ni bajas.
- Fiscal PROD enforcement / secret manager readiness completado: se agregaron propiedades fiscales no sensibles (`billing.secrets.provider`, `billing.secrets.production-enabled`, `billing.electronic.provider`, `billing.signer.provider`) con defaults seguros LOCAL/MOCK/NOOP; `BillingFiscalStartupValidator` hace fail-fast si se activa `production-enabled=true` sin provider/signer/resolver productivos; `BillingRuntimeSafetyPolicy` exige readiness completa tambien para firma y resultados aceptados en PROD; perfiles PROD activos rechazan placeholders `LOCAL_*`/`BETA_*` y providers `LOCAL`/`MOCK`/`NOOP` sin exponer valores enviados. Validaciones: `./mvnw -Dtest=BillingApplicationServiceTest test` OK (58 tests), `./mvnw test` OK (499 tests). No se toco frontend ni DB/Flyway; no se implemento secret manager real, SUNAT/PSE/OSE, firma real, CDR, XML UBL SUNAT completo, PDF/ticket fiscal, QR, notas ni bajas; no se tocaron `.env`, secretos ni certificados reales.
- Fiscal lifecycle state machine + idempotency base completado: `ElectronicDocumentLifecyclePolicy` centraliza transiciones validas (`DRAFT -> GENERATED -> SIGNED -> SENT -> ACCEPTED/REJECTED/ERROR`) y bloquea transiciones invalidas; `generateXml`, `sign` y `send` ahora usan lock pesimista por documento; `generateXml` y `sign` son idempotentes en `GENERATED`/`SIGNED` sin historial redundante ni sobrescritura posterior; `send` bloquea reenvio en `SENT` o estados finales sin llamar otra vez al provider; V22 agrega indice unico parcial no destructivo por `sale_id` activo con precheck para impedir mas de un comprobante activo por venta. Validaciones: `./mvnw -Dtest=BillingApplicationServiceTest test` OK (67 tests), `./mvnw test` OK (508 tests). No se toco frontend; no se implemento retry avanzado, attempts, provider response estructurada, secret manager real, SUNAT/PSE/OSE, firma real, CDR, XML UBL SUNAT completo, PDF/ticket fiscal, QR, notas ni bajas; no se tocaron `.env`, secretos ni certificados reales.
- Fiscal attempts send audit base: V23 y el modelo de attempts se conservan; 4D-1B sustituyo el uso de `REQUIRES_NEW` en el camino de envio por participacion `MANDATORY` dentro de transacciones locales cortas de preparacion/finalizacion. `STARTED + SENT` se confirman juntos antes del provider y la finalizacion de documento, attempt, historial y evidencia se confirma junta despues. Se mantienen hashes SHA-256, sanitizacion, `simulated=true` en LOCAL/BETA y ausencia de retry automatico.
- Fiscal provider response mapping vigente: `ACCEPTED -> SUCCESS/ACCEPTED`; `OBSERVED -> SUCCESS/ACCEPTED + PROVIDER_OBSERVED`; `REJECTED -> FAILED/REJECTED`; `PENDING -> PENDING/SENT`; `TIMEOUT`, `UNAVAILABLE`, `COMMUNICATION_ERROR` y excepciones ambiguas -> attempt `PENDING`, documento `SENT`, `recoverable=false`; `CONFIGURATION_ERROR -> FAILED/ERROR`. El mapping anterior que convertia ambiguedad en `FAILED/ERROR` recuperable quedo supersedido por 4D-1B.
- Fiscal retry backend-only vigente: `ElectronicDocumentUseCase.retrySend(Long)` permanece como contrato interno, pero 4D-1B lo deja fail-closed y sin llamada al provider hasta que exista consulta/reconciliacion remota capaz de demostrar ausencia del comprobante. Todo intento directo registra `BLOCKED` en una transaccion local corta cuando aplica; no consume correlativo, no regenera XML, no refirma y no existe endpoint REST, scheduler, backoff, polling ni retry automatico.
- Fiscal frontend-readiness contract documental implementado: 3B-4 crea el contrato para futura UI/API fiscal sin tocar frontend ni backend funcional; se documentan matriz de estados, acciones futuras, reglas de retry readiness, mensajes operativos, roles, auditoria visible, datos prohibidos y draft API para `fiscal-readiness`/`attempts` con `retry-send` diferido. Validacion documental: estado Git verificado, no se modifico codigo funcional, no se implemento endpoint, no se crearon migraciones. `retry-send` queda diferido hasta fase futura de exposicion API/UI.
- Fiscal evidence metadata DB foundation completado en 3C-1: V24 crea `electronic_document_evidence` como inventario append-only de metadata segura; se agregan modelo/enums/puerto/entidad/mapper/adapter para evidencias `SIGNED_XML`, `CDR`, `PDF`, `TICKET`, `QR` y `PROVIDER_RESPONSE_METADATA`, sin guardar payloads completos ni storage real. Validaciones: `./mvnw -Dtest=BillingApplicationServiceTest test` OK (109 tests), `./mvnw test` OK (551 tests). No se reemplaza `billing_xml_files`, no se modifican `send`, `retrySend` ni `sign`, no se crea endpoint REST y no se toca frontend.
- Fiscal evidence write/read contract interno completado en 3C-2: `sign`, `send` y `retrySend` registran metadata segura `SIGNED_XML`/`PROVIDER_RESPONSE_METADATA` sin payloads completos; `SIGNED_XML` referencia `billing_xml_files` via `DB_LEGACY` y hashes SHA-256; provider response metadata queda ligada al attempt `SEND` cuando aplica, con status/ticket/correlation id sanitizados y `storageProvider=NONE`; `ElectronicDocumentUseCase.evidence(Long id)` agrega lectura interna por documento. Validaciones: `./mvnw -Dtest=BillingApplicationServiceTest test` OK (111 tests), `./mvnw test` OK (553 tests). No se creo endpoint REST, no se toco frontend, no se implemento storage real, descargas, PSE/OSE/SUNAT real, CDR/PDF/QR reales ni retry automatico.
- Fiscal evidence readiness/API draft update completado en 3C-3: contrato documental cierra el futuro `evidenceSummary` metadata-only para UI/API read-only, con banderas seguras (`hasSignedXml`, `hasProviderMetadata`, `evidenceCount`, `lastEvidenceAt`, `evidenceTypes`, `lastProviderStatus`, `lastProviderTicketMasked`, `lastProviderCorrelationIdMasked`, `simulated`, `storageProviderSummary`, `availableActions`, `operatorSeverity`, `displayMessage`). No se implemento endpoint REST, no se toco frontend, no se agrego storage real ni se expusieron payloads o secretos. 3B-3B sigue diferida y 3C-4 storage real sigue diferida.
- Fiscal evidence storage architecture 3C-4A completado documentalmente: se crearon ADR, threat model, politica preliminar de retencion/cifrado/auditoria, runbook preliminar backup/restore y QA documental para storage fiscal futuro. Decision: storage real sigue diferido; antes de cualquier filesystem/S3/GCS se requiere resolver proveedor, cifrado, retencion/legal hold, auditoria, roles y migracion desde `DB_LEGACY`. Subfases documentadas: 3C-4B modelo/migracion avanzada, 3C-4C puerto + adapters no productivos, 3C-4D filesystem LOCAL/BETA opcional, 3C-4E S3/GCS PROD futuro, 3C-4F descarga/API/auditoria. No se modifico codigo, no se crearon migraciones, no se creo endpoint REST, no se toco frontend, no se implemento storage real ni adapters. 3B-3B sigue diferida.
- Fiscal evidence storage seam 3C-4C completado: se agrego `FiscalEvidenceStoragePort` con `store`, `exists`, `verifyChecksum` y `metadataOnly`, sin `openRead`; value objects metadata-only y validacion defensiva contra payloads, rutas, secretos, certificados y claves cloud sensibles; adapters no productivos `NoopFiscalEvidenceStorageAdapter` (`NONE`) y `LegacyBillingXmlEvidenceStorageAdapter` (`DB_LEGACY` + `SIGNED_XML`) sin escritura real ni exposicion de XML legacy. Validaciones: `./mvnw -Dtest=BillingApplicationServiceTest test` OK (118 tests) y `./mvnw test` OK (560 tests). No se creo V25, no se modifico V24, no se integro con `sign`, `send` ni `retrySend`, no se creo endpoint REST, no se toco frontend, no se creo storage real ni adapters filesystem/S3/GCS. 3B-3B sigue diferida.
- Fiscal evidence filesystem synthetic adapter 3C-4D-1 completado: se agrego `FiscalEvidenceFilesystemStoreCommand` para contenido sintetico controlado y `FilesystemFiscalEvidenceStorageAdapter` no productivo para `FILESYSTEM` solo LOCAL/BETA, deshabilitado por defecto y con base dir explicita. Implementa path normalization, bloqueo de PROD, no overwrite/put-if-absent, checksum SHA-256, size check y cleanup de temporales. Validaciones: `./mvnw -Dtest=BillingApplicationServiceTest test` OK (129 tests) y `./mvnw test` OK (571 tests). No existe `openRead`, descarga, endpoint REST, access audit, V25, S3/GCS ni integracion con `sign`, `send` o `retrySend`; no se guardan XML/CDR/PDF/QR reales y 3B-3B sigue diferida.
- Fiscal evidence readiness API 3D-A implementado backend-only: `GET /api/v1/billing/documents/{documentId}/evidence-readiness` expone disponibilidad provider-agnostic para `ADMIN`, `SUPERVISOR` y `CAJERO`; bloquea `ALMACENERO` y requests sin autenticar mediante seguridad existente. `downloadAllowed=false`, `allowedActions=[]`; `REGISTERED` se calcula conservadoramente como `NOT_READY`; checksum/size no implican integridad verificada; no se inventa `CORRUPTED`. Validaciones: `./mvnw -Dtest=BillingApplicationServiceTest test` OK (132 tests), `./mvnw -Dtest=BillingEvidenceReadinessIntegrationTest test` OK (8 tests) y `./mvnw test` OK (582 tests). Sin contenido fiscal, storage keys/paths/providers, V25, access audit, descarga, AWS, frontend ni cambios a `sign`, `send`, `retrySend` o endpoint XML legacy. 3C-4E, 3C-4F Build y 3B-3B siguen diferidas.
- MiFact JSON baseline 4C documentado: ADR `CORE-ADR-004`, baseline publico trazable, borrador provider-neutral y siete fixtures JSON sanitizados para solicitudes, estados `101`/`102`/`103`/`104` y metadata de evidencia. MiFact JSON queda seleccionado solo como candidato futuro; sin cliente HTTP, llamadas demo, secretos, codigo Java, migraciones ni integracion con `send`/`retrySend`. Se documentan query-before-retry, ownership InkToy de correlativos, token en frontera de transporte, evidencia Base64 conservadora y la secuencia 4D antes de cualquier cliente HTTP. 3B-3B sigue diferida.
- Fiscal locking reproduction 4D-1A completada con PASS: un test PostgreSQL/Testcontainers reproduce el conflicto entre `FOR UPDATE` sobre `electronic_documents` y el INSERT independiente de un attempt cuya FK solicita `FOR KEY SHARE` sobre la misma fila. `pg_blocking_pids` identifica la conexion A como blocker de B; PostgreSQL reporta `wait_event_type=Lock`, `wait_event=transactionid`, `PSQLException` y SQLSTATE `55P03` tras `lock_timeout` local de 1 segundo. La prueba se ejecuto 9 veces de forma estable y dejo 0 attempts persistidos. Validaciones relacionadas: 12 tests de integracion billing PASS y `BillingApplicationServiceTest` PASS (132 tests). No se modifico codigo funcional, servicios, repositories, migraciones, configuracion, frontend ni `.env`; no se inicio 4D-1B ni se realizaron llamadas MiFact.
- Fiscal submission transaction boundary hardening 4D-1B completado y publicado: `send()` ahora orquesta sin transaccion exterior `prepare/commit -> provider -> finalize`; `FiscalSendTransactionService` concentra fases `REQUIRED` cortas y los writes de attempts usan `MANDATORY`. El provider se invoca sin transaccion Spring activa ni lock PostgreSQL retenido; otra conexion observa `SENT + STARTED` durable y puede adquirir `FOR UPDATE NOWAIT` mientras el provider espera. Un lock de documento serializa preparaciones; solo un attempt queda en vuelo y solo una llamada provider se autoriza por documento. Finalizaciones identicas son idempotentes y las contradictorias se rechazan; timeout, indisponibilidad, comunicacion y excepciones quedan `SENT/PENDING`, no recuperables por reenvio directo; fallo local tras respuesta remota conserva `SENT/STARTED` reconciliable. `retrySend()` queda fail-closed. Validaciones: focal 4D-1B 16 tests PASS; integraciones billing relacionadas 28 PASS; `BillingApplicationServiceTest` 132 PASS; suite backend completa 601 PASS. 4D-1A permanece intacta y PASS (3 tests, SQLSTATE `55P03`). Commit publicado: `cd9cd21 fix(billing): harden fiscal send transaction boundaries`. Sin REST, frontend, migraciones, V25, MiFact real, query/reconcile, `.env`, secretos ni infraestructura.
- Fiscal series administrative row-lock alignment 4D-2A cerrado y publicado en `9976ec5 fix(billing): lock fiscal series administrative updates`: `BillingSeriesApplicationService.update()`, reactivacion mediante `update(active=true)` y `deactivate()` adquieren desde el inicio el mismo `findByIdForUpdate()`/`PESSIMISTIC_WRITE` que usa `createFromSale()`. Las validaciones de identidad, serie activa y maximo emitido operan sobre estado fresco bloqueado; una emision confirmada no puede ser sobrescrita por un payload administrativo obsoleto y el orden se mantiene `serie -> escrituras dependientes`. `FiscalSeriesConcurrencyIntegrationTest` valida PostgreSQL real con sesiones independientes, `pg_blocking_pids`, colas recursivas de waiters, rollback y timeouts acotados. Cierre publicado: focal 4D-2A 8 PASS; conjunto billing/4D 170 PASS; `BillingApplicationServiceTest` 134 PASS; suite backend completa 611 PASS. 4D-2B y 4D-2C permanecian diferidas en ese cierre.
- Additive optimistic-concurrency foundation 4D-2B-1 implementada localmente: V25 agrega `billing_series.version BIGINT NOT NULL DEFAULT 0` con check no negativo; `BillingSeriesEntity` usa `@Version`; responses incluyen `version`; POST/GET por ID/PUT/DELETE emiten ETag fuerte `"billing-series-{id}-v{version}"`; PUT y DELETE aceptan `If-Match` opcional. Precondicion invalida devuelve `400`, token stale devuelve `412` con rollback y sin exponer ORM; ausencia del header sigue compatible. La comparacion ocurre despues de `findByIdForUpdate()`, `saveAndFlush()` devuelve la version confirmada y una emision que modifica `currentNumber` invalida tokens previos. CORS permite `If-Match` y expone `ETag`. Focales: parser 4 PASS; migracion V24/V25/from-zero 1 PASS; REST/concurrencia/rollback 14 PASS; handler 6 PASS; CORS 2 PASS; `BillingApplicationServiceTest` 135 PASS; `FiscalSeriesConcurrencyIntegrationTest` 9 PASS. Regresion fiscal combinada: 188 PASS; integraciones billing: 24 PASS; suite backend completa: 634 PASS. B2 (Angular) y B3 (`If-Match` obligatorio/428) siguen diferidas; no mezclar backends pre/post-`@Version` durante rollout.
- Pantalla Series y numeracion tributaria redisenada a consola operativa empresarial (frontend-only): header sin MVP, copy operativo en dos lineas, chips compactos LOCAL/BETA/PROD dark-tinted, formulario cerrado por defecto con boton Nueva serie, modo edicion con contexto, Cancelar, label Proximo correlativo + helper persistente, field-help persistente anti-layout shift, filtros Tipo/Ambiente/Estado, separacion Series vigentes/historicas (colapsables), confirmaciones activar/desactivar, badges sobrios, mensajes 409 operativos; sin cambios de contratos backend/endpoints.
- Ventas integrado con comprobantes electronicos en listado y detalle (Fases 1-2C + refinamiento visual):
  - Fase 1 UX: montos con Intl.NumberFormat("es-PE", { style: "currency", currency: "PEN" }); fechas con Intl.DateTimeFormat("es-PE"); saleNumber como identificador principal; ID interno secundario; "Total linea" -> "Importe"; anulacion usa ConfirmDialogService con copy de impacto en stock/caja/pagos.
  - Fase 2A detalle: ElectronicDocumentService.listBySaleId(saleId) ya no hace fallback a list() global; solo consulta GET /api/v1/billing/documents?saleId=...; bloque "Comprobante electronico" con CTA contextual: Emitir -> /facturacion/emitir/:saleId, Ver -> /facturacion/comprobantes/:id; sin mostrar ambos CTA a la vez.
  - Fase 2B listado: backend agrego endpoint no rompiente GET /api/v1/sales/list-items con read-model dedicado (SalesListItemResponse, BillingSummaryResponse, SaleBillingSummary, SalesBillingSummaryReadPort); evita N+1 con una consulta de ventas + una batch de comprobantes por saleIds + ensamble en memoria; si hay multiples comprobantes por venta usa el mas reciente por createdAt DESC, id DESC; GET /api/v1/sales y SaleResponse intactos para detalle; frontend listado consume /api/v1/sales/list-items; columna "Comprobante" sin consultas por fila.
  - Fase 2C proteccion de anulacion: backend bloquea anulacion si comprobante mas reciente esta en DRAFT/GENERATED/SIGNED/SENT/ACCEPTED; permite sin comprobante o REJECTED/ERROR/CANCELLED; validacion antes de revertir stock; si bloquea no revierte stock, no marca VOIDED, no altera caja ni pagos; SalesConflictException con HTTP 409; frontend muestra advertencia preventiva y maneja 409 con mensaje operativo claro.
  - Refinamiento visual UX: chips/badges sobrios dark-tinted con borde tenue en listado; Pendiente neutral; numero como dato principal menos invasivo; estado+ambiente como linea secundaria; bloque detalle redisenado en formato horizontal compacto de 4 columnas (Tipo/Numero/Estado/Ambiente) con labels arriba y valores debajo; se corrigieron casos visuales pegados (TipoBoleta, EstadoBORRADOR, etc.); copy reducido a "Seguimiento del comprobante asociado."; boton Ver/Emitir alineado debajo a la izquierda; advertencia de bloqueo compacta; sin consultas nuevas ni N+1; sin cambios backend/endpoints en esta fase visual.
  - Queda pendiente: flujo formal de nota de credito/anulacion tributaria; posible enriquecimiento futuro de caja/almacen con nombres reales; posible descarga formal XML/CDR con proveedor tributario real.
- Caja UX.1 y UX.2A frontend-only completadas: caja reorganizada como consola operativa; formatos Intl es-PE para fechas/montos; OPEN/CLOSED traducidos; badge superior con visibilidad intermedia (Sesion abierta/Sesion cerrada/Sin caja abierta); resumen principal con Caja #id e ID interno movido a Datos tecnicos colapsable; apertura priorizada solo sin caja abierta; cierre priorizado con ConfirmDialogService; consulta por ID como bloque secundario colapsable; sesion cerrada se conserva visible tras el cierre; UUID tecnico fuera de la card principal; no se toco backend ni contratos.
- Configuracion tributaria evolucionada a consola operativa por ambiente (LOCAL/BETA/PROD): resumen visual de perfil/series/estado, warnings preventivos perfil-serie, reglas de simulacion y bloqueo PROD, validaciones RUC 11 y ubigeo 6, con navegacion directa a Series; layout estable con field-help persistente en RUC/Razon social, Ubigeo/Departamento y Provincia/Distrito para evitar desalineacion visual; loading gate + loader neutral con delay de 280 ms para evitar flicker al presionar F5, sin mostrar formulario vacio, cards incompletas ni skeleton con cuadros vacios.

## Estado backend

- Build y verify exitosos en corridas de referencia QA.
- Seguridad operativa: sesiones opacas por cookie `HttpOnly` con CSRF, vinculación de sesión, revocación en servidor y RBAC con autorización por recurso en el backend; JWT retirado en SEC-SESSION-1D (la mención original a JWT/RBAC era anterior a esa fase).
- Endpoints principales de modulos MVP operativos.
- Contrato legado v1 convive con contrato estable v2 para paginacion.
- Catalogo reforzado: Categorias con update/status y proteccion de `Por clasificar`; Unidades con update/status y validacion de estado.
- Catalogo frontend operativo: Categorias y Unidades ya tienen mantenimiento basico completo en UI (crear/editar/estado) con tablas sin ID.
- Inventario/Almacenes con alta/baja logica operativa: `PATCH /api/v1/warehouses/{id}/status`, `DELETE` como alias de desactivacion y UI con desactivar/reactivar.
- Catalogo expone lookup compacto `GET /api/v1/products/lookup` para autocomplete de productos por nombre/SKU/barcode.

## Estado QA

- Sin hallazgos CRITICAL/HIGH abiertos en reportes de estabilizacion.
- Persisten deudas LOW/MEDIUM de hardening/operacion no bloqueantes.
- Checklist de regresion actualizado con validaciones por rol y smoke full-stack.

## Estado Docker y Flyway

- Docker Compose operativo con postgres/backend/frontend.
- Flyway aplicado en arranque backend, con migraciones versionadas en uso.
- Evidencia de runtime saludable en reportes QA recientes.

## Advertencias importantes antes de seguir trabajando

1. Respetar alcance de cada tarea para evitar regresiones cruzadas.
2. No usar datos reales sin autorizacion explicita.
3. Evitar mezclar cambios funcionales con cambios de estilo/documentacion.
4. Mantener compatibilidad temporal v1/v2 mientras frontend no migre completo.
5. En QA frontend, controlar riesgo de cache visual (segun protocolo UX-011).
6. No realizar commits/tags/push automaticos desde agentes.

## Fase 2E.0 Storefront MVP Shell Planning

- Fase 2E.0 iniciada como documentacion tecnica de stack, estructura y shell minimo.
- ADR-021 creado: confirma Next.js 16, App Router, TypeScript, npm, Tailwind CSS.
- Plan MVP Shell creado: define estructura de carpetas, configuracion base, variables de entorno y wrapper API futuro.
- Checklist QA Fase 2E creado.
- Fase 2E.0 NO crea `storefront/`, NO instala Next.js, NO instala dependencias, NO implementa paginas reales.
- Restricciones vigentes: no backend funcional, no Angular, no Flyway/DB, no Docker, no `.env` raiz, no AWS/staging, no checkout/pagos/pedidos/stock reservado/delivery/Merchant Center.

## Fase 2E.1 Storefront MVP Shell Implementation

- Implementacion completada y pusheada en commit `c049e3e feat(storefront): add Next.js MVP shell`.
- Next.js 16.2.7 instalado con App Router, TypeScript, Tailwind CSS, ESLint, npm.
- Estructura creada: `app/`, `lib/api.ts`, `types/storefront.ts`, `public/robots.txt`, `.env.local.example`, `next.config.ts`.
- Build, lint y typecheck: OK.
- `npm audit`: 2 vulnerabilidades moderadas en `postcss` (dependencia transitiva de Next.js) como deuda no bloqueante.
- Warning Turbopack por multiples lockfiles como deuda no bloqueante.
- `robots.txt` bloquea crawlers (`Disallow: /`). Layout con `robots: { index: false, follow: false }`.
- `.env.local` real no existe. `.env.local.example` es la plantilla commiteable.
- Sin paginas reales, sin consumo real de API, sin `sitemap.xml`.
- Sin cambios en backend, Angular, Flyway/DB, Docker, `.env` raiz, AWS/staging.
- Pendientes no bloqueantes: README.md generico, SVGs default de Next.js en `public/`, warning Turbopack.

## Fase 2F.0 Public SEO Catalog MVP Planning

- Plan documental creado: `docs/ecommerce/STOREFRONT_PUBLIC_SEO_CATALOG_MVP_PLAN.md`.
- Checklist QA creado: `docs/qa/PHASE2F_PUBLIC_SEO_CATALOG_QA_CHECKLIST.md`.
- Limpieza documental ejecutada:
  - Duplicados 2E eliminados de `ECOMMERCE_BACKLOG.md`.
  - Duplicados 2E eliminados de `PHASE2E_STOREFRONT_MVP_SHELL_QA_CHECKLIST.md`.
  - `STOREFRONT_SEO_FIRST_STRATEGY.md` actualizado: `storefront/` ya existe, sitemap.xml real diferido.
- Subfases 2F.0 a 2F.5 definidas en plan documental.
- Google Stitch documentado como subfase 2F.1: herramienta de diseño visual, no generador de código final.
- Restricciones vigentes:
  - No paginas reales, no consumo real de API, no checkout, no pagos, no pedidos.
  - No sitemap.xml real, no marcas publicas, no filtros avanzados.
  - No AWS/staging, no Docker raiz, no .env raiz.
  - No cambios backend, Angular, Flyway/DB.
- Cerrada documentalmente en commit `4e22712`.

## Fase 2F.1 Diseno Visual - Catalogo Creativo Profesional

- Direccion visual aprobada: "Catalogo Creativo Profesional".
- Documentos creados:
  - `docs/ecommerce/STOREFRONT_VISUAL_APPROVAL_2F1.md`
  - `docs/qa/PHASE2F1_VISUAL_APPROVAL_QA_CHECKLIST.md`
- Paleta: Azul `#0A2540`, Amarillo `#FFD166`, Rojo `#EF476F`, blanco y grises suaves.
- Tipografias: Fraunces (titulos), DM Sans (cuerpo/UI).
- Componentes visuales definidos: Header, Footer, BottomNavigation, Button, Badge, Chip, ProductCard, CategoryCard, EmptyState, ProductImageFrame, Accordion, StickyProductCTA, Breadcrumbs, SectionHeading.
- Navegacion MVP: Inicio, Categorias, Buscar, Tiendas.
- CTAs: "Ver detalle", "Ver categoria", "Consultar en tienda".
- Badges: Disponible, Agotado, Disponible en tienda.
- Ajustes menores registrados: sticky CTA safe area, chips scroll horizontal, productos relacionados opcionales.
- Restricciones: sin checkout, carrito, pagos, pedidos, login, perfil, admin, ERP interno, Merchant Center.
- Siguiente paso: Fase 2F.2 Componentes base Next.js + Tailwind.

## Fase 2F.2 Componentes base Next.js + Tailwind

- Fase 2F.2A completada: foundations visuales y componentes UI base.
  - Button, Badge, Chip, Breadcrumbs, SectionHeading, ProductImageFrame.
  - Tokens visuales en `globals.css` con `@theme inline` de Tailwind v4.
- Fase 2F.2B completada: componentes de layout.
  - StorefrontHeader, StorefrontFooter, BottomNavigation.
  - Logo real InkToy integrado desde `storefront/public/assets/images/brand/logo-inktoy.png`.
- Fase 2F.2C completada: componentes visuales de catálogo.
  - ProductCard, CategoryCard, EmptyState, Accordion, StickyProductCTA.
  - Preview técnico en `storefront/app/page.tsx` con datos mock/static.
  - Commit: `1a55ec0 feat(storefront): add catalog visual components`.
- Validaciones:
  - `npm run build`: OK (compiled successfully, 0 errors).
  - `npm run lint`: OK (0 warnings).
  - `npx tsc --noEmit`: OK (0 errors).
- Confirmaciones:
  - Sin páginas reales `/productos`, `/productos/[slug]`, `/categorias`, `/categorias/[slug]`.
  - Sin consumo real de endpoints Storefront.
  - Sin `sitemap.xml` real.
  - Sin checkout, pagos, pedidos, delivery, Merchant Center, login, perfil ni admin.
  - Sin cambios en backend, Angular, Flyway/DB, Docker, `.env` raíz, AWS/staging.
- Deudas no bloqueantes registradas:
  - Logo puede requerir ajuste fino en páginas reales.
  - Placeholders visuales no son assets finales.
  - Páginas reales con BottomNavigation deben reservar padding inferior.
  - Chips requieren scroll horizontal controlado.
  - Imágenes reales pendientes.
  - StickyProductCTA implementado pero no montado en preview.
  - Warning Turbopack por múltiples lockfiles.
  - ProductImageFrame/next/image requerirá configuración de patrones remotos.
  - Preview en `/` debe ser reemplazado por Home real.
- Fase 2F.2D QA técnica/documentación de componentes cerrada documentalmente.
- Documentación creada:
  - `docs/ecommerce/STOREFRONT_COMPONENTS_SYSTEM_2F2.md`
  - `docs/qa/PHASE2F2_STOREFRONT_COMPONENTS_QA_CHECKLIST.md`
- Documentación actualizada:
  - `docs/ecommerce/ECOMMERCE_ROADMAP.md`
  - `docs/ecommerce/ECOMMERCE_BACKLOG.md`
  - `docs/ecommerce/STOREFRONT_PUBLIC_SEO_CATALOG_MVP_PLAN.md`
  - `docs/ai/CURRENT_STATUS.md`
  - `docs/ai/CHANGE_CONTROL.md`

## Siguiente etapa recomendada

1. Abrir Fase 2G.3A — Indicador de perfil online en Productos (Angular frontend).
2. No avanzar a carrito, checkout, pagos, pedidos ni login sin completar 2G.3A.
3. Preparar carga inicial real controlada (catalogo, almacenes, stock base y parametros operativos), solo cuando exista autorizacion explicita del responsable de negocio/tecnico.
4. Opcionalmente, abrir fase visual de alineacion Storefront mobile-first basada en disenos Stitch (refinamiento visual, `/categorias/[slug]`, Home real, buscador, filtros).

## Fase 2G.1 Publicacion de producto operativo a perfil ecommerce

- Fase 2G.1 completada: endpoint `POST /api/v1/ecommerce-admin/products/{id}/online-profile` implementado.
- Permite crear perfil online DRAFT directamente desde un producto ERP/POS existente.
- Commit: `f766397 feat(ecommerce): add create online profile from product`.
- Tests: `EcommerceAdminProfilesIntegrationTest` 11 tests, 0 failures, BUILD SUCCESS.
- Sin cambios en frontend Angular, Flyway/DB, Docker, `.env` raiz, AWS/staging.
- Sin checkout, carrito, pagos, pedidos, login cliente, perfil cliente, Merchant Center.

## Fase 2G.2 Smoke Test Real de Producto Publicado → Storefront

- Fase 2G.2 completada y validada end-to-end.
- Producto ERP/POS (ProductId 5839) → Perfil online DRAFT → PUBLISHED → Storefront `/productos/producto-smoke-test-2g2-1780622524` (200 OK).
- Storefront valida: H1 correcto, precio PEN 25.90, descripcion, categoria/marca badges, breadcrumbs, CTA "Consultar en tienda", metadata SEO (noindex, canonical, OG tags), header/footer/bottom navigation.
- Casos negativos validados: 404 slug inexistente, 404 DRAFT no publicado, 409 duplicado, 403 SUPERVISOR.
- Backend Docker requirio rebuild (`docker compose up --build -d`) para incluir codigo 2G.1.
- Configuracion local: `storefront/.env.local` con `STOREFRONT_API_BASE_URL=http://localhost:8080` y `STOREFRONT_INDEXING_ENABLED=false` (ignorado por git).
- Deudas no bloqueantes: asset externo no renderiza (getSafeImageSrc solo acepta paths relativos), disponibilidad "No disponible temporalmente" por falta de stock operativo.
- Documentacion creada: `docs/qa/PHASE2G2_PUBLISHED_PRODUCT_SMOKE_TEST.md`.
- Documentacion actualizada: `docs/ai/CURRENT_STATUS.md`, `docs/ai/CHANGE_CONTROL.md`, `docs/qa/REGRESSION_CHECKLIST.md`, `docs/ecommerce/ECOMMERCE_ROADMAP.md`, `docs/ecommerce/ECOMMERCE_BACKLOG.md`.
- Sin cambios en codigo funcional durante fase documental 2G.2D.
- Sin cambios en frontend Angular, Flyway/DB, Docker, `.env` raiz, AWS/staging.
- Sin checkout, carrito, pagos, pedidos, login cliente, perfil cliente, Merchant Center.

## Fase 2H.5D QA Detalle de Perfil Online

- Fase 2H.5C-FIX cerrada funcionalmente en commit `fcf6017 feat(ecommerce-admin): refine online profile detail workflow`.
- Pantalla validada: `Catalogo online > Perfiles online > Detalle de Perfil online`.
- Archivo funcional validado: `frontend/src/app/features/ecommerce-admin/online-profile-detail-page.component.ts`.
- Alcance validado: tabs Contenido/SEO/Imagen/Precio, checklist lateral clicable, `Ir al primer pendiente`, panel `Requisitos para publicar` como guia operativa, pendientes primero, completados colapsados/discretos, copy/paleta/tipografia/jerarquia visual.
- Validaciones: `npm run build` OK, smoke UI Docker/headless OK, desktop/tablet/mobile OK, caso con pendientes OK, caso sin pendientes OK, sin errores JS.
- Documentacion QA creada: `docs/qa/PHASE2_2H5D_ONLINE_PROFILE_DETAIL_QA.md`.
- Sin cambios en backend, endpoints, DTOs, servicios, Storefront, Flyway/DB, Docker, `.env`, secretos, reglas de publicacion, payloads ni contratos durante el cierre documental.

## Fase 2S.2A Catalogo Publico Navegable Minimo

- Fase 2S.2A cerrada funcional y documentalmente.
- Paginas publicas creadas en Storefront Next.js:
  - `storefront/app/productos/page.tsx` — Listado publico de productos.
  - `storefront/app/categorias/page.tsx` — Listado publico de categorias.
- Microajustes visuales/copy aplicados (2S.2A-FIX):
  - Copy comercial/orientado al cliente en ambas paginas.
  - Eliminados textos tecnicos orientados al ERP/POS.
  - `/categorias` muestra "Detalle proximamente" en lugar de CTA enganoso con href="#".
- Validaciones: `npm run build` OK, `npm run lint` OK, `npx tsc --noEmit` OK, `git diff --check` OK.
- Smoke HTTP: `/productos` 200 OK, `/categorias` 200 OK, `/productos/{slug}` 200 OK, `/categorias/[slug]` 404 esperado, `/buscar` 404 esperado.
- Confirmado: sin llamadas a `/api/v1/ecommerce-admin`, robots/noindex activos, Server Components, consumo exclusivo de `/api/v1/storefront/**`.
- NO se implemento: Home real, buscador, filtros, `/categorias/[slug]`, carrito, checkout, pagos, pedidos, login cliente, Merchant Center, sitemap XML, imagenes externas.
- NO se toco: backend, Angular, ecommerce-admin, contratos, DTOs, Flyway/DB, Docker, `.env`, secretos, seguridad, endpoints, `/productos/[slug]`.
- Documentacion QA creada: `docs/qa/PHASE2S2A_STOREFRONT_NAVIGABLE_CATALOG_QA.md`.
- Documentacion actualizada: `docs/ai/CURRENT_STATUS.md`, `docs/ai/CHANGE_CONTROL.md`.
- Pendiente recomendado: fase visual de alineacion Storefront mobile-first basada en disenos Stitch.

## Fase 2S.2B-A Alineacion Visual Storefront Mobile-First de Listados

- Fase 2S.2B-A cerrada funcional y documentalmente.
- Ajustes visuales aplicados en Storefront Next.js:
  - `/productos` usa grid mobile-first de 2 columnas: `grid-cols-2 sm:grid-cols-3 lg:grid-cols-4`.
  - `ProductCard` mas compacta: menos padding, textos mas pequenos en mobile, nombre limitado a 2 lineas, boton "Ver detalle" con `size="sm"`.
  - `ProductImageFrame` con fallback mas de marca: "Imagen InkToy proximamente".
  - `/categorias` con cards tipo fila comerciales: bloque visual lateral, nombre destacado, descripcion con limite visual, estado discreto "Detalle proximamente", sin CTA falsa.
- Validaciones: `npm run build` OK, `npm run lint` OK, `npx tsc --noEmit` OK, `git diff --check` OK.
- Smoke HTTP: `/productos` 200 OK (grid 2 columnas), `/categorias` 200 OK (sin CTA falsa), `/productos/{slug}` 200 OK, `/categorias/[slug]` 404 esperado, `/buscar` 404 esperado.
- Confirmado: sin llamadas a `/api/v1/ecommerce-admin`, robots/noindex activos, Server Components, consumo exclusivo de `/api/v1/storefront/**`.
- NO se implemento: Home real, buscador, filtros, `/categorias/[slug]`, carrito, checkout, pagos, pedidos, login cliente, Merchant Center, sitemap XML, imagenes externas, `remotePatterns`.
- NO se toco: backend, Angular, ecommerce-admin, contratos, DTOs, Flyway/DB, Docker, `.env`, secretos, seguridad, endpoints, `/productos/[slug]`, `globals.css`.
- Documentacion QA creada: `docs/qa/PHASE2S2B_A_STOREFRONT_VISUAL_ALIGNMENT_QA.md`.
- Documentacion actualizada: `docs/ai/CURRENT_STATUS.md`, `docs/ai/CHANGE_CONTROL.md`.
- Pendiente recomendado: discovery separado para categoria publica `/categorias/[slug]` y productos por categoria.

## Fase 2S.3A Categoria Publica /categorias/[slug] con Productos por Categoria

- Fase 2S.3A cerrada funcional y documentalmente.
- Backend: `GET /api/v1/storefront/catalog/products` ahora acepta `categorySlug` opcional.
  - Sin `categorySlug`: comportamiento identico al anterior.
  - Con `categorySlug`: filtra server-side por categoria online activa.
  - Mantiene `page`, `size`, `sort=name_asc`.
  - `categorySlug` inexistente o categoria inactiva: pagina vacia `200`, sin romper contrato.
  - No se agregaron DTOs nuevos ni endpoint duplicado.
- Storefront:
  - `storefront/lib/api.ts`: `getStorefrontProducts()` acepta `categorySlug` opcional.
  - `storefront/app/categorias/[slug]/page.tsx`: nueva pagina dinamica con metadata SEO, canonical, noindex.
  - `storefront/app/categorias/page.tsx`: cada categoria enlaza a `/categorias/{slug}`.
- Validaciones: tests backend focalizados OK (43 tests, 0 failures), `npm run build` OK, `npm run lint` OK, `npx tsc --noEmit` OK, `git diff --check` OK.
- Smoke HTTP: `/categorias/{slug-con-productos}` 200 OK, `/categorias/{slug-inexistente}` 404 OK, `/productos` 200 OK, `/productos/{slug}` 200 OK, `/buscar` 404 OK.
- Confirmado: sin llamadas a `/api/v1/ecommerce-admin`, robots/noindex activos, Server Components, consumo exclusivo de `/api/v1/storefront/**`.
- NO se implemento: Home real, buscador, filtros UI, carrito, checkout, pagos, pedidos, login cliente, Merchant Center, sitemap XML, imagenes externas, `remotePatterns`, productos relacionados, marcas publicas, client-side filtering, endpoints duplicados.
- NO se toco: Angular, ecommerce-admin, Flyway/DB, Docker, `.env`, secretos, seguridad, `/productos/[slug]`, `globals.css`, DTOs publicos.
- Riesgo de despliegue: Storefront nuevo debe desplegarse junto con backend nuevo porque depende de `categorySlug`.
- Documentacion QA creada: `docs/qa/PHASE2S3A_PUBLIC_CATEGORY_PRODUCTS_QA.md`.
- Documentacion actualizada: `docs/ai/CURRENT_STATUS.md`, `docs/ai/CHANGE_CONTROL.md`.
- Pendiente recomendado: discovery de Home real SEO-first.

## Fase 2S.4A Home real SEO-first Storefront

- Fase 2S.4A cerrada funcional y documentalmente.
- `storefront/app/page.tsx` reemplazo el preview/mock por una Home real MVP SEO-first.
- La Home consume datos reales de contratos publicos existentes:
  - categorias publicas con `getStorefrontCategories({ page: 0, size: 6 })`;
  - productos publicos con `getStorefrontProducts({ page: 0, size: 8 })`.
- Secciones implementadas:
  - hero comercial real;
  - categorias reales con enlaces a `/categorias/{slug}`;
  - productos reales con enlaces a `/productos/{slug}`;
  - bloque simple de confianza/beneficios;
  - header/footer/bottom navigation existentes.
- Confirmado: no quedan mocks funcionales, no quedan textos de preview tecnico, no quedan `href="#"`, no hay funciones falsas.
- Validaciones: `npm run build` OK, `npm run lint` OK, `npx tsc --noEmit` OK, `git diff --check` OK.
- Smoke HTTP: `/` 200 OK, `/productos` 200 OK, `/categorias` 200 OK, `/buscar` 404 OK.
- Confirmado: sin llamadas nuevas a `/api/v1/ecommerce-admin`, robots/noindex activos, Server Components, consumo exclusivo de `/api/v1/storefront/**`.
- NO se implemento: buscador funcional, filtros, carrito, checkout, pagos, login cliente, pedidos, promociones, banners administrables, sitemap XML, backend nuevo, contratos nuevos, `remotePatterns`, imagenes externas nuevas.
- NO se toco: backend, Angular, ecommerce-admin, contratos, DTOs, endpoints, Flyway/DB, Docker, seguridad, robots/noindex, sitemap, otras paginas.
- Documentacion QA creada: `docs/qa/PHASE2S4A_STOREFRONT_HOME_QA.md`.
- Documentacion actualizada: `docs/ai/CURRENT_STATUS.md`, `docs/ai/CHANGE_CONTROL.md`.
- Pendiente recomendado: discovery de SEO tecnico de publicacion.

## Fase 2S.5A Base SEO tecnica del Storefront

- Fase 2S.5A cerrada funcional y documentalmente.
- Se creo la base SEO tecnica del Storefront sin activar indexacion.
- Se creo `storefront/app/sitemap.ts` para generar `sitemap.xml` desde el sitemap JSON backend.
- Se creo `storefront/app/robots.ts` como unica fuente efectiva de `/robots.txt`.
- Se creo `storefront/lib/seo.ts` para resolver base URL publica, URL absolutas y robots por entorno.
- Se agrego `STOREFRONT_PUBLIC_BASE_URL` en `storefront/.env.local.example` con fallback seguro a `http://localhost:3000`.
- Se normalizo canonical/metadata en `storefront/app/page.tsx`, `storefront/app/productos/page.tsx` y `storefront/app/categorias/page.tsx`.
- Se elimino `storefront/public/robots.txt` para evitar ambiguedad entre dos fuentes de robots.
- Confirmado: indexacion sigue bloqueada por defecto y `noindex` sigue activo por defecto.
- Validaciones: `npm run build`, `npm run lint`, `npx tsc --noEmit`, `git diff --check`.
- Smoke: `/`, `/productos`, `/categorias`, `/sitemap.xml`, `/robots.txt` 200 y `/buscar` 404 esperado.
- Excluido: backend, contratos, structured data, buscador, filtros, carrito, checkout, pagos, Merchant Center, `remotePatterns`, imagenes externas.
- Riesgos pendientes: dominio real en `STOREFRONT_PUBLIC_BASE_URL`, limpieza de datos de prueba antes de indexar, activacion posterior y controlada de indexacion.
- Documentacion QA creada: `docs/qa/PHASE2S5A_STOREFRONT_TECHNICAL_SEO_QA.md`.
- Pendiente recomendado: discovery de readiness de indexacion/publicacion real.

## Fase 2S.5C Storefront indexing readiness guardrails

- Fase 2S.5C cerrada funcional y documentalmente.
- Se centralizo la decision de indexacion en `canStorefrontAllowIndexing()`.
- Se bloqueo indexacion cuando `STOREFRONT_INDEXING_ENABLED=true` no viene acompanado de una base URL publicable.
- Se bloquearon `localhost`, `127.0.0.1`, `0.0.0.0` y dominios `example/test` como base publica indexable.
- `robots.ts`, `layout.tsx` y metadatos dinamicos usan el helper compartido para evitar inconsistencias.
- Confirmado: indexacion sigue bloqueada por defecto y `localhost` no puede quedar indexable aunque el flag sea true.
- Validaciones: `npm run build`, `npm run lint`, `npx tsc --noEmit`, `git diff --check`.
- Smoke: `/`, `/productos`, `/categorias`, `/sitemap.xml`, `/robots.txt` 200 y `/buscar` 404 esperado.
- Excluido: backend, contratos, structured data, buscador, filtros, carrito, checkout, pagos, Merchant Center, `remotePatterns`.
- Riesgos pendientes: limpiar datos smoke/test, configurar dominio real, mejorar contenido comercial real, activar indexacion solo en fase posterior separada y controlada.
- Documentacion QA creada: `docs/qa/PHASE2S5C_STOREFRONT_INDEXING_GUARDRAILS_QA.md`.
- Pendiente recomendado: discovery de limpieza de datos publicos y contenido indexable.

## Fase 2S.7A Bulk ecommerce online profile import/export MVP

- Fase 2S.7A cerrada funcional y documentalmente.
- Flujo separado de importacion/exportacion masiva de Perfiles online ecommerce.
- Endpoints ADMIN creados:
  - `GET /api/v1/ecommerce-admin/products/online-profiles/import/template`
  - `POST /api/v1/ecommerce-admin/products/online-profiles/import/preview`
  - `POST /api/v1/ecommerce-admin/products/online-profiles/import/confirm-file`
- Importacion por SKU con resolver batch a productId.
- SKU inexistente, duplicado en Excel o producto ERP inactivo se rechaza.
- Perfil publicado se protege/rechaza en MVP.
- No se crean productos ERP ni se modifica stock, inventario, unidad, costo, precio ERP ni categoria ERP.
- No se crean marcas/categorias online automaticamente.
- No se publica desde Excel; nuevos perfiles quedan DRAFT.
- `onlineName` y `slug` se autogeneran cuando corresponde.
- Slugs con `test`, `smoke`, `demo`, `prueba` o `example` se rechazan.
- Categoria online y marca se validan contra referencias existentes y activas.
- Frontend Angular con pantalla `/ecommerce-admin/perfiles/importar`.
- Microajustes UX: texto superior mas corto, boton Quitar archivo con limpieza completa, tabla con anchos estables/truncado, confirmacion previa con conteos.
- Validaciones: tests backend focalizados 57/57 OK, `npm run build` OK, `git diff --check` OK.
- Smoke manual no ejecutado porque no hay servidor local activo en esta sesion.
- Exclusiones: sin publicar desde Excel, sin bulk SEO/imagenes, sin crear productos ERP, sin modificar stock/inventario/unidad/costo/precio ERP, sin Storefront/POS/carrito/checkout/pagos/Merchant Center/structured data/remotePatterns.
- Riesgos pendientes: filtro por categoria ERP para plantilla fuera del MVP, sin script lint separado en frontend, sin smoke headless/e2e para esta pantalla.
- Documentacion QA creada: `docs/qa/PHASE2S7A_ONLINE_PROFILE_BULK_IMPORT_QA.md`.
- Documentacion actualizada: `docs/ai/CURRENT_STATUS.md`, `docs/ai/CHANGE_CONTROL.md`.
- Pendiente recomendado: 2S.8 — Discovery de gestion profesional de imagenes ecommerce.

## Fase 2S.8A Public image URL policy

- Fase 2S.8A cerrada funcional y documentalmente, con commit/push a `master`.
- Se mantuvo la imagen publica ecommerce como `ProductAsset` asociado al Perfil online.
- No se movio imagen al Producto ERP.
- No se tocaron POS, stock, inventario, unidad, costo, precio ERP, importacion ERP, Storefront, `next.config.ts`, `remotePatterns`, Docker, Flyway, seguridad ni indexacion.
- Backend agrega politica centralizada para `ProductAsset.assetUrl`.
- Se permiten paths publicos relativos que empiezan con `/`.
- URLs absolutas deben ser `https://` y pertenecer a `app.ecommerce.public-images.allowed-domains` / `ECOMMERCE_PUBLIC_IMAGE_ALLOWED_DOMAINS`.
- Allowlist externa queda vacia por defecto; sin configurar dominios, no se aceptan hosts externos.
- Se bloquea `http`, `file`, `data`, `ftp`, URLs con credenciales, host ausente, localhost, `127.0.0.1`, `0.0.0.0`, IPs privadas, `.test`, `.example`, `.example.com` y `.example.test`.
- Readiness/publicacion conserva asset primario activo, `PRODUCT_IMAGE`, alt text y derechos confirmados, y ahora exige URL publica permitida.
- Readiness de listado admin tambien valida path publico relativo o dominio `https` permitido.
- Angular detalle de Perfil online restringe tipos de asset a `PRODUCT_IMAGE` y agrega ayuda sobre URL publica/dominio permitido, alt text y derechos.
- Validaciones: `mvn -DskipTests compile` OK, `EcommerceCatalogApplicationServiceTest` 27/27 OK, integracion ecommerce/storefront focalizada 79/79 OK, `npm run build` frontend OK.
- Documentacion QA creada: `docs/qa/PHASE2S8A_PUBLIC_IMAGE_URL_POLICY_QA.md`.
- Riesgos pendientes: sin upload/storage/CDN/ZIP/galeria/metadatos tecnicos, Storefront aun no renderiza dominios externos sin fase posterior, datos historicos con URLs invalidas requieren limpieza antes de indexacion.
- Pendiente recomendado: 2S.8B — Storefront render seguro de imagenes permitidas.

## Fase 2S.8B Storefront safe image render

- Fase 2S.8B implementada y validada localmente; sin commit/push por instruccion explicita.
- Se agrego `STOREFRONT_IMAGE_ALLOWED_DOMAINS` para dominios `https` permitidos de imagenes publicas en Storefront.
- Default restrictivo: sin dominios externos permitidos cuando la variable esta vacia.
- `storefront/next.config.ts` genera `images.remotePatterns` estrictos desde la allowlist, sin wildcard global y sin `http`.
- Se creo helper central `storefront/lib/images.ts` para validar/renderizar imagenes publicas.
- El helper permite paths relativos publicos que empiezan con `/` y URLs `https` de dominio permitido.
- El helper bloquea localhost, `127.0.0.1`, `0.0.0.0`, IPs privadas, `.test`, `.example`, `.example.com`, `.example.test`, protocolos inseguros, credenciales, strings vacios y whitespace/control chars.
- Se actualizaron Home, Productos, Detalle producto y Detalle categoria para usar el helper con `primaryImage.url`.
- Metadata/OG image de producto/categoria usa validacion segura y omite imagen si no esta permitida.
- Fallback visual actual se mantiene cuando la imagen no es segura o no esta permitida.
- No se tocaron backend, Angular admin, Producto ERP, POS, base de datos, Flyway, Docker, auth/security ni indexacion.
- No se implemento upload, storage/CDN, ZIP, importacion masiva de imagenes, galeria, structured data, Merchant Center, buscador, filtros, carrito, checkout ni pagos.
- Validaciones: `npm run build` Storefront OK, `npm run lint` Storefront OK, `git diff --check` OK.
- Documentacion QA creada: `docs/qa/PHASE2S8B_STOREFRONT_SAFE_IMAGE_RENDER_QA.md`.
- Pendiente recomendado: 2S.8C — Decision e implementacion controlada de storage/CDN o carga manual inicial de imagenes, sin activar indexacion.

## Fase 2S.8D AWS S3 + CloudFront image upload manual

- Fase 2S.8D implementada localmente; sin commit/push.
- Se mantiene `ProductAsset` como entidad de imagen publica del Perfil online ecommerce.
- Backend agrega endpoint ADMIN multipart:
  - `POST /api/v1/ecommerce-admin/products/{productId}/primary-asset/upload`
- El endpoint URL manual existente se conserva:
  - `PUT /api/v1/ecommerce-admin/products/{productId}/primary-asset`
- Se agrego storage port testeable y adapter S3 real, desactivado por defecto con `ECOMMERCE_IMAGE_STORAGE_PROVIDER=none`.
- No se crearon recursos AWS reales ni se agregaron credenciales/access keys.
- Configuracion backend documentada en `.env.example`: bucket, prefix, public base URL CloudFront/CDN, region, cache-control, limites de peso/dimensiones y limites multipart.
- Flyway `V18__ecommerce_product_asset_storage_metadata.sql` agrega metadata nullable a `ecommerce_product_assets`: provider, bucket, key, MIME, dimensiones, size, SHA-256 y nombre original.
- Validacion binaria MVP: JPEG/PNG, firma binaria, MIME declarado, peso maximo, dimensiones reales con ImageIO, checksum SHA-256 y key segura.
- URL publica final se valida con `PublicImageUrlPolicy`; `ECOMMERCE_PUBLIC_IMAGE_ALLOWED_DOMAINS` debe incluir el host de `ECOMMERCE_IMAGE_PUBLIC_BASE_URL`.
- `storefront/.env.local.example` recuerda alinear `STOREFRONT_IMAGE_ALLOWED_DOMAINS` con el host CDN del backend.
- Angular detalle de Perfil online agrega selector de archivo JPEG/PNG, usa alt/fuente/derechos/orden existentes y muestra metadata tecnica devuelta.
- Validaciones: `mvn -DskipTests compile` OK, `EcommerceCatalogApplicationServiceTest` 29/29 OK, integracion `EcommerceCatalogPersistenceIntegrationTest,EcommerceAdminProfilesIntegrationTest` 29/29 OK, `npm run build` frontend OK, `git diff --check` OK con warnings CRLF normales.
- No se toco Producto ERP, POS, stock, inventario, unidad, costo, precio ERP, importacion masiva 2S.7A, Storefront funcional, `next.config.ts`, Docker, seguridad ni indexacion.
- No se implemento presigned URL, ZIP, importacion masiva de imagenes, columna imagen Excel, galeria, WebP obligatorio, antivirus avanzado, structured data, Merchant Center, carrito, checkout ni pagos.
- Documentacion QA creada: `docs/qa/PHASE2S8D_AWS_S3_CLOUDFRONT_IMAGE_UPLOAD_QA.md`.
- Riesgos pendientes: sin smoke manual por servidores locales no activos; adapter S3 no probado contra AWS real; no hay cleanup automatico del objeto S3 si falla el guardado DB posterior.

## Fase 2S.8E AWS staging smoke validation

- Fase 2S.8E cerrada documentalmente con validacion manual reportada por el operador.
- Opencode NO ejecuto el smoke real ni verifico directamente la infraestructura cloud.
- Lightsail staging actualizado desde `origin/master` con Docker Compose, Caddy, backend, Angular y PostgreSQL.
- Flyway aplicado hasta V18 inclusive.
- Login staging 200, health 200, puertos seguros (Caddy 80/443, Angular 127.0.0.1:4200, backend 8080 no publico, PostgreSQL 5432 no publico).
- Upload manual de imagen principal desde Angular Admin funciona end-to-end: Angular Admin -> Backend -> S3 privado -> CloudFront.
- Imagen servida desde `cdn-staging.inktoy.pe` con patron `staging/ecommerce/ecommerce/products/...`.
- Storefront Next.js aun no desplegado en Lightsail; render end-to-end Storefront -> CloudFront queda pendiente.
- Detalle tecnico observado: ruta contiene segmento duplicado `/staging/ecommerce/ecommerce/...`; funcional pero a revisar antes de produccion.
- Credenciales AWS solo en `.env` del servidor, no en repo.
- Documentacion QA creada: `docs/qa/PHASE2S8E_AWS_STAGING_SMOKE_QA.md`.
- Pendiente recomendado: 2S.8F -- Importacion masiva de imagen principal por URL publica.

## Fase 2S.8F importacion masiva de imagen principal por URL publica

- Fase 2S.8F implementada localmente; sin commit/push.
- Se agrego flujo separado para importar imagen principal URL-only de perfiles online existentes por SKU.
- Formato MVP: solo `.xlsx`; sin CSV.
- Endpoints ADMIN nuevos:
  - `GET /api/v1/ecommerce-admin/products/online-profiles/primary-images/import/template`
  - `POST /api/v1/ecommerce-admin/products/online-profiles/primary-images/import/preview`
  - `POST /api/v1/ecommerce-admin/products/online-profiles/primary-images/import/confirm-file`
- Backend agrega use case, service, workbook port, adapter POI, controller y DTOs separados para 2S.8F.
- Preview no persiste cambios; confirm-file revalida el archivo completo y aplica solo filas validas `CREATE`/`UPDATE`.
- `NO_CHANGE` queda sin cambios y `REJECT` se reporta como importacion parcial si hay filas validas aplicadas.
- `ProductAsset` se crea/actualiza como URL-only: `PRODUCT_IMAGE`, primary, active, `assetUrl` validada, metadata storage nula.
- Se reutiliza `PublicImageUrlPolicy`; no se duplican reglas de URL publica.
- Se respeta `ECOMMERCE_PUBLIC_IMAGE_ALLOWED_DOMAINS`.
- Validaciones por fila: SKU requerido/existente/no duplicado, perfil online existente, producto activo, `imageUrl` valida, `altText` requerido max 250, `source` valido, `rightsConfirmed=true`, `assetType` solo `PRODUCT_IMAGE`, `displayOrder` entero no negativo.
- Perfiles `PUBLISHED` con cambio requieren `publishedUpdateConfirmed=true`; si se confirma, se permite con warning.
- Warnings: overwrite, cambio visible en publicado, metadata S3 limpiada sin borrar objeto S3, URL no verificada por HEAD/GET, Storefront staging no validado, allowlists backend/Storefront alineadas.
- Angular Admin agrega pantalla `/ecommerce-admin/perfiles/imagenes/importar`, navegacion en Catalogo online y acceso desde Perfiles online.
- Angular incluye descarga de plantilla, selector `.xlsx`, preview, filtros por todas/validas/errores/warnings, conteos y confirm dialog.
- No se toco Storefront Next.js, Flyway, docker-compose, AWS/Lightsail/S3/CloudFront/IAM ni `.env` real.
- No se implemento CSV, ZIP, carga binaria masiva, presigned URL, galeria, Merchant Center, structured data, indexacion, carrito, checkout ni pagos.
- No se toco Producto ERP, POS, stock, inventario, unidades, costos, precios ERP ni categorias ERP.
- Validaciones: `./mvnw -DskipTests compile` OK, `EcommercePrimaryImageUrlImportIntegrationTest` 8/8 OK, `EcommerceCatalogApplicationServiceTest` 29/29 OK, `npm run build` frontend OK.
- Documentacion QA creada: `docs/qa/PHASE2S8F_PRIMARY_IMAGE_URL_IMPORT_QA.md`.
- Riesgos pendientes: Storefront Next.js staging no desplegado, URL remota no verificada por contenido, posible orphan S3 si se reemplaza asset S3, 2S.9 ZIP requiere consistencia DB/S3.

## Fase 2S.8G staging smoke de importacion masiva de imagen principal por URL publica

- Fase 2S.8G cerrada documentalmente con evidencia manual reportada por el operador en Lightsail staging.
- Commit validado en staging: `ebb1726 feat(ecommerce-admin): add primary image URL import`.
- Infraestructura staging usada: Lightsail con Docker Compose, Caddy, backend, Angular y PostgreSQL.
- Pasos ejecutados por operador: `docker compose config`, `docker compose build backend`, `docker compose build frontend`, `docker compose up -d` y `docker compose ps`.
- Resultado de arranque: postgres healthy, backend up, frontend up en `127.0.0.1:4200`.
- Backend inicio correctamente y Flyway valido 18 migraciones sin migraciones pendientes.
- HTTP staging: `https://staging.inktoy.pe/login` respondio 200 y `https://staging.inktoy.pe/api/v1/health` respondio 200.
- Flujo validado en staging: Catalogo online -> Importar imagenes.
- La plantilla `.xlsx` se descargo correctamente desde staging.
- La importacion con Excel funciono correctamente.
- El preview uso el endpoint correcto: `POST /api/v1/ecommerce-admin/products/online-profiles/primary-images/import/preview`.
- La imagen se importo correctamente.
- El producto pudo colocarse en linea dentro del ERP.
- La pantalla post-confirmacion funciono correctamente.
- No quedo activo el boton para reimportar el mismo archivo.
- `Nueva importacion` limpio correctamente el flujo.
- No se detectaron errores visuales o funcionales relevantes en el smoke staging.
- Lo no validado en esta fase: Storefront desplegado en Lightsail, Storefront Docker, Excel + ZIP, carga binaria masiva, presigned URLs, galeria, Merchant Center, structured data, indexacion, carrito/checkout/pagos.
- Riesgo pendiente: en Storefront local el producto aparece, pero la imagen aun no se muestra; se trata como fase posterior corta fuera de 2S.8G.

## Fase 2S.8H Storefront local image render smoke/diagnostic

- Fase 2S.8H cerrada documentalmente con validacion manual reportada por el operador.
- Causa confirmada: backend publico y Storefront usan el mismo contrato `primaryImage.url`; el problema era configuracion local de Storefront.
- Validacion manual reportada por el operador:
  - Se agrego `STOREFRONT_IMAGE_ALLOWED_DOMAINS=cdn-staging.inktoy.pe` en `storefront/.env.local`.
  - Se reinicio `npm run dev`.
  - Se valido `http://localhost:3000/`.
  - El producto publicado ya muestra correctamente la imagen importada desde `cdn-staging.inktoy.pe`.
- No se requirio cambiar backend, contratos API ni logica del Storefront.
- Storefront sigue sin estar desplegado en Docker ni en Lightsail.
- Recomendacion antes de 2S.9: no iniciar 2S.9 sin validar el render basico de imagen en Storefront local.
- Ejemplo no sensible actualizado: `storefront/.env.local.example` documenta `STOREFRONT_IMAGE_ALLOWED_DOMAINS=cdn-staging.inktoy.pe` y la necesidad de reiniciar Next.js tras cambiarlo.
- Proximo paso recomendado: revisar si hace falta un smoke documental corto para Storefront local antes de avanzar a 2S.9.

## Fase 2S.8J Storefront Docker local support

- Fase 2S.8J implementada localmente sin desplegar en Lightsail.
- Se agrego `storefront/Dockerfile` para Next.js standalone.
- Se agrego `storefront/.dockerignore` para excluir dependencias, builds, caches y `.env` reales del contexto Docker.
- `docker-compose.yml` agrega servicio `storefront` con `profiles: ["storefront"]` para evitar que se levante automaticamente con `docker compose up -d` normal.
- Storefront Docker usa puerto interno 3000 y se expone localmente como `127.0.0.1:3000:3000`.
- Angular Admin queda en `127.0.0.1:4200:80`.
- Backend queda ligado a loopback y PostgreSQL queda solo en la red interna Docker para no exponerse publicamente desde host.
- Storefront dentro de Docker consume backend por red interna: `STOREFRONT_API_BASE_URL=http://backend:8080`.
- Storefront Docker configura `STOREFRONT_IMAGE_ALLOWED_DOMAINS=cdn-staging.inktoy.pe` y `STOREFRONT_INDEXING_ENABLED=false`.
- Las variables se pasan como build args y runtime env porque `remotePatterns` se calcula en build y el helper seguro valida en runtime.
- QA documental creada: `docs/qa/PHASE2S8J_STOREFRONT_DOCKER_LOCAL_QA.md`.
- Validaciones CLI Docker locales OK: `docker compose config`, `docker compose build storefront`, `docker compose --profile storefront up -d storefront`, `docker compose ps`, logs Storefront, `curl -I http://localhost:3000/` y `curl -I http://localhost:4200/`.
- Esta fase quedo validada posteriormente en Lightsail mediante el smoke documental `2S.8K`.
- Pendiente separado: definir en otra fase si Storefront staging necesitara exposicion publica con Caddy/host dedicado.

## Fase 2S.8K Storefront Lightsail Docker tunnel smoke

- Fase 2S.8K cerrada documentalmente con smoke visual PASS en Lightsail staging.
- Commit desplegado en Lightsail: `f87f401 chore(storefront): add Docker local support`.
- Evidencia Docker en Lightsail:
  - backend `Up` en `127.0.0.1:8080->8080/tcp`
  - frontend `Up` en `127.0.0.1:4200->80/tcp`
  - postgres `Up healthy` sin puerto publico
  - storefront `Up` en `127.0.0.1:3000->3000/tcp`
- Evidencia HTTP en Lightsail:
  - `/` HTTP 200
  - `/productos` HTTP 200
  - `/productos/cuaderno-a4` HTTP 200
- Evidencia visual manual via tunel SSH:
  - `http://localhost:3001/` OK
  - `http://localhost:3001/productos` OK
  - `http://localhost:3001/productos/cuaderno-a4` OK
  - producto `Cuaderno A4` visible
  - imagen principal importada visible
  - sin fallback de imagen
  - sin error de API
  - sin error de Next/Image por dominio no permitido
- Limitacion explicita: no se configuro host publico/Caddy para Storefront en esta fase.
- Recomendacion: tratar Caddy/host publico como fase separada si se decide exponer Storefront staging publicamente.
- Siguiente paso sugerido: mantener 2S.9 bloqueado hasta definir si se requiere exposicion publica adicional para Storefront staging.

## Fase 2S.8L Storefront public Caddy staging

- Fase 2S.8L cerrada documentalmente con smoke visual PASS en HTTPS publico.
- Storefront expuesto en `https://storefront-staging.inktoy.pe` sin afectar el Admin Angular existente.
- Evidencia funcional reportada por el operador:
  - DNS resuelve a `52.205.169.234`.
  - Caddy backup creado.
  - `caddy validate` OK.
  - `systemctl reload caddy` OK.
  - Caddy activo.
  - `https://storefront-staging.inktoy.pe/` HTTP 200.
  - `https://storefront-staging.inktoy.pe/productos` HTTP 200.
  - `https://storefront-staging.inktoy.pe/productos/cuaderno-a4` HTTP 200.
  - `https://staging.inktoy.pe/` HTTP 200.
  - `robots.txt` con `User-Agent: *` y `Disallow: /`.
  - Home, catalogo y producto visibles.
  - Imagen principal importada visible.
  - Sin fallback de imagen.
  - Sin error de API.
  - Sin error de Next/Image.
  - Admin Angular no afectado.
- Evidencia de logs:
  - `docker compose logs storefront --since=5m` sin errores.
  - `journalctl` de Caddy sin entradas recientes.
- Limitaciones confirmadas:
  - No es produccion.
  - No hay indexacion activa.
  - No se implemento checkout ni pagos.
- Siguiente paso sugerido: mantener 2S.9 bloqueado hasta que exista una decision explicita sobre la siguiente fase de ecommerce.

## Fase 2S.9C Binary Image Import Local QA

- Fase 2S.9C cerrada documentalmente con PASS local con limitacion.
- Backend compile: OK.
- Backend tests focalizados: 43/43 OK.
- Frontend build: OK.
- Navegacion y rutas: OK.
- Preview local: OK.
- Confirmacion local: bloqueada de forma segura por storage no configurado.
- Evidencia reportada por operador:
  - La pantalla Importar Excel + ZIP carga correctamente.
  - El Excel y el ZIP fueron leidos correctamente.
  - El preview mostro 3 filas validas con advertencias y 0 rechazadas.
  - Los filtros, detalle de fila, advertencias y resumen funcionan.
  - Al confirmar en local, las filas no se aplicaron porque el storage ecommerce no esta configurado.
  - Mensaje observado: `Ecommerce image storage is not configured.`
  - Resultado seguro: no se subieron imagenes ni se modificaron datos.
  - La pantalla Importar imagenes por URL sigue disponible.
  - La pantalla Importar perfiles sigue disponible.
- Limitacion aceptada: la confirmacion real con subida a storage queda pendiente para 2S.9D staging smoke.
- Documento QA creado: `docs/qa/PHASE2S9C_BINARY_IMAGE_IMPORT_LOCAL_QA.md`.

## Fase 2S.9D Binary Image Import Staging Smoke

- Fase 2S.9D cerrada documentalmente con PASS en staging.
- HEAD staging: `8ebaa9f docs(ecommerce): close binary image import local QA`.
- Admin staging responde 200.
- Storefront staging responde 200.
- `robots.txt` mantiene `Disallow: /`.
- docker compose ps muestra backend, frontend, postgres y storefront arriba.
- git status final limpio: `## master...origin/master`.
- SKU controlado usado: `CUAD`.
- Slug validado: `cuaderno-a4`.
- URL validada: `https://storefront-staging.inktoy.pe/productos/cuaderno-a4`.
- Excel + ZIP con una sola fila y una imagen PNG valida.
- Preview valido 1 fila aplicable y 0 rechazadas.
- Confirmacion real funciono en staging.
- Se genero `assetUrl`/`storageKey`.
- La imagen se actualizo correctamente.
- La nueva imagen ya se visualiza en Storefront staging publico.
- Logs recientes sin errores criticos.
- Observacion: se valido previamente que un archivo con formato real incorrecto fue rechazado con el mensaje "Solo se aceptan imagenes JPEG o PNG", validando control por formato real.
- Riesgos pendientes: objeto S3 anterior puede quedar como orphan, cache CDN/Next/Image puede retrasar visibilidad, no se probo con multiples filas, no se valido WebP.
- Recomendacion: considerar fase futura para politica unificada de formatos de imagen y limpieza automatica de objetos orphan.
- Documento QA creado: `docs/qa/PHASE2S9D_BINARY_IMAGE_IMPORT_STAGING_SMOKE_QA.md`.

## Fase 2S.10A Image Policy Plan

- Fase 2S.10A cerrada documentalmente en Plan Mode.
- No se implemento codigo ni cambios de infraestructura.
- Se definio politica unificada de imagenes ecommerce para fases futuras.
- Formatos actuales: JPEG/PNG.
- Formatos recomendados para 2S.10B: JPEG/PNG/WebP con validacion real, sin conversion.
- Riesgo tecnico principal: WebP requiere validacion real de dimensiones; ImageIO estandar no lo soporta de forma confiable.
- Orden de ejecucion recomendado:
  1. 2S.10B: aceptar WebP con validacion real, sin conversion.
  2. 2S.10C: conservar original y generar derivados WebP.
  3. 2S.10D: responsive images, AVIF y estrategia avanzada de cache.
  4. Fase posterior: limpieza segura de objetos orphan S3.
- Decisiones clave:
  - No descargar imagenes remotas en URL import.
  - No convertir imagenes en 2S.10B.
  - Dejar derivados WebP para 2S.10C.
  - Dejar AVIF/responsive/cache avanzada para 2S.10D.
- Documentos creados:
  - `docs/ecommerce/ECOMMERCE_IMAGE_POLICY.md`
  - `docs/qa/PHASE2S10A_IMAGE_POLICY_PLAN_QA.md`
- Siguiente fase recomendada: 2S.10B Plan Mode antes de Build.

## Fase 2S.10B WebP Support Build

- Fase 2S.10B cerrada localmente con PASS.
- Backend acepta WebP junto con JPEG/PNG.
- Parser WebP propio para VP8, VP8L y VP8X.
- ImageIO se mantiene solo para JPEG/PNG.
- WebP genera storageKey .webp y Content-Type image/webp.
- Admin Angular acepta image/webp y actualiza textos.
- No se tocó Storefront, Docker, .env, migraciones ni infraestructura.
- Auditoría final: APTO PARA COMMIT/PUSH.
- Correcciones durante auditoría:
  - Rechazo de cola RIFF truncada.
  - Rechazo de VP8X mal ubicado.
- Pruebas ejecutadas:
  - Backend focalizado: 40 tests PASS.
  - Backend completo: 407 tests PASS.
  - Frontend build: PASS.
- Documentos creados:
  - `docs/qa/PHASE2S10B_WEBP_LOCAL_QA.md`
- Pendiente: staging smoke con WebP real servido por CDN/Storefront.

## Fase 2S.10B-S WebP Staging Smoke

- Fase 2S.10B-S cerrada con PASS en staging.
- Commit desplegado: `ef81154 feat(ecommerce): support WebP primary image uploads`.
- Deploy mínimo ejecutado: backend + frontend reconstruidos, Storefront no tocado.
- SKU controlado usado: `CUAD` (Cuaderno A4).
- Slug validado: `cuaderno-a4`.
- URL validada: `https://storefront-staging.inktoy.pe/productos/cuaderno-a4`.
- Importación Excel + ZIP con WebP real ejecutada correctamente.
- Total filas: 1, Actualizadas: 1, Rechazadas: 0.
- mimeType detectado: `image/webp`.
- Dimensiones: 1200 x 1200 px.
- Peso: 48.1 KB (49,212 bytes).
- checksumSha256: presente.
- assetUrl generado con dominio CDN esperado.
- storageKey termina en `.webp`.
- Validación CDN con curl -I:
  - HTTP/2 200
  - Content-Type: image/webp
  - Content-Length: 49212
  - Cache-Control: public, max-age=31536000, immutable
  - x-amz-meta-checksum-sha256 presente
  - x-cache: Miss from cloudfront
- Imagen WebP se visualiza correctamente en Storefront staging.
- Sin fallback de imagen.
- Sin error Next/Image.
- Sin error API.
- robots.txt mantiene Disallow: /.
- docker compose ps muestra postgres healthy, backend up, frontend up, storefront up.
- Backend health HTTP 200.
- Admin staging HTTP 200.
- Storefront home HTTP 200.
- Logs recientes sin errores críticos asociados al smoke.
- Warnings no bloqueantes observados:
  - Warning PageImpl serialization (deuda técnica preexistente).
  - Nginx multipart body buffered to temporary file (warning operativo esperado).
- git status final limpio: `## master...origin/master`.
- Documento QA creado: `docs/qa/PHASE2S10B_WEBP_STAGING_SMOKE_QA.md`.
- Riesgos residuales:
  - Cache CDN/Next puede retrasar visibilidad en algunos casos.
  - Objetos S3 anteriores pueden quedar orphan al reemplazar imagen.
  - Parser WebP valida contenedor/chunks/dimensiones, pero no decodifica pixeles completos.
- Siguiente fase sugerida: 2S.10C Derivados WebP conservando original (fase posterior).

## Fase 2S.10C-B/B2 WebP Conversion Spike

- Fase 2S.10C-B/B2 cerrada localmente con PASS.
- Objetivo: validar viabilidad técnica de conversión WebP antes de implementar derivados.
- Dependencia evaluada: `org.sejda.imageio:webp-imageio:0.1.6` (scope test).
- Validación local (Windows): PASS.
- Validación Docker/Linux Java 17 (eclipse-temurin:17-jdk-jammy): PASS.
- Archivos creados:
  - `backend/src/test/java/com/erppos/backend/erp/ecommerce/WebpConversionSpikeService.java`
  - `backend/src/test/java/com/erppos/backend/erp/ecommerce/WebpConversionSpikeServiceTest.java`
- Resultados JPEG → WebP:
  - Conversión exitosa.
  - Reducción de tamaño: 49.2% (1501 → 762 bytes).
  - Dimensiones preservadas: 96x72.
  - Tiempo ejecución: 8-10ms.
- Resultados PNG transparente → WebP:
  - Conversión exitosa.
  - Alpha preservado correctamente.
  - Aumento de tamaño: 13.9% (402 → 458 bytes) para PNG pequeño.
  - Tiempo ejecución: 18-27ms.
- Parser WebP existente (2S.10B) lee WebP generado correctamente.
- Tests ejecutados:
  - WebpConversionSpikeServiceTest: 3 tests PASS.
  - EcommercePrimaryImageBinaryImportIntegrationTest: 9 tests PASS.
  - EcommerceCatalogApplicationServiceTest: 31 tests PASS.
  - Total: 43 tests PASS, 0 failures.
- Restricciones cumplidas:
  - No se tocó DB, migraciones, ProductAsset, ProductAssetEntity.
  - No se tocó Storefront, Dockerfile, docker-compose.yml, .env.
  - No se tocó S3, staging, infraestructura.
  - Dependencia webp-imageio en scope test (NO runtime).
  - No se implementó AVIF, responsive images, srcset.
  - No se integró al flujo ecommerce real.
- Riesgos residuales:
  - webp-imageio 0.1.6 no mantenida activamente (última versión 2020).
  - Binarios nativos embebidos requieren validación adicional.
  - PNG pequeño puede crecer en WebP.
  - No se evaluó calidad visual (PSNR/SSIM).
  - No se probó con imágenes grandes reales.
- Conclusión: APTO para pasar a 2S.10C-C.
- Advertencia: Dependencia webp-imageio NO aprobada todavía como dependencia runtime/productiva.
- Documento QA creado: `docs/qa/PHASE2S10C_WEBP_CONVERSION_SPIKE_QA.md`.
- Siguiente fase: 2S.10C-C (migración + modelo variants + repositorio + tests).

## Fase 2S.10C-C Asset Variants Model

- Fase 2S.10C-C implementada con PASS.
- Objetivo: crear modelo persistente para variantes/derivados ecommerce, preservando `ProductAsset` como original.
- Migracion creada: `V19__ecommerce_product_asset_variants.sql`.
- Tabla nueva: `ecommerce_product_asset_variants`.
- Variante inicial modelada: `PRIMARY_OPTIMIZED_WEBP`.
- Archivos creados:
  - `backend/src/main/resources/db/migration/V19__ecommerce_product_asset_variants.sql`
  - `backend/src/main/java/com/erppos/backend/erp/ecommerce/domain/model/ProductAssetVariantKind.java`
  - `backend/src/main/java/com/erppos/backend/erp/ecommerce/infrastructure/persistence/ProductAssetVariantEntity.java`
  - `backend/src/main/java/com/erppos/backend/erp/ecommerce/infrastructure/persistence/ProductAssetVariantJpaRepository.java`
  - `backend/src/test/java/com/erppos/backend/integration/ProductAssetVariantPersistenceIntegrationTest.java`
- Constraints principales:
  - FK a `ecommerce_product_assets(id)` con `ON DELETE CASCADE`.
  - `variant_kind IN ('PRIMARY_OPTIMIZED_WEBP')`.
  - `mime_type = 'image/webp'`.
  - `width > 0`, `height > 0`, `size_bytes > 0`.
  - checks de checksum SHA-256 de 64 caracteres.
  - `preferred=true` solo si `active=true`.
- Indices creados:
  - `idx_ecommerce_asset_variants_asset`.
  - `idx_ecommerce_asset_variants_storage_key`.
  - `uq_ecommerce_asset_variants_active_kind`.
  - `uq_ecommerce_asset_variants_preferred_active`.
- Tests ejecutados:
  - `ProductAssetVariantPersistenceIntegrationTest`: 10 tests PASS.
  - Regresion ecommerce requerida: 53 tests PASS.
  - Backend completo: 420 tests PASS.
- Restricciones cumplidas:
  - No se integro conversion WebP real.
  - No se generaron derivados.
  - No se modificaron upload manual ni Excel + ZIP.
  - No se modifico Storefront ni contrato publico.
  - No se cambio `primaryImage.url`.
  - No se toco S3, staging, infraestructura, Dockerfile, docker-compose.yml ni `.env`.
  - `webp-imageio` sigue en `scope test`.
- Documento QA creado: `docs/qa/PHASE2S10C_ASSET_VARIANTS_MODEL_QA.md`.
- Siguiente fase sugerida: integrar seleccion/registro de variantes en servicios reales solo cuando se apruebe explicitamente pipeline de conversion runtime.

## Fase 2S.10C-D1 Manual Upload WebP Derivative

- Fase 2S.10C-D1 implementada con PASS.
- Objetivo: generar derivado WebP real solo para upload manual ecommerce, preservando `ProductAsset` como original.
- `webp-imageio` pasa de `scope test` a `scope runtime` para habilitar generacion runtime mediante `ImageIO` estandar.
- Servicio nuevo: `EcommerceWebpDerivativeGenerationService`.
- Modelo hexagonal agregado para variantes:
  - `ProductAssetVariant` dominio.
  - `ProductAssetVariantRepositoryPort`.
  - `ProductAssetVariantMapper`.
  - `ProductAssetVariantPersistenceAdapter`.
- Integracion limitada a `EcommerceCatalogApplicationService.uploadPrimaryProductAsset(...)`.
- Regla productiva D1: persistir `ProductAssetVariant.PRIMARY_OPTIMIZED_WEBP` active/preferred solo si el WebP generado es valido y pesa menos que el original.
- Reemplazo de imagen manual desactiva variante WebP active previa antes de guardar la nueva preferred.
- Cleanup best-effort cubre fallas al subir derivado o persistir DB sin ocultar el error principal.
- Tests ejecutados:
  - Unitarios focalizados WebP/upload manual: PASS.
  - Integracion HTTP/PostgreSQL upload manual: PASS.
  - Regresion ecommerce requerida: 65 tests PASS.
  - Backend completo: 432 tests PASS.
- Restricciones cumplidas:
  - No se modifico Storefront ni contrato publico.
  - No se cambio `primaryImage.url`.
  - No se modifico Excel + ZIP ni `confirm-file`.
  - No se integro generacion de derivados en importacion masiva.
  - No se toco Admin UI.
  - No se toco staging, produccion, Caddy, DNS, AWS, S3 real, CloudFront, IAM ni secretos.
  - No se modificaron `.env` reales, Dockerfile ni `docker-compose.yml`.
  - No se implemento AVIF, responsive images, `srcset` ni cleanup masivo de objetos orphan.
- Documento QA creado: `docs/qa/PHASE2S10C_D1_MANUAL_UPLOAD_WEBP_DERIVATIVE_QA.md`.
- Riesgos residuales: dependencia `webp-imageio` 0.1.6 no mantenida activamente, falta medicion con imagenes grandes reales, Storefront aun no consume variantes.

## Fase 2S.10C-D2 Binary Import WebP Derivative

- Fase 2S.10C-D2 implementada con PASS.
- Objetivo: extender generacion real de derivado WebP al flujo Excel + ZIP `confirm-file`, preservando `ProductAsset` como original.
- Integracion limitada a `EcommercePrimaryImageBinaryImportApplicationService.confirmFile(...)`.
- Preview se mantiene sin efectos secundarios: no sube storage, no genera derivados, no persiste `ProductAsset` ni `ProductAssetVariant`.
- Regla productiva D2: persistir variante `PRIMARY_OPTIMIZED_WEBP` active/preferred solo si el WebP generado es valido y pesa menos que el original.
- WebP original se conserva como original y no genera derivado adicional.
- Reemplazo de imagen desactiva variante WebP activa previa incluso cuando la nueva imagen no genera variante, evitando WebP stale.
- Escritura DB por fila usa `TransactionTemplate` para rollback de la fila si falla persistencia, manteniendo partial success del lote.
- Cleanup best-effort por fila limpia solo objetos nuevos de la operacion cuando falla storage de derivado o DB.
- Tests ejecutados:
  - D2 focalizado: 7 tests PASS.
  - Regresion requerida D2: 67 tests PASS.
  - Backend completo: 439 tests PASS.
- Restricciones cumplidas:
  - No se modifico Storefront, contrato publico ni `primaryImage.url`.
  - No se modifico Admin UI.
  - No se toco URL import.
  - No se toco staging, deploy, Caddy, DNS, AWS, S3 real, CloudFront, IAM ni secretos.
  - No se modificaron `.env` reales, Dockerfile ni `docker-compose.yml`.
  - No se implemento AVIF, responsive images, `srcset` ni cleanup masivo de objetos orphan.
- Documento QA creado: `docs/qa/PHASE2S10C_D2_BINARY_IMPORT_WEBP_DERIVATIVE_QA.md`.
- Riesgos residuales: dependencia `webp-imageio` 0.1.6 no mantenida activamente, falta medicion con imagenes grandes reales, Storefront aun no consume variantes.

## Fase 2S.10C-D3 Local QA: WebP Derivatives

- Fase 2S.10C-D3 implementada con PASS.
- Objetivo: validar localmente que D1 (upload manual) y D2 (Excel + ZIP) conviven correctamente antes de 2S.10C-E.
- No se implementó nueva funcionalidad.
- Solo se ejecutaron pruebas y se documentó evidencia.
- Tests ejecutados:
  - Focalizados D1+D2: 72 tests PASS.
  - Backend completo: 439 tests PASS.
- Validaciones:
  - Upload manual: JPEG/WebP/PNG con reglas de preferred y descarte.
  - Excel + ZIP preview: sin efectos secundarios.
  - Excel + ZIP confirm-file: JPEG/WebP/PNG con partial success y cleanup.
  - Consistencia: `ProductAsset` original, `ProductAssetVariant` WebP, `preferred=true` solo si activo y menor.
  - Desactivación de variantes previas en reemplazos.
- Riesgos residuales documentados:
  - URL import fuera de alcance (puede requerir desactivación de variantes antes de 2S.10C-E).
  - Storefront no consume variantes todavía.
  - `webp-imageio` 0.1.6 no mantenida activamente.
  - Objetos orphan de reemplazos anteriores.
  - Cleanup best-effort puede fallar.
- Documento QA creado: `docs/qa/PHASE2S10C_D3_LOCAL_DERIVATIVES_QA.md`.
- Restricciones cumplidas:
  - No se modificó Storefront, contrato público, `primaryImage.url`, Admin UI, staging, deploy, Dockerfile, `docker-compose.yml`, `.env`, Caddy, DNS, AWS/S3/CloudFront/IAM, infraestructura.
  - No se implementó AVIF, responsive images, `srcset`, limpieza masiva de objetos orphan.
  - No se inició 2S.10C-E todavía.
  - Solo cambios documentales en D3.
- Conclusión: D1 y D2 conviven correctamente. Listo para 2S.10C-E.

## Fase 2S.10C-E1 URL Stale Variants

- Fase 2S.10C-E1 implementada con PASS.
- Objetivo: evitar variantes WebP stale cuando la imagen original se reemplaza mediante flujos URL-only antes de 2S.10C-E2.
- Flujos corregidos:
  - URL import `confirm-file` desactiva variantes activas `PRIMARY_OPTIMIZED_WEBP` del `ProductAsset` guardado en CREATE/UPDATE.
  - Admin URL upsert desactiva variantes activas `PRIMARY_OPTIMIZED_WEBP` del `ProductAsset` guardado.
- Reglas preservadas:
  - URL import `NO_CHANGE` no toca variantes.
  - Preview URL import sigue sin efectos secundarios.
  - No se generan derivados WebP nuevos en URL import.
  - No se borran objetos storage.
  - `ProductAsset` sigue representando la imagen original.
  - Storefront, contrato publico y `primaryImage.url` no cambian.
- Tests ejecutados:
  - Focalizados E1 + regresion D1/D2/Storefront: 87 tests PASS.
  - Backend completo: 442 tests PASS.
- Documento QA creado: `docs/qa/PHASE2S10C_E1_URL_STALE_VARIANTS_QA.md`.
- Riesgos residuales:
  - Storefront todavia no consume variantes.
  - `primaryImage.url` todavia devuelve el original hasta E2.
  - E2 debe preferir variantes solo si pertenecen al `ProductAsset` primario activo vigente.
  - Objetos storage anteriores pueden quedar orphan hasta una fase futura de limpieza segura.
- Conclusión: riesgo anti-stale URL-only corregido. Listo para plan/build 2S.10C-E2 cuando se autorice.

## Fase 2S.10C-E2 Public Image Variant Preference

- Fase 2S.10C-E2 implementada con PASS.
- Objetivo: API publica ecommerce prefiere `ProductAssetVariant.PRIMARY_OPTIMIZED_WEBP` active/preferred como `primaryImage.url` cuando existe variante valida, con fallback al `ProductAsset.assetUrl` original.
- Flujos publicos cubiertos:
  - `GET /api/v1/storefront/catalog/products`.
  - `GET /api/v1/storefront/catalog/products/{slug}`.
- Regla implementada:
  - Primero se selecciona el `ProductAsset` primario activo vigente.
  - Si hay variante del mismo `ProductAsset`, kind `PRIMARY_OPTIMIZED_WEBP`, `active=true`, `preferred=true` y `asset_url` no blank, se devuelve esa URL.
  - Si no hay variante valida, se devuelve la URL original del `ProductAsset`.
  - `altText`, `type` y `displayOrder` siguen saliendo del `ProductAsset` original.
- Contrato publico sin cambios:
  - `PublicImageResponse(url, altText, type, displayOrder)`.
  - No se exponen variantes, `mimeType`, `width`, `height`, `srcset` ni metadata.
- Tests ejecutados:
  - Focalizados E2 + regresion E1/D1/D2: 94 tests PASS.
  - Backend completo: 449 tests PASS.
- Documento QA creado: `docs/qa/PHASE2S10C_E2_PUBLIC_IMAGE_VARIANT_PREFERENCE_QA.md`.
- Restricciones cumplidas:
  - No se modifico `storefront/`, Admin UI, contrato publico, staging, deploy, Dockerfile, `docker-compose.yml`, `.env`, Caddy, DNS, AWS/S3/CloudFront/IAM ni infraestructura.
  - No se modifico generacion de derivados, upload manual, Excel + ZIP ni URL import.
  - No se implemento AVIF, responsive images ni `srcset`.
- Riesgos residuales:
  - Objetos storage anteriores pueden quedar orphan hasta una fase futura de limpieza segura.
  - Cache CDN/Next/Image puede retrasar visibilidad de cambios en ambientes reales.
  - `webp-imageio` 0.1.6 sigue siendo dependencia runtime no mantenida activamente.
- Conclusión: API publica lista para servir WebP optimizado con fallback seguro sin cambiar contrato.

## Fase 2S.10C-E3 Local Public API QA

- Fase 2S.10C-E3 cerrada documentalmente con PASS.
- Objetivo: validar localmente que la API publica ecommerce devuelve correctamente la URL WebP preferida cuando existe variante valida y mantiene fallback seguro al original.
- No se implemento nueva funcionalidad.
- Solo se ejecutaron pruebas y se documento evidencia.
- Endpoints validados:
  - `GET /api/v1/storefront/catalog/products`
  - `GET /api/v1/storefront/catalog/products/{slug}`
- Regla validada:
  - Si existe variante `PRIMARY_OPTIMIZED_WEBP` active/preferred valida del mismo `ProductAsset`, se devuelve esa URL.
  - Si no existe variante valida, se devuelve URL original del `ProductAsset`.
  - `altText`, `type` y `displayOrder` siguen saliendo del `ProductAsset` original.
- Casos validados:
  - Producto con variante active/preferred valida: devuelve URL WebP en listado y detalle.
  - Producto sin variante: devuelve URL original en listado y detalle.
  - Variante inactive: se ignora y devuelve original.
  - Variante preferred=false: se ignora y devuelve original.
  - Variante asociada a otro ProductAsset: se ignora y devuelve original.
  - Variante stale despues de reemplazo URL-only: no se devuelve.
  - Contrato publico: mantiene solo 4 campos sin metadata adicional.
- Tests ejecutados:
  - Focalizados E2 + regresion E1/D1/D2: 103 tests PASS.
  - Backend completo: 449 tests PASS.
- Documento QA creado: `docs/qa/PHASE2S10C_E3_LOCAL_PUBLIC_API_QA.md`.
- Restricciones cumplidas:
  - No se modifico `storefront/`, Admin UI, contrato publico, staging, deploy, Dockerfile, `docker-compose.yml`, `.env`, Caddy, DNS, AWS/S3/CloudFront/IAM ni infraestructura.
  - No se modifico generacion de derivados, upload manual, Excel + ZIP ni URL import.
  - No se implemento AVIF, responsive images ni `srcset`.
  - Solo cambios documentales en E3.
- Riesgos residuales:
  - Objetos storage anteriores pueden quedar orphan hasta una fase futura de limpieza segura.
  - Cache CDN/Next/Image puede retrasar visibilidad de cambios en ambientes reales.
  - `webp-imageio` 0.1.6 sigue siendo dependencia runtime no mantenida activamente.
  - No se ha validado con data real de productos en staging.
- Conclusión: API publica lista para staging smoke. Todos los casos criticos cubiertos por tests de integracion.

## Fase 2S.10C-S Staging WebP Variant Public API QA

- Fase 2S.10C-S cerrada documentalmente con PASS.
- Objetivo: validar en staging el flujo completo de derivados WebP ecommerce.
- No se implemento nueva funcionalidad.
- Solo se ejecuto deploy minimo y se documento evidencia.
- Commit desplegado: `fb0445f docs(ecommerce): close local public WebP API QA`.
- Backup DB staging creado: `/home/ubuntu/inktoy-backups/2s10c-staging-smoke/20260621T160535Z/staging-db-before-2s10c-s.sql`.
- Flyway V19 aplicado correctamente: `success = t`.
- Tabla `ecommerce_product_asset_variants` existe.
- SKU usado: `CUAD`, slug `cuaderno-a4`.
- Upload manual desde Admin staging genero `ProductAssetVariant` WebP.
- ProductAsset original JPG preservado: 13890 bytes.
- ProductAssetVariant WebP creado: 4130 bytes (70.3% reduccion).
- CDN del derivado: HTTP 200, `Content-Type: image/webp`.
- API publica detalle: `primaryImage.url` apunta al derivado WebP.
- API publica listado: `primaryImage.url` apunta al derivado WebP.
- Storefront staging: HTTP 200, imagen visible en incognito.
- Robots.txt mantiene `Disallow: /`.
- Backend/Admin/Storefront responden 200.
- Sin errores criticos en logs.
- Contrato publico sin cambios: solo `url`, `altText`, `type`, `displayOrder`.
- Documento QA creado: `docs/qa/PHASE2S10C_STAGING_WEBP_VARIANT_PUBLIC_API_QA.md`.
- Restricciones cumplidas:
  - No se reconstruyo frontend/Admin ni Storefront.
  - No se toco Caddy, DNS, AWS/S3/CloudFront/IAM, `.env`, Dockerfile, `docker-compose.yml` ni infraestructura.
  - Solo deploy minimo backend.
- Riesgos residuales:
  - Objetos storage anteriores pueden quedar orphan hasta una fase futura de limpieza segura.
  - Cache CDN/Next/Image puede retrasar visibilidad de cambios en ambientes reales.
  - `webp-imageio` 0.1.6 sigue siendo dependencia runtime no mantenida activamente.
  - Calidad de conversion WebP depende de `webp-imageio`.
- Recomendacion siguiente: iniciar 2S.10D en Plan Mode, no Build directo.
- Conclusion: Staging smoke PASS. Flujo completo de derivados WebP validado en staging.

## Fase 2S.10D-B Responsive WebP and AVIF Spike

- Fase 2S.10D-B implementada como spike test-only con PASS y AVIF BLOQUEADO.
- Objetivo: validar resize responsive WebP y evaluar viabilidad AVIF sin tocar infraestructura, Dockerfile, docker-compose, staging ni contrato publico.
- Cambios realizados solo en `backend/src/test/java` y documentacion.
- No se modifico codigo productivo backend, Storefront, Admin UI, migraciones, `PublicImageResponse`, upload manual, Excel + ZIP, URL import, `.env`, Dockerfile, `docker-compose.yml`, Caddy, DNS, AWS/S3/CloudFront/IAM ni infraestructura.
- Tests agregados:
  - `ResponsiveImageResizeSpikeServiceTest`.
  - `AvifResponsiveSpikeTest`.
- Servicio experimental test-only agregado:
  - `ResponsiveImageResizeSpikeService`.
- WebP responsive validado:
  - JPEG 1600x1200 genera `320w`, `640w`, `960w`, `1280w`.
  - PNG transparente 800x800 genera `320w`, `640w` preservando alpha.
  - No-upscaling: JPEG 240x180 no genera `320w` ni `640w`.
  - Variantes validadas con `EcommerceProductImageBinaryService.validate(...)`.
  - Checksums SHA-256 y `sizeBytes` consistentes.
- Resultado local:
  - `./mvnw.cmd "-Dtest=ResponsiveImageResizeSpikeServiceTest,AvifResponsiveSpikeTest" test`: 5 tests PASS.
- Resultado Docker/Linux:
  - `docker run --rm -v "${PWD}:/workspace" -w /workspace/backend eclipse-temurin:17-jdk-jammy sh ./mvnw "-Dtest=ResponsiveImageResizeSpikeServiceTest,AvifResponsiveSpikeTest" test`: 5 tests PASS.
- AVIF:
  - Estado: BLOQUEADO/NO APTO por ahora.
  - No hay writer/reader ImageIO AVIF en classpath actual.
  - No se agrego dependencia AVIF runtime ni test-scope.
  - No se debe tocar Dockerfile ni instalar paquetes del sistema para habilitar AVIF en 2S.10D-B.
- Documento QA creado: `docs/qa/PHASE2S10D_RESPONSIVE_AVIF_SPIKE_QA.md`.
- Riesgos residuales:
  - `webp-imageio` 0.1.6 sigue siendo dependencia no mantenida activamente.
  - Uso de memoria/CPU debe controlarse en implementacion productiva.
  - Calidad visual requiere validacion con imagenes reales.
  - AVIF requiere decision tecnica posterior o queda fuera de 2S.10D.
- Recomendacion siguiente: avanzar a 2S.10D-C Modelo para soportar multiples tamanos WebP activos. Continuar 2S.10D con WebP responsive primero y dejar AVIF para fase posterior.

## Fase 2S.10D-C Responsive WebP Variants Model

- Fase 2S.10D-C implementada con PASS.
- Objetivo: extender el modelo `ProductAssetVariant` para permitir multiples variantes WebP responsive activas por `ProductAsset`, sin generar variantes responsive todavia.
- Migracion creada: `backend/src/main/resources/db/migration/V20__ecommerce_responsive_webp_asset_variants.sql`.
- V20 agrega columnas:
  - `format`.
  - `purpose`.
  - `target_width`.
  - `sort_order`.
- Backfill V20 para filas existentes 2S.10C:
  - `format = WEBP`.
  - `purpose = PRIMARY`.
  - `target_width = width`.
  - `sort_order = 0`.
- Constraints V20:
  - `variant_kind IN ('PRIMARY_OPTIMIZED_WEBP', 'PRIMARY_RESPONSIVE_WEBP')`.
  - `mime_type = 'image/webp'`.
  - `format IN ('WEBP')`.
  - `purpose IN ('PRIMARY', 'RESPONSIVE')`.
  - `target_width > 0`.
  - `sort_order >= 0`.
- Unique activo reemplazado por identidad responsive:
  - `(product_asset_id, variant_kind, format, purpose, target_width) WHERE active = TRUE`.
- Unique `preferred=true` activo por `ProductAsset` preservado.
- Modelo dominio actualizado:
  - `ProductAssetVariantKind.PRIMARY_RESPONSIVE_WEBP` agregado.
  - `ProductAssetVariantFormat.WEBP` agregado.
  - `ProductAssetVariantPurpose.PRIMARY/RESPONSIVE` agregado.
  - `ProductAssetVariant` ahora incluye `format`, `purpose`, `targetWidth`, `sortOrder`.
- Compatibilidad preservada:
  - Constructor compatible mantiene `WEBP/PRIMARY/targetWidth=width/sortOrder=0` para D1/D2.
  - D1 upload manual sigue insertando `PRIMARY_OPTIMIZED_WEBP` como antes.
  - D2 Excel + ZIP sigue insertando `PRIMARY_OPTIMIZED_WEBP` como antes.
  - E2 API publica sigue usando solo `PRIMARY_OPTIMIZED_WEBP active/preferred` para `primaryImage.url`.
  - `PublicImageResponse(url, altText, type, displayOrder)` no cambio.
- Tests ejecutados:
  - `ProductAssetVariantPersistenceIntegrationTest`: 13 tests PASS.
  - Regresion focalizada ecommerce: 96 tests PASS.
  - Backend completo: 457 tests PASS.
- Documento QA creado: `docs/qa/PHASE2S10D_RESPONSIVE_VARIANTS_MODEL_QA.md`.
- Restricciones cumplidas:
  - No se toco Storefront, Admin UI, contrato publico, `PublicImageResponse`, API responsive, generacion WebP responsive productiva, staging/deploy, Dockerfile, `docker-compose.yml`, `.env`, Caddy, DNS, AWS/S3/CloudFront/IAM ni infraestructura.
  - No se implemento AVIF ni se permitio `image/avif`.
- Riesgos residuales antes de 2S.10D-D:
  - D debe implementar generacion real de `PRIMARY_RESPONSIVE_WEBP` sin upscaling.
  - Al generar responsive, URL import/Admin URL upsert deberan desactivar tambien variantes responsive activas para evitar stale variants.
  - Cleanup best-effort debe cubrir multiples objetos nuevos por fila.
- Recomendacion siguiente: avanzar a 2S.10D-D WebP Responsive Generation en Build separado, sin API publica responsive, Storefront ni AVIF.

## Fase 2S.10D-D1 Manual Upload Responsive WebP

- Fase 2S.10D-D1 implementada localmente con PASS.
- Objetivo: generar variantes `PRIMARY_RESPONSIVE_WEBP` solo para upload manual ecommerce, sin cambiar API publica ni Storefront.
- Servicio productivo agregado: `EcommerceResponsiveWebpVariantGenerationService`.
- Targets configurados: `320w`, `640w`, `960w`, `1280w`.
- Reglas implementadas:
  - JPEG/PNG generan responsive WebP.
  - WebP original no genera responsive.
  - No-upscaling: si el original es menor que el target, ese target se omite.
  - Cada variante se valida con `EcommerceProductImageBinaryService.validate(...)`.
  - `PRIMARY_RESPONSIVE_WEBP` se persiste con `format=WEBP`, `purpose=RESPONSIVE`, `targetWidth`, `sortOrder`, `active=true`, `preferred=false`.
  - `PRIMARY_OPTIMIZED_WEBP` sigue siendo la unica variante `preferred=true` para `primaryImage.url`.
  - Reemplazo manual desactiva variantes responsive previas del mismo `ProductAsset`.
  - Cleanup best-effort cubre original, optimized y responsive nuevos ante fallos storage/DB.
- Storage key responsive agregado bajo `/variants/responsive/` con target width y checksums fuente/derivado.
- Tests ejecutados:
  - Focalizados iniciales: 47 tests PASS.
  - Regresion ecommerce focalizada: 104 tests PASS.
  - Backend completo: 465 tests PASS.
- Documento QA creado: `docs/qa/PHASE2S10D_D1_MANUAL_UPLOAD_RESPONSIVE_WEBP_QA.md`.
- Restricciones cumplidas:
  - No se toco Storefront, Admin UI, contrato publico, `PublicImageResponse`, API publica responsive, Excel + ZIP, URL import, staging/deploy, Dockerfile, `docker-compose.yml`, `.env`, Caddy, DNS, AWS/S3/CloudFront/IAM ni infraestructura.
  - No se implemento AVIF ni se permitio `image/avif`.
- Riesgos residuales:
  - Calidad visual responsive requiere validacion con imagenes reales.
  - `webp-imageio` 0.1.6 sigue siendo dependencia runtime no mantenida activamente.
  - Objetos storage anteriores pueden quedar orphan hasta fase futura de limpieza segura.
- Recomendacion siguiente: cerrar commit D1; no iniciar D2 hasta autorizacion explicita.

## Fase 2S.10D-D2 Binary Import Responsive WebP

- Fase 2S.10D-D2 implementada localmente con PASS.
- Objetivo: extender `PRIMARY_RESPONSIVE_WEBP` al flujo Excel + ZIP `confirm-file`, manteniendo preview sin efectos secundarios.
- Reutiliza `EcommerceResponsiveWebpVariantGenerationService` creado en D1.
- Flujo productivo modificado: `EcommercePrimaryImageBinaryImportApplicationService.applyRow(...)`.
- Reglas implementadas:
  - JPEG/PNG del ZIP generan responsive WebP.
  - WebP original no genera responsive.
  - No-upscaling por target `320w`, `640w`, `960w`, `1280w`.
  - Cada variante se valida con `EcommerceProductImageBinaryService.validate(...)`.
  - `PRIMARY_RESPONSIVE_WEBP` se persiste con `format=WEBP`, `purpose=RESPONSIVE`, `targetWidth`, `sortOrder`, `active=true`, `preferred=false`.
  - `PRIMARY_OPTIMIZED_WEBP` sigue siendo la unica variante `preferred=true` para `primaryImage.url`.
  - Reemplazo por import desactiva `PRIMARY_OPTIMIZED_WEBP` y `PRIMARY_RESPONSIVE_WEBP` previas del mismo `ProductAsset`.
  - No se desactivan variantes de otro `ProductAsset`.
  - Partial success por fila se mantiene.
  - Cleanup best-effort por fila cubre original, optimized y responsive nuevos ante fallos storage/DB.
- Preview Excel + ZIP sigue sin subir objetos, sin persistir variantes y sin tocar DB.
- Tests ejecutados:
  - Focalizados D2: 12 tests PASS.
  - Regresion ecommerce solicitada: 115 tests PASS.
  - Backend completo: 470 tests PASS.
- Documento QA creado: `docs/qa/PHASE2S10D_D2_BINARY_IMPORT_RESPONSIVE_WEBP_QA.md`.
- Restricciones cumplidas:
  - No se toco Storefront, Admin UI, contrato publico, `PublicImageResponse`, API publica responsive, URL import, Admin URL upsert, staging/deploy, Dockerfile, `docker-compose.yml`, `.env`, Caddy, DNS, AWS/S3/CloudFront/IAM ni infraestructura.
  - No se implemento AVIF ni se permitio `image/avif`.
- Riesgos residuales:
  - Calidad visual responsive requiere validacion con imagenes reales.
  - `webp-imageio` 0.1.6 sigue siendo dependencia runtime no mantenida activamente.
  - URL import/Admin URL upsert no generan responsive por alcance; revisar stale responsive antes de exponer API publica responsive.
  - Objetos storage anteriores pueden quedar orphan hasta fase futura de limpieza segura.
- Recomendacion siguiente: cerrar commit D2; no iniciar API publica responsive ni Storefront responsive sin autorizacion explicita.

## Fase 2S.10D-F Public Responsive API Backend-Only

- Fase 2S.10D-F implementada localmente con PASS.
- Objetivo: exponer variantes `PRIMARY_RESPONSIVE_WEBP` en `primaryImage` de la API publica ecommerce mediante contrato opcional backward-compatible.
- Contrato publico preservado:
  - `PublicImageResponse.url`.
  - `PublicImageResponse.altText`.
  - `PublicImageResponse.type`.
  - `PublicImageResponse.displayOrder`.
- Campo publico agregado:
  - `PublicImageResponse.responsive.variants[]`.
- Campos por variante publica:
  - `url`.
  - `mimeType`.
  - `width`.
  - `height`.
- Reglas implementadas:
  - `primaryImage.url` mantiene preferencia por `PRIMARY_OPTIMIZED_WEBP active/preferred` con URL valida.
  - Fallback de `primaryImage.url` a `ProductAsset.assetUrl` se conserva.
  - `responsive.variants` se carga solo desde `PRIMARY_RESPONSIVE_WEBP` activas, `format=WEBP`, `purpose=RESPONSIVE`, `mimeType=image/webp`, URL no blank, `width/height/targetWidth` positivos.
  - Orden por `sortOrder asc`, `targetWidth asc`.
  - Si no hay responsive validas, `responsive` queda `null` y `primaryImage.url` se mantiene.
  - Variantes responsive invalidas/blank/inactivas se ignoran sin romper la respuesta.
  - Listado y detalle exponen el mismo contrato responsive para `primaryImage`.
- Alcance limitado a `primaryImage`; gallery no se modifico.
- Tests ejecutados:
  - Focalizados `StorefrontPublicProductsIntegrationTest`: 30 tests PASS.
  - Regresion ecommerce relacionada: 81 tests PASS.
  - Backend completo: 472 tests PASS.
- Documento QA creado: `docs/qa/PHASE2S10D_F_PUBLIC_RESPONSIVE_API_QA.md`.
- Restricciones cumplidas:
  - No se toco Storefront ni `storefront/`.
  - No se toco generacion de imagenes, upload manual, Excel + ZIP, URL import, AVIF, Flyway/migraciones, staging/deploy ni infraestructura.
  - No se agregaron `sizes`, `sources` ni `srcSet` como contrato unico.
  - No se expusieron campos internos como `productAssetId`, storage keys/providers/buckets, checksums, `active`, `preferred`, `variantKind`, `purpose`, `sortOrder`, auditoria ni metadata interna.
  - No se implemento AVIF; queda deferred/blocked.
- Riesgos residuales:
  - Storefront aun no consume `responsive.variants`; seguira usando `primaryImage.url` hasta una fase frontend explicita.
  - Payload de listado crece cuando hay variantes responsive.
  - URL import/Admin URL upsert no fueron modificados por alcance; si existen responsive variants historicas activas sobre el mismo `ProductAsset`, podrian requerir una subfase anti-stale especifica.
  - `webp-imageio` 0.1.6 sigue siendo dependencia runtime no mantenida activamente.
- Recomendacion siguiente: revision manual y commit; no iniciar consumo Storefront responsive sin autorizacion explicita.

## Fase 2S.10D-F2 URL Responsive Anti-Stale

- Fase 2S.10D-F2 implementada localmente con PASS.
- Objetivo: cerrar riesgo de `PRIMARY_RESPONSIVE_WEBP` stale en flujos URL-only antes de tocar Storefront.
- Flujos corregidos:
  - URL import `confirm-file`.
  - Admin URL upsert `PUT /api/v1/ecommerce-admin/products/{productId}/primary-asset`.
- Reglas implementadas:
  - Si URL import CREATE/UPDATE cambia el asset, desactiva `PRIMARY_OPTIMIZED_WEBP` y `PRIMARY_RESPONSIVE_WEBP` activas del `ProductAsset` guardado.
  - Si Admin URL upsert cambia/guarda el asset URL-only, desactiva `PRIMARY_OPTIMIZED_WEBP` y `PRIMARY_RESPONSIVE_WEBP` activas del `ProductAsset` guardado.
  - URL import NO_CHANGE no toca variantes.
  - Multiples responsive variants activas del asset afectado quedan desactivadas.
  - Variantes de otro `ProductAsset` no se tocan.
  - API publica mantiene `primaryImage.url` fallback y deja de exponer responsive stale tras Admin URL upsert.
- Tests ejecutados:
  - Focalizados anti-stale: 82 tests PASS.
  - Regresion ecommerce relacionada: 113 tests PASS.
  - Backend completo: 473 tests PASS.
- Documento QA creado: `docs/qa/PHASE2S10D_F2_URL_RESPONSIVE_ANTI_STALE_QA.md`.
- Restricciones cumplidas:
  - No se toco Storefront ni `storefront/`.
  - No se modifico contrato publico, `PublicImageResponse`, `StorefrontProductReadAdapter`, generacion de imagenes, upload manual, Excel + ZIP, AVIF, Flyway/migraciones, staging/deploy ni infraestructura.
  - No se agregaron `sizes`, `sources`, `srcSet` ni gallery responsive.
  - No se implemento AVIF; queda deferred/blocked.
- Riesgos residuales:
  - Storefront aun no consume `responsive.variants`.
  - Objetos storage antiguos asociados a variantes desactivadas no se eliminan en esta subfase.
  - `webp-imageio` 0.1.6 sigue siendo dependencia runtime no mantenida activamente.
- Recomendacion siguiente: revision manual y commit; no iniciar consumo Storefront responsive sin autorizacion explicita.

## Fase 2S.10D-F3 Local API JSON Smoke + Git Readiness

- Fase 2S.10D-F3 completada con PASS.
- Objetivo: cerrar QA local/API smoke y revision Git antes de 2S.10D-G Storefront consume responsive.
- Estado Git revisado:
  - 14 archivos modificados (F + F2).
  - 2 documentos QA nuevos (F + F2).
  - `StorefrontPublicProductsIntegrationTest.java` contiene tests de F y F2 mezclados.
- Tests smoke ejecutados:
  - `shouldExposeResponsiveWebpVariantsInListAndDetailPrimaryImage`: PASS.
  - `shouldNotReturnStaleVariantAfterUrlOnlyReplacement`: PASS.
  - `confirmFileNoChangeShouldKeepExistingWebpVariantActive`: PASS.
- Contrato JSON validado:
  - `primaryImage.url` sigue presente y mantiene fallback.
  - `primaryImage.responsive.variants[]` aparece cuando existen variantes validas.
  - Cada variant expone solo `url`, `mimeType`, `width`, `height`.
  - No se exponen campos internos (productAssetId, storageKey, checksumSha256, etc.).
  - Listado y detalle mantienen el mismo contrato responsive.
  - Backward compatible cuando no hay responsive variants.
- Recomendacion de commit:
  - **Un commit conjunto para F y F2** (no separar).
  - Motivo: `StorefrontPublicProductsIntegrationTest.java` tiene tests que dependen de ambos cambios.
- Documento QA creado: `docs/qa/PHASE2S10D_F3_LOCAL_PUBLIC_RESPONSIVE_JSON_SMOKE_QA.md`.
- Restricciones cumplidas:
  - No se toco Storefront ni `storefront/`.
  - No se toco infraestructura, staging, deploy, Docker, Caddy, DNS, AWS, secretos ni `.env`.
  - No se modifico backend funcional (solo se valido).
  - No se crearon migraciones.
  - No se implemento AVIF; queda deferred/blocked.
  - No se hizo commit, push ni tag.
- Riesgos residuales antes de 2S.10D-G:
  - Storefront aun no consume `responsive.variants`.
  - Objetos storage antiguos no se eliminan en esta subfase.
  - `webp-imageio` 0.1.6 sigue siendo dependencia runtime no mantenida activamente.
- Recomendacion siguiente: autorizar commit conjunto de F y F2, luego iniciar 2S.10D-G Storefront consume responsive.

## Fase 2S.10D-G Storefront Responsive Consumption

- Fase 2S.10D-G-B implementada localmente con PASS.
- Storefront ahora tipa y consume `primaryImage.responsive.variants[]` de forma opcional y frontend-only.
- `primaryImage.url` se mantiene como fallback obligatorio.
- `ProductImageFrame` conserva `next/image`, `sizes` en frontend y placeholder visual actual.
- Variants invalidas o inseguras se filtran en `storefront/lib/images.ts`.
- El loader custom de `next/image` solo se usa si existen variants validas; si no, el comportamiento queda igual que antes.
- Sin cambios en backend, API publica, gallery, AVIF, cache avanzada ni infraestructura.
- Checks ejecutados:
  - `npm run build`: PASS.
  - `npm run lint`: PASS.
  - `npx tsc --noEmit`: PASS.
- Documento QA creado: `docs/qa/PHASE2S10D_G_STOREFRONT_RESPONSIVE_CONSUMPTION_QA.md`.
- Riesgos residuales:
  - No hay tests frontend automaticos dedicados.
  - No se ejecuto smoke runtime de rutas con backend vivo en esta subfase.
  - Warning heredado de multiples lockfiles/Turbopack root sigue no bloqueante.

## Fase 2S.10D-G-C Local Storefront Runtime Smoke

- Fase 2S.10D-G-C completada con PASS.
- Objetivo: validar runtime local del Storefront con backend vivo antes de autorizar commit.
- Servicios levantados:
  - PostgreSQL: `erp-pos-postgres` (puerto 5432).
  - Backend Spring Boot: `erp-pos-backend` (puerto 8080).
  - Storefront Next.js: `erp-pos-storefront` (puerto 3000).
- Rutas validadas:
  - `/` (pagina de inicio): HTTP 200 OK ✅.
  - `/productos` (listado): HTTP 200 OK ✅.
  - `/categorias/categoria-online-1` (detalle categoria): HTTP 200 OK ✅.
  - `/productos/producto-6` (detalle producto): HTTP 200 OK ✅.
- Validaciones confirmadas:
  - Storefront renderiza correctamente sin errores de JavaScript.
  - `next/image` funciona correctamente con `srcSet` y `sizes`.
  - `primaryImage.url` sigue siendo fallback obligatorio.
  - `responsive.variants` es opcional (backward compatibility confirmada).
  - HTML renderizado es valido y completo.
  - No se uso `<picture>`, se mantiene `next/image`.
- Nota importante:
  - Backend en Docker usa imagen anterior (pre-2S.10D-F).
  - Campo `responsive` no esta presente en respuestas de API.
  - Esto confirma backward compatibility del Storefront.
- Documento QA creado: `docs/qa/PHASE2S10D_GC_LOCAL_STOREFRONT_RUNTIME_SMOKE_QA.md`.
- Restricciones cumplidas:
  - No se toco backend funcional.
  - No se toco infraestructura.
  - No se toco gallery.
  - No se implemento AVIF (sigue deferred/blocked).
  - No se implemento cache avanzada (sigue diferida).
  - No se hizo commit, push ni tag.
- Riesgos residuales:
  - No se valido consumo real de `responsive.variants[]` (backend no las devuelve).
  - Se validara en staging con backend completo.
- Recomendacion siguiente: autorizar commit de 2S.10D-G-B + 2S.10D-G-C, luego desplegar en staging.

## Fase 2S.10D-S Staging Responsive Images Smoke

- Fase 2S.10D-S ejecutada con resultado PARTIAL.
- Commits desplegados en staging:
  - `cb6f77e feat(ecommerce): expose responsive variants and prevent stale URL assets`
  - `2a4645c feat(storefront): consume responsive product image variants`
- Push a `origin/master`: realizado.
- Deploy minimo staging ejecutado via `git pull --ff-only origin master` + `docker compose --profile storefront up -d --build backend storefront`.
- API publica staging responde y ya expone el contrato nuevo con `primaryImage.responsive = null` en el producto visible `cuaderno-a4`.
- Storefront staging responde 200 en `/`, `/productos`, `/categorias/categoria-1` y `/productos/cuaderno-a4`.
- `primaryImage.url` sigue funcionando como fallback y Storefront renderiza sin error con `next/image`.
- No se observo ningun producto staging con `responsive.variants[]` poblado, por lo que la validacion end-to-end de variants responsive queda pendiente.
- Documento QA creado: `docs/qa/PHASE2S10D_STAGING_RESPONSIVE_IMAGES_SMOKE_QA.md`.
- Restricciones cumplidas:
  - No se tocaron archivos funcionales nuevos ni infraestructura.
  - No se toco gallery.
  - No se implemento AVIF.
  - Cache avanzada sigue diferida.

## Fase 2S.10D-S2 Staging Responsive Variants Real-Data Smoke

- Fase 2S.10D-S2 ejecutada con resultado FAIL.
- Se creo y publico un producto de prueba staging via flujos existentes:
  - SKU `SMOKE-2S10D`
  - slug `smoke-test-2s10d`
  - upload manual JPEG 1600x1200 con metadata valida
  - SEO metadata y publicacion via endpoints admin existentes
- La API publica staging ya expone `primaryImage.responsive.variants[]` real y no vacio para ese producto.
- Variants reales observadas: `320w`, `640w`, `960w`, `1280w`.
- Todas las URLs responsive WebP respondieron HTTP 200 con `content-type: image/webp`.
- Storefront staging fallo al renderizar el producto y contagio rutas principales con HTTP 500.
- Error observado en logs:
  - `Functions cannot be passed directly to Client Components ... loader: function ...`
- Conclusion:
  - Backend/API/CDN responsive: PASS.
  - Storefront runtime con variants reales: FAIL.
  - 2S.10D no puede cerrarse como PASS total hasta corregir el consumo frontend y repetir smoke staging.

## Fase 2S.10D-G-D Storefront Responsive Loader Boundary Fix

- Fase 2S.10D-G-D completada con resultado PASS.
- Commit funcional/documental:
  - `96dc6c3 fix(storefront): keep responsive image loader inside client boundary`
- Push a `origin/master`: realizado.
- Staging actualizado por fast-forward a `96dc6c3`.
- Causa raiz confirmada:
  - `ProductImageFrame` era Server Component.
  - Creaba `responsiveLoader` inline.
  - Pasaba esa funcion a `next/image` como `loader`.
  - Next.js 16 / React 19 rechaza funciones no serializables cruzando Server Component -> Client Component.
- Solucion aplicada localmente:
  - `ProductImageFrame` se mantiene como Server Component.
  - Nuevo `ProductImageFrameClient` con `"use client"` encapsula `next/image` y el custom loader.
  - `ProductImageFrame` solo pasa props serializables al componente cliente.
  - `primaryImage.url` sigue siendo fallback.
  - `responsive.variants[]` sigue consumiendose cuando hay variants validas.
- Validaciones locales:
  - `npm run lint`: PASS.
  - `npx tsc --noEmit`: PASS.
  - `npm run build`: PASS.
  - Smoke local Storefront `/`, `/productos`, `/categorias/categoria-online-1`, `/productos/producto-6`: HTTP 200.
- Validaciones staging:
  - API publica `smoke-test-2s10d`: HTTP 200, `primaryImage.url` presente y `responsive.variants[]` real no vacio.
  - URLs WebP responsive `320w`, `640w`, `960w`, `1280w`: HTTP 200 con `content-type: image/webp`.
  - Storefront `/`, `/productos`, `/categorias/categoria-1`, `/productos/smoke-test-2s10d`: HTTP 200 tras estabilizar servicios.
  - Logs Storefront estabilizados sin `Functions cannot be passed directly to Client Components` ni `loader: function`.
- 2S.10D puede cerrarse como PASS total para el alcance responsive WebP/API/Storefront actual.
- Siguen diferidos/bloqueados: AVIF, cache avanzada y gallery responsive.

## Cierre final 2S.10D

- `2S.10D - Build: responsive, AVIF y caché avanzada` cerrada formalmente como PASS para responsive WebP end-to-end, API publica y Storefront.
- Documento final de cierre creado: `docs/qa/PHASE2S10D_FINAL_CLOSURE_QA.md`.
- Se mantiene explicito:
  - AVIF deferred/blocked.
  - Caché avanzada deferred.
  - Gallery responsive fuera de alcance.
- No hay bloqueantes para continuar con el ERP/POS cuando el usuario defina la siguiente seccion.
- No se inicia ninguna fase nueva automaticamente.
- Siguiente accion: esperar definicion del usuario sobre la proxima seccion del ERP/POS.

## 4D-2B-2 Angular concurrency-token adoption

- Cerrada y publicada en `d6d3467 feat(billing): adopt fiscal series concurrency tokens`.
- `BillingSeriesResponse` incorpora `version` de solo lectura.
- Update/reactivate/deactivate usan ETag centralizado e `If-Match`.
- `412 Precondition Failed` invalida el snapshot local, evita reintentos y recarga la lista una vez.
- Build PASS y Playwright focal simulado PASS (3 tests).
- No se modifico backend, migraciones, Auth/JWT, guards ni infraestructura.
- 4D-2B-3 fue ejecutada posteriormente; 4D-2C sigue diferida.

## 4D-2B-3 Mandatory precondition enforcement

- Implementación funcional completada localmente; cierre Git pendiente de autorización.
- `PUT /api/v1/billing/series/{id}` y `DELETE /api/v1/billing/series/{id}` exigen `If-Match`.
- Ausencia: `428 Precondition Required` con `Cache-Control: no-store`; formato inválido: `400`; token obsoleto: `412`.
- Se eliminaron overloads administrativos que admitían versión nula y el servicio mantiene validación defensiva.
- Angular distingue `428` de `412`, invalida el contexto local, recarga una vez y no reintenta la mutación.
- Validación: focal backend 148 PASS; REST/Testcontainers 19 PASS; concurrencia fiscal 9 PASS; suite backend 642 PASS; build Angular PASS; Playwright focal 6 PASS.
- No se modificaron migraciones, entidades, repositorios, locks, seguridad, emisión fiscal ni infraestructura.
- Clientes mutantes externos no verificables: inventario obligatorio como puerta previa al rollout productivo.
- QA-FE-1 y 4D-2C no fueron iniciadas.

## QA-FE-1A Angular unit-test safety baseline

- Implementación local completada para restaurar el runner unitario Angular 18.
- Target `@angular-devkit/build-angular:karma` con ChromeHeadless y ejecución
  única mediante `npm test`.
- Baseline temporal: Karma 6.4.4 + Jasmine 5.2.0, sin Vitest ni segundo runner.
- Cobertura P0/P1 limitada a concurrencia administrativa de series fiscales:
  ETag, `If-Match`, `412`, `428`, separación `400/409`, una mutación, una
  recarga y ausencia de retry.
- Unit tests: PASS, 13/13, ninguno skipped.
- Build Angular: PASS.
- Playwright focal simulado: PASS, 6/6 y sin errores inesperados de consola.
- No-write general local: PARTIAL, 1 passed y 2 casos autenticados skipped por
  ausencia de credenciales QA; los skipped no se consideran PASS.
- CI frontend preparado para `npm ci`, unit tests, build e E2E focal simulado.
- El primer workflow remoto asociado a `5cff881af35b40301523c13ac2e3c0e0e15a3a9d`
  detecto fallos backend, reproducidos por un re-run. El diagnostico concluyo
  `ROOT_CAUSE_CONFIRMED`: eran defectos preexistentes de aislamiento/expectativa
  en tests, no introducidos por QA-FE-1A.
- La correccion backend esta limitada a tests: ecommerce consulta cada fixture
  mediante un `slug` unico y ProductCleanup retira sus fixtures propios con
  teardown dirigido. No se cambio codigo productivo ni la constraint fiscal.
- QA local posterior: Ecommerce 21/21, ProductCleanup 22/22, fiscal 16/16,
  ambos ordenes cruzados 38/38 cada uno, conjunto afectado 59/59 y backend
  `clean verify` 642/642 (`BUILD SUCCESS`, 0 failures/errors/skipped).
- Estado remoto final: QA-FE-1A esta CERRADA. La correccion se publico en
  `adab03b7ed034cf66ec4d7b895acd6734500725c` con push normal a `master`.
- El workflow GitHub Actions `37500375922` del SHA final termino en `success`:
  frontend PASS, unit tests 13/13, E2E focal 6/6 y backend PASS con 642/642
  tests, 0 failures, 0 errors y 0 skipped.
- Al cierre: `HEAD == origin/master`, 0 ahead/behind, working tree limpio y
  sin tag.
- Durante la implementación original del baseline no se modificó código
  funcional/backend, Node, Angular, TypeScript, Docker, infraestructura ni
  `.env`; la corrección test-only backend quedó registrada arriba.
- Estado técnico: implementación y validación local y remota completadas. El
  cierre remoto descrito arriba es la evidencia vigente de QA-FE-1A.
- SEC-FE-1A completó la corrección transitiva compatible previa al cierre:
  `shell-quote 1.8.3 -> 1.10.0` y
  `websocket-driver 0.7.4 -> 0.7.5`, sin modificar `package.json`.
- Auditoría histórica SEC-FE-1A: 62 totales (7 low, 19 moderate, 35 high,
  1 critical); producción: 8 high y 0 critical. Los cuatro advisories objetivo
  ya no están.
- SEC-FE-1B (2026-10-05) resultó `RENEW_SHORT_RISK_ACCEPTANCE` con
  `CAMBIO_MATERIAL`: auditoría actual 82 totales (6 low, 22 moderate,
  51 high, 3 critical) y producción 8 (4 moderate, 4 high, 0 critical).
- El cambio material incluye `GHSA-r292-9mhp-454m / CVE-2026-73566`, que
  afecta `tar <=7.5.20` y se corrige desde `7.5.21`; `tar@6.2.1` permanece
  afectado.
- `tar@6.2.1` sigue dev-only, fuera de producción/runtime y no ejecutado por
  los caminos actuales de test/build/E2E/CI. QA-FE-1A no lo introdujo. No hay
  fix compatible dentro de Angular CLI 18; la remediación sigue asignada a
  NG-UP-20.
- La aceptación vigente vence al cerrar NG-UP-20 o el 2026-10-19, lo que
  ocurra primero, sin renovación automática. Reauditar ante todo cambio de
  lockfile; no usar `ng add`/`ng update` con fuentes no confiables, TAR
  arbitrarios, overrides, resolutions ni dependencia directa artificial de
  `tar`.
- Los ocho high productivos son Angular 18 preexistente. Un nuevo despliegue
  productivo permanece bloqueado hasta completar NG-UP-19 y NG-UP-20 y
  repetir los audits. NG-UP-NODE ya está cerrada.
- Evidencia: `docs/qa/SEC_FE_1_FRONTEND_DEPENDENCY_TRIAGE.md`.
- SEC-FE-1C y NG-UP-NODE están CERRADAS. El cierre conjunto se publicó en
  `5c78597c09f2d9fe5a94792adb241b48646c937d` y su workflow `ci`
  (`37544946703`) terminó `success`; frontend y backend: PASS. Al cierre,
  `HEAD == origin/master`, el working tree estaba limpio y no había tag.
  NG-UP-19 está DESBLOQUEADA PERO NO INICIADA. Baseline exacta:
  Node `22.23.3` y npm
  `10.9.9`, `frontend/.nvmrc` canonica, `devEngines` de enforcement,
  GitHub Actions leyendo `.nvmrc` y build Docker fijado en
  `node:22.23.3-alpine3.24`. Angular sigue en 18.2.x y Storefront permanece
  intacto. QA local: `npm ci`, `npm ls --all`, unit 13/13, build Angular,
  E2E focal 6/6 y Docker build PASS; runtime final Nginx sin Node/npm.
  SEC-FE-1C actualizo solo la resolucion transitiva de `shell-quote` en el
  lockfile; no cambio `package.json` ni Angular. No-write autenticado no
  repetido por ausencia de credenciales QA verificadas.
- Audit del 2026-10-06 antes de SEC-FE-1C: 83 findings completos (6 low,
  22 moderate, 51 high, 4 critical). Despues: 82 (6 low, 22 moderate,
  51 high, 3 critical), sin `GHSA-pqg4-j6r4-53mv` ni finding de
  `shell-quote`. Produccion permanece en 8 (4 moderate, 4 high, 0 critical).
  `shell-quote@1.12.0` es la unica copia, dev-only; `tar@6.2.1` conserva
  la aceptacion temporal hasta NG-UP-20 o 2026-10-19, lo que ocurra primero.
- SEC-FE-1C: `npm ci`, árbol completo, unit 13/13, build, E2E focal 6/6,
  Docker build/runtime y `git diff --check` pasaron localmente. Esa validación
  no creó un commit separado; el cierre conjunto posterior de SEC-FE-1C y
  NG-UP-NODE quedó publicado en el commit y workflow indicados arriba. No se
  creó tag.
- NG-UP-19/20/CF/21, QA-FE-2 y 4D-2C permanecen sin iniciar.

## NG-UP-19 — Angular 18 → Angular 19 (validación local, 2026-10-07)

- Estado vigente: **NG-UP-19 IMPLEMENTADA Y VALIDADA LOCALMENTE, PENDIENTE DE CIERRE GIT/CI**. La afirmación histórica anterior de que NG-UP-19 no se había iniciado queda reemplazada por este registro.
- Entrada: `master`, `HEAD == origin/master == ff7f2ee7e984a9744f2c54979943c08161e9c6bd`, working tree limpio y sin tag. Se usó la sesión PowerShell persistente `19657` con Node portable `22.23.3`, npm/npx `10.9.9`; la instalación global no cambió.
- La migración oficial `npx ng update '@angular/cli@^19' '@angular/core@^19'` fijó framework y compiler-cli `19.2.25`, CLI y build-angular `19.2.27`, y zone.js `0.15.1`. Conservó TypeScript `5.5.4`, RxJS `7.8.1`, tslib `2.6.3`, Karma/Jasmine, Playwright y el builder `application`.
- La migration oficial retiró `standalone: true` de 66 componentes. No hubo cambio funcional manual. Se omitieron las migrations opcionales `provide-initializer` y `use-application-builder`; `angular.json` permaneció intacto.
- QA local: `npm ci` antes y después PASS, `npm ls --all` PASS, `npm test` 13/13 PASS sin skipped, `npm run build` PASS, E2E focal de series 6/6 PASS. No-write general: 1 PASS y 2 autenticados skipped por ausencia verificada de credenciales QA; esos skipped no se presentan como PASS.
- Docker build con el Dockerfile vigente PASS usando un contexto temporal sin `node_modules` de Windows. La imagen final Nginx contiene el bundle y no contiene Node, npm, npx ni dependencias de desarrollo. No se publicó imagen.
- Audit completo, comparado contra el lockfile de `HEAD`: 82 (6 low, 22 moderate, 51 high, 3 critical) → 50 (3 low, 13 moderate, 32 high, 2 critical). Audit productivo: 8 (4 moderate, 4 high, 0 critical) → 8 con las mismas severidades, sin advisory ID nuevo. Los dos IDs nuevos completos son `GHSA-g7r4-m6w7-qqqr` (low, esbuild) y `GHSA-gcq2-9pq2-cxqm` (high, http-proxy-middleware 3.0.5); ambos son dev-only. El high requiere `fixRequestBody` y una conversión multipart que no aparecen en la configuración ni en el flujo actual; queda documentado como riesgo residual, sin remediación dentro de esta fase.
- Triage read-only posterior: `GHSA-gcq2-9pq2-cxqm` se clasifica `NON_REACHABLE_DEV_TOOLING_RESIDUAL`; Angular 19.2.27 fija exactamente `http-proxy-middleware@3.0.5`, por lo que `3.0.7` no entra mediante una actualización natural del lockfile. Reevaluar si se habilita SSR, cambia el proxy o se usa `fixRequestBody`; la ruta soportada de remediación se reserva para NG-UP-20. `GHSA-g7r4-m6w7-qqqr` conserva severidad Low: el código vulnerable de `esbuild --serve` con `servedir` en Windows no se alcanza; Angular 19 fija `0.28.0` y el parche requiere un parent posterior. Ninguno de los advisories se declara eliminado.
- `shell-quote@1.12.0` sigue en la ruta dev-only del editor y `GHSA-pqg4-j6r4-53mv` no reapareció. `tar@6.2.1` persiste en `@angular/cli → pacote`, fuera del bundle y runtime; su aceptación temporal **no se renueva** y vence al cerrar NG-UP-20 o el 2026-10-19, lo primero.
- Evidencia detallada: `docs/qa/NG_UP_19_ANGULAR_18_TO_19_QA.md`. Backend, Storefront, CI, Dockerfile, `.env` y secretos no cambiaron. No hubo commit, push ni tag. NG-UP-20/CF/21, QA-FE-2 y 4D-2C siguen sin iniciarse.

## NG-UP-20 — Angular 19 → Angular 20 (cierre, 2026-10-07)

- Estado vigente: **NG-UP-20 CERRADA**. Las referencias anteriores a fase pendiente son registros históricos de la evidencia local previa al cierre remoto. NG-UP-19 se cerró y publicó en `5ee416dbb6c430fec28a89555e739daaa07e5f58`; su workflow `37636659581` terminó en `success`.
- Preflight al iniciar NG-UP-20: `master`, `HEAD == origin/master == 5ee416dbb6c430fec28a89555e739daaa07e5f58`, working tree limpio y sin tag. Toolchain portable de sesión: Node `22.23.3`, npm/npx `10.9.9`; no se cambió `.nvmrc`, `devEngines` ni Node global.
- El comando oficial `npx ng update '@angular/cli@20.3.39' '@angular/core@20.3.33'` actualizó los ocho paquetes Angular runtime y compiler-cli a `20.3.33`, CLI/build-angular a `20.3.39` y TypeScript a `5.9.3`. RxJS `7.8.1`, zone.js `0.15.1`, tslib `2.6.3`, Karma/Jasmine, Playwright y builder `application` permanecen. La migración obligatoria `previous-style-guide` añadió únicamente defaults de schematics a `frontend/angular.json`; no modificó source ni tests. Se omitieron las migraciones opcionales `use-application-builder`, `control-flow-migration` y `router-current-navigation`.
- QA local: `npm ci` y `npm ls --all` PASS; unitarios 13/13 PASS sin skipped; `npm run build` PASS; E2E focal de series 6/6 PASS. E2E no-write general: login 1 PASS y 2 pruebas autenticadas skipped por ausencia de credenciales QA verificadas; no se presentan como PASS. Docker build local PASS, imagen runtime Nginx con bundle y sin Node/npm/`node_modules` de desarrollo; no se publicó.
- Audit completo sobre lockfiles comparables: 50 (3 low, 13 moderate, 32 high, 2 critical) → 23 (5 moderate, 18 high, 0 critical), todos dev-only según `npm audit --omit=dev`; estos findings siguen documentados para seguimiento y no se presentan como libres de riesgo. Audit productivo: 8 (4 moderate, 4 high, 0 critical) → 0. Por advisory ID: 44 eliminados, 29 persisten, 0 nuevos. `GHSA-gcq2-9pq2-cxqm` y `GHSA-g7r4-m6w7-qqqr` quedaron remediados en el árbol instalado; `GHSA-pqg4-j6r4-53mv` no reapareció. `tar@6.2.1` desapareció; única copia `tar@7.5.22` vía `pacote@21.5.1`, sin advisory de tar en el audit actual. **`TAR_ACCEPTANCE_RESOLVED — CERRADA`**; no se renovó la aceptación temporal.
- Cierre funcional publicado: commit `e2ea2204d6982039d7523d90e6b967a0f1cfcb59` (`feat(frontend): upgrade Angular to 20`), parent `5ee416dbb6c430fec28a89555e739daaa07e5f58`. Workflow GitHub Actions `ci` **37700778791** terminó `completed / success` para `master`, evento `push` y ese SHA. Frontend PASS con Node `22.23.3`, npm `10.9.9`, unit 13/13, build y E2E focal 6/6; backend PASS con 642 tests, 0 failures/errors/skipped. Tras el cierre funcional y antes de esta reconciliación documental: `HEAD == origin/master`, 0 ahead/behind, working tree limpio y sin tag.
- Evidencia detallada: `docs/qa/NG_UP_20_ANGULAR_19_TO_20_QA.md`. El commit funcional modificó únicamente los tres archivos frontend previstos y la documentación NG-UP-20. Backend, DB/Flyway, Storefront, CI, Dockerfile, `.env` y secretos intactos. Sin overrides, resolutions, `--force`, modernizaciones opcionales ni tag. **NG-UP-CF: DESBLOQUEADA, NO INICIADA.** NG-UP-21, QA-FE-2 y 4D-2C siguen sin iniciar.

## NG-UP-21 — Angular 20 → Angular 21 (cierre técnico, 2026-10-09)

- **TÉCNICAMENTE CERRADA**, con CI funcional verificado. Al redactar, el cierre formal queda condicionado al push y CI del commit documental; no se anticipan su SHA ni resultado. Esta entrada reemplaza como estado vigente las referencias históricas a NG-UP-21 no iniciada.
- Base `ab80f369aba424db0f5fb2dab9425af513f634e3`. Checkpoints preservados `06b670c13e61c27dcb52c36be142b2692991c241` y `1bca1f4dee128bf4cb14d771e2419d4030c53ad4`. Commit final `8e86248e348594ccb49639242f071e57f35ccc92` (`fix(frontend): preserve Angular 21 dialog keyboard behavior`), incluyendo bootstrap ZoneJS. Integración fast-forward; prepush 3 ahead / 0 behind; push normal, sin merge commit ni tag.
- Angular runtime/compiler-cli `21.2.25`, CLI/build-angular `21.2.26`, TypeScript `5.9.3`, Node `22.23.3`, npm `10.9.9`. Playwright `1.61.1`/`^1.61.1`, RxJS `7.8.1`, ZoneJS `0.15.1`, tslib `2.6.3` preservados. Migraciones oficiales selectivas, `provideZoneChangeDetection()` y corrección TS2345 mediante guard KeyboardEvent; listener Shift+Tab y spec focal incluidos. Router/interceptor intactos.
- QA local aprobada reutilizada sin repetición: npm ci/npm ls PASS, unit 14/14, build, E2E focal 6/6, ZoneJS/TestBed, actualización asíncrona, teclado y Docker/Nginx PASS. No-write: 1 PASS, 2 SKIPPED por falta de credenciales QA, no contados como PASS.
- CI funcional [37891729204](https://github.com/Brian0261/erp-pos/actions/runs/37891729204): ci/master/push, SHA funcional exacto, completed/success. Frontend Node/npm aprobados, instalación reproducible, unit 14/14, build y E2E 6/6 PASS. Backend 642 tests, 0 failures/errors/skipped, PASS.
- Seguridad: 13 entradas dev-only, 11 High y 2 Moderate, dos advisories de origen preexistentes (braces GHSA-vfj7-8cjw-p6xm, uuid GHSA-w5hq-g745-h8pq). Audit productivo 0, sin regresión material identificada; no implica tooling sin riesgos. Exposición y límites en `docs/qa/NG_UP_21_ANGULAR_20_TO_21_QA.md`; sin remediaciones artificiales.
- **NG-UP-20 CERRADA; NG-UP-CF POSPUESTA; QA-FE-2 DESBLOQUEADA, NO INICIADA; 4D-2C NO INICIADA.** control-flow-migration excluida; *ngIf, *ngFor, trackBy, CommonModule intactos. Backend, DB/Flyway, Storefront, CI, Dockerfile, .env y secretos no modificados.

### QA-FE-RISK-1A — conciliación monetaria POS (2026-10-10)

- Estado: corrección funcional publicada y CI funcional `success`; cierre formal
  pendiente del commit documental y su workflow CI. No se anticipa su resultado.
- Reproducción original: con el producto A a S/ 10, cantidad 2 y descuento
  S/ 15, más producto B a S/ 5, al reducir A a cantidad 1 el carrito mostraba
  una diferencia de S/ 5 entre la suma de netos por línea y el total. Tras la
  corrección, el descuento A queda en S/ 10, los netos son S/ 0 y S/ 5, el
  total es S/ 5 y la diferencia S/ 0. La discrepancia provenía de aplicar el
  descuento de forma inconsistente entre el estado de la línea y los totales
  agregados tras cambiar cantidad.
- Corrección: limitar el descuento desde cero hasta el subtotal efectivo de su
  propia línea; aplicar primero el límite de stock y persistir cantidad y descuento
  reconciliados; reparar borradores restaurados; conservar la fila y bloquear
  checkout si el stock disponible es cero; presentar aviso accesible sin
  sustituir errores o advertencias críticos; validar importes antes y después
  de la confirmación asíncrona. El payload existente de venta y contratos HTTP
  se mantienen; no hubo cambios backend.
- QA local previamente aprobada y reutilizada (sin repetir): reproducción
  original y siete escenarios adicionales 8/8; unitarios Angular 22/22; build
  PASS; E2E focal de series 6/6; E2E no-write 1 PASS y 2 SKIPPED por falta de
  credenciales QA; `git diff --check` PASS. Sin operaciones comerciales reales
  ni requests HTTP inesperados.
- Commit funcional `6fff339c9afb5f1355c8050a61725337d294b8ef`
  (`fix(pos): reconcile discounts after quantity changes`), publicado mediante
  push normal a `master`. Incluye únicamente los dos componentes POS y el spec
  de reproducción/regresión.
- CI funcional [`38071154879`](https://github.com/Brian0261/erp-pos/actions/runs/38071154879):
  `ci`, evento `push`, rama `master`, SHA exacto, `completed / success`.
  Frontend: instalación, unitarios 22/22, build y E2E focal 6/6 PASS. Backend:
  `./mvnw -B clean verify`, 642 tests, 0 failures/errors/skipped, PASS.
- Riesgos no resueltos por esta fase: consistencia del vuelto y pagos mixtos,
  precisión decimal/redondeo, cantidades fraccionarias, revaloración de precios
  y reglas fiscales/comprobantes. No se consideran resueltos ni validados.
- Evidencia detallada: `docs/qa/QA_FE_RISK_1A_POS_MONETARY_QA.md`. El cierre
  formal depende también del CI del commit documental. No iniciar QA-FE-2,
  4D-2C ni otra corrección monetaria como parte de este cierre.

### QA-POS-MONEY-2 — pagos mixtos, vuelto y conciliación de caja (2026-10-10)

- Corrección funcional publicada: `b2e4f2fc27f21ce39dd926886057cc3a7405603e`
  (`fix(pos): reconcile mixed payments, change and cash closing`), push normal
  a `master`; CI funcional [`38102775218`](https://github.com/Brian0261/erp-pos/actions/runs/38102775218)
  completó `success` para ese SHA.
- CI remoto: backend `./mvnw -B clean verify`, 664 tests, 0 failures, 0 errors,
  0 skipped, `BUILD SUCCESS`; `PosMoneyIntegrationTest` ejecutó 11/11 PASS
  contra PostgreSQL/Testcontainers. Frontend: unitarios 32/32, build PASS y
  E2E focal de series 6/6 PASS.
- La política distingue pagos no efectivo y efectivo: el backend valida que
  el efectivo recibido cubra el saldo pendiente, limita el vuelto al efectivo
  recibido y concilia el efectivo neto esperado de caja.
- QA local previamente aprobada fue reutilizada, sin repetirla durante el
  cierre. No-write autenticado: 1 PASS y 2 SKIPPED por falta de credenciales
  QA verificadas; los omitidos no se cuentan como PASS. Todas las pruebas
  usaron datos sintéticos; no hubo ventas, cobros ni movimientos de caja reales.
- Riesgos abiertos: política general de redondeo decimal, cantidades
  fraccionarias, revaloración de precios, reglas fiscales y comprobantes.
  Evidencia: `docs/qa/QA_POS_MONEY_2_PAYMENTS_CASH_QA.md`.
- El cierre formal sigue pendiente del commit documental y de verificar su CI.
  QA-FE-2, 4D-2C y otras fases posteriores no se iniciaron.

### QA-E2E-AUTH-1A — gate no-write autenticado efímero (2026-10-12)

- **QA-E2E-AUTH-1A: CI funcional validado; cierre documental remoto pendiente**.
  QA local PASS_LOCAL. Base local/remota verificada: `master`,
  `98280045d0b5223034f03b708ab4c206085cf637`, 0 ahead/behind, sin tag;
  working tree inicial limpio. Commit funcional publicado:
  `ce869d0b1751d2f88474b2c2f06cdf9f6e6afc92`
  (`test(e2e): add isolated authenticated no-write CI gate`).
- Orquestador único `frontend/e2e/qa/run-qa.mjs`: preparación separada del
  runtime; namespace Docker `network:none` compartido solo por recursos propios.
  Sin puertos publicados, salida a red, Compose comercial ni servicios reutilizados.
  Pruebas TCP independientes confirman aislamiento frente a señuelos controlados
  en host y otra red; atestación DB antes de Flyway y backend/proxy en runtime.
- Launcher/filtro/fixtures exclusivamente `backend/src/test`. Login real CAJERO,
  credenciales aleatorias, estado autenticado privado en tmpfs; sin bypass Auth.
  Guard Playwright de contexto y filtro backend obligatorio bloquean escrituras;
  cero operaciones comerciales y stock sintético inalterado al finalizar.
- QA: backend focal 8/8 y suite completa 672/672 (0 failures/errors/skipped);
  gate 3/3 (un público y dos autenticados), setup 1/1, seguridad 12/12,
  Angular unitarios 32/32, build PASS y E2E de series 6/6. Sin omisiones.
  Ejecución final headed/regresión `95920f9227aa566e488bd635`: exit 0,
  limpieza PASS. Evidencia headless del gate también satisfactoria.
- Job independiente `e2e-auth` con `contents: read` y mismo orquestador;
  jobs existentes preservados. CI funcional
  [38289820058](https://github.com/Brian0261/erp-pos/actions/runs/38289820058),
  push/master/SHA exacto, **completed/success**: backend 672/672 (focal 8/8),
  frontend npm ci/unitarios 32/32/build/series 6/6 y e2e-auth success.
  Gate remoto: 3/3 sin fallos/omisiones, setup 1/1, negativos 12/12;
  runId `9a6469a8680ba9508f16dc6e`, identidad/red/no-write/cleanup PASS,
  cero artefactos publicados. Sin operaciones comerciales reales.
  Artefacto productivo comprobado sin clases QA. Sin cambios funcionales,
  Auth/JWT/RBAC, migraciones, dependencias/lockfiles, Karma/Jasmine o `.env`.
- Evidencia e inventario: `docs/qa/QA_E2E_AUTH_1_QA.md`. Riesgos residuales:
  confianza en host/daemon/imágenes, cleanup no garantizable tras caída abrupta
  del daemon/host. Push funcional normal, sin tag ni reescritura. `master`
  reportó `protected=false`; automatización no equivale a check obligatorio.
  Protección/rulesets/required checks no se modificaron y requieren otra autorización.
- Siguiente acción autorizada: commit/push documental y verificar su CI exacto;
  no declarar cierre definitivo antes de comprobar backend/frontend/e2e-auth.
  NG-UP-CF sigue pospuesta; QA-FE-2 y 4D-2C no iniciadas.

### MONEY-CHECKOUT-P1 — PASS_LOCAL; cierre Git/CI pendiente (2026-10-17)

- P1-A, P1-B y la corrección UX final de confirmación de precio completadas
  localmente en `feat/money-checkout-p1`, sobre base
  `0548931f01239735c6fad58da4ed4710cfca51fb`. Worktree funcional previo
  preservado; esta consolidación modifica únicamente documentación. El alcance
  incluye precisión decimal del checkout Angular, contrato de confirmación de
  precio, checkout backend transaccional, conversión de cotizaciones e
  idempotencia persistente mediante V27.
- Contrato de creación: cliente envía `operationId`, `confirmedTotal` y
  `confirmedUnitPrice`; backend revalida el precio y total vigentes. Campos
  requeridos ausentes/inválidos se rechazan con HTTP 400; precisión comercial
  inválida con HTTP 422; discrepancia de precio con HTTP 409 y código
  `PRICE_CONFIRMATION_REQUIRED`. La validación falla antes de escrituras
  parciales. La interfaz permite revisar el cambio y confirmar nuevamente.
- Identidad de operación ligada al usuario autenticado y al hash canónico de la
  solicitud. Repetición idéntica devuelve la operación ya completada; reutilizar
  el mismo ID con contenido distinto produce conflicto. V27 conserva tombstones
  cuando se purga el resultado, impidiendo recrear la venta con esa identidad.
  Conversión de cotización conserva los datos comerciales confirmados y se
  procesa dentro de la transacción del checkout.
- QA local previamente reportada y reutilizada; no se repitió en este cierre
  documental: P1-A Angular 59 PASS, build PASS y reproducción D PASS; P1-B
  backend focal 147 PASS, Angular 90 PASS, validación aislada de V27/Flyway
  sobre PostgreSQL PASS, build PASS y E2E autenticado no-write aislado PASS;
  corrección UX 57 PASS (12 nuevos), build PASS y `git diff --check` PASS.
  La UX también pasó las comparaciones 1/5/100 productos y tamaños
  1366x768, 1024x768, 390x844 y 683x384. Son resultados de ejecuciones
  distintas; no se suman como conteo único ni implican cobertura de todo el ERP.
- Sin validación visual manual ni prueba de zoom nativo del navegador; no se
  probó en producción. Integración coordinada requiere frontend, backend y V27.
  Clientes REST antiguos que omitan confirmaciones requeridas no son compatibles.
  La recuperación del mismo intento depende de conservar `operationId` en el
  navegador; si se pierde la sesión del navegador, no existe recuperación
  administrativa automática. Una operación tombstone requiere manejo
  administrativo y no admite reutilizar su identidad.
- Resultado de esta etapa: `PASS — MONEY_CHECKOUT_P1_DOCS_READY`, preparado para
  solicitar aprobación del commit local. No es `CLOSED`: no hay commit, push,
  PR, CI remoto, revisión ni merge. No declarar listo para producción. QA
  detallada e inventario funcional: `docs/qa/MONEY_CHECKOUT_P1_QA.md`.

### MONEY-CORE-P0 — implementada y validada localmente; publicacion pendiente (2026-10-15)

- **PASS_LOCAL — MONEY-CORE-P0 VALIDADA LOCALMENTE**, no CLOSED. Rama
  `fix/money-core-p0`, base `d24ce4fb10c60dc29f7f662e258f755a8edcc136`;
  `master` intacta, staging vacio y sin commits nuevos.
- Politica monetaria exacta a dos decimales y HALF_UP por linea; clasificacion
  de cantidades WHOLE/DECIMAL_2 con compatibilidad legacy y migracion aditiva
  V26. A/B/C, conciliacion de pagos/caja, inventario/anulaciones historicas,
  rollback PostgreSQL y cotizaciones/conversiones validados.
- QA definitiva: backend `clean verify` **708 PASS**, 0 FAIL/ERROR/SKIPPED;
  Angular **37 PASS** y build PASS; gate E2E autenticado aislado **16 PASS**
  (3 no-write + 1 setup + 12 negativos), 0 FAIL/ERROR/SKIPPED y cleanup PASS.
  Evidencia reutilizada sin repetir pruebas durante esta preparacion documental.
- Documentacion e inventario exacto de 48 candidatos en
  `docs/qa/MONEY_CORE_P0_QA.md`. Originales y respaldos MONEY-QA-0 intactos;
  Angular D permanece fuera del worktree/cierre.
- Commit local, publicacion, PR/revision y Git/CI remoto pendientes de
  autorizaciones independientes; no se anticipan SHA, CI ni cierre remoto.
  MONEY-CHECKOUT-P1 no iniciada; MONEY-FISCAL-P1 y 4D-2C fuera de alcance.
