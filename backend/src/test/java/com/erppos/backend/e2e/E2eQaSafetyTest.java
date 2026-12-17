package com.erppos.backend.e2e;

import com.fasterxml.jackson.databind.ObjectMapper;
import org.junit.jupiter.api.Test;
import org.springframework.mock.web.MockHttpServletRequest;
import org.springframework.mock.web.MockHttpServletResponse;
import javax.sql.DataSource;
import java.sql.Connection;
import java.sql.DatabaseMetaData;
import java.sql.ResultSet;
import java.sql.Statement;
import java.util.HashMap;
import java.util.Map;
import java.util.concurrent.atomic.AtomicBoolean;
import static org.junit.jupiter.api.Assertions.*;
import static org.mockito.Mockito.*;

class E2eQaSafetyTest {
    private Map<String, String> environment() {
        String id = "a".repeat(24);
        return new HashMap<>(Map.of("QA_RUN_ID", id, "QA_MARKER", "b".repeat(64), "QA_SYSTEM_ID", "12345",
                "QA_DB_NAME", "qa_" + id, "QA_DB_USER", "qa_" + id, "QA_DB_PASSWORD", "c".repeat(48),
                "E2E_QA_USER", "qa_" + id, "E2E_QA_PASSWORD", "d".repeat(48), "QA_THROTTLE_KEY", "AAECAwQFBgcICQoLDA0ODxAREhMUFRYXGBkaGxwdHh8="));
    }
    @Test void inheritedConfigurationCannotRedirectStartup() {
        for (String key : new String[]{"SPRING_DATASOURCE_URL", "DB_HOST", "E2E_ALLOW_WRITES", "E2E_ALLOW_STAGING",
                "QA_DATASOURCE_URL", "JAVA_TOOL_OPTIONS", "SPRING_PROFILES_ACTIVE", "APP_SECURITY_AUTH_THROTTLE_KEY", "AUTH_THROTTLE_KEY"}) {
            var env = environment(); env.put(key, "unsafe");
            assertThrows(IllegalStateException.class, () -> E2eQaConfiguration.Identity.from(env));
        }
    }
    @Test void theThrottleKeyMustBeRandomBase64AndTheEffectiveConfigurationIsTheDedicatedQaProfile() {
        for (String weak : new String[]{"", "short", "e".repeat(64), "!".repeat(44)}) {
            var env = environment(); env.put("QA_THROTTLE_KEY", weak);
            assertThrows(IllegalStateException.class, () -> E2eQaConfiguration.Identity.from(env));
        }
        var properties = E2eQaConfiguration.Identity.from(environment()).properties();
        assertEquals("qa", properties.get("app.security.auth.deployment-profile"));
        assertEquals("http://erp-qa.localhost:4201", properties.get("app.security.auth.public-origin"));
        assertEquals("http://erp-qa.localhost:4201", properties.get("app.security.cors.allowed-origins"));
        assertTrue(properties.keySet().stream().noneMatch(name -> name.contains("jwt")), "no bearer/JWT configuration remains");
        assertFalse(E2eQaConfiguration.Identity.from(environment()).toString().contains("AAECAwQF"), "the key never prints");
    }
    @Test void bootstrapIsTheOnlyAdditionalReadAndItIsExact() {
        assertTrue(E2eQaReadOnlyFilter.allowed("GET", "/api/v1/auth/session"));
        for (String[] denied : new String[][]{{"POST", "/api/v1/auth/session"}, {"GET", "/api/v1/auth/session/"}, {"PUT", "/api/v1/auth/session"},
                {"POST", "/api/v1/auth/credential/discard"}, {"GET", "/api/v1/auth/credential/discard"}})
            assertFalse(E2eQaReadOnlyFilter.allowed(denied[0], denied[1]), denied[0] + " " + denied[1]);
    }
    /** COMM-RECOVERY-2: the no-write gate accepts the fiscal capability read (the shell issues it on every session) and no write near it. */
    @Test void fiscalCapabilityIsAnExactReadAndNeverAWrite() {
        assertTrue(E2eQaReadOnlyFilter.allowed("GET", "/api/v1/billing/issuance-status"));
        for (String[] denied : new String[][]{{"POST", "/api/v1/billing/issuance-status"}, {"PUT", "/api/v1/billing/issuance-status"},
                {"DELETE", "/api/v1/billing/issuance-status"}, {"GET", "/api/v1/billing/issuance-status/"}, {"GET", "/api/v1/billing/issuance-statuses"},
                {"GET", "/api/v1/cash-registers"}, {"POST", "/api/v1/cash-registers/1/administrative-close"}})
            assertFalse(E2eQaReadOnlyFilter.allowed(denied[0], denied[1]), denied[0] + " " + denied[1]);
    }
    @Test void missingIdentityCannotStart() {
        var env = environment(); env.remove("QA_MARKER");
        assertThrows(IllegalStateException.class, () -> E2eQaConfiguration.Identity.from(env));
    }
    @Test void databaseAndUserMustBelongToRun() {
        for (String key : new String[]{"QA_DB_NAME", "QA_DB_USER", "E2E_QA_USER"}) {
            var env = environment(); env.put(key, "unowned");
            assertThrows(IllegalStateException.class, () -> E2eQaConfiguration.Identity.from(env));
        }
    }
    @Test void effectiveDatasourceIsCheckedBeforeAnyStatement() throws Exception {
        var id = E2eQaConfiguration.Identity.from(environment());
        var connection = mock(Connection.class); var metadata = mock(DatabaseMetaData.class);
        when(connection.getMetaData()).thenReturn(metadata); when(metadata.getURL()).thenReturn("jdbc:postgresql://decoy/db");
        assertThrows(IllegalStateException.class, () -> id.verifyConnection(connection));
        verify(connection, never()).createStatement();
    }
    @Test void wrongDatabaseMarkerCannotPass() throws Exception {
        var id = E2eQaConfiguration.Identity.from(environment());
        var connection = mock(Connection.class); var metadata = mock(DatabaseMetaData.class);
        var statement = mock(Statement.class); var result = mock(ResultSet.class);
        when(connection.getMetaData()).thenReturn(metadata); when(metadata.getURL()).thenReturn(id.jdbcUrl());
        when(connection.createStatement()).thenReturn(statement); when(statement.executeQuery(anyString())).thenReturn(result);
        when(result.next()).thenReturn(true); when(result.getString(1)).thenReturn(id.database());
        when(result.getString(2)).thenReturn(id.dbUser()); when(result.getString(3)).thenReturn("wrong");
        assertThrows(IllegalStateException.class, () -> id.verifyConnection(connection));
        verify(connection).setReadOnly(true); verify(statement, never()).executeUpdate(anyString());
    }
    @Test void mutationsNeverReachBusinessChain() throws Exception {
        var filter = new E2eQaReadOnlyFilter(E2eQaConfiguration.Identity.from(environment()), mock(DataSource.class),
                new AtomicBoolean(true), new ObjectMapper());
        for (String method : new String[]{"POST", "PUT", "PATCH", "DELETE", "TRACE"}) {
            var request = new MockHttpServletRequest(method, "/api/v1/sales");
            var response = new MockHttpServletResponse(); var chain = mock(jakarta.servlet.FilterChain.class);
            filter.doFilter(request, response, chain);
            assertEquals(405, response.getStatus()); assertEquals("enforced", response.getHeader("X-QA-No-Write"));
            verifyNoInteractions(chain);
        }
    }
    @Test void loginStillTraversesRealSecurityChain() throws Exception {
        var filter = new E2eQaReadOnlyFilter(E2eQaConfiguration.Identity.from(environment()), mock(DataSource.class),
                new AtomicBoolean(true), new ObjectMapper());
        var request = new MockHttpServletRequest("POST", "/api/v1/auth/login");
        var response = new MockHttpServletResponse(); var chain = mock(jakarta.servlet.FilterChain.class);
        filter.doFilter(request, response, chain); verify(chain).doFilter(request, response);
    }
    @Test void exactTodayReadTraversesRealSecurityChainOnlyAfterReadiness() throws Exception {
        var id=E2eQaConfiguration.Identity.from(environment());
        var ready=new AtomicBoolean(false);
        var filter=new E2eQaReadOnlyFilter(id,mock(DataSource.class),ready,new ObjectMapper());
        var chain=mock(jakarta.servlet.FilterChain.class);
        var unavailable=new MockHttpServletResponse();
        filter.doFilter(new MockHttpServletRequest("GET","/api/v1/sales/today"),unavailable,chain);
        assertEquals(503,unavailable.getStatus());verifyNoInteractions(chain);
        ready.set(true);
        var request=new MockHttpServletRequest("GET","/api/v1/sales/today");
        var response=new MockHttpServletResponse();
        filter.doFilter(request,response,chain);
        verify(chain).doFilter(request,response);
        assertEquals(200,response.getStatus());
        assertEquals(id.runId(),response.getHeader("X-QA-Run-Id"));
        assertEquals("enforced",response.getHeader("X-QA-No-Write"));
        assertEquals(0,((java.util.concurrent.atomic.AtomicInteger)org.springframework.test.util.ReflectionTestUtils.getField(filter,"violations")).get());
    }
    @Test void todayMutationsAndNonexactReadsNeverReachSecurityOrBusinessChain() throws Exception {
        var id=E2eQaConfiguration.Identity.from(environment());
        var filter=new E2eQaReadOnlyFilter(id,mock(DataSource.class),new AtomicBoolean(true),new ObjectMapper());
        String[][] requests={{"POST","/api/v1/sales/today"},{"PUT","/api/v1/sales/today"},
                {"PATCH","/api/v1/sales/today"},{"DELETE","/api/v1/sales/today"},
                {"HEAD","/api/v1/sales/today"},{"OPTIONS","/api/v1/sales/today"},{"TRACE","/api/v1/sales/today"},
                {"GET","/api/v1/sales/today/"},{"GET","/api/v1/sales/today/1"},
                {"GET","/api/v1/sales/today-extra"},{"GET","/api/v1/sales/unknown"}};
        for(var denied:requests){
            var response=new MockHttpServletResponse();var chain=mock(jakarta.servlet.FilterChain.class);
            filter.doFilter(new MockHttpServletRequest(denied[0],denied[1]),response,chain);
            assertEquals(405,response.getStatus());
            assertEquals(id.runId(),response.getHeader("X-QA-Run-Id"));
            assertEquals("enforced",response.getHeader("X-QA-No-Write"));
            verifyNoInteractions(chain);
        }
        assertEquals(requests.length,((java.util.concurrent.atomic.AtomicInteger)org.springframework.test.util.ReflectionTestUtils.getField(filter,"violations")).get());
    }
    @Test void unknownReadsAndStartupRequestsAreDenied() throws Exception {
        assertFalse(E2eQaReadOnlyFilter.allowed("GET", "/api/v1/billing/documents/1/xml"));
        var filter = new E2eQaReadOnlyFilter(E2eQaConfiguration.Identity.from(environment()), mock(DataSource.class),
                new AtomicBoolean(false), new ObjectMapper());
        var response = new MockHttpServletResponse(); var chain = mock(jakarta.servlet.FilterChain.class);
        filter.doFilter(new MockHttpServletRequest("POST", "/api/v1/auth/login"), response, chain);
        assertEquals(503, response.getStatus()); verifyNoInteractions(chain);
    }
    /** SEC-SESSION-1C: the no-write backend accepts exactly one more write, the logout, and never with a query string. */
    @Test void exactLogoutTraversesTheSecurityChainButVariantsNeverDo() throws Exception {
        var filter = new E2eQaReadOnlyFilter(E2eQaConfiguration.Identity.from(environment()), mock(DataSource.class),
                new AtomicBoolean(true), new ObjectMapper());
        var exact = new MockHttpServletRequest("POST", "/api/v1/auth/logout");
        var chain = mock(jakarta.servlet.FilterChain.class);
        filter.doFilter(exact, new MockHttpServletResponse(), chain); verify(chain).doFilter(eq(exact), any());
        assertTrue(E2eQaReadOnlyFilter.allowed("POST", "/api/v1/auth/logout"));
        assertTrue(E2eQaReadOnlyFilter.allowed("POST", "/api/v1/auth/logout", null));
        assertFalse(E2eQaReadOnlyFilter.allowed("POST", "/api/v1/auth/logout", ""));
        assertFalse(E2eQaReadOnlyFilter.allowed("POST", "/api/v1/auth/logout", "sid=1"));
        String[][] variants = {{"POST", "/api/v1/auth/logout/"}, {"POST", "/api/v1/auth/logout/all"}, {"POST", "/api/v1/auth/logout-all"},
                {"GET", "/api/v1/auth/logout"}, {"PUT", "/api/v1/auth/logout"}, {"DELETE", "/api/v1/auth/logout"}, {"PATCH", "/api/v1/auth/logout"}};
        for (String[] variant : variants) {
            var request = new MockHttpServletRequest(variant[0], variant[1]); var response = new MockHttpServletResponse();
            var denied = mock(jakarta.servlet.FilterChain.class);
            filter.doFilter(request, response, denied);
            assertEquals(405, response.getStatus(), variant[0] + " " + variant[1]); verifyNoInteractions(denied);
        }
        var withQuery = new MockHttpServletRequest("POST", "/api/v1/auth/logout"); withQuery.setQueryString("sid=1");
        var response = new MockHttpServletResponse(); var denied = mock(jakarta.servlet.FilterChain.class);
        filter.doFilter(withQuery, response, denied);
        assertEquals(405, response.getStatus()); verifyNoInteractions(denied);
    }
}
