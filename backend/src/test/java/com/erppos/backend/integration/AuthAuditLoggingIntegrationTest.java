package com.erppos.backend.integration;

import static com.erppos.backend.integration.SessionTestSupport.session;
import static org.junit.jupiter.api.Assertions.assertTrue;
import static org.springframework.test.web.servlet.request.MockMvcRequestBuilders.get;
import static org.springframework.test.web.servlet.request.MockMvcRequestBuilders.post;

import java.util.List;
import java.util.UUID;

import org.junit.jupiter.api.AfterEach;
import org.junit.jupiter.api.BeforeEach;
import org.junit.jupiter.api.Test;
import org.slf4j.LoggerFactory;
import org.springframework.http.HttpHeaders;
import org.springframework.http.MediaType;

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
        String tampered = new SessionTestSupport.Handle(parts.cookie().substring(0, parts.cookie().length() - 1)
                + (parts.cookie().endsWith("A") ? "B" : "A"), parts.binding(), parts.csrf()).value(); // mismo selector, verificador distinto
        UUID sid = jdbc.queryForObject("select id from auth_sessions where user_id=?", UUID.class, user);
        mockMvc.perform(post("/api/v1/auth/login").header("Origin", SessionTestSupport.ORIGIN).contentType(MediaType.APPLICATION_JSON)
                .content("{\"usernameOrEmail\":\"" + username + "\",\"password\":\"wrong-" + password + "\"}"));
        mockMvc.perform(get("/api/v1/auth/me").with(session(token)));
        mockMvc.perform(get("/api/v1/auth/me").with(session(tampered)));
        mockMvc.perform(post("/api/v1/auth/logout").with(session(token)));
        mockMvc.perform(get("/api/v1/auth/me").with(session(token)));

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

    private static String throwableText(ILoggingEvent event) {
        return event.getThrowableProxy() == null ? "" : " " + event.getThrowableProxy().getMessage();
    }
}
