package com.erppos.backend.integration;

import static com.erppos.backend.integration.SessionTestSupport.session;
import static org.junit.jupiter.api.Assertions.assertEquals;
import static org.junit.jupiter.api.Assertions.assertFalse;
import static org.junit.jupiter.api.Assertions.assertNotNull;
import static org.junit.jupiter.api.Assertions.assertTrue;
import static org.mockito.ArgumentMatchers.any;
import static org.mockito.ArgumentMatchers.eq;
import static org.mockito.Mockito.doAnswer;
import static org.springframework.test.web.servlet.request.MockMvcRequestBuilders.get;
import static org.springframework.test.web.servlet.request.MockMvcRequestBuilders.post;

import java.util.UUID;
import java.util.List;
import java.util.concurrent.CountDownLatch;
import java.util.concurrent.CyclicBarrier;
import java.util.concurrent.Executors;
import java.util.concurrent.TimeUnit;

import org.junit.jupiter.api.Test;
import org.junit.jupiter.params.ParameterizedTest;
import org.junit.jupiter.params.provider.ValueSource;
import org.springframework.http.MediaType;
import org.springframework.test.context.bean.override.mockito.MockitoSpyBean;
import org.springframework.test.util.AopTestUtils;
import org.springframework.test.web.servlet.MvcResult;

import com.fasterxml.jackson.databind.ObjectMapper;
import com.erppos.backend.erp.security.infrastructure.session.JdbcSensitiveActionStore;

class FormalPasswordChangeIntegrationTest extends AbstractSessionIntegrationTest {
    private final ObjectMapper json = new ObjectMapper();
    @MockitoSpyBean JdbcSensitiveActionStore store;

    @Test
    void changesFactorAndRotatesOnlyAfterAuditingTheExactSuccessorVersion() throws Exception {
        UUID user = newUser(true);
        String current = loginHandle(user);
        String other = loginHandle(user);
        String nextPassword = "Nueva frase sintética " + user;
        var result = change(current, "synthetic-" + user, nextPassword);
        assertEquals(200, result.getResponse().getStatus());
        assertNotNull(result.getResponse().getHeader("Set-Cookie"));
        String successor = SessionTestSupport.handleOf(result);
        assertEquals(401, me(current));
        assertEquals(401, me(other));
        assertEquals(200, me(successor));
        assertEquals(1L, userVersion(user));
        assertEquals(SessionTestSupport.sessionIdOf(successor), jdbc.queryForObject(
                "select replaced_by from auth_sessions where id=?", UUID.class, SessionTestSupport.sessionIdOf(current)));
        assertEquals(1, jdbc.queryForObject("""
                select count(*) from auth_security_events where user_id=? and event_type='PASSWORD_CHANGED'
                    and previous_version=0 and new_version=1
                """, Integer.class, user));
        assertTrue(encoder.matches(nextPassword,
                jdbc.queryForObject("select password_hash from users where id=?", String.class, user)));
        assertFalse(jdbc.queryForObject("select exists(select 1 from auth_password_retry where user_id=?)",
                Boolean.class, user));
    }

    @Test
    void quotaFailureRollsBackHashVersionAndAuditAndDoesNotSetCookie() throws Exception {
        UUID user = newUser(true);
        String current = loginHandle(user);
        for (int n = 1; n < policy.maxSessionsPerWindow(); n++) liveSession(user, userVersion(user));
        var result = change(current, "synthetic-" + user, "Nueva frase sintética de control " + user);
        assertEquals(429, result.getResponse().getStatus());
        assertFalse(result.getResponse().containsHeader("Set-Cookie"));
        assertNotNull(result.getResponse().getHeader("Retry-After"));
        assertEquals("not-applied", result.getResponse().getHeader("X-Inktoy-Auth-Outcome"));
        assertEquals(0L, userVersion(user));
        assertEquals(200, me(current));
        assertEquals(0, jdbc.queryForObject(
                "select count(*) from auth_security_events where user_id=? and event_type='PASSWORD_CHANGED'",
                Integer.class, user));
        assertTrue(encoder.matches("synthetic-" + user,
                jdbc.queryForObject("select password_hash from users where id=?", String.class, user)));
    }

    @ParameterizedTest
    @ValueSource(booleans = {true, false})
    void failureWritingAuditOrSuccessorRollsBackTheWholeChange(boolean failAudit) throws Exception {
        UUID user = newUser(true);
        String current = loginHandle(user);
        String other = loginHandle(user);
        String table = failAudit ? "auth_security_events" : "auth_sessions";
        String condition = failAudit ? "event_type <> 'PASSWORD_CHANGED'" : "security_version = 0";
        jdbc.execute("alter table " + table + " add constraint qa_reject_formal_write check (user_id <> '"
                + user + "'::uuid or " + condition + ") not valid");
        try {
            var result = change(current, "synthetic-" + user, "Nueva frase sintética de control " + user);
            assertEquals(503, result.getResponse().getStatus());
            assertFalse(result.getResponse().containsHeader("Set-Cookie"));
            assertEquals("not-applied", result.getResponse().getHeader("X-Inktoy-Auth-Outcome"));
            assertEquals(0L, userVersion(user));
            assertEquals(200, me(current));
            assertEquals(200, me(other));
            assertEquals(0, jdbc.queryForObject(
                    "select count(*) from auth_security_events where user_id=? and event_type='PASSWORD_CHANGED'",
                    Integer.class, user));
            assertTrue(encoder.matches("synthetic-" + user,
                    jdbc.queryForObject("select password_hash from users where id=?", String.class, user)));
        } finally {
            jdbc.execute("alter table " + table + " drop constraint qa_reject_formal_write");
        }
    }

    @Test
    void cannotSelectAnotherAccountAndWrongPasswordDoesNotEmitCookie() throws Exception {
        UUID actor = newUser(true);
        UUID other = newUser(true);
        String current = loginHandle(actor);
        var targeting = mockMvc.perform(post("/api/v1/auth/password/change").with(session(current))
                .contentType(MediaType.APPLICATION_JSON).content(json.createObjectNode()
                        .put("currentPassword", "synthetic-" + actor).put("newPassword", "Otra frase sintética " + actor)
                        .put("userId", other.toString()).toString())).andReturn();
        assertEquals(400, targeting.getResponse().getStatus());
        assertFalse(targeting.getResponse().containsHeader("Set-Cookie"));
        var rejected = change(current, "Credencial inválida de prueba", "Otra frase sintética " + actor);
        assertEquals(422, rejected.getResponse().getStatus());
        assertFalse(rejected.getResponse().containsHeader("Set-Cookie"));
        assertEquals(0L, userVersion(actor));
        assertEquals(0L, userVersion(other));
        assertEquals(200, me(current));
    }

    @Test
    void twoRequestsThatVerifyTheSamePredecessorProduceAtMostOneSuccessor() throws Exception {
        UUID user = newUser(true);
        String predecessor = loginHandle(user);
        String previousPassword = "synthetic-" + user;
        var firstReady = new CountDownLatch(1);
        var verified = new CyclicBarrier(2);
        doAnswer(invocation -> {
            // Each request has finished its KDF and released the instance's sensitive permit.
            firstReady.countDown();
            verified.await(10, TimeUnit.SECONDS);
            return invocation.callRealMethod();
        }).when(AopTestUtils.<JdbcSensitiveActionStore>getUltimateTargetObject(store)).lockAccount(any(), eq(false));

        var workers = Executors.newFixedThreadPool(2);
        try {
            var first = workers.submit(() -> change(predecessor, previousPassword, "Primera frase sintética " + user));
            assertTrue(firstReady.await(10, TimeUnit.SECONDS));
            var second = workers.submit(() -> change(predecessor, previousPassword, "Segunda frase sintética " + user));
            var results = List.of(first.get(20, TimeUnit.SECONDS), second.get(20, TimeUnit.SECONDS));
            var success = results.stream().filter(result -> result.getResponse().getStatus() == 200).toList();
            assertEquals(1, success.size());
            var rejected = results.stream().filter(result -> result != success.get(0)).findFirst().orElseThrow();
            assertTrue(List.of(401, 409).contains(rejected.getResponse().getStatus()));
            assertFalse(rejected.getResponse().containsHeader("Set-Cookie"));
            assertEquals(401, me(predecessor));
            assertEquals(200, me(SessionTestSupport.handleOf(success.get(0))));
            assertEquals(1L, userVersion(user));
            assertEquals(2, jdbc.queryForObject("select count(*) from auth_sessions where user_id=?", Integer.class, user));
            assertEquals(1, jdbc.queryForObject(
                    "select count(*) from auth_security_events where user_id=? and event_type='PASSWORD_CHANGED'",
                    Integer.class, user));
        } finally {
            workers.shutdownNow();
        }
    }

    private MvcResult change(String handle, String old, String next) throws Exception {
        return mockMvc.perform(post("/api/v1/auth/password/change").with(session(handle))
                .contentType(MediaType.APPLICATION_JSON).content(json.createObjectNode()
                        .put("currentPassword", old).put("newPassword", next).toString())).andReturn();
    }

    private int me(String handle) throws Exception {
        return mockMvc.perform(get("/api/v1/auth/me").with(session(handle))).andReturn().getResponse().getStatus();
    }
}
