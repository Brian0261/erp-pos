package com.erppos.backend.erp.security.adapter.rest;

import jakarta.validation.constraints.NotBlank;

public record LoginRequest(
        @NotBlank(message = "usernameOrEmail is required")
        String usernameOrEmail,
        @NotBlank(message = "password is required")
        String password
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
