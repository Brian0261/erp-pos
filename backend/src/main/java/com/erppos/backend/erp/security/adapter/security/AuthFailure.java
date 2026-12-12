package com.erppos.backend.erp.security.adapter.security;

import jakarta.servlet.http.HttpServletRequest;

/** Causa de fallo de autenticacion marcada por el filtro y consumida por el entry point (401/503/500). */
public enum AuthFailure {
    /** Credencial presentada pero no verificable (formato, selector desconocido, hash distinto). */
    INVALID_CREDENTIAL,
    /** Credencial verificada pero terminada (revocada, expirada, inactiva, cuenta o version cambiadas). */
    ENDED,
    /** Credencial verificada de una sesion ya sustituida por otra. No aporta informacion de la sucesora. */
    SUPERSEDED,
    /** Mas de una cookie de sesion con el nombre esperado. */
    AMBIGUOUS,
    /** Cabecera Authorization presente: el bearer ya no existe. */
    LEGACY_CREDENTIAL,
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
