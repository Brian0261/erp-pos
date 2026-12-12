package com.erppos.backend.erp.security;

import static org.assertj.core.api.Assertions.assertThat;
import static org.junit.jupiter.api.Assertions.assertThrows;

import java.time.Duration;

import org.junit.jupiter.api.Test;
import org.springframework.boot.context.properties.EnableConfigurationProperties;
import org.springframework.boot.test.context.runner.ApplicationContextRunner;
import org.springframework.context.annotation.Bean;
import org.springframework.context.annotation.Configuration;

import com.erppos.backend.erp.security.domain.session.SessionSecurityPolicy;
import com.erppos.backend.erp.security.infrastructure.config.AuthSecurityProperties;
import com.erppos.backend.erp.security.infrastructure.config.AuthSecuritySettings;

/**
 * Configuracion de autenticacion (SEC-SESSION-1D): sin valores por defecto para lo critico, fail-fast al arrancar, sin
 * imprimir valores sensibles, y politica de tiempos validada. Reemplaza las pruebas de JWT_SECRET (JWT retirado).
 */
class SessionSecurityConfigurationTest {

    @Configuration
    @EnableConfigurationProperties(AuthSecurityProperties.class)
    static class Config {
        @Bean AuthSecuritySettings settings(AuthSecurityProperties properties) { return new AuthSecuritySettings(properties); }
    }

    private final ApplicationContextRunner runner = new ApplicationContextRunner().withUserConfiguration(Config.class);

    private static final String[] VALID = {
            "app.security.auth.deployment-profile=local", "app.security.auth.environment=test",
            "app.security.auth.public-origin=http://erp-test.localhost:4200", "app.security.auth.throttle-key=" + TestAuthSettings.key(1)};

    private static String[] without(String name) {
        return java.util.Arrays.stream(VALID).filter(v -> !v.startsWith("app.security.auth." + name + "=")).toArray(String[]::new);
    }

    private static String[] with(String... overrides) {
        java.util.List<String> all = new java.util.ArrayList<>();
        outer:
        for (String v : VALID) {
            for (String o : overrides) {
                if (v.substring(0, v.indexOf('=')).equals(o.substring(0, o.indexOf('=')))) {
                    continue outer;
                }
            }
            all.add(v);
        }
        all.addAll(java.util.List.of(overrides));
        return all.toArray(String[]::new);
    }

    @Test
    void startupSucceedsWithTheMinimalValidSyntheticConfiguration() {
        runner.withPropertyValues(VALID).run(context -> {
            assertThat(context).hasNotFailed();
            assertThat(context.getBean(AuthSecuritySettings.class).cookieName()).isEqualTo("__Host-inktoy-test-session");
        });
    }

    @Test
    void everyCriticalSettingIsRequiredWithoutDefaults() {
        for (String missing : new String[]{"deployment-profile", "environment", "public-origin", "throttle-key"}) {
            runner.withPropertyValues(without(missing)).run(context -> assertThat(context).as(missing).hasFailed());
        }
    }

    @Test
    void invalidValuesFailFastAndTheMessageNeverEchoesTheKey() {
        String shortKey = java.util.Base64.getEncoder().encodeToString("short-synthetic-key".getBytes(java.nio.charset.StandardCharsets.UTF_8));
        runner.withPropertyValues(with("app.security.auth.throttle-key=" + shortKey)).run(context -> {
            assertThat(context).hasFailed();
            assertThat(rootMessage(context.getStartupFailure())).doesNotContain(shortKey);
        });
        runner.withPropertyValues(with("app.security.auth.throttle-key=not base64 !!")).run(context -> assertThat(context).hasFailed());
        runner.withPropertyValues(with("app.security.auth.environment=Bad_Env")).run(context -> assertThat(context).hasFailed());
        runner.withPropertyValues(with("app.security.auth.deployment-profile=staging")).run(context -> assertThat(context).hasFailed());
    }

    @Test
    void publicOriginMustBeADedicatedHostOriginWithoutPathAndNeverAnIpLiteral() {
        for (String bad : new String[]{"http://localhost:4200", "http://127.0.0.1:4200", "http://[::1]:4200", "http://erp-test.localhost:4200/app",
                "http://erp-test.localhost:4200?x=1", "http://user@erp-test.localhost:4200", "https://a.example.com,https://b.example.com", "ftp://erp-test.localhost", "http://erp.example.com"}) {
            runner.withPropertyValues(with("app.security.auth.public-origin=" + bad)).run(context -> assertThat(context).as(bad).hasFailed());
        }
        runner.withPropertyValues(with("app.security.auth.public-origin=https://erp.example.com")).run(context -> assertThat(context).hasNotFailed());
    }

    @Test
    void productiveProfilesRequireATrustedProxyModeWithExplicitBlocks() {
        String[] production = with("app.security.auth.deployment-profile=production", "app.security.auth.public-origin=https://erp.example.com");
        runner.withPropertyValues(production).run(context -> assertThat(context).hasFailed()); // direct no permitido
        runner.withPropertyValues(with("app.security.auth.deployment-profile=production", "app.security.auth.public-origin=https://erp.example.com",
                "app.security.auth.client-address.mode=trusted-proxy")).run(context -> assertThat(context).hasFailed()); // sin CIDR
        runner.withPropertyValues(with("app.security.auth.deployment-profile=production", "app.security.auth.public-origin=https://erp.example.com",
                "app.security.auth.client-address.mode=trusted-proxy", "app.security.auth.client-address.trusted-proxies=10.0.0.0/8"))
                .run(context -> assertThat(context).hasNotFailed());
        runner.withPropertyValues(with("app.security.auth.deployment-profile=production", "app.security.auth.public-origin=https://erp.example.com",
                "app.security.auth.client-address.mode=trusted-proxy", "app.security.auth.client-address.trusted-proxies=0.0.0.0/0"))
                .run(context -> assertThat(context).hasFailed()); // /0 confiaria en cualquiera
    }

    @Test
    void throttleLimitsAreBoundedAndRelated() {
        runner.withPropertyValues(with("app.security.auth.throttle.account-source-limit=31")).run(context -> assertThat(context).hasFailed());
        runner.withPropertyValues(with("app.security.auth.throttle.window=PT10S")).run(context -> assertThat(context).hasFailed());
        runner.withPropertyValues(with("app.security.auth.throttle.permit-wait=PT30S")).run(context -> assertThat(context).hasFailed());
        runner.withPropertyValues(with("app.security.auth.throttle.permits=0")).run(context -> assertThat(context).hasFailed());
    }

    @Test
    void toStringRedactsTheKey() {
        assertThat(TestAuthSettings.settings().toString()).doesNotContain(TestAuthSettings.key(1)).doesNotContain("throttleKey=");
    }

    @Test
    void sessionPolicyValidatesRangesAndRelations() {
        Duration m60 = Duration.ofMinutes(60);
        Duration m15 = Duration.ofMinutes(15);
        Duration s60 = Duration.ofSeconds(60);
        Duration h1 = Duration.ofHours(1);
        new SessionSecurityPolicy(m60, m15, s60, 60, h1);
        assertThrows(IllegalStateException.class, () -> new SessionSecurityPolicy(Duration.ofHours(12), m15, s60, 60, h1)); // max absoluta en 1C
        assertThrows(IllegalStateException.class, () -> new SessionSecurityPolicy(Duration.ofMinutes(14), m15, s60, 60, h1));
        assertThrows(IllegalStateException.class, () -> new SessionSecurityPolicy(m60, m60, s60, 60, h1)); // inactividad < absoluta
        assertThrows(IllegalStateException.class, () -> new SessionSecurityPolicy(m60, Duration.ofMinutes(4), s60, 60, h1));
        assertThrows(IllegalStateException.class, () -> new SessionSecurityPolicy(m60, m15, Duration.ofSeconds(10), 60, h1));
        assertThrows(IllegalStateException.class, () -> new SessionSecurityPolicy(m60, m15, Duration.ofMinutes(2), 60, h1)); // touch > idle/10
        assertThrows(IllegalStateException.class, () -> new SessionSecurityPolicy(m60, m15, s60, 0, h1));
        assertThrows(IllegalStateException.class, () -> new SessionSecurityPolicy(m60, m15, s60, 60, Duration.ofSeconds(1)));
    }

    private static String rootMessage(Throwable error) {
        Throwable current = error;
        StringBuilder all = new StringBuilder();
        while (current != null) {
            all.append(current.getMessage()).append(' ');
            current = current.getCause();
        }
        return all.toString();
    }
}
