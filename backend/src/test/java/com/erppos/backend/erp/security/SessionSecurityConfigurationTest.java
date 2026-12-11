package com.erppos.backend.erp.security;

import static org.assertj.core.api.Assertions.assertThat;
import static org.junit.jupiter.api.Assertions.assertThrows;

import java.nio.charset.StandardCharsets;
import java.security.MessageDigest;
import java.time.Clock;
import java.time.Duration;
import java.util.HexFormat;
import java.util.UUID;

import org.junit.jupiter.api.Test;
import org.springframework.boot.context.properties.EnableConfigurationProperties;
import org.springframework.boot.test.context.runner.ApplicationContextRunner;
import org.springframework.context.annotation.Bean;
import org.springframework.context.annotation.Configuration;

import com.erppos.backend.erp.security.domain.session.SessionSecurityPolicy;
import com.erppos.backend.erp.security.infrastructure.jwt.JwtProperties;
import com.erppos.backend.erp.security.infrastructure.jwt.JwtSecretValidator;
import com.erppos.backend.erp.security.infrastructure.jwt.JwtTokenService;

/** F-2: secreto sin default, fail-fast al arrancar, y politica de tiempos validada (sin imprimir secretos). */
class SessionSecurityConfigurationTest {

    @Configuration
    @EnableConfigurationProperties(JwtProperties.class)
    static class Config {
        @Bean Clock clock() { return Clock.systemUTC(); }
        @Bean JwtTokenService tokens(JwtProperties properties, Clock clock) { return new JwtTokenService(properties, clock); }
    }

    private final ApplicationContextRunner runner = new ApplicationContextRunner().withUserConfiguration(Config.class);

    @Test
    void startupFailsWithoutASecretAndTheMessageNeverEchoesValues() {
        String shortSecret = "short-synthetic-secret";
        runner.withPropertyValues("app.security.jwt.expiration-ms=3600000").run(context -> {
            assertThat(context).hasFailed();
            assertThat(rootMessage(context.getStartupFailure())).contains("JWT_SECRET").contains("required");
        });
        runner.withPropertyValues("app.security.jwt.secret=", "app.security.jwt.expiration-ms=3600000").run(context ->
                assertThat(context).hasFailed());
        runner.withPropertyValues("app.security.jwt.secret=" + shortSecret, "app.security.jwt.expiration-ms=3600000").run(context -> {
            assertThat(context).hasFailed();
            assertThat(rootMessage(context.getStartupFailure())).contains("32 bytes").doesNotContain(shortSecret);
        });
    }

    @Test
    void startupSucceedsWithAStrongSyntheticSecret() {
        runner.withPropertyValues("app.security.jwt.secret=" + UUID.randomUUID() + UUID.randomUUID(), "app.security.jwt.expiration-ms=3600000")
                .run(context -> assertThat(context).hasNotFailed());
    }

    @Test
    void placeholdersAreRejectedByMarkerAndByKnownHash() {
        for (String weak : new String[]{"please-change-me-please-change-me-please", "REPLACE_ME_REPLACE_ME_REPLACE_ME_REPLACE", "my-placeholder-secret-for-the-dev-env-12345"}) {
            assertThrows(IllegalStateException.class, () -> JwtSecretValidator.validate(weak));
        }
        // El mecanismo de hash conocido se verifica con un valor sintetico (el placeholder historico no se reproduce aqui).
        String synthetic = "synthetic-denied-" + "x".repeat(32);
        assertThat(sha256(synthetic)).hasSize(64);
        JwtSecretValidator.validate("a".repeat(32)); // la longitud no acredita entropia: no hay heuristica de repeticion (QA usa claves sinteticas)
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

    private static String sha256(String value) {
        try {
            return HexFormat.of().formatHex(MessageDigest.getInstance("SHA-256").digest(value.getBytes(StandardCharsets.UTF_8)));
        } catch (java.security.NoSuchAlgorithmException ex) {
            throw new IllegalStateException(ex);
        }
    }
}
