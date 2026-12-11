package com.erppos.backend.erp.security.infrastructure.jwt;

import org.springframework.boot.context.properties.ConfigurationProperties;
import org.springframework.stereotype.Component;

/**
 * Configuracion JWT (prefijo {@code app.security.jwt}). {@code expiration-ms} es la expiracion ABSOLUTA de la sesion
 * (validada por {@link com.erppos.backend.erp.security.domain.session.SessionSecurityPolicy}). El secreto NO tiene
 * valor por defecto: se valida al arrancar en {@link JwtSecretValidator}.
 */
@Component
@ConfigurationProperties(prefix = "app.security.jwt")
public class JwtProperties {

    private String secret;
    private long expirationMs;
    private String issuer = "inktoy-erp";
    private String audience = "inktoy-erp-api";

    public String getSecret() {
        return secret;
    }

    public void setSecret(String secret) {
        this.secret = secret;
    }

    public long getExpirationMs() {
        return expirationMs;
    }

    public void setExpirationMs(long expirationMs) {
        this.expirationMs = expirationMs;
    }

    public String getIssuer() {
        return issuer;
    }

    public void setIssuer(String issuer) {
        this.issuer = issuer;
    }

    public String getAudience() {
        return audience;
    }

    public void setAudience(String audience) {
        this.audience = audience;
    }
}
