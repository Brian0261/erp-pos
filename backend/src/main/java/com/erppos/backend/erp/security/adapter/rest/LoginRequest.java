package com.erppos.backend.erp.security.adapter.rest;

import java.nio.charset.StandardCharsets;
import java.util.UUID;

import jakarta.validation.constraints.NotBlank;
import jakarta.validation.constraints.Size;

/**
 * Solicitud de login. {@code expectedBinding} declara la sesion que el cliente cree estar sustituyendo (nula en un login
 * fresco). Limites de entrada acotados; la contrasena se verifica con BCrypt tal cual (sin recortes ni truncamientos).
 */
public record LoginRequest(
        @NotBlank(message = "usernameOrEmail is required")
        @Size(max = 254, message = "usernameOrEmail is too long")
        String usernameOrEmail,
        @NotBlank(message = "password is required")
        @Size(max = 1024, message = "password is too long")
        String password,
        UUID expectedBinding
) {

    /** Bytes UTF-8 reales de la contrasena (BCrypt usa bytes, no caracteres). */
    public int passwordBytes() {
        return password == null ? 0 : password.getBytes(StandardCharsets.UTF_8).length;
    }

    /**
     * El toString generado por el record expondria la contrasena (p. ej. el log DEBUG de
     * RequestResponseBodyMethodProcessor o cualquier mensaje que incluya el objeto). Nunca debe salir en logs.
     */
    @Override
    public String toString() {
        return "LoginRequest[usernameOrEmail=<redacted>, password=<redacted>]";
    }
}
