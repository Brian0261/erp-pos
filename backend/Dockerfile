# PREPROD-GATE-1 P1. Imagen del backend: bases fijadas por digest, ejecucion sin root y metadatos OCI de procedencia.
#
# - Las bases (JDK de compilacion y JRE de ejecucion) se fijan por digest del indice multi-arquitectura. Actualizarlas es un
#   cambio explicito y revisable (mismo criterio que la imagen de Nginx del frontend).
# - La compilacion ocurre FUERA del VPS (`deploy/production/scripts/build-release.sh`); el VPS solo recibe la imagen terminada
#   por digest. `SOURCE_DATE_EPOCH` fija las marcas de tiempo del JAR (`project.build.outputTimestamp`, sin tocar el pom).
# - Identidad del artefacto: el digest de la imagen. `VCS_REF`/`SOURCE_TREE` son solo etiquetas OCI (el commit no puede contener
#   el digest de lo que produce: no hay referencia circular). El manifiesto de la version vive fuera del repositorio.
# - Sin banderas de JVM aqui: los limites productivos llegan por `JAVA_TOOL_OPTIONS` desde el compose de despliegue, de modo que
#   el comportamiento local no cambia.
FROM eclipse-temurin:17-jdk-jammy@sha256:163b4478e9f04b27dfa6e0c598fe27727b7bf79b75acd2638cff9d264c258735 AS build
WORKDIR /app
# Maven se obtiene en su propia capa y con la misma via que la CI (`INKTOY_MAVEN_CI=1`: mvnw + download-ci.sh): solo Maven Central por HTTPS, hasta
# seis intentos acotados ante errores transitorios (408/429/5xx, tiempo agotado), SHA-256 fijado en maven-wrapper.properties antes de extraer y
# eventos MAVEN_BOOTSTRAP con el codigo HTTP. La capa depende solo del envoltorio: con cache disponible no se descarga de nuevo. La variante por
# defecto del envoltorio (`wget --quiet`, un intento) hizo fallar la construccion sin dejar la causa (runs 51134028007 y 51140816006).
ENV INKTOY_MAVEN_CI=1 MAVEN_USER_HOME=/opt/maven-wrapper
COPY mvnw ./
COPY .mvn/ .mvn/
RUN ./mvnw --version
ARG SOURCE_DATE_EPOCH=1704067200
COPY . .
RUN --mount=type=cache,target=/root/.m2 \
    ./mvnw -q -DskipTests "-Dproject.build.outputTimestamp=${SOURCE_DATE_EPOCH}" clean package

FROM eclipse-temurin:17-jre-jammy@sha256:5a08413e590b6e5a47435cd77447bd965c76317a627dcc9b8239a43db5bde096
ARG VCS_REF=unknown
ARG SOURCE_TREE=unknown
LABEL org.opencontainers.image.title="inktoy-backend" \
      org.opencontainers.image.source="https://github.com/Brian0261/erp-pos" \
      org.opencontainers.image.revision="${VCS_REF}" \
      com.inktoy.source-tree="${SOURCE_TREE}"
# Usuario de sistema sin shell ni home: el proceso no es root y no puede escribir en la imagen (el JAR es de solo lectura).
RUN groupadd --system --gid 10001 inktoy \
    && useradd --system --uid 10001 --gid 10001 --no-create-home --home-dir /nonexistent --shell /usr/sbin/nologin inktoy
WORKDIR /opt/app
COPY --from=build --chown=root:root --chmod=0444 /app/target/backend-0.0.1-SNAPSHOT.jar app.jar
USER 10001:10001
EXPOSE 8080
ENTRYPOINT ["java", "-jar", "/opt/app/app.jar"]
