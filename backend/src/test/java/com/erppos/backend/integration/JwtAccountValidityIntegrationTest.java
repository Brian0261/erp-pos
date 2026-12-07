package com.erppos.backend.integration;

import org.junit.jupiter.api.AfterEach;
import org.junit.jupiter.api.Test;
import org.springframework.beans.factory.annotation.Autowired;
import org.springframework.http.HttpHeaders;
import org.springframework.jdbc.core.JdbcTemplate;
import org.springframework.security.crypto.password.PasswordEncoder;

import java.util.UUID;

import static org.junit.jupiter.api.Assertions.assertEquals;
import static org.springframework.test.web.servlet.request.MockMvcRequestBuilders.get;
import static org.springframework.test.web.servlet.result.MockMvcResultMatchers.jsonPath;
import static org.springframework.test.web.servlet.result.MockMvcResultMatchers.status;

class JwtAccountValidityIntegrationTest extends AbstractHttpIntegrationTest {
    @Autowired
    private JdbcTemplate jdbc;

    @Autowired
    private PasswordEncoder encoder;

    private final UUID actorId = UUID.randomUUID();
    private final String actor = "session-qa-" + actorId;
    private boolean created;

    @AfterEach
    void cleanSyntheticAccount() {
        if (created) {
            jdbc.update("delete from user_roles where user_id=?", actorId);
            jdbc.update("delete from users where id=?", actorId);
        }
    }

    @Test
    void protectedProfileRequiresAnEnabledAccount() throws Exception {
        String credential = loginSyntheticAdmin();
        mockMvc.perform(get("/api/v1/auth/me").header(HttpHeaders.AUTHORIZATION, bearer(credential)))
                .andExpect(status().isOk())
                .andExpect(jsonPath("$.username").value(actor));

        assertEquals(1, jdbc.update("update users set active=false where id=?", actorId));
        assertProfileDenied(credential);
    }

    @Test
    void protectedProfileRequiresAnExistingAccount() throws Exception {
        String credential = loginSyntheticAdmin();
        cleanSyntheticAccount();
        created = false;

        assertProfileDenied(credential);
        mockMvc.perform(get("/api/v1/health").header(HttpHeaders.AUTHORIZATION, bearer(credential)))
                .andExpect(status().isOk());
    }

    @Test
    void protectedOperationUsesCurrentRoles() throws Exception {
        String credential = loginSyntheticAdmin();
        mockMvc.perform(get("/api/v1/integrations/outbox-events")
                        .header(HttpHeaders.AUTHORIZATION, bearer(credential)))
                .andExpect(status().isOk());

        assertEquals(1, jdbc.update("delete from user_roles where user_id=?", actorId));
        assertEquals(1, jdbc.update("insert into user_roles(user_id,role_id) select ?,id from roles where name='CAJERO'", actorId));
        mockMvc.perform(get("/api/v1/integrations/outbox-events")
                        .header(HttpHeaders.AUTHORIZATION, bearer(credential)))
                .andExpect(status().isForbidden());
        mockMvc.perform(get("/api/v1/auth/me").header(HttpHeaders.AUTHORIZATION, bearer(credential)))
                .andExpect(status().isOk())
                .andExpect(jsonPath("$.roles[0]").value("CAJERO"));
    }

    private void assertProfileDenied(String credential) throws Exception {
        mockMvc.perform(get("/api/v1/auth/me").header(HttpHeaders.AUTHORIZATION, bearer(credential)))
                .andExpect(status().isUnauthorized())
                .andExpect(jsonPath("$.username").doesNotExist())
                .andExpect(jsonPath("$.roles").doesNotExist());
    }

    private String loginSyntheticAdmin() throws Exception {
        String password = UUID.randomUUID().toString();
        assertEquals(1, jdbc.update("insert into users(id,username,email,password_hash,active) values(?,?,?,?,true)",
                actorId, actor, actor + "@synthetic.invalid", encoder.encode(password)));
        created = true;
        assertEquals(1, jdbc.update("insert into user_roles(user_id,role_id) select ?,id from roles where name='ADMIN'", actorId));
        return login(actor, password);
    }
}
