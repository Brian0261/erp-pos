package com.erppos.backend.integration;

import com.fasterxml.jackson.databind.*;
import java.util.*;
import org.junit.jupiter.api.*;
import org.springframework.boot.test.autoconfigure.web.servlet.*;
import org.springframework.test.web.servlet.MvcResult;
import org.springframework.test.web.servlet.request.RequestPostProcessor;
import static com.erppos.backend.integration.SessionTestSupport.session;
import static org.junit.jupiter.api.Assertions.*;
import static org.springframework.test.web.servlet.request.MockMvcRequestBuilders.*;

@AutoConfigureMockMvc(print=MockMvcPrint.NONE,printOnlyOnFailure=false)
class OwnSessionIntegrationTest extends AbstractSessionIntegrationTest {
    private final ObjectMapper json = new ObjectMapper();
    private static final String PATH="/api/v1/auth/sessions";
    private UUID user;
    private String handle;

    @BeforeEach void setupActor() throws Exception {
        user = newUser(true);
        handle = loginHandle(user);
    }

    // Dedicated in-process transport, no network and no extension to the Auth no-write policy.
    private RequestPostProcessor ownSessionOnly() {
        return request -> {
            var method = request.getMethod();
            var path = request.getRequestURI();
            if (!(("GET".equals(method) && PATH.equals(path))
                    || ("POST".equals(method) && (path.equals(PATH+"/revoke") || path.equals(PATH+"/revoke-others"))))
                    || !POSTGRES.isRunning() || !("s1c-"+user).equals(jdbc.queryForObject(
                            "select username from users where id=?",String.class,user))) {
                throw new IllegalArgumentException("Session QA policy denied");
            }
            request.setRemoteAddr("192.0.2.81");
            return session(handle).postProcessRequest(request);
        };
    }

    @Test void refusesEveryOtherWriteBeforeDispatch() {
        for(var path : List.of("/api/v1/products/1/permanent-delete","/api/v1/billing/company-profile",
                "/api/v1/admin/test-data-cleanup/products/execute",PATH,PATH+"/revoke/other")) {
            assertThrows(IllegalArgumentException.class, () -> mockMvc.perform(post(path).with(ownSessionOnly())));
        }
    }

    private JsonNode list(String cursor) throws Exception {
        var result = mockMvc.perform(get(PATH+cursor).with(ownSessionOnly())).andReturn();
        assertEquals(200,result.getResponse().getStatus());
        assertFalse(result.getResponse().containsHeader("Set-Cookie"));
        String body = result.getResponse().getContentAsString();
        assertFalse(body.contains("credential") || body.contains("sessionId") || body.contains("userId"));
        return json.readTree(body);
    }

    private MvcResult revoke(List<String> refs, boolean all, int status) throws Exception {
        var body = json.createObjectNode().put("currentPassword","synthetic-"+user)
                .put("actionId",UUID.randomUUID().toString());
        body.set(all ? "expectedSessionRefs" : "sessionRefs",json.valueToTree(refs));
        var result = mockMvc.perform(post(PATH+(all?"/revoke-others":"/revoke")).with(ownSessionOnly())
                .contentType("application/json").content(body.toString())).andReturn();
        assertEquals(status,result.getResponse().getStatus());
        var state = json.readTree(result.getResponse().getContentAsString());
        if (status == 200 && state.path("result").asText().equals("APPLIED")) {
            String predecessor = handle;
            handle = SessionTestSupport.handleOf(result, state.path("session"));
            assertFalse(SessionTestSupport.Handle.parse(predecessor).binding()
                    .equals(SessionTestSupport.Handle.parse(handle).binding()));
            assertEquals(401, mockMvc.perform(get(PATH).with(session(predecessor))).andReturn().getResponse().getStatus());
        } else {
            assertFalse(result.getResponse().containsHeader("Set-Cookie"));
        }
        return result;
    }

    private List<String> refs(JsonNode page) {
        List<String> refs = new ArrayList<>();
        page.path("otherSessions").forEach(e -> refs.add(e.get("sessionRef").asText()));
        return refs;
    }

    @Test void completeIsBoundedWithoutSilentPartialClosure() throws Exception {
        assertTrue(refs(list("")).isEmpty());
        for(int i=0;i<100;i++) liveHistoric();
        var hundred = list("");
        assertTrue(hundred.path("complete").asBoolean());
        assertEquals(100,refs(hundred).size());
        liveHistoric();
        var first = list("");
        assertFalse(first.get("complete").asBoolean());
        var next = list("?cursor="+first.get("nextCursor").asText());
        assertEquals(1,refs(next).size());
        assertFalse(next.get("complete").asBoolean());
        revoke(refs(hundred),true,409);
        assertEquals(102,jdbc.queryForObject("select count(*) from auth_sessions where user_id=? and revoked_at is null",Integer.class,user));
        revoke(refs(first),false,200);
        var last = list("");
        assertEquals(1,refs(last).size());
        revoke(refs(last),true,200);
        assertEquals(0,refs(list("")).size());
        assertEquals(101,jdbc.queryForObject("select sum(affected_count) from sensitive_action_events where actor_user_id=?",Integer.class,user));
    }

    private void liveHistoric() {
        // Pagination covers retained sessions even after their issuance window has elapsed.
        var now = clock.instant();
        insertSession(UUID.randomUUID(), user, userVersion(user), now.minus(policy.quotaWindow()).minusSeconds(1),
                now, now.plusSeconds(60), null);
    }

    @Test void foreignCurrentDuplicateAndIdempotentIndividual() throws Exception {
        var foreign = newUser(true);
        var other = liveSession(foreign,userVersion(foreign));
        var ref = jdbc.queryForObject("select binding_id::text from auth_sessions where id=?",String.class,other);
        liveSession(user,userVersion(user));
        var page = list("");
        var own = refs(page);
        assertEquals(1,own.size());
        revoke(List.of(ref),false,404);
        revoke(List.of(page.at("/currentSession/sessionRef").asText()),false,409);
        revoke(List.of(own.get(0),own.get(0)),false,400);
        revoke(own,false,200);
        assertTrue(revoke(own,false,200).getResponse().getContentAsString().contains("ALREADY_ENDED"));
        assertNull(jdbc.queryForObject("select revoked_at from auth_sessions where id=?",Object.class,other));
        assertEquals(1,jdbc.queryForObject("select count(*) from sensitive_action_events where actor_user_id=?",Integer.class,user));
    }
}
