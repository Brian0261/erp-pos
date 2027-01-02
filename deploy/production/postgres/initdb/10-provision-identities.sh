#!/bin/bash
# PREPROD-GATE-1 P1. Aprovisionamiento INICIAL de identidades de PostgreSQL. Lo ejecuta el entrypoint de la imagen UNA sola vez, al
# inicializar un cluster vacio (como `inktoy_bootstrap`, por el socket local). Las contrasenas se leen de archivos de /run/secrets:
# no aparecen en la linea de comandos, en el entorno ni en el registro (log_statement = none durante el aprovisionamiento).
#
# Identidades (una por funcion, sin reutilizar credenciales):
#   inktoy_bootstrap  SUPERUSER   provision inicial y DBA; solo socket local con peer (pg_hba); sin entrada TCP.
#                                 Su clave (pg_bootstrap_password) solo la exige el entrypoint de la imagen para el initdb.
#   inktoy_migrator   NOLOGIN     migrador de Flyway: propietario de la base y de los objetos; solo se habilita durante una migracion
#                                 (scripts/migrate.sh, ventana temporal de LOGIN y membresia del propietario V33); nunca superusuario ni CREATEROLE.
#   inktoy_web        LOGIN       aplicacion web: DML, sin DDL, sin CREATEROLE.
#   inktoy_backup     LOGIN       pgBackRest: privilegios minimos de copia; solo socket local con peer (sin contrasena).
#   inktoy_recovery   NOLOGIN SU  recuperacion de emergencia: el propietario lo habilita y le fija clave solo durante una restauracion.
# Las cuentas NOMINALES de mantenimiento/aprobacion (V33) se crean despues con provision-nominal-role.sh.
set -Eeuo pipefail

for secret in web_db_password migrator_db_password; do
  [ -s "/run/secrets/${secret}" ] || { echo "PROVISION_ERROR: falta el secreto ${secret}" >&2; exit 1; }
done

psql -v ON_ERROR_STOP=1 --no-psqlrc --username "$POSTGRES_USER" --dbname postgres <<'SQL'
SET log_statement = 'none';
SET log_min_duration_statement = -1;
SET password_encryption = 'scram-sha-256';
\set web_pw `tr -d '\r\n' < /run/secrets/web_db_password`
\set mig_pw `tr -d '\r\n' < /run/secrets/migrator_db_password`

CREATE ROLE inktoy_migrator NOLOGIN NOSUPERUSER NOCREATEDB NOCREATEROLE NOREPLICATION NOBYPASSRLS CONNECTION LIMIT 3 PASSWORD :'mig_pw';
-- Roles de grupo de V33 (mantenimiento de credenciales con doble control): se crean AQUI, seguros (NOLOGIN NOINHERIT, sin atributos
-- administrativos), y V33 los reutiliza (aborta si uno preexistente fuese inseguro). Asi el migrador NO necesita CREATEROLE. Un NO superusuario
-- solo puede transferir la propiedad de una rutina a un rol que tenga CREATE sobre el esquema: esa ventana la abre y la cierra migrate.sh.
CREATE ROLE inktoy_credential_owner NOLOGIN NOINHERIT NOSUPERUSER NOCREATEDB NOCREATEROLE NOREPLICATION NOBYPASSRLS;
CREATE ROLE inktoy_credential_approver NOLOGIN NOINHERIT NOSUPERUSER NOCREATEDB NOCREATEROLE NOREPLICATION NOBYPASSRLS;
CREATE ROLE inktoy_credential_operator NOLOGIN NOINHERIT NOSUPERUSER NOCREATEDB NOCREATEROLE NOREPLICATION NOBYPASSRLS;
CREATE ROLE inktoy_credential_emergency NOLOGIN NOINHERIT NOSUPERUSER NOCREATEDB NOCREATEROLE NOREPLICATION NOBYPASSRLS;
CREATE ROLE inktoy_web LOGIN NOSUPERUSER NOCREATEDB NOCREATEROLE NOREPLICATION NOBYPASSRLS CONNECTION LIMIT 20 PASSWORD :'web_pw';
CREATE ROLE inktoy_backup LOGIN NOSUPERUSER NOCREATEDB NOCREATEROLE NOREPLICATION NOBYPASSRLS CONNECTION LIMIT 3;
CREATE ROLE inktoy_recovery NOLOGIN SUPERUSER;

-- Membresia de pgBackRest (global al cluster). Los EXECUTE sobre funciones de pg_catalog son POR BASE DE DATOS: se conceden mas abajo, ya
-- conectado a `inktoy` (la base a la que se conecta pgBackRest); concederlos aqui solo afectaria a la base `postgres`.
GRANT pg_read_all_settings TO inktoy_backup;

CREATE DATABASE inktoy OWNER inktoy_migrator ENCODING 'UTF8' TEMPLATE template0 LOCALE_PROVIDER libc LC_COLLATE 'C.UTF-8' LC_CTYPE 'C.UTF-8';
REVOKE ALL ON DATABASE inktoy FROM PUBLIC;
GRANT CONNECT ON DATABASE inktoy TO inktoy_web, inktoy_backup;
-- Las cuentas nominales de V33 heredan CONNECT de su grupo FUNCIONAL (H-29). `emergency` no lo tiene: no sustituye a un grupo funcional.
GRANT CONNECT ON DATABASE inktoy TO inktoy_credential_approver, inktoy_credential_operator;
-- Nadie mas se conecta a la base de plantilla ni a `postgres` salvo el superusuario local.
REVOKE ALL ON DATABASE postgres FROM PUBLIC;

\connect inktoy
-- Privilegios minimos de pgBackRest sobre PostgreSQL 16 (sin superusuario y sin acceso a los datos de la aplicacion).
GRANT USAGE ON SCHEMA pg_catalog TO inktoy_backup;
GRANT EXECUTE ON FUNCTION pg_catalog.pg_backup_start(text, boolean) TO inktoy_backup;
GRANT EXECUTE ON FUNCTION pg_catalog.pg_backup_stop(boolean) TO inktoy_backup;
GRANT EXECUTE ON FUNCTION pg_catalog.pg_create_restore_point(text) TO inktoy_backup;
GRANT EXECUTE ON FUNCTION pg_catalog.pg_switch_wal() TO inktoy_backup;
GRANT EXECUTE ON FUNCTION pg_catalog.pg_control_checkpoint() TO inktoy_backup;
GRANT EXECUTE ON FUNCTION pg_catalog.pg_control_system() TO inktoy_backup;
-- PUBLIC no necesita nada del esquema: se otorga de forma explicita. El rol web recibe sus privilegios tras cada migracion
-- (harden-after-migration.sql), nunca por privilegios por defecto que alcancen tablas administrativas futuras.
REVOKE ALL ON SCHEMA public FROM PUBLIC;
GRANT USAGE ON SCHEMA public TO inktoy_web, inktoy_backup;
SQL
echo "PROVISION_OK: identidades creadas (migrador sin login hasta la primera migracion)"
