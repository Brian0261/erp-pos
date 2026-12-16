package com.erppos.backend.integration;

import static com.erppos.backend.integration.SessionTestSupport.ORIGIN;
import static org.junit.jupiter.api.Assertions.assertEquals;
import static org.junit.jupiter.api.Assertions.assertFalse;
import static org.junit.jupiter.api.Assertions.assertThrows;
import static org.junit.jupiter.api.Assertions.assertTrue;
import static org.springframework.test.web.servlet.request.MockMvcRequestBuilders.post;
import static org.springframework.test.web.servlet.result.MockMvcResultMatchers.status;

import java.util.UUID;

import org.junit.jupiter.api.Test;
import org.springframework.beans.factory.annotation.Autowired;
import org.springframework.http.MediaType;

import com.erppos.backend.erp.security.application.password.PasswordPolicy;
import com.erppos.backend.erp.security.infrastructure.credential.MixedPasswordEncoder;
import com.fasterxml.jackson.databind.ObjectMapper;

class CredentialPolicyIntegrationTest extends AbstractSessionIntegrationTest {
    @Autowired PasswordPolicy policy;
    @Autowired MixedPasswordEncoder mixed;
    @Autowired ObjectMapper json;

    @Test
    void phcRoundTripInVarchar100AndLoginVerifyTheEntireUnicodeSecret() throws Exception {
        UUID id = UUID.randomUUID();
        String username = "credential-qa-" + id;
        String email = username + "@synthetic.invalid";
        String password = "🚀🪁".repeat(64);
        policy.requireNew(password, username, email);
        String encoded = mixed.encode(password);
        assertEquals(97, encoded.length());
        assertTrue(MixedPasswordEncoder.isArgon2id(encoded));
        jdbc.update("insert into users(id,username,email,password_hash) values(?,?,?,?)", id, username, email, encoded);
        String persisted = jdbc.queryForObject("select password_hash from users where id=?", String.class, id);
        assertTrue(encoded.equals(persisted));
        assertTrue(mixed.matches(password, persisted));
        assertFalse(mixed.matches(password.substring(0, password.length() - 2) + "🚀", persisted));
        assertFalse(mixed.matches(password, persisted.replace("m=19456", "m=99999")));
        assertFalse(mixed.matches(password, persisted.replace("v=19", "v=18")));
        mockMvc.perform(post("/api/v1/auth/login").header("Origin", ORIGIN).contentType(MediaType.APPLICATION_JSON)
                .content(json.createObjectNode().put("usernameOrEmail", username).put("password", password).toString()))
                .andExpect(status().isOk());
        assertEquals(PasswordPolicy.Rejection.LENGTH, assertThrows(PasswordPolicy.Rejected.class,
                () -> policy.requireNew(password + "🚀", username, email)).reason());
    }

    @Test
    void policyRejectsPredictableWholePasswordsAndVerifiesUnicodeWithoutNormalization() {
        assertEquals(PasswordPolicy.Rejection.BLOCKED, assertThrows(PasswordPolicy.Rejected.class,
                () -> policy.requireNew("papeleriainktoy123", "worker", "worker@synthetic.invalid")).reason());
        assertEquals(PasswordPolicy.Rejection.INVALID_INPUT, assertThrows(PasswordPolicy.Rejected.class,
                () -> policy.requireNew("Frase sintética \ud800", "worker", "worker@synthetic.invalid")).reason());
        String password = " Frase sintética de verificación ";
        policy.requireNew(password, "worker", "worker@synthetic.invalid");
        String hash = mixed.encode(password);
        assertTrue(mixed.matches(password, hash));
        assertFalse(mixed.matches(password.strip(), hash));
        assertFalse(mixed.matches(java.text.Normalizer.normalize(password, java.text.Normalizer.Form.NFD), hash));
    }

    @Test
    void readsTheOriginalPostgresBcryptSeedFormatWithoutRelaxingTheWorkBudgetOrByteLimit() throws Exception {
        UUID id = UUID.randomUUID();
        String username = "historical-seed-" + id;
        String historical = "á".repeat(36);
        String hash = jdbc.queryForObject("select crypt(?, gen_salt('bf'))", String.class, historical);
        assertTrue(hash.startsWith("$2a$06$"));
        assertTrue(mixed.matches(historical, hash));
        assertFalse(mixed.matches(historical + "a", hash));
        assertFalse(mixed.matches(historical, hash.replace("$06$", "$31$")));
        jdbc.update("insert into users(id,username,email,password_hash) values(?,?,?,?)",
                id, username, username + "@synthetic.invalid", hash);
        mockMvc.perform(post("/api/v1/auth/login").header("Origin", ORIGIN).contentType(MediaType.APPLICATION_JSON)
                .content(json.createObjectNode().put("usernameOrEmail", username).put("password", historical).toString()))
                .andExpect(status().isOk());
        assertEquals(hash, jdbc.queryForObject("select password_hash from users where id=?", String.class, id));
    }
}
