package com.erppos.backend.erp.security.infrastructure.config;

import java.time.Duration;
import java.util.ArrayList;
import java.util.List;

import org.springframework.boot.context.properties.ConfigurationProperties;
import org.springframework.stereotype.Component;

/**
 * Configuracion de autenticacion (prefijo {@code app.security.auth}). Sin valores por defecto para lo que define el
 * borde de confianza: perfil de despliegue, entorno, origen del ERP y clave del throttle. La validacion estricta y
 * fail-fast vive en {@link AuthSecuritySettings}; esta clase solo enlaza valores y nunca se imprime.
 */
@Component
@ConfigurationProperties(prefix = "app.security.auth")
public class AuthSecurityProperties {

    /** local | qa | preprod | production. Obligatorio, sin valor por defecto. */
    private String deploymentProfile;
    /** Etiqueta de entorno [a-z0-9]{2,8} incluida en el nombre de la cookie. Obligatoria. */
    private String environment;
    /** Origen exacto del ERP (un unico origen por despliegue). Obligatorio. */
    private String publicOrigin;
    /** Clave del throttle (>= 32 bytes aleatorios, base64/base64url). Obligatoria; nunca se registra. */
    private String throttleKey;

    private final ClientAddress clientAddress = new ClientAddress();
    private final Throttle throttle = new Throttle();
    private final SensitiveThrottle sensitive = new SensitiveThrottle();
    public SensitiveThrottle getSensitive() { return sensitive; }

    public static class SensitiveThrottle {
        private Duration window = Duration.ofMinutes(15);
        private int accountSourceLimit = 5;
        private int accountLimit = 10;
        private int sourceLimit = 50;

        public Duration getWindow() { return window; }
        public void setWindow(Duration value) { window = value; }
        public int getAccountSourceLimit() { return accountSourceLimit; }
        public void setAccountSourceLimit(int value) { accountSourceLimit = value; }
        public int getAccountLimit() { return accountLimit; }
        public void setAccountLimit(int value) { accountLimit = value; }
        public int getSourceLimit() { return sourceLimit; }
        public void setSourceLimit(int value) { sourceLimit = value; }
    }

    public String getDeploymentProfile() { return deploymentProfile; }
    public void setDeploymentProfile(String deploymentProfile) { this.deploymentProfile = deploymentProfile; }
    public String getEnvironment() { return environment; }
    public void setEnvironment(String environment) { this.environment = environment; }
    public String getPublicOrigin() { return publicOrigin; }
    public void setPublicOrigin(String publicOrigin) { this.publicOrigin = publicOrigin; }
    public String getThrottleKey() { return throttleKey; }
    public void setThrottleKey(String throttleKey) { this.throttleKey = throttleKey; }
    public ClientAddress getClientAddress() { return clientAddress; }
    public Throttle getThrottle() { return throttle; }

    /** Origen del cliente para el throttle: par TCP (direct) o cabecera X-Forwarded-For de proxies de confianza. */
    public static class ClientAddress {
        /** direct | trusted-proxy. Sin valor por defecto en preprod/production (exigen trusted-proxy). */
        private String mode = "direct";
        /** CIDR/IP explicitos de los proxies de confianza (NO es una expresion regular). */
        private List<String> trustedProxies = new ArrayList<>();

        public String getMode() { return mode; }
        public void setMode(String mode) { this.mode = mode; }
        public List<String> getTrustedProxies() { return trustedProxies; }
        public void setTrustedProxies(List<String> trustedProxies) { this.trustedProxies = trustedProxies; }
    }

    /** Hipotesis operativas configurables (no atribuidas a OWASP ni NIST). */
    public static class Throttle {
        private Duration window = Duration.ofMinutes(15);
        private int accountSourceLimit = 10;
        private int accountLimit = 30;
        private int sourceLimit = 100;
        private int permits = 4;
        private int maxWaiting = 8;
        private Duration permitWait = Duration.ofMillis(250);

        public Duration getWindow() { return window; }
        public void setWindow(Duration window) { this.window = window; }
        public int getAccountSourceLimit() { return accountSourceLimit; }
        public void setAccountSourceLimit(int accountSourceLimit) { this.accountSourceLimit = accountSourceLimit; }
        public int getAccountLimit() { return accountLimit; }
        public void setAccountLimit(int accountLimit) { this.accountLimit = accountLimit; }
        public int getSourceLimit() { return sourceLimit; }
        public void setSourceLimit(int sourceLimit) { this.sourceLimit = sourceLimit; }
        public int getPermits() { return permits; }
        public void setPermits(int permits) { this.permits = permits; }
        public int getMaxWaiting() { return maxWaiting; }
        public void setMaxWaiting(int maxWaiting) { this.maxWaiting = maxWaiting; }
        public Duration getPermitWait() { return permitWait; }
        public void setPermitWait(Duration permitWait) { this.permitWait = permitWait; }
    }

    @Override
    public String toString() {
        return "AuthSecurityProperties[redacted]";
    }
}
