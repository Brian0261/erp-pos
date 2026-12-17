package com.erppos.backend.integration;

import static com.erppos.backend.integration.SessionTestSupport.session;
import static org.junit.jupiter.api.Assertions.assertEquals;
import static org.junit.jupiter.api.Assertions.assertFalse;
import static org.junit.jupiter.api.Assertions.assertNotEquals;
import static org.junit.jupiter.api.Assertions.assertTrue;
import static org.springframework.test.web.servlet.request.MockMvcRequestBuilders.get;
import static org.springframework.test.web.servlet.request.MockMvcRequestBuilders.post;
import static org.springframework.test.web.servlet.result.MockMvcResultMatchers.status;

import java.util.Arrays;
import java.util.Base64;
import java.util.List;
import java.util.UUID;

import org.junit.jupiter.api.AfterEach;
import org.junit.jupiter.api.BeforeEach;
import org.junit.jupiter.api.Test;
import org.slf4j.LoggerFactory;
import org.springframework.http.HttpHeaders;
import org.springframework.http.MediaType;

import com.erppos.backend.erp.security.infrastructure.credential.SessionCredentialCodec;
import com.fasterxml.jackson.databind.ObjectMapper;

import ch.qos.logback.classic.Level;
import ch.qos.logback.classic.Logger;
import ch.qos.logback.classic.spi.ILoggingEvent;
import ch.qos.logback.core.read.ListAppender;

/** Auditoria: campos controlados y NINGUN dato sensible (JWT, Authorization, contrasenas, usuario, correo, sid completo). */
class AuthAuditLoggingIntegrationTest extends AbstractSessionIntegrationTest {

    private final ListAppender<ILoggingEvent> appender = new ListAppender<>();
    private Logger root;
    private Level previousLevel;

    @BeforeEach
    void attach() {
        root = (Logger) LoggerFactory.getLogger(Logger.ROOT_LOGGER_NAME);
        previousLevel = root.getLevel();
        root.setLevel(Level.DEBUG);
        appender.start();
        root.addAppender(appender);
    }

    @AfterEach
    void detach() {
        root.detachAppender(appender);
        root.setLevel(previousLevel);
        appender.stop();
    }

    @Test
    void authenticationEventsAreAuditedWithoutSensitiveData() throws Exception {
        UUID user = newUser(true);
        String username = "s1c-" + user;
        String password = "synthetic-" + user;
        String token = SessionTestSupport.login(mockMvc, username, password);
        SessionTestSupport.Handle parts = SessionTestSupport.Handle.parse(token);
        String secret = parts.cookie().substring(parts.cookie().lastIndexOf('.') + 1);
        // Mismo selector, verificador realmente distinto y credencial canonica: el rechazo llega a la comparacion del hash (TOKEN_MISMATCH).
        String tamperedCookie = tamperSecretDeterministically(parts.cookie());
        String tampered = new SessionTestSupport.Handle(tamperedCookie, parts.binding(), parts.csrf()).value();
        var codec = new SessionCredentialCodec();
        var originalParsed = codec.parse(parts.cookie());
        var tamperedParsed = codec.parse(tamperedCookie);
        assertTrue(originalParsed.isPresent(), "the original credential is canonical");
        assertTrue(tamperedParsed.isPresent(), "the altered credential is still canonical, so it reaches the hash comparison");
        assertEquals(originalParsed.get().sessionId(), tamperedParsed.get().sessionId(), "same selector: the existing session is reached");
        assertFalse(Arrays.equals(originalParsed.get().secret(), tamperedParsed.get().secret()), "the decoded secrets differ");
        UUID sid = jdbc.queryForObject("select id from auth_sessions where user_id=?", UUID.class, user);
        mockMvc.perform(post("/api/v1/auth/login").header("Origin", SessionTestSupport.ORIGIN).contentType(MediaType.APPLICATION_JSON)
                .content("{\"usernameOrEmail\":\"" + username + "\",\"password\":\"wrong-" + password + "\"}"));
        mockMvc.perform(get("/api/v1/auth/me").with(session(token))).andExpect(status().isOk()); // the legitimate credential works before the logout
        int beforeTampered = appender.list.size();
        mockMvc.perform(get("/api/v1/auth/me").with(session(tampered))).andExpect(status().isUnauthorized());
        List<String> tamperedEvents = appender.list.subList(beforeTampered, appender.list.size()).stream().map(e -> e.getFormattedMessage()).toList();
        assertTrue(tamperedEvents.contains("event=admission outcome=rejected cause=TOKEN_MISMATCH"),
                "the altered credential's own request is audited as TOKEN_MISMATCH, not as any other rejection: " + tamperedEvents.size() + " events");
        mockMvc.perform(post("/api/v1/auth/logout").with(session(token)));
        mockMvc.perform(get("/api/v1/auth/me").with(session(token))).andExpect(status().isUnauthorized());

        List<String> lines = appender.list.stream().map(e -> e.getFormattedMessage() + throwableText(e)).toList();
        String all = String.join("\n", lines);
        String sessionRef = com.erppos.backend.erp.security.application.SecurityAuditLogger.sessionRef(sid);

        assertTrue(all.contains("event=login outcome=success userId=" + user + " sessionRef=" + sessionRef), "login success audited with a sanitized correlation");
        assertTrue(all.contains("event=login outcome=rejected reason=BAD_CREDENTIALS"));
        assertTrue(all.contains("event=session_revoked actorUserId=" + user + " affectedUserId=" + user + " sessionRef=" + sessionRef + " effective=true reason=LOGOUT"));
        assertTrue(all.contains("event=admission outcome=rejected cause=REVOKED"));
        assertTrue(all.contains("event=admission outcome=rejected cause=TOKEN_MISMATCH"));
        for (String forbidden : new String[]{parts.cookie(), secret, parts.csrf(), parts.binding(), tampered, "Bearer ", "Authorization", "Set-Cookie", password, "wrong-" + password, username,
                username + "@synthetic.invalid", sid.toString()}) {
            List<String> offenders = appender.list.stream().filter(e -> (e.getFormattedMessage() + throwableText(e)).contains(forbidden))
                    .map(e -> e.getLoggerName() + ": " + e.getFormattedMessage().replace(forbidden, "<REDACTED>")).distinct().toList();
            assertTrue(offenders.isEmpty(), "output must not contain " + (forbidden.length() > 12 ? forbidden.substring(0, 6) + "..." : forbidden) + " but found in " + offenders);
        }
    }

    /**
     * The parser re-encodes and requires the canonical Base64URL form, so editing the last character of a 32-byte secret is not a
     * reliable alteration: a final "A" turned into "B" is non canonical and is rejected as malformed before the hash comparison, and no
     * TOKEN_MISMATCH is audited (1 in 16 secrets). This alteration decodes the secret, flips one significant bit of its first byte and
     * encodes it again, which is always canonical and always a different secret; the selector is untouched.
     */
    private static String tamperSecretDeterministically(String cookie) {
        int dot = cookie.lastIndexOf('.');
        byte[] secret = Base64.getUrlDecoder().decode(cookie.substring(dot + 1));
        secret[0] ^= 0x01;
        return cookie.substring(0, dot + 1) + Base64.getUrlEncoder().withoutPadding().encodeToString(secret);
    }

    /** Previous alteration, kept only to prove the defect deterministically. */
    private static String legacyLastCharTamper(String cookie) {
        return cookie.substring(0, cookie.length() - 1) + (cookie.endsWith("A") ? "B" : "A");
    }

    @Test
    void deterministicAlterationIsAlwaysCanonicalAndDifferentWhileTheLastCharacterAlterationFailsExactlyWhenTheSecretEndsInA() {
        var codec = new SessionCredentialCodec();
        var encoder = Base64.getUrlEncoder().withoutPadding();
        byte[] selector = new byte[16];
        Arrays.fill(selector, (byte) 7);
        int legacyNonCanonical = 0;
        for (int lastByte = 0; lastByte < 256; lastByte++) {
            byte[] secret = new byte[SessionCredentialCodec.SECRET_BYTES];
            Arrays.fill(secret, (byte) 0x5A);
            secret[secret.length - 1] = (byte) lastByte;
            String cookie = SessionCredentialCodec.VERSION_PREFIX + encoder.encodeToString(selector) + "." + encoder.encodeToString(secret);
            var original = codec.parse(cookie);
            assertTrue(original.isPresent(), "synthetic credential " + lastByte + " is canonical");

            var altered = codec.parse(tamperSecretDeterministically(cookie));
            assertTrue(altered.isPresent(), "new alteration is canonical for last byte " + lastByte);
            assertEquals(original.get().sessionId(), altered.get().sessionId());
            assertFalse(Arrays.equals(original.get().secret(), altered.get().secret()));
            assertNotEquals(cookie, tamperSecretDeterministically(cookie));

            var legacy = codec.parse(legacyLastCharTamper(cookie));
            boolean endsInA = cookie.endsWith("A");
            if (legacy.isEmpty()) {
                legacyNonCanonical++;
                assertTrue(endsInA, "the last-character alteration is rejected as malformed only when the secret ends in A");
            } else {
                assertFalse(endsInA);
                assertFalse(Arrays.equals(original.get().secret(), legacy.get().secret()));
            }
        }
        assertEquals(16, legacyNonCanonical, "16 of the 256 last bytes end in A: the old alteration never reaches the hash comparison for them (1 in 16)");
    }

    private static String throwableText(ILoggingEvent event) {
        return event.getThrowableProxy() == null ? "" : " " + event.getThrowableProxy().getMessage();
    }
}
