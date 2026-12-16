package com.erppos.backend.integration;

import static com.erppos.backend.integration.SessionTestSupport.ORIGIN;
import static org.junit.jupiter.api.Assertions.assertEquals;
import static org.junit.jupiter.api.Assertions.assertFalse;
import static org.junit.jupiter.api.Assertions.assertTrue;
import static org.springframework.test.web.servlet.request.MockMvcRequestBuilders.get;
import static org.springframework.test.web.servlet.request.MockMvcRequestBuilders.post;
import static org.springframework.test.web.servlet.result.MockMvcResultMatchers.status;

import java.time.OffsetDateTime;
import java.util.UUID;

import org.junit.jupiter.api.Test;
import org.springframework.beans.factory.annotation.Autowired;
import org.springframework.http.MediaType;

import com.erppos.backend.erp.security.application.port.PasswordAttemptStore;
import com.erppos.backend.erp.security.application.port.PasswordAttemptStore.Outcome;
import com.erppos.backend.erp.security.application.port.PasswordAttemptStore.Owner;
import com.erppos.backend.erp.security.application.port.PasswordAttemptStore.State;
import com.fasterxml.jackson.databind.ObjectMapper;

class PasswordAttemptIntegrationTest extends AbstractSessionIntegrationTest {
    @Autowired PasswordAttemptStore attempts;
    @Autowired ObjectMapper json;

    @Test
    void abandonedReservationCountsOnceAndLaterProofCannotUseAnObsoleteVersion() {
        UUID user = newUser(true);
        Owner old = Owner.login(user, 0);
        var abandoned = attempts.reserve(old).attempt();
        jdbc.update("""
                update auth_password_attempt set reserved_at=clock_timestamp()-interval '20 seconds',
                    expires_at=clock_timestamp()-interval '10 seconds' where attempt_id=?
                """, abandoned.id());
        var stillRunning = attempts.reserve(old).attempt();
        assertEquals(1, failures(user));
        assertFalse(attempts.finish(abandoned, Outcome.MATCH));
        assertEquals(1, failures(user));

        jdbc.update("update users set security_version=security_version+1 where id=?", user);
        assertFalse(attempts.finish(stillRunning, Outcome.MATCH));
        assertFalse(attempts.finish(stillRunning, Outcome.WRONG));
        var next = attempts.reserve(Owner.login(user, 1));
        assertEquals(State.RESERVED, next.state());
        assertEquals(1, failures(user));
        assertTrue(attempts.finish(next.attempt(), Outcome.MATCH));
        assertEquals(0, failures(user));
    }

    @Test
    void aLateCompletionCountsOnceAndCannotResetTheCurrentFactor() {
        UUID user = newUser(true);
        var reserved = attempts.reserve(Owner.login(user, 0)).attempt();
        jdbc.update("""
                update auth_password_attempt set reserved_at=clock_timestamp()-interval '20 seconds',
                    expires_at=clock_timestamp()-interval '10 seconds' where attempt_id=?
                """, reserved.id());
        assertFalse(attempts.finish(reserved, Outcome.MATCH));
        assertFalse(attempts.finish(reserved, Outcome.MATCH));
        assertEquals(1, failures(user));
    }

    @Test
    void loginAndProtectedProofShareTheStreakButKeepTheExistingSessionUsable() throws Exception {
        UUID user = newUser(true);
        String handle = loginHandle(user);
        for (int i = 0; i < 4; i++) {
            login("s1c-" + user, "incorrecto").andExpect(status().isUnauthorized());
        }
        var body = json.createObjectNode().put("actionId", UUID.randomUUID().toString())
                .put("currentPassword", "incorrecto");
        body.putArray("sessionRefs").add(UUID.randomUUID().toString());
        mockMvc.perform(post("/api/v1/auth/sessions/revoke").with(SessionTestSupport.session(handle))
                .contentType(MediaType.APPLICATION_JSON).content(body.toString())).andExpect(status().isUnprocessableEntity());
        assertEquals(5, failures(user));
        OffsetDateTime wait = jdbc.queryForObject("select wait_until from auth_password_retry where user_id=?",
                OffsetDateTime.class, user);
        login("s1c-" + user, "synthetic-" + user).andExpect(status().isUnauthorized());
        assertEquals(wait, jdbc.queryForObject("select wait_until from auth_password_retry where user_id=?",
                OffsetDateTime.class, user));
        assertEquals(5, failures(user));
        mockMvc.perform(get("/api/v1/auth/me").with(SessionTestSupport.session(handle))).andExpect(status().isOk());
        jdbc.update("update auth_password_retry set wait_until=clock_timestamp()-interval '1 second' where user_id=?", user);
        login("s1c-" + user, "synthetic-" + user).andExpect(status().isOk());
        assertEquals(0, failures(user));
    }

    private org.springframework.test.web.servlet.ResultActions login(String user, String password) throws Exception {
        return mockMvc.perform(post("/api/v1/auth/login").header("Origin", ORIGIN).contentType(MediaType.APPLICATION_JSON)
                .content(json.createObjectNode().put("usernameOrEmail", user).put("password", password).toString()));
    }

    private int failures(UUID user) {
        return jdbc.queryForObject("select failures from auth_password_retry where user_id=?", Integer.class, user);
    }
}
