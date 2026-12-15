package com.erppos.backend.integration;

import com.fasterxml.jackson.databind.ObjectMapper;
import java.util.*;
import java.util.concurrent.*;
import org.junit.jupiter.api.*;
import org.springframework.boot.test.autoconfigure.web.servlet.*;
import org.springframework.mock.web.MockHttpServletResponse;
import org.springframework.test.web.servlet.request.MockHttpServletRequestBuilder;
import static com.erppos.backend.integration.SessionTestSupport.session;
import static org.junit.jupiter.api.Assertions.*;
import static org.springframework.test.web.servlet.request.MockMvcRequestBuilders.*;

@AutoConfigureMockMvc(print=MockMvcPrint.NONE,printOnlyOnFailure=false)
class BillingProfileOptimisticConcurrencyIntegrationTest extends AbstractSessionIntegrationTest {
    private static final String PATH="/api/v1/billing/company-profile?environment=BETA";
    private final ObjectMapper json=new ObjectMapper();
    private UUID user;
    private String handle;
    private String revision;

    private String body(boolean active) {
        return json.createObjectNode().put("actionId",UUID.randomUUID().toString())
                .put("ruc","10000000000").put("legalName","Synthetic").put("fiscalAddress","QA")
                .put("active",active).put("environment","BETA").put("absenceRevision",revision)
                .put("currentPassword","synthetic-"+user).toString();
    }
    private MockHttpServletResponse send(MockHttpServletRequestBuilder builder) throws Exception {
        return mockMvc.perform(builder.with(session(handle))).andReturn().getResponse();
    }
    private String absence() throws Exception {
        var r=send(get(PATH));
        assertEquals(404,r.getStatus());
        var data=json.readTree(r.getContentAsString());
        assertEquals("BILLING_PROFILE_NOT_FOUND",data.get("code").asText());
        return data.get("absenceRevision").asText();
    }
    @Test void oneCreatorThenStaleRevisionAndAbsenceAbaAreRejected() throws Exception {
        user=newUser(true);
        jdbc.update("insert into user_roles select ?,id from roles where name='ADMIN'",user);
        handle=loginHandle(user);
        revision=absence();
        assertEquals(428,send(post(PATH).contentType("application/json").content(body(true))).getStatus());
        var pool=Executors.newFixedThreadPool(2);
        try (var c=rawConnection(); var statement=c.createStatement()) {
            statement.execute("select pg_advisory_xact_lock(231042,2)");
            Callable<Integer> create=() -> send(post(PATH).header("If-None-Match","*")
                    .contentType("application/json").content(body(true))).getStatus();
            var first=pool.submit(create);
            awaitBlockedBackends(1);
            var second=pool.submit(create);
            awaitBlockedBackends(2);
            c.commit();
            assertEquals(201,first.get(8,TimeUnit.SECONDS));
            assertEquals(412,second.get(8,TimeUnit.SECONDS));
        } finally { pool.shutdownNow(); }
        var profile=send(get(PATH));
        assertEquals(200,profile.getStatus());
        String etag=profile.getHeader("ETag");
        assertTrue(etag.matches("\"billing-profile-BETA-[0-9]+-v0\""));
        assertEquals(428,send(put(PATH).contentType("application/json").content(body(false))).getStatus());
        var disabled=send(put(PATH).header("If-Match",etag).contentType("application/json").content(body(false)));
        assertEquals(200,disabled.getStatus());
        assertNotEquals(etag,disabled.getHeader("ETag"));
        assertNotEquals(revision,absence());
        assertEquals(412,send(put(PATH).header("If-Match",etag).contentType("application/json").content(body(true))).getStatus());
        assertEquals(412,send(post(PATH).header("If-None-Match","*").contentType("application/json").content(body(true))).getStatus());
        assertEquals(2,jdbc.queryForObject("select count(*) from sensitive_action_events where actor_user_id=?",Integer.class,user));
    }
}
