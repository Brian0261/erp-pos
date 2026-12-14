# SEC-HEADERS-1 · QA del candidato

## Estado y alcance

> **Actualización de cierre (2026-12-14): SEC-HEADERS-1 está `CLOSED_WITH_ACCEPTED_RESIDUAL`** (autorizado expresamente; no habilita producción ni declara conformidad ASVS/NIST). Los resultados de la CI oficial están en la sección «Cierre: CI oficial y T4». Lo que sigue describe el candidato local previo al commit y es **histórico**.

Candidato local en la rama `feat/sec-headers-1` (base `master` `bcd80f5bf68e407032071eea3fddd95c238b4345`). Sin staging, commit, push ni PR. Este documento refleja el candidato tras la **corrección focal precommit**: `worker-src` vuelve a `'none'` (el candidato anterior llevaba `worker-src blob:`, una desviación que no estaba en el plan aprobado ni fue ratificada, y que se eliminó con evidencia en lugar de aceptarse).

**Veredicto local: READY_FOR_COMMIT.** Las garantías locales están acreditadas y no queda ninguna decisión de seguridad pendiente: las excepciones de la política son las del plan aprobado (`'unsafe-inline'` solo en `style-src` y `blob:` en `connect-src` y `frame-src`) y no hay ninguna excepción adicional. No es READY_FOR_MERGE ni CLOSED, quedan gates remotos, no habilita producción y no declara conformidad ASVS ni NIST. **CSP reduce la superficie de XSS e inyección; no la elimina.** La aceptación de los riesgos residuales para producción corresponde a PREPROD-GATE-1.

Alcance: cabeceras de seguridad y CSP de la SPA y de `/api/` en Nginx, build de Angular para cumplirlas, controles de QA y un test de backend. Fuera de alcance y sin cambios: `src/main` del backend, `SecurityConfig` y filtros de seguridad, Auth y contratos de SEC-SESSION-1D, lógica comercial, DB/Flyway, REST, Storefront y dependencias. Reportes externos, WAF/SIEM, COOP/COEP/CORP y HSTS quedan fuera. Una CSP estricta con nonces o hashes y Trusted Types son mejoras técnicas diferidas, sin fase propia ni fecha (la hoja de ruta congelada no cambia).

## Política

### SPA (HTML, JS, CSS, imágenes y errores que Nginx genera fuera de `/api/`)

Fuente única: `frontend/nginx-security-headers.conf`, copiada a `/etc/nginx/inktoy/` (fuera de `conf.d`, que se incluye a nivel `http` y alcanzaría `/api/`).

```
Content-Security-Policy: default-src 'none'; script-src 'self'; script-src-attr 'none'; style-src 'self' 'unsafe-inline'; img-src 'self'; font-src 'self'; connect-src 'self' blob:; frame-src blob:; worker-src 'none'; object-src 'none'; base-uri 'self'; form-action 'self'; frame-ancestors 'none'
X-Content-Type-Options: nosniff
X-Frame-Options: DENY
Referrer-Policy: same-origin
Permissions-Policy: camera=(), microphone=(), geolocation=(), payment=(), usb=(), serial=(), hid=()
```

Todas con `always`. No hay `Content-Security-Policy-Report-Only`, `report-uri` ni `report-to` (no existe un destino de reportes), ni HSTS, ni `X-Powered-By`. `server_tokens off`.

### API (`/api/`)

`Content-Security-Policy: default-src 'none'; base-uri 'none'; form-action 'none'; frame-ancestors 'none'`, `X-Content-Type-Options: nosniff`, `X-Frame-Options: DENY`, `Referrer-Policy: same-origin`. Nginx es la autoridad de nosniff y `X-Frame-Options` en la frontera: oculta solo la copia idéntica del backend (`proxy_hide_header`) para no duplicarlas. `Cache-Control` del backend se conserva siempre; solo si no trae ninguno, Nginx emite `no-store` (por ejemplo, 413, 502 y 504 generados por Nginx).

### Por directiva

| Directiva | Valor | Motivo |
| --- | --- | --- |
| `default-src` | `'none'` | Todo lo no listado queda denegado. |
| `script-src` | `'self'` | Solo los bundles propios. Sin `'unsafe-inline'`, `'unsafe-eval'`, `'wasm-unsafe-eval'`, `data:` ni `blob:`. |
| `script-src-attr` | `'none'` | Bloquea manejadores en línea (`onclick=…`). |
| `style-src` | `'self' 'unsafe-inline'` | **Excepción.** Angular inserta estilos de componente en ejecución y hay atributos `style` estáticos. No hay excepción para scripts. |
| `img-src`, `font-src` | `'self'` | La SPA y la API comparten origen; no hay orígenes externos. |
| `connect-src` | `'self' blob:` | `blob:` para leer el PDF temporal. |
| `frame-src` | `blob:` | **Excepción.** Vista previa del PDF de la nota interna en un `iframe`. |
| `worker-src` | `'none'` | La generación del PDF no crea ningún Worker (véase abajo). Sin excepción. |
| `object-src` | `'none'` | El visor PDF del navegador funciona sin objetos ni plugins. |
| `base-uri`, `form-action` | `'self'` | |
| `frame-ancestors` | `'none'` | Anti-framing, junto con `X-Frame-Options: DENY`. |

### `worker-src 'none'`: el PDF sin Workers

El candidato anterior llevaba `worker-src blob:` porque, con `'none'`, la nota interna nunca terminaba de generar el PDF (consola: «Creating a worker from 'blob:…' violates … worker-src 'none'»). La corrección elimina la causa en lugar de abrir la política.

- **Causa raíz (leída en el código de `pdfmake` 0.3.13 y medida):** pdfkit decodifica los píxeles de una imagen (fflate asíncrono, en un Worker creado desde un Blob) solo si el PNG tiene canal alfa (tipo de color 4 o 6), transparencia indexada (`tRNS` con paleta) o entrelazado. Un PNG RGB o en grises de 8 bits, sin `tRNS` y sin entrelazar, se incrusta sin decodificar, y un JPEG se incrusta tal cual. Línea base medida: cada generación de PDF (A4, ticket 80 mm y ticket 58 mm) construía exactamente 1 Worker.
- **A4:** lee `assets/images/brand/logo-inktoy-pdf.png` (`NOTE_CONFIG.pdfLogo`), un único activo derivado: el logo oficial compuesto sobre blanco, RGB de 8 bits, sin alfa, sin `tRNS` y sin entrelazar, con las mismas dimensiones (1921×1081) y densidad (28 532 bytes frente a los 37 722 del original). La página del PDF es blanca, así que el resultado es idéntico. El original `logo-inktoy.png` (RGBA, 81,4 % de píxeles totalmente transparentes) no se modificó y sigue usándose en login, layout y en el cálculo del logo térmico.
- **Ticket (80 y 58 mm):** el recorte monocromo que calcula `note-pdf.ts` se exportaba con `canvas.toDataURL("image/png")`, y Chromium siempre exporta ese PNG con canal alfa (medido también con `getContext("2d", { alpha: false })`): con un PNG no hay forma de evitar el Worker. Ahora se exporta como JPEG de calidad 1 (`toDataURL("image/jpeg", 1)`, un único token). Diferencia medida contra el PNG anterior sobre el recorte (1264×393, 496 752 píxeles): máxima 1/255, media 0,0022 y 0 píxeles con diferencia mayor que 8.
- **Sin librerías, dependencias ni herramientas nuevas:** no se cambió pdfmake ni pdfkit, no se parchó `node_modules`, no hay un convertidor de imágenes permanente (el activo se derivó una vez con un script de un solo uso, fuera del repositorio y archivado en la evidencia) y la generación del PDF sigue en el cliente.
- **Guardias permanentes** (`qa:selftest`, spec del navegador y runner de Nginx real): el logo del PDF debe ser RGB sin alfa, sin `tRNS`, sin entrelazado y con las dimensiones del original, y debe seguir siendo, píxel por píxel, el original compuesto sobre blanco (evita que los dos archivos se desincronicen); el runner comprueba además lo que Nginx sirve. El spec cuenta cada `new Worker` y `new SharedWorker` de todos los documentos durante la vista previa, la apertura, la impresión y la descarga (debe ser 0), inspecciona el PDF descargado (tamaño de papel del perfil, una única imagen sin máscara de transparencia y el texto decodificado con el `ToUnicode` de cada fuente) y comprueba que el visor de Chromium presenta el documento (título y recuento de páginas). No basta la existencia del `iframe` ni la firma `%PDF-`.
- **Efecto residual:** un cambio futuro que vuelva a incrustar un PNG con alfa en un PDF deja la nota generando sin fin; los guardias lo detectan (mutantes: logo RGBA y exportación térmica en PNG, ambos detectados). No se debe reabrir `worker-src` como atajo.

### Riesgos residuales de la política

- `style-src 'unsafe-inline'`: permite inyección de CSS (por ejemplo, exfiltración con selectores de atributo, limitada por `img-src 'self'`, `font-src 'self'` y `connect-src`).
- Angular no sanea todas las API del DOM; no hay CSP estricta con nonces o hashes ni Trusted Types.
- CSP no cubre la navegación de nivel superior, `meta refresh` ni las ventanas emergentes abiertas por una página.
- Un XSS con sesión activa sigue pudiendo actuar con la sesión del usuario dentro del origen (R-1 tras 1D).
- `blob:` en `connect-src` y `frame-src` supone confiar en los blobs que crea la propia aplicación.
- El logo térmico se codifica con JPEG de calidad 1 (con pérdida; diferencia máxima medida de 1/255 sobre el recorte monocromo) y el logo del PDF A4 es una copia derivada del original: al cambiar la marca hay que regenerar ambos (la prueba de equivalencia por píxel falla si divergen).
- Una actualización de pdfmake o pdfkit podría cambiar cuándo se decodifican los píxeles; el contador de Workers y la inspección del PDF lo detectan en los gates.

## Matriz de cabeceras efectivas

| Capa y respuesta | CSP | nosniff | X-Frame-Options | Referrer-Policy | Permissions-Policy | Cache-Control |
| --- | --- | --- | --- | --- | --- | --- |
| SPA 200 (HTML, JS, CSS, imágenes), HEAD y fallback | SPA | 1 | DENY | same-origin | sí | `no-cache` en `index.html` y en el fallback |
| SPA 301, 400, 403, 405, 414 generados por Nginx | SPA | 1 | DENY | same-origin | sí | — |
| `/api/` con respuesta del backend (200, 401, 403, 404, 500, 302) | API | 1 (Nginx) | DENY (Nginx) | same-origin | no se emite | la del backend; `no-store` si no trae ninguno |
| `/api/` generado por Nginx (301 de `/api`, 413, 502, 504) | API | 1 | DENY | same-origin | no se emite | `no-store` |
| Backend sin Nginx (`ApiSecurityHeadersIntegrationTest`) | no emite | 1 | DENY | no emite | no emite | la de la aplicación o el trío `no-cache, no-store, max-age=0, must-revalidate` + `Pragma` + `Expires` |
| HSTS | ninguna capa | | | | | |

Spring emite además `X-XSS-Protection: 0` (cabecera heredada, inofensiva). La SPA no puede llevarla; en la API se admite solo como un único `0`.

## Contratos de SEC-SESSION-1D preservados

`Set-Cookie` con sus atributos exactos, `X-Inktoy-Session`, `X-XSRF-TOKEN`, `X-Inktoy-Csrf`, `Origin` y Fetch Metadata hacia el backend, CORS, `Cache-Control` de autenticación, sin compresión de respuestas sensibles y `X-Forwarded-For` sobrescrito con `$remote_addr`. El runner los verifica contra la imagen real; el test de Java los verifica en Spring directo. `SecurityConfig` y los filtros no se modificaron.

## Pruebas y evidencia

Cada nivel prueba una capa distinta y no sustituye a las otras.

| Nivel | Qué prueba | Qué no prueba |
| --- | --- | --- |
| Validadores estáticos y autopruebas (`security-headers.mjs`, `pdf-inspect.cjs`, `security-headers.test.mjs`) | Snippet, `nginx.conf`, Dockerfile, `angular.json` y HTML construido contra un oráculo exacto; el logo del PDF (RGB sin alfa, equivalente por píxel al original); el inspector de PDF con fixtures sintéticos; el destino restringido del runner; mutantes de debilitamiento. | Comportamiento de Nginx o del navegador. |
| `ApiSecurityHeadersIntegrationTest` (Spring directo, PostgreSQL efímero) | Lo que el backend emite en 200, 401, 403, 405, 409, 428, 400 y login fallido; no emite CSP ni HSTS. | Nginx. |
| `verify-nginx-headers.mjs` (imagen oficial de Nginx, backend sintético) | Cabeceras efectivas, errores de Nginx, contratos del proxy, `nginx -T` y el logo del PDF servido sin alfa. | Navegador. |
| `security-headers.no-write.spec.ts` (Chromium completo, build de producción) | CSP aplicada por el navegador, rutas, PDF de la nota interna (A4, ticket 80 y 58 mm, sin Workers y con el PDF inspeccionado), controles negativos y anti-framing. | Firefox, Safari, diálogo de impresión real. |

Los gates Auth y Commercial usan `ng serve`: **no prueban la CSP de Nginx**. El humo combinado de navegador con el backend real no se integró en esta fase: queda para PREPROD-GATE-1.

### Controles negativos

Los estímulos usan señuelos sintéticos en loopback con CORS permisivo que registran cualquier solicitud recibida. No se usa `bypassCSP` ni `page.evaluate` directo para probar el bloqueo de `eval`: cada estímulo carga un script del mismo origen servido para la prueba.

1. **Sin protección, todos los estímulos son efectivos.** Los 25 estímulos (`eval`, `Function`, temporizador con texto, WebAssembly, script y manejador en línea, script externo, `blob:` y `data:` como script, `import()`, imagen externa y `data:`, `background-image`, `fetch`, `sendBeacon`, `iframe` externo, formulario, `object`, `embed`, `base`, worker de `'self'`, de `blob:` y de `data:`, hoja de estilos externa y fuente) alcanzan su efecto. Esto prueba que el estímulo es válido antes de interpretar un bloqueo.
2. **Con la política, se bloquea cada uno con la directiva responsable** (conjunto exacto por caso, `disposition: enforce`), el señuelo recibe 0 solicitudes y la causa es la CSP, no CORS, MIME ni red. Los tres estímulos de worker (`workerSame`, `workerBlob`, `workerData`) se bloquean por `worker-src`; un worker de otro origen lo rechaza todo navegador con o sin política, por lo que no es un estímulo válido.
3. El registro de `securitypolicyviolation` se instala desde el inicio del documento. Los flujos legítimos (shell, login claro y oscuro, dashboard, logout, 56 rutas, PDF en A4, ticket de 80 mm y ticket de 58 mm) terminan con **0 violaciones**.
4. El ERP no puede incrustarse desde otro origen (la página de control sí) por `X-Frame-Options: DENY` y `frame-ancestors 'none'`.

### PDF de la nota interna

Vista previa, apertura, impresión y descarga, en **A4, ticket de 80 mm y ticket de 58 mm** (los tres formatos que ofrece la interfaz), bajo la política y con `worker-src 'none'`. Para cada formato el spec comprueba:

- 0 construcciones de `Worker` o `SharedWorker` en cualquier documento (contador instalado antes de cualquier script) y 0 violaciones CSP.
- La vista previa (`iframe` con `blob:`) la presenta el visor PDF de Chromium completo (`chrome-extension://mhjfbmdgcfjbbpaeojofohoefgiehjai`) con el título del documento y el recuento de páginas esperado; `Abrir PDF` e `Imprimir` abren una ventana que navega al `blob:` y muestra el visor con el mismo recuento de páginas.
- El archivo descargado se inspecciona: papel del perfil (A4 595,28×841,89 pt; 226,77 pt y 164,41 pt de ancho en los tickets), exactamente una imagen incrustada sin máscara de transparencia (A4: Flate RGB sin alfa; tickets: JPEG) y todo el texto esperado (nota, correlativo, artículos, subtotal, total y agradecimiento), decodificado con el `ToUnicode` de cada fuente.

Comparación con el candidato anterior, mismos datos sintéticos y mismo visor: el texto decodificado es idéntico salvo la marca de hora de generación; el tamaño de página, la posición y el tamaño del logo coinciden (A4 `213,25 × 120` pt en `(12,52; 147,52)`; ticket 80 `128 × 39,8` pt; ticket 58 `110 × 34,2` pt); renderizado en Chromium a 1000×1400 px, **el A4 es idéntico píxel por píxel salvo un dígito de la hora de generación y el logo (primeras 260 filas) con diferencia 0**, y los tickets difieren como máximo 1/255 en cualquier canal (0 píxeles con diferencia mayor que 8). El inspector rechaza los PDF del candidato anterior (imagen con máscara de transparencia) y acepta los nuevos.

El Chromium headless por defecto (headless shell) no incluye el visor PDF y no sirve para esta prueba: el spec fija `channel: "chromium"`. El diálogo real de impresión y las impresoras físicas no son verificables sin cabeza. En una ventana abierta el visor puede mostrar el nombre del `blob:` como título, por lo que las ventanas se comprueban por recuento de páginas y el título se exige en la vista previa.

### Mutantes (¿las pruebas detectan un debilitamiento?)

| Campaña | Resultado |
| --- | --- |
| Validadores estáticos (`security-headers.test.mjs`, 79 pruebas) | 33 debilitamientos del snippet de CSP y cabeceras, más mutantes de `nginx.conf`, imagen, build y respuestas: **todos rechazados con el código de la garantía que rompen**. |
| `nginx.conf` real con el runner HTTP (11 mutantes: XFO sin `always`, `unsafe-inline` en scripts, `index.html` sin snippet, copia de XFO del backend, `no-store` duplicado, `server_tokens on`, `location /` con `add_header`, XFO sin re-añadir, XFF acumulado, CSP de API ausente, `proxy_cookie_flags`) | **11/11 detectados**; el control pasa. |
| Política en el navegador, **histórica** (25 variantes S1–S25 del candidato anterior, con `worker-src blob:`: scripts, atributos, `eval`, orígenes, `object`, `base`, `form-action`, `img-src`, `connect-src`, anti-framing, cabecera ausente o solo de reporte, y variantes demasiado restrictivas) | **25/25 detectadas** con el control en 10/10. Es evidencia del candidato anterior: las directivas no modificadas conservan valor y estímulos; las variantes de `worker-src` (S8 y S15) se rehicieron para el candidato corregido (fila siguiente). Cronología: en la primera tanda sobrevivió S17 (`img-src` con `data:` y `https:`) porque el spec no tenía un estímulo `data:`; se añadieron `blobScript`, `dataScript` y `dataImage` y S17 y S22 (`script-src` con `blob:`) se re-ejecutaron con el spec final y fueron detectadas. Las otras 23 se ejecutaron con la versión anterior del spec (sin esos tres estímulos); el spec final solo añade sensibilidad y pasa su control. |
| Política en el navegador, **candidato corregido** (control más 7 variantes sobre el build final y el spec final: `worker-src` con `'self'`, `blob:`, `data:`, `blob: 'self'` y eliminada —cae a `script-src 'self'`—, más las dos variantes demasiado restrictivas que rompen el PDF: `connect-src` sin `blob:` y `frame-src 'none'`) | **7/7 detectadas**, control 11/11. Las variantes de `worker-src` las detectan la comprobación de política del shell y el control negativo con la directiva responsable; las restrictivas, los tres casos de PDF. |
| Activos y exportación (sobre copias del build; no tocan el repositorio) | **2/2 detectados:** (1) el logo del PDF vuelve a ser el RGBA original → los tres casos de PDF fallan (la nota no termina de generar bajo `worker-src 'none'`); (2) el recorte térmico se exporta otra vez como PNG → los dos casos de ticket fallan y el A4 pasa. |
| Destino restringido del runner (9 mutantes: IPv4 privada aceptada, `localhost` aceptado, sin guardia de solo lectura, credenciales aceptadas, https aceptado, consulta/fragmento aceptados, puerto 0 aceptado, `--allow-host` restaurado, caracteres de control aceptados) | **9/9 detectados** por las autopruebas (archivo restaurado y verificado por hash tras cada mutante). |

## Imagen de Nginx

`nginx:1.31.11-alpine@sha256:05bbdd396baa23e1a0d84ea5d8794b5fc2ff3f1039570159041fd859d7fec96e`, fijada por versión y digest en `frontend/Dockerfile` (antes: etiqueta flotante). Procedencia verificada localmente: `RepoDigests` contiene el digest, `linux/amd64`, `nginx version: nginx/1.31.11`. El runner vuelve a comprobar versión y digest. No se actualizaron Node, Java, Angular, pnpm, Playwright ni dependencias. Actualizar el digest es una decisión de mantenimiento aparte.

## CI

El job `frontend` (modo `full`) gana el paso «Verify security headers on real Nginx» (`timeout-minutes: 5`, sin reintentos, sin secretos, permisos del workflow `contents: read`), que reutiliza el build del paso anterior y ejecuta `node e2e/qa/verify-nginx-headers.mjs --dist dist/erp-pos-frontend/browser`. No hay job nuevo, los cuatro required checks no cambian y el clasificador `full`/`docs_only` queda intacto. Descarga la imagen por digest (sin `docker build`) y elimina sus propios contenedores. **Remoto no ejecutado:** se valida por análisis del YAML local; su comportamiento en `ubuntu-latest` (Docker disponible, `pull` por digest) es un gate de CI oficial.

## Destino restringido del runner (sin `--allow-host`)

`verify-nginx-headers.mjs --base-url` es el único modo que se conecta a una pila ya levantada, y solo puede apuntar a una pila local. Se eliminó `--allow-host` (ningún runner ni la CI lo usaban: el paso de CI solo pasa `--dist`) y cualquier bypass equivalente; ahora es un argumento desconocido (`NGINX_HEADERS_ARGUMENT_UNKNOWN`, salida 2) y el runner no conserva ninguna lista de excepciones.

- **Destino:** solo literales de loopback en su forma canónica: `http://127.a.b.c[:puerto]` (octetos decimales sin ceros a la izquierda) o `http://[::1][:puerto]`, con una barra final opcional. Sin credenciales, ruta, consulta ni fragmento. El texto se valida **antes** de construir una URL, de modo que ningún analizador lo reinterprete. Se rechazan nombres (incluido `localhost`, que no se resuelve), IP privadas, de enlace local o de metadatos (`169.254.169.254`), `0.0.0.0`, y toda forma alternativa de una dirección: decimal (`2130706433`), octal, hexadecimal, abreviada (`127.1`), IPv4 mapeada en IPv6, IPv6 larga o en mayúsculas, `@` y barra invertida, `%`, caracteres de control y no ASCII.
- **Protocolo:** solo `http`; `https` se rechaza (`HTTPS_UNSUPPORTED`): el runner no negocia TLS y eso se revisa en PREPROD-GATE-1 contra el perímetro real.
- **Cliente:** una única conexión al destino validado, sin resolver nombres; solo GET y HEAD (el cliente rechaza cualquier otro método antes de conectar, `NGINX_HEADERS_READ_ONLY_TARGET`); `http.request` no sigue redirecciones, de modo que un 302 hacia otro host, otro puerto o una dirección de metadatos termina ahí y nada más recibe una solicitud.
- **Modo efímero (sin cambios de diseño):** puerto publicado solo en `127.0.0.1` (el runner exige que `docker port` lo confirme), contenedores con nombre único y sin `docker compose`, `.env` ni secretos; solo elimina lo que creó.
- **Pruebas** (en `security-headers.test.mjs`, solo con fixtures sintéticos: las direcciones rechazadas no se contactan y los únicos servidores son sockets efímeros en 127.0.0.1): 9 formas aceptadas; 77 entradas rechazadas, cada una con su código (`NOT_AUTHORIZED`, `CREDENTIALS`, `AMBIGUOUS`, `INVALID`, `HTTPS_UNSUPPORTED`); entradas que no son texto; `--allow-host` y variantes como argumento desconocido; el programa sale con código 2 sin ejecutar ninguna comprobación; el cliente rechaza POST, PUT, PATCH, DELETE, OPTIONS, TRACE y CONNECT sin conectar y envía solo GET y HEAD; las redirecciones a otro puerto de loopback, a un nombre externo, a metadatos y relativas no se siguen (el destino alternativo recibe 0 solicitudes); y una pila que no es la SPA termina tras una sola lectura. Nueve mutantes del validador y del cliente se detectan.
- No se hicieron solicitudes reales a staging, producción ni servicios externos.

## Compatibilidad de `optimization.styles.inlineCritical: false`

Comparación del build del baseline (`angular.json` de `master`: críticos en línea, hoja global cargada con `media="print" onload`, sin CSP) frente al candidato (`inlineCritical: false`, cabeceras canónicas), con las mismas fuentes y datos sintéticos, Chromium completo, 1280×800, tema claro y oscuro:

| Escenario | Resultado |
| --- | --- |
| Carga inicial de login, dashboard, POS (chunk diferido) y reportes (chunk diferido), en claro y en oscuro (8 capturas por lado) | Capturas idénticas **píxel por píxel** (diferencia máxima 0 en los 8 pares); mismo fondo, color y tipografía del `body`; la hoja global (80 reglas) cargada en ambos; 0 violaciones CSP en el candidato; el mismo único error de consola en `/reportes/ventas` en ambos lados (preexistente, datos sintéticos vacíos). |
| Hoja de estilos lenta (1,5 s) | Baseline: primer pintado a los 32 ms con solo los estilos críticos en línea; candidato: primer pintado a los 1544 ms, **después** de la llegada de la hoja (1520 ms): no se pinta contenido sin estilos. El coste es esperar a la hoja (15,8 kB sin comprimir, 2,86 kB comprimida; el mismo archivo con el mismo hash en ambos builds), no un parpadeo sin estilos. |
| `index.html` | Baseline 4296 bytes con `<style>` y `onload` en línea (que `script-src-attr 'none'` bloquearía, dejando la hoja en `media="print"`); candidato 454 bytes con `<link rel="stylesheet">` bloqueante. |

No se modificó ningún estilo de producción. Sin una campaña amplia de rendimiento ni de regresión visual: solo lo necesario para aceptar este cambio de build.

## Validación acumulada

Pasada integral única con el **candidato corregido congelado**. Los blobs de los 19 archivos de código del inventario son idénticos antes y después de la pasada (`git hash-object --path`); la documentación se redacta con los resultados y no es entrada de ninguna prueba. Los gates de navegador corrieron en la imagen Linux atestada `inktoy-qaregr1-qa:602f866` (Node v22.23.4, Chromium completo) con el árbol de trabajo superpuesto; **no sustituyen a la CI oficial**.

Origen de cada evidencia: **nueva** (ejecutada sobre el candidato corregido), **reutilizada por blob** (los archivos que determinan el resultado son idénticos a los de la corrida acreditada), **histórica** (del candidato anterior: no se presenta como evidencia del corregido), **solo remota** o **preproducción**.

| Gate | Resultado | Origen |
| --- | --- | --- |
| Backend `./mvnw -o clean verify` (PostgreSQL efímero, solo loopback) | **1239 pruebas, 0 fallos, 0 errores, 0 omitidas** (1235 + 4 de `ApiSecurityHeadersIntegrationTest`) | Reutilizada por blob: ningún archivo de backend cambió desde la corrida acreditada (el test nuevo conserva el blob `33d3324a…`; `src/main` intacto) |
| MONEY-QA-0 (`PosMoneyPrecisionReproductionIntegrationTest`) | 12/12 | Reutilizada por blob (parte del backend) |
| Vitest | 1310/1310 en 59 archivos | Nueva |
| `tsc` de aplicación y de pruebas | sin errores | Nueva |
| `pnpm run build` de producción | OK; el HTML no lleva `<style>` ni `onload`; los 14 archivos de salida son idénticos, por SHA-256, a los del build usado en los gates de navegador | Nueva |
| `qa:selftest` (Linux) | **222/222**, 0 omitidas | Nueva (antes 196/196 con 79 pruebas de `security-headers.test.mjs`: histórica) |
| `e2e:focal:critical` | **52/52** en 6 archivos | Nueva (51 + 1: ticket de 58 mm) |
| `e2e:focal` completo | **262/262** en 8 archivos; 0 faltantes, inesperadas, duplicadas, omitidas o con reintento | Nueva (261 + 1) |
| `e2e:billing-series:ci` | 6/6 | Nueva |
| `e2e:internal-note:ci` | 6/6 | Nueva (el A4 lee `logo-inktoy-pdf.png`; la prueba de fallo de recurso aborta esa ruta) |
| `verify-nginx-headers.mjs` sobre el build final | **PASS, 38 comprobaciones, 0 fallos** (37 + el logo del PDF servido sin alfa); sin contenedores residuales | Nueva |
| Mutantes de `worker-src`, activos y destino del runner | Véase la tabla de mutantes | Nueva |
| Comparación visual de `inlineCritical: false` y del PDF | Véanse sus secciones | Nueva |
| Mutantes de `nginx.conf` con el runner real (11/11) y política del navegador S1–S25 (25/25) | 11/11 y 25/25 | Histórica (`nginx.conf` y las directivas no modificadas no cambiaron; el runner solo ganó una comprobación y la restricción de destino) |

Las 261 identidades focales previas se preservan por identidad (el verificador del inventario informa 0 faltantes y 0 inesperadas) y pasan **bajo la CSP aplicada**; la identidad nueva es «…in ticket 58 mm format». Ninguna aserción se relajó.

Auth y Commercial (gates con PostgreSQL y `ng serve`) no se tocaron y quedan para la CI oficial; como usan `ng serve`, no prueban la CSP de Nginx.

Notas de la ejecución, sin ocultar nada:

- **Backend, primera corrida del Build (evidencia preservada, dos fallos distintos sin causa común demostrada):** con un jar de aislamiento de loopback redundante (el repositorio ya trae `LoopbackOnlyPortBindings`) fallaron (1) `LoopbackOnlyPortBindingsTest`, que rechazó el segundo descriptor SPI (la guardia funcionó como debe: error del arnés, determinista) y (2) `AuthAuditLoggingIntegrationTest.authenticationEventsAreAuditedWithoutSensitiveData` en la aserción de `TOKEN_MISMATCH` (la línea de `SecurityAuditLogger.admissionRejected` se registra en DEBUG). La corrida limpia sin el jar pasó 1239/1239 y esa clase con `ApiSecurityHeadersIntegrationTest` en la misma JVM también pasó. El segundo fallo no se reprodujo y **no se atribuye ni al candidato ni a la infraestructura**: no se modificó Auth, auditoría, sesiones, throttle, filtros ni pruebas históricas, y si reaparece en una corrida requerida o en la CI oficial se diagnosticará antes de autorizar el merge. No se repitió la suite completa del backend porque ningún blob de backend ni su configuración cambió.
- **Host Windows (Node 22.16):** 2 pruebas de `qa-toolchain` fallan por exigir Node 22.23.4; con la cadena de herramientas acreditada (Node 22.23.4) aprueban. En Linux, `qa:selftest` pasa 222/222 tras normalizar a LF los scripts de shell del árbol CRLF dentro del contenedor (artefacto del arnés).
- La CI oficial sigue siendo el gate de integración.

## Archivos fuera del inventario original (justificados)

El candidato tiene 24 rutas: las 19 del Build más las 5 siguientes, necesarias para quitar `worker-src blob:`. Ninguna toca backend, Auth, REST, DB, Flyway ni Storefront.

| Archivo | Justificación |
| --- | --- |
| `frontend/src/assets/images/brand/logo-inktoy-pdf.png` (nuevo) | El único activo derivado autorizado: el logo oficial compuesto sobre blanco, RGB sin alfa. |
| `frontend/src/app/features/sales/internal-note/note-model.ts` | Una constante (`NOTE_CONFIG.pdfLogo`) con la URL del activo. |
| `frontend/src/app/features/sales/internal-note/note-pdf.ts` | El A4 lee el activo derivado y el recorte térmico se exporta como JPEG (dos cambios de una línea). Sin el segundo, los tickets siguen necesitando un Worker (el canvas siempre exporta PNG con alfa). Sin cambios de contenido comercial (importes, cantidades, descuentos, impuestos, correlativos ni reglas). |
| `frontend/e2e/specs/internal-note.no-write.spec.ts` | La prueba «generation resource failure…» abortaba la ruta del logo original; ahora aborta la del logo del PDF (título y aserciones sin cambios). |
| `frontend/e2e/qa/pdf-inspect.cjs` (nuevo) | Inspector de PDF compartido por el spec de Playwright (que se carga como CommonJS y no puede importar un módulo ESM con `import.meta`, como `security-headers.mjs`) y, por reexportación, por el oráculo y sus autopruebas. Es CommonJS a propósito. |

Archivo ya ratificado por el usuario: `frontend/e2e/qa/verify-playwright-report.test.mjs`, un único literal («7 files» → «8 files»); el diff frente al baseline equivale a ese cambio y se conservan la verificación exacta de identidad, la detección de ausentes, inesperadas y duplicadas, el rechazo de omitidas, fallidas y con reintento y la detección de sustituciones con totales constantes.

## Hallazgos fuera de alcance (no corregidos)

| Hallazgo | Severidad | Acción sugerida |
| --- | --- | --- |
| El fallback de la SPA responde 200 `index.html` para un chunk inexistente. | Baja | Evaluar `try_files` por tipo de recurso al desplegar. |
| `X-Forwarded-Proto $scheme` dirá `http` detrás de un perímetro que termina TLS. | Media (preproducción) | PREPROD-GATE-1: cabeceras reenviadas confiables. |
| `client_max_body_size` por defecto de 1 MB: Nginx responde 413 a cuerpos mayores (ahora con las cabeceras de API). | Baja | Revisar si hay cargas mayores. |
| `proxy_set_header Host $host` no conserva el puerto. | Baja | Revisar en preproducción. |
| Una ruta inexistente con sesión responde 500 (R-14, preexistente). | Baja | MAINT-QUALITY-1. |
| Spring emite `X-XSS-Protection: 0`. | Informativa | Ninguna. |
| Los errores 400 y 414 de nivel `server` no llevan `no-store` (solo los de `/api/`). | Baja | Ninguna necesaria: no hay datos sensibles. |
| Dos pruebas de `qa-toolchain` fallan con Node 22.16 del anfitrión (exigen 22.23.4); con la cadena de herramientas acreditada aprueban. | Entorno | Ejecutar con la cadena de herramientas verificada. |

## T4 — arnés H-2 y regresión de concurrencia (corrección posmerge, 2026-12-13)

La CI posmerge del PR #97 (run `49158178557`, job `e2e-auth`) falló en la prueba 3 de `session-h2-logout.no-write.spec.ts` con un `QA_NO_WRITE_OR_AUTH_VIOLATION` genérico. Este apartado separa cinco cosas que **no** deben confundirse.

| Concepto | Estado |
| --- | --- |
| **Mecanismo de concurrencia reproducido** | Reproducido 3/3 en laboratorio (campaña diagnóstica final): si la respuesta de logout, ya revocada en el servidor, llega tarde y borra la cookie compartida mientras la verificación `GET /auth/me` del propio tablero está respondida pero sin entregar, las seis primeras lecturas del tablero salen sin credencial, el servidor responde 401 (otras se cancelan en el navegador antes de recibir respuesta), la aplicación retira la sesión y vuelve a `/login`. Sin escrituras, sin adopción de identidad. |
| **Defecto de secuenciación del arnés** | La prueba 3 liberaba la respuesta de logout retenida sin esperar a que el tablero de la sesión nueva terminara sus lecturas iniciales: la ventana de la carrera quedaba abierta de forma no determinista. |
| **Corrección aplicada** | La prueba 3 (título intacto, todas sus aserciones de seguridad intactas) espera ahora, con eventos y sin temporizadores, a que el tablero de A y el de B alcancen un estado terminal (`dashboardReady`) antes de liberar `holdLogout`. |
| **Regresión permanente** | Prueba nueva en el gate H-2 que **ejecuta a propósito** la ventana con el proxy de barrera y sin tocar cookies ni simular 401 (secuencia abajo). |
| **Causa histórica de la CI** | **Sin atribución concluyente.** Que la regresión y la corrección pasen no explica el fallo del run `49158178557`: es una hipótesis compatible, no una causa demostrada. La evidencia del fallo original se conserva. |

### Regresión permanente (gate H-2)

Secuencia determinista (cada paso espera un evento observable, no un tiempo): (1) sesión vieja en la pestaña A con su tablero terminado; (2) logout con la respuesta retenida tras la revocación en el servidor; (3) sesión nueva en la pestaña B; (4) se deja terminar la verificación inicial de `LayoutComponent` (1.ª `auth/me`; `roleGuard` no verifica en `/dashboard`); (5) se retiene la respuesta correcta de la `auth/me` del propio tablero (2.ª); (6) se comprueba que las lecturas del tablero aún no han empezado; (7) se libera la respuesta tardía de logout; (8) se comprueba que la cookie compartida desapareció; (9) se libera la `auth/me` retenida; (10) se observan lecturas, respuestas y cancelaciones; (11) se verifica el comportamiento seguro y el retiro de la vista obsoleta. La identificación de cada `auth/me` se confirma por pestaña y por estados observables, no solo por orden.

Garantías que la prueba afirma con hechos observados (nunca literales): sesión vieja revocada (401); sesión nueva viva en el servidor (200, huérfana hasta su caducidad: riesgo residual ya identificado); navegador sin cookie recibe 401; sin lecturas fuera de las seis rutas, sin repeticiones, sin éxito sin credencial, sin credencial en la red; vista de B retirada (/login, sin tablero, sin marcador, sin tarjetas); sin adopción de identidad en A; sin escrituras comerciales. Si el producto cancelara todas las lecturas sin responder, la prueba lo acepta siempre que la ventana se haya ejercido de verdad; no fuerza ningún 401 ni fija su número (la ejecución oficial registró `reads=6 answered401=3 cancelled=3 recognised=3`).

### Tratamiento contextual del 401 transitorio (`TransitionGuard`)

No se amplía ninguna lista de estados tolerados ni se crea un modo general (`relaxed.reads` no interviene). Un 401 se reconoce como transitorio solo si se cumplen **a la vez**: ventana abierta por el escenario autorizado (`H2_LATE_LOGOUT_DASHBOARD_READS`); solicitud creada con la ventana abierta y en la pestaña de la ventana; GET; una de las seis rutas del escenario; primera respuesta de esa ruta; cookie ausente **en el cable** (`request.headerValue`; la evidencia desconocida nunca cuenta como «sin credencial»); cabeceras de aislamiento válidas; y apertura solo con una respuesta de logout 2xx entregada y la cookie de sesión ausente del jar. Cualquier respuesta sin credencial distinta de 401 se añade a las rechazadas (ni éxito ni 403/500 pasan). El resultado se registra como evidencia (`recognised`), la ventana se cierra antes del veredicto y el teardown espera los juicios pendientes y registra `QA_TRANSITION_WINDOW_OPEN` si quedó abierta. Por defecto sigue siendo fail-closed.

### Controles negativos y mutación focal

Pruebas de seguridad nuevas (SAFETY 23 → 31): 401 fuera de ventana, de otra pestaña, de otra ruta, de una solicitud anterior y reintentos; 403/500/200/404 sin credencial, 401 con cookie o con evidencia desconocida, sondeo que falla, cabeceras de aislamiento ausentes o erróneas, escrituras, ventana abandonada; precondiciones de apertura; evidencia de cable contra un servidor sintético; tráfico de pestaña (respondidas, canceladas y pendientes); matriz de hechos de la regresión (cada propiedad falla por sí sola); y un contrato estático del orden causal del escenario (sin literales de hechos, sin temporizadores, ventana abierta tras la causa y cerrada antes del veredicto). Mutación focal (distinta de las 12 históricas): 56 mutantes (guardia 16, fixture 3, rastreador y aserciones 17, hechos de la ventana 10, escenario 10), 54 muertos por las pruebas de seguridad nuevas; 2 no muertos y justificados: la comprobación de ruta se hace en dos puntos (registro y reconocimiento), por lo que quitar solo uno es redundante y quitar ambos muere; y el filtro de método del reconocimiento es equivalente (el registro solo admite GET y la guardia deniega antes cualquier escritura).

### Resultados locales del candidato congelado

Evidencia sobre el candidato congelado (blobs de los siete archivos verificados idénticos antes y después), entorno efímero y datos sintéticos, Node 22.23.4:

- **Gate Auth oficial completo** (runner `qa-toolchain.mjs launch auth`, 303 s, salida 0): `5 PASS / 0 FAIL / 0 SKIPPED; setup 1 PASS; safety 31 PASS; hypotheses 19 PASS`; aislamiento y limpieza PASS. Identidades preservadas por título: SAFETY 19 del baseline + 4 de la instrumentación + 8 de la regresión = 31 (las 19 históricas intactas); hypotheses 18 + la regresión = 19.
- **Pasada focal previa** de las dos escenas H-2 modificadas y repetición ×6 en el runner oficial (aislada, solo escenas H-2 tras la fase de seguridad): 12/12 PASS. La regresión registró siempre 6 lecturas, con 2–4 respuestas 401 y el resto cancelado en el navegador (`recognised` coincide con los 401 respondidos): el número de 401 no se fija.
- **Autopruebas del runner** (Node 22.23.4): `qa-toolchain.test.mjs` 7/7; `verify-playwright-report.test.mjs` 26/26. (Node 22.16 del anfitrión falla 2 pruebas de `qa-toolchain` por entorno, como ya constaba.)
- **Tipado** (`tsc --noEmit` sobre `frontend/e2e/**/*.ts` con la configuración estricta del repo; el repositorio no tipa `e2e` en su mecanismo): 43 errores preexistentes en HEAD y 43 en el candidato, con el mismo conjunto normalizado (diff vacío): ninguno introducido.
- **No ejecutado, por no estar afectado:** backend, Vitest, PDF, Nginx, Commercial y campañas históricas.

### Alcance de archivos de esta corrección

Los cinco archivos de la instrumentación (`network-write.guard.ts`, `barrier-fixtures.ts`, `test-fixtures.ts`, `no-write-safety.spec.ts`, `safety-policy.cjs`), `session-h2-logout.no-write.spec.ts` y **un archivo nuevo**, `frontend/e2e/helpers/h2-transition.ts` (rastreador de tráfico por pestaña y afirmaciones puras de hechos): lo comparten el escenario H-2 y los controles negativos de la suite de seguridad, y un archivo de especificación no puede importarse desde otro. Sin código productivo, backend, Auth, guards, `LayoutComponent`, `DashboardComponent`, CSP, Nginx ni PDF.

**Riesgo residual (identificado, no corregido aquí):** la sesión nueva queda viva en el servidor tras perder su cookie hasta su caducidad (contrato de SEC-SESSION-1D intacto). Los escenarios 2, 3A y 4 comparten el patrón «login → URL del tablero → logout»; no hay evidencia de una carrera equivalente allí y no se tocaron.

## T4 — corrección focal de la sincronización del logout (2026-12-13)

La CI posmerge del PR #98 (run `49191277823`, push en `master`, SHA `7f423c37c74e0c9d1f3ae33ae2b44539eeaa16d3`, job `e2e-auth`) falló con `QA_TRANSITION_NO_LOGOUT_ANSWER` en la regresión permanente de H-2 tras `SAFETY PASS: 31`. Este apartado separa seis cosas que **no** deben confundirse:

| Concepto | Estado |
| --- | --- |
| **Incidente original** | Run `49158178557` (posmerge del PR #97, prueba 3 de H-2 logout). Causa histórica **sin atribución concluyente** (ver el apartado anterior). |
| **Incidente posterior** | Run `49191277823` (posmerge del PR #98). Fallo cerrado del arnés: ningún dato de negocio, escritura ni identidad adoptada. No se reprodujo en laboratorio. |
| **Deficiencia identificada** | `TransitionGuard.open()` exigía un contador global de respuestas de logout incrementado por un listener de `response`; la regresión esperaba solo a que el cookie jar quedara en 0 y abría de inmediato. Entre «la cookie desaparece» y «el guardia registra la respuesta» no había sincronización, y el contador no estaba ligado a la solicitud de logout del escenario (lo satisfacía cualquier respuesta de logout anterior o de otra pestaña). Demostrado por lectura de código; en el navegador local la cookie se observa vacía **antes** de que el guardia registre la respuesta (`logout-order=cookie-first` en 6/6 ejecuciones oficiales de la regresión). |
| **Mecanismo corregido** | Evidencia causal única ligada a la solicitud (abajo), esperada por eventos, en el orden que sea. |
| **Validación del mecanismo** | Controles deterministas de ambos órdenes, negativos y mutaciones focales (abajo) y gate Auth oficial sobre el candidato congelado. |
| **Causa histórica de la CI** | **No confirmada.** Los órdenes se acreditan con controles sintéticos y con el navegador real; no se afirma haber reproducido el fallo de la CI. |

### Mecanismo

- `TransitionGuard.expectLogout(page)` se arma **antes** de la operación (antes de retener y de provocar el logout). Liga la **primera** solicitud `POST` al logout autorizado (origen QA, ruta exacta, sin `userinfo`, consulta ni fragmento) creada en la pestaña de la expectativa después de armarla; una segunda hace la evidencia **ambigua** y nunca la sustituye. Es de un solo uso.
- La respuesta se registra solo si `response.request()` **es** esa solicitud (identidad, no URL ni contador) y se evalúan una vez: estado esperado (204), ruta/método/origen exactos y cabeceras de aislamiento QA (`ok|wrong|missing`).
- `open(escenario, página, logout, plazo)` espera la promesa de esa expectativa; un plazo acotado sirve solo para **fallar** (`QA_TRANSITION_SYNC_TIMEOUT bound=<bool> ambiguous=<bool>`), nunca para abrir. Abre solo con respuesta registrada válida **y** cookie ausente del jar; con cualquier otra cosa falla cerrado (`QA_TRANSITION_LOGOUT_NOT_OBSERVED`, `QA_TRANSITION_LOGOUT_INVALID status= exact= headers= ambiguous=`, `QA_TRANSITION_LOGOUT_USED`, `QA_TRANSITION_COOKIE_PRESENT`, `QA_TRANSITION_SCENARIO_REJECTED`, `QA_TRANSITION_ALREADY_OPEN`).
- La regresión comprueba además, con hechos observados, que la `auth/me` retenida del tablero de B seguía retenida al abrir (`DASHBOARD_ANSWER_RELEASED`), que el logout fue observado (`LOGOUT_NOT_OBSERVED`) y que fue el válido (`LOGOUT_INVALID`).
- Limpieza: el cierre del fixture cancela expectativas sin usar (no es infracción) y `dispose()` retira los listeners; los temporizadores del plazo se limpian siempre.
- Diagnóstico seguro: solo categorías, estados HTTP, booleanos y orden relativo (`logout-order=answer-first|cookie-first` en la anotación de la regresión). Sin cookies, valores de cabeceras, URLs completas ni cuerpos.
- No se tocó `claim`/`judge`, ni listas de rutas, métodos, estados tolerados o ventanas, ni código productivo.

### Controles deterministas (SAFETY 31 → 36)

Cinco pruebas de seguridad nuevas (cuatro de sincronización del logout y una de juicios asíncronos, ver abajo), con rutas sintéticas controladas por promesas (sin temporizadores ni esperas arbitrarias): (1) los dos órdenes: respuesta registrada antes que la cookie borrada, cookie borrada antes que la respuesta (con `open()` pendiente que **no** abre hasta recibir la respuesta) y respuesta ya registrada al empezar la comprobación, más la respuesta real que borra la cookie; (2) causalidad: sin respuesta, solicitud sin respuesta, respuesta anterior al escenario, logout de otra pestaña, logout anterior cuya respuesta llega después, logout repetido (ambiguo), expectativa de otro guardia, cancelada y gastada; (3) respuesta no exacta: estados 200/401/500, cabeceras ausentes o erróneas y cookie aún presente; (4) limpieza: cancelación, `finish`, `dispose` (cuenta de listeners), sin rechazos no manejados. Se actualizaron la matriz de hechos y el contrato estático del orden causal de la regresión. Estos controles acreditan **posibles** órdenes de eventos; no son una reproducción del incidente histórico.

### Juicios asíncronos de la ventana (comprobación preventiva)

**Hallazgo:** `TransitionGuard.judge()` calcula cada juicio en una promesa propia (espera la sonda de cookie del cable) que registra en `judging`; `PageTraffic.settled()` espera solo las sondas de la pestaña, independientes de las del guardia. El listener de contexto (que reclama y juzga) se ejecuta síncronamente antes que el de la página (el cliente de Playwright emite primero `BrowserContext.Response` y después `Page.Response`), así que el juicio siempre está registrado cuando el tráfico ve la respuesta, pero **no hay garantía de que haya terminado** cuando `traffic.settled()` resuelve. La regresión podía leer `transition.recognised` incompleto antes de construir `OutcomeFacts` (fallo cerrado por inconsistencia, no fuga; el teardown ya esperaba los juicios con `finish()`). Identificado por inspección estática; **no reproducido ni atribuido como causa de los incidentes históricos**.

**Corrección mínima:** `TransitionGuard.judged(plazo)` reutiliza el mismo conjunto `judging` que espera `finish()`: espera a todos los juicios iniciados (y los iniciados durante la espera) y falla con `QA_TRANSITION_JUDGMENT_TIMEOUT pending=<n>` si alguno no termina (el plazo acota el fallo, nunca sustituye la espera). No cierra la ventana, no reclama ni amplía nada. La regresión espera `traffic.settled()`, después `await transition.judged()` y solo entonces cierra la ventana y lee la evidencia. El contrato del teardown (`finish`, `dispose`, ventana abierta = infracción) no cambia; la promesa derivada de cada juicio ya no puede quedar como rechazo no gestionado.

**Control (1 prueba de seguridad, SAFETY 35 → 36):** sondas retenidas por ruta, sin temporizadores: (1) el guardia termina antes que el tráfico de la pestaña; (2) el tráfico termina antes que el guardia (el estado que leería el orden anterior: evidencia incompleta; `judged()` espera y la ventana sigue siendo la que reclamó); (3) tres juicios que terminan en orden distinto; (4) un juicio pendiente que detecta una infracción real (credencial en el cable y sonda que falla) y queda registrada antes de que termine la espera; (5) otra pestaña, otra ruta y un reintento siguen siendo infracciones y la espera no amplía la ventana; (6) un juicio que no termina es un fallo acotado que no cierra la ventana ni deja rechazos sin gestionar. El contrato estático exige `await transition.judged()` entre `traffic.settled()` y `transition.close()`.

### Mutaciones focales

30 mutantes del mecanismo nuevo (reintroducir la dependencia de orden, quitar la espera, aceptar cualquier respuesta o la de otra pestaña, ignorar ambigüedad, estado, cabeceras o cookie, no marcar uso, no limpiar, abrir antes de la evidencia, armar tras la operación, hechos literales) y 2 de los preservados del PR #98 cuyo texto cambió y 10 de la espera de juicios (no esperar, esperar una sola vez, sin plazo, plazo que miente, plazo que cierra la ventana, ampliar la ventana, juicio fallido omitido, regresión sin espera, cierre antes de la espera, espera sin `await`): 41 muertos, 1 supervivencia justificada (S8: `!summary.exact` es inalcanzable porque el listener solo liga solicitudes POST a la dirección autorizada exacta, es defensa en profundidad). Los 56 mutantes del PR #98 se reejecutaron: 51 muertos, 5 no muertos (2 ya justificados antes —G2/G3, defensa en profundidad— y 3 con ancla cambiada, cubiertos por S1/S2/S21 y P3b/P7b). La tabla completa está en el respaldo.

### Rectificaciones documentales

Se retiran dos afirmaciones que ya se habían retirado en la publicación del PR #97 y habían quedado en este documento: (1) el desglose «116 + 105 + 1» de `qa:selftest` (no estaba acreditado en los registros; se conserva el total 222/222 y 0 omitidas); (2) que los dos fallos de `qa-toolchain` con Node 22.16 se reprodujeran también sobre un `git archive` del baseline (esa ejecución no se realizó; no se ha repetido para acreditarla). Se conserva lo acreditado: las dos pruebas fallan con Node 22.16, el toolchain exige Node 22.23.4 y con el toolchain acreditado aprueban.

### Resultados locales del candidato congelado

Evidencia sobre el candidato congelado (blobs de los seis archivos idénticos antes y después del gate y byte a byte con la copia que ejecutó el runner), entorno efímero y datos sintéticos, Node 22.23.4:

- **Gate Auth oficial completo** (runner `qa-toolchain.mjs launch auth`, 275 s, salida 0; segundo gate completo, sobre el candidato final con la espera de juicios; el primero, de 249 s, validó el candidato anterior y no se presenta como evidencia del actual): `5 PASS / 0 FAIL / 0 SKIPPED; setup 1 PASS; safety 36 PASS; hypotheses 19 PASS`; aislamiento y limpieza PASS. Identidades preservadas por título: SAFETY 31 anteriores + 5 nuevas = 36; hypotheses 19 (el título de la regresión no cambia).
- **Pasada focal previa** de las dos escenas H-2 en el runner oficial (aislada tras la fase de seguridad, ×6): 12/12 PASS; la regresión registró siempre `logout-order=cookie-first` (la cookie se observa vacía antes de que el guardia registre la respuesta) y 6 lecturas, con 1–5 respuestas 401 y el resto cancelado en el navegador: el número de 401 no se fija.
- **Controles sintéticos locales:** las 13 pruebas afectadas pasaron 20/20 ejecuciones consecutivas del candidato final (25/25 antes de añadir la espera de juicios) tras corregir una carrera del propio control de «logout repetido» (esperaba solo a la primera solicitud; ahora ambas solicitudes alcanzan su ruta antes de entregar respuesta alguna), detectada al ver 1 fallo en 3 ejecuciones del conjunto y 2 en 8 del control aislado.
- **Autopruebas del runner** (Node 22.23.4): `qa-toolchain.test.mjs` 7/7; `verify-playwright-report.test.mjs` 26/26.
- **Tipado** (`tsc --noEmit` sobre `frontend/e2e/**/*.ts`, configuración estricta del repo, que no tipa `e2e` en su mecanismo): 41 errores preexistentes en `master` (`7f423c3`) y 41 en el candidato, mismo conjunto normalizado (diff vacío): ninguno introducido.
- **No ejecutado, por no estar afectado:** backend, Vitest, PDF, Nginx, Commercial y campañas históricas. Sin campañas de repetición aleatoria para la intermitencia: la confianza se apoya en los controles deterministas de orden.

### Alcance de archivos de esta corrección

`frontend/e2e/guards/network-write.guard.ts`, `frontend/e2e/fixtures/barrier-fixtures.ts`, `frontend/e2e/helpers/h2-transition.ts`, `frontend/e2e/specs/no-write/session-h2-logout.no-write.spec.ts`, `frontend/e2e/specs/safety/no-write-safety.spec.ts` y `frontend/e2e/qa/safety-policy.cjs` (solo el recuento `SAFETY_TESTS` 31 → 36 y su comentario), más esta documentación. Sin archivos nuevos, dependencias, código productivo, backend, Auth, guards de la aplicación, CSP, Nginx, PDF ni Storefront.

**Riesgos residuales:** la causa histórica de los dos fallos de CI sigue sin confirmarse; la confianza se apoya en controles deterministas y en el gate oficial, no en repeticiones aleatorias; el comportamiento en el runner Linux de CI se verá solo en la CI del PR y en la posmerge. El riesgo residual de la sesión nueva viva en el servidor (SEC-SESSION-1D) no cambia.

## Cierre: CI oficial y T4 (2026-12-14)

| PR | Head publicado | SHA integrado en `master` | CI premerge (PR) | CI posmerge (push a `master`) |
| --- | --- | --- | --- | --- |
| #97 | `f64b7e33d2634fe1df08dc08d207689a09d18427` | `fe29719562f5d1bc4891a02f3e6375438d7c22b5` | 49152685762 (success) | 49158178557 (failure: gate Auth, prueba 3 de H-2; causa sin atribuir) |
| #98 | `2f5ebd63515b25e32b603aef8a8a049a95311383` | `7f423c37c74e0c9d1f3ae33ae2b44539eeaa16d3` | 49189542908 (success) | 49191277823 (failure: `QA_TRANSITION_NO_LOGOUT_ANSWER`; corregido en #99) |
| #99 | `875c8fb6ba7f20d6e4b5cafb149f27b0d6f75475` | `82ca83f1a840cdd04cdb28744f9040fe84cc7e98` | 49222864874 (success) | 49224292027 (failure en los intentos 1 y 2: bootstrap de Maven de `e2e-commercial` con HTTP 429; Commercial no se ejecutó) |
| #100 | `c47bdab1d03209d623225a52c8d3ce07d9877d49` | `fef3e7fe8c8f620548298f11583fdc314a5e4a09` | 49378008107 (success) | 49380089626 (success, intento 1, sin rerun) |

Gates efectivos (idénticos en la CI del PR #100 y en la posmerge sobre `fef3e7f`): `backend`, `frontend`, `e2e-auth` y `e2e-commercial` en success; paso «Verify security headers on real Nginx» en success; Auth `5 PASS / 0 FAIL / 0 SKIPPED; setup 1 PASS; safety 36 PASS; hypotheses 19 PASS` (H-1 y H-2, con la regresión permanente de H-2 dentro del inventario del gate; el log oficial agrega el total y no la nombra por separado); Commercial `10/10 tests PASS`; limpieza de los entornos aislados PASS en ambos gates. `qa:selftest` (frontend): **263 pruebas, 262 aprobadas, 1 omitida, 0 fallidas** en cada ejecución; la única omisión es el control de propietario ajeno de las autopruebas de Maven, que exige root y fue acreditado localmente (72/72 en Ubuntu 24.04 y 26.04 como root); **no se presenta como ejecutado en CI**.

**T4 PASS:** CI posmerge 49380089626 sobre el SHA técnico `fef3e7fe8c8f620548298f11583fdc314a5e4a09` (push a `master`, clasificación `full`, resultado global success), con Commercial efectivamente ejecutado. El run 49224292027 mantiene sus dos intentos fallidos y no se reejecutó. Revisión de Codex completada sobre `c47bdab` sin hallazgos (no constituye una auditoría de seguridad independiente), Qodana en success, cero conversaciones, protecciones intactas. La evidencia de la caché de Maven está en [la QA de la caché verificada](SEC_HEADERS_1_T4_MAVEN_CACHE_QA.md). Riesgos residuales aceptados solo para integración y cierre: ver [CURRENT_STATUS](../ai/CURRENT_STATUS.md). PREPROD-GATE-1 conserva todas sus obligaciones.

## Gates pendientes y límites (históricos; resueltos o trasladados en el cierre de 2026-12-14)

- **Remotos:** push y PR autorizados por separado, CI oficial con los cuatro required checks (incluido el paso nuevo), revisión y verificación posmerge. CI verde no autoriza merge.
- **PREPROD-GATE-1:** TLS, HSTS (sin `includeSubDomains` ni `preload` automáticos), redirección HTTP→HTTPS, responsabilidad y duplicados del perímetro, cabeceras reenviadas confiables, Firefox, Safari, impresoras físicas y humo combinado con el backend real.
- **Mejoras técnicas diferidas (sin fase propia ni fecha; no alteran la hoja de ruta congelada):** CSP estricta con nonces o hashes y Trusted Types, y retirar `'unsafe-inline'` de `style-src`.
- Un `Content-Security-Policy` bloquea con el candidato; no hay modo de solo reporte ni destino de reportes. Ante una regresión del navegador, la señal es la consola y los gates, no un informe.

## Estrategia de reversión controlada (documentada, no ejecutada)

El cambio es de configuración e imagen del frontend: no toca base de datos, Flyway, backend ni sesiones.

1. **Detección:** violaciones CSP en consola de un flujo legítimo, el PDF de la nota que no termina o un fallo del paso de Nginx en CI.
2. **Reversión:** redesplegar la imagen anterior del frontend (conservar el digest previo antes de promover la nueva). Si solo falla una directiva, corregirla en el snippet único y volver a pasar los gates, sin crear excepciones de scripts.
3. **Efecto de volver atrás:** se pierde la CSP, `Referrer-Policy` y `Permissions-Policy`, y `/api/` deja de llevar la política de API; se conserva lo que ya aplicaba el baseline (`nosniff` y `frame-ancestors 'none'`). Debe registrarse como degradación consciente.
4. **Verificación tras la reversión:** humo de login, POS, nota interna con PDF y `curl -I` de `/` y `/api/v1/health`; no se vuelve a abrir la exposición sin decisión explícita.
5. **No se aprueba** relajar `script-src` (`'unsafe-inline'`, `'unsafe-eval'`, comodines) como atajo de reversión.
