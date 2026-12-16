package com.erppos.backend.erp.security.adapter.rest;

import java.util.UUID;

import com.erppos.backend.erp.security.application.password.PasswordPolicy;
import jakarta.validation.constraints.NotBlank;
import jakarta.validation.constraints.NotEmpty;
import jakarta.validation.constraints.Size;

/**
 * Solicitud de login. {@code expectedBinding} declara la sesion que el cliente cree estar sustituyendo (nula en un login
 * fresco). La contraseña se verifica íntegra según el formato persistido.
 */
public record LoginRequest(
        @NotBlank(message = "usernameOrEmail is required")
        @Size(max = 254, message = "usernameOrEmail is too long")
        String usernameOrEmail,
        @NotEmpty(message = "password is required")
        @Size(max = PasswordPolicy.MAX_VERIFICATION_UNITS, message = "password is too long")
        String password,
        UUID expectedBinding
) {

    /**
     * El toString generado por el record expondria la contrasena (p. ej. el log DEBUG de
     * RequestResponseBodyMethodProcessor o cualquier mensaje que incluya el objeto). Nunca debe salir en logs.
     */
    @Override
    public String toString() {
        return "LoginRequest[usernameOrEmail=<redacted>, password=<redacted>]";
    }
}
