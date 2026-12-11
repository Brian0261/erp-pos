package com.erppos.backend.erp.security.adapter.security;

import jakarta.servlet.http.HttpServletRequest;

/** Causa de fallo de autenticacion marcada por el filtro y consumida por el entry point (401/503/500). */
public enum AuthFailure {
    /** Credencial presentada pero no admisible (firma, claims, sesion revocada/expirada, cuenta inactiva...). */
    INVALID_TOKEN,
    /** Almacen de sesiones no disponible temporalmente. Nunca se convierte en 401. */
    UNAVAILABLE,
    /** Defecto inesperado durante la verificacion de seguridad. */
    ERROR;

    public static final String ATTRIBUTE = AuthFailure.class.getName() + ".cause";

    public static AuthFailure of(HttpServletRequest request) {
        Object value = request.getAttribute(ATTRIBUTE);
        return value instanceof AuthFailure failure ? failure : null;
    }
}
