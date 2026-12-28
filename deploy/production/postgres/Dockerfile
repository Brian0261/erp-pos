# PREPROD-GATE-1 P1 (B3). PostgreSQL 16 productivo: la imagen oficial (Debian 13 "trixie"/glibc, fijada por digest) mas pgBackRest.
#
# - Debian y no Alpine a proposito: pgBackRest y la recuperacion fisica entre hosts (EC2, otro VPS, servidor propio) exigen el mismo
#   motor y la misma familia de libc. La base de datos productiva se instala LIMPIA (nunca se importa la base de desarrollo de Alpine) y usa
#   la collation `C.UTF-8`: su ORDEN es por codigo de caracter (estable), pero `lower()`/`upper()` y las clases de caracteres (p. ej. los
#   indices `LOWER(name)`) salen de las tablas de glibc, que cambian entre versiones, y PostgreSQL NO avisa de ese cambio para `C.UTF-8`.
#   Por eso la recuperacion fisica (pgBackRest/PITR) se hace con la MISMA familia de imagen (mismo digest o su sucesora de Debian 13, glibc 2.41)
#   y el paso entre Debian 12 y Debian 13 es por restauracion LOGICA (docs/deployment/PREPROD_VPS_RUNBOOK.md, 7.1).
# - La version de pgBackRest se fija; el digest de ESTA imagen es la identidad que se despliega y se conserva para restaurar.
#
# Base Debian 13 (B3, 2026-12-18; medicion y matriz de garantias en docs/qa/PREPROD_GATE_1_QA.md, seccion B3):
# - `passwd` y `login.defs` se fijan por version EXACTA a la revision de seguridad de `trixie-security` (la base trae 1:4.17.4-2), con el
#   mismo criterio que pgBackRest: si Debian publica una revision posterior y retira esta, la construccion FALLA de forma visible en lugar de
#   derivar en silencio; entonces se revisan los pines. Los pines de Debian 12 de `zlib1g`, `libpam*` y `login` ya no se necesitan: sus
#   avisos HIGH/CRITICAL no figuran en la base Trixie medida (B3).
# - `gosu` se RETIRA: solo lo invoca `docker-entrypoint.sh` cuando el contenedor arranca como root, y esta imagen no arranca como
#   root (`USER postgres` aqui y `user: "999:999"` en el compose productivo). Retirarlo es "fail-closed": un arranque accidental como
#   root termina con "gosu: not found" en vez de operar con privilegios.
# - GnuPG (`gnupg`, `gpg*`, `dirmngr`, ...) se RETIRA con sus bibliotecas exclusivas: la imagen no lo usa en ejecucion. `apt` verifica las
#   firmas de los repositorios con `sqv` (Sequoia), que NO se toca; el `test -x /usr/bin/sqv` hace fallar la construccion si eso cambia.
# - Material `snakeoil` de Debian: lo GENERA el postinst del paquete `ssl-cert` al construir la imagen base (ningun paquete lo distribuye) y su
#   clave privada viaja en una capa de la base publica; ningun componente de esta imagen lo usa (el TLS de PostgreSQL usa
#   /run/inktoy/pg-tls). Se retiran del sistema de archivos FINAL la clave, el certificado y su enlace de confianza por hash en
#   /etc/ssl/certs. Las capas heredadas de la base SIGUEN conteniendo la clave (Trivy no escanea secretos en las capas de la base de una
#   imagen derivada): solo un cambio de base o aplanar la imagen la elimina de las capas.
FROM postgres:16-trixie@sha256:a58e0deb74f7f4e9241cabc21dc18b9ba9d1e6d311fe099edbfd52fc8692c811
ARG PGBACKREST_VERSION=2.60.1-1.pgdg13+1
ARG VCS_REF=unknown
LABEL org.opencontainers.image.title="inktoy-postgres" \
      org.opencontainers.image.source="https://github.com/Brian0261/erp-pos" \
      org.opencontainers.image.revision="${VCS_REF}"
RUN apt-get update \
    && apt-get install -y --no-install-recommends \
         "pgbackrest=${PGBACKREST_VERSION}" \
         "passwd=1:4.17.5-0+deb13u1" "login.defs=1:4.17.5-0+deb13u1" \
    && apt-get purge -y --auto-remove gnupg gnupg-l10n gpg gpg-agent gpgsm gpgconf dirmngr pinentry-curses \
    && test -x /usr/bin/sqv \
    && rm -rf /var/lib/apt/lists/* \
    && rm -f /usr/local/bin/gosu \
    && find /etc/ssl/certs -lname 'ssl-cert-snakeoil.pem' -delete \
    && rm -f /etc/ssl/certs/ssl-cert-snakeoil.pem /etc/ssl/private/ssl-cert-snakeoil.key \
    && pgbackrest version
USER postgres
