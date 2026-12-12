-- SEC-SESSION-1D: credencial opaca de sesion (selector/verificador) y proteccion durable contra abuso de login.
-- Aditiva: no modifica migraciones previas ni contratos comerciales.

ALTER TABLE auth_sessions
    ADD COLUMN credential_hash BYTEA NULL,
    ADD COLUMN binding_id      UUID  NULL,
    ADD COLUMN replaced_by     UUID  NULL;

-- Las sesiones emitidas por SEC-SESSION-1C (JWT) no tienen verificador: se revocan al migrar (corte irreversible).
UPDATE auth_sessions
   SET revoked_at = now()
 WHERE revoked_at IS NULL
   AND credential_hash IS NULL;

ALTER TABLE auth_sessions
    -- Verificador y vinculacion nacen juntos; el hash es SHA-256 (32 bytes). Toda sesion no revocada tiene verificador.
    ADD CONSTRAINT ck_auth_sessions_credential CHECK (
        (credential_hash IS NULL) = (binding_id IS NULL)
        AND (credential_hash IS NULL OR octet_length(credential_hash) = 32)
        AND (revoked_at IS NOT NULL OR credential_hash IS NOT NULL)
    ),
    -- replaced_by solo registra la sustitucion (control de concurrencia): sin FK y sin conferir autoridad.
    ADD CONSTRAINT ck_auth_sessions_replaced CHECK (
        replaced_by IS NULL OR (revoked_at IS NOT NULL AND replaced_by <> id)
    );

CREATE UNIQUE INDEX ux_auth_sessions_binding ON auth_sessions (binding_id) WHERE binding_id IS NOT NULL;

-- Contabilidad durable y acotada de intentos de login autorizados (ventanas fijas, sin identificadores ni IP en claro).
-- scope: 1 = cuenta, 2 = cuenta + origen, 3 = origen. El espacio de cubetas es cerrado (maximo de filas acotado).
CREATE TABLE auth_login_throttle (
    scope        SMALLINT    NOT NULL,
    bucket       INTEGER     NOT NULL,
    window_start TIMESTAMPTZ NOT NULL,
    attempts     INTEGER     NOT NULL,
    PRIMARY KEY (scope, bucket),
    CONSTRAINT ck_auth_login_throttle_scope CHECK (scope IN (1, 2, 3)),
    CONSTRAINT ck_auth_login_throttle_bucket CHECK (
        bucket >= 0 AND bucket < CASE scope WHEN 2 THEN 262144 ELSE 65536 END
    ),
    CONSTRAINT ck_auth_login_throttle_attempts CHECK (attempts >= 0 AND attempts <= 1000000)
);

CREATE INDEX idx_auth_login_throttle_window ON auth_login_throttle (window_start);
