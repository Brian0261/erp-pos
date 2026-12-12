package com.erppos.backend.erp.security;

import java.util.Base64;

import com.erppos.backend.erp.security.infrastructure.config.AuthSecurityProperties;
import com.erppos.backend.erp.security.infrastructure.config.AuthSecuritySettings;

/** Configuracion sintetica de autenticacion para pruebas unitarias (nada de esto es un secreto real). */
final class TestAuthSettings {

    static final String ORIGIN = "http://erp-test.localhost:4200";
    static final String COOKIE = "__Host-inktoy-test-session";

    private TestAuthSettings() {
    }

    /** Propiedades validas minimas (perfil local, origen *.localhost, clave de 32 bytes sinteticos). */
    static AuthSecurityProperties properties() {
        AuthSecurityProperties p = new AuthSecurityProperties();
        p.setDeploymentProfile("local");
        p.setEnvironment("test");
        p.setPublicOrigin(ORIGIN);
        p.setThrottleKey(key(1));
        return p;
    }

    static AuthSecuritySettings settings() {
        return new AuthSecuritySettings(properties());
    }

    /** 32 bytes deterministas y distintos por {@code seed}: solo para pruebas. */
    static String key(int seed) {
        byte[] bytes = new byte[32];
        for (int i = 0; i < bytes.length; i++) {
            bytes[i] = (byte) (seed * 31 + i * 7 + 11);
        }
        return Base64.getEncoder().encodeToString(bytes);
    }
}
