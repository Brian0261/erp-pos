package com.erppos.backend.e2e;

import com.fasterxml.jackson.databind.ObjectMapper;
import org.junit.jupiter.api.Test;
import org.springframework.mock.web.MockHttpServletRequest;
import org.springframework.mock.web.MockHttpServletResponse;
import java.util.concurrent.atomic.AtomicBoolean;
import static org.junit.jupiter.api.Assertions.*;

class RecoveryQaFilterTest {
    @Test void exactTodayGetReachesApplicationWithoutDenial() throws Exception {
        var id=new E2eQaConfiguration.Identity("synthetic","","","","","","","","");
        var filter=new RecoveryQaFilter(id,null,new AtomicBoolean(true),new ObjectMapper(), null);
        var reached=new AtomicBoolean();var response=new MockHttpServletResponse();
        filter.doFilterInternal(new MockHttpServletRequest("GET","/api/v1/sales/today"),response,(a,b)->reached.set(true));
        assertTrue(reached.get());assertEquals(200,response.getStatus());assertTrue(filter.denialRecords().isEmpty());
        assertEquals(0,((java.util.concurrent.atomic.AtomicInteger)org.springframework.test.util.ReflectionTestUtils.getField(filter,"denied")).get());
    }
    @Test void todayWritesAndNonexactRoutesRemainDenied() throws Exception {
        var id=new E2eQaConfiguration.Identity("synthetic","","","","","","","","");
        var filter=new RecoveryQaFilter(id,null,new AtomicBoolean(true),new ObjectMapper(), null);
        String[][] requests={{"POST","/api/v1/sales/today"},{"PUT","/api/v1/sales/today"},
                {"PATCH","/api/v1/sales/today"},{"DELETE","/api/v1/sales/today"},
                {"HEAD","/api/v1/sales/today"},{"OPTIONS","/api/v1/sales/today"},
                {"GET","/api/v1/sales/today/"},{"GET","/api/v1/sales/today/1"},{"GET","/api/v1/sales/today-extra"}};
        for(var request:requests){
            var response=new MockHttpServletResponse();
            filter.doFilterInternal(new MockHttpServletRequest(request[0],request[1]),response,(a,b)->fail("Unapproved route reached application"));
            assertEquals(405,response.getStatus());
        }
        assertEquals(requests.length,filter.denialRecords().size());
        assertEquals(requests.length,((java.util.concurrent.atomic.AtomicInteger)org.springframework.test.util.ReflectionTestUtils.getField(filter,"denied")).get());
    }
    @Test void exactStockGetReachesTheApplicationWithoutRecordingADenial() throws Exception {
        var id = new E2eQaConfiguration.Identity("synthetic", "", "", "", "", "", "", "", "");
        var filter = new RecoveryQaFilter(id, null, new AtomicBoolean(true), new ObjectMapper(), null);
        var reached = new AtomicBoolean();
        var request = new MockHttpServletRequest("GET", "/api/v1/inventory/stocks");
        var response = new MockHttpServletResponse();
        request.setQueryString("page=0&size=1");
        filter.doFilterInternal(request, response, (a,b) -> reached.set(true));
        assertTrue(reached.get());
        assertEquals(200, response.getStatus());
        assertTrue(filter.denialRecords().isEmpty());
        assertEquals(0, ((java.util.concurrent.atomic.AtomicInteger)org.springframework.test.util.ReflectionTestUtils.getField(filter,"denied")).get());
    }
    @Test void stockWritesSubroutesUnknownRoutesAndFiscalSendRemainDenied() throws Exception {
        var id = new E2eQaConfiguration.Identity("synthetic", "", "", "", "", "", "", "", "");
        var filter = new RecoveryQaFilter(id, null, new AtomicBoolean(true), new ObjectMapper(), null);
        String[][] requests = {
                {"POST", "/api/v1/inventory/stocks"}, {"PUT", "/api/v1/inventory/stocks"},
                {"PATCH", "/api/v1/inventory/stocks"}, {"DELETE", "/api/v1/inventory/stocks"},
                {"GET", "/api/v1/inventory/stocks/123"}, {"GET", "/api/v1/inventory/stocks/"},
                {"GET", "/api/v1/inventory/stocks-extra"}, {"GET", "/api/v1/inventory/unknown"},
                {"POST", "/api/v1/inventory/initial-stock"}, {"POST", "/api/v1/inventory/adjustments"},
                {"POST", "/api/v1/inventory/transfers"}, {"POST", "/api/v1/billing/documents/1/send"}
        };
        for (String[] denied : requests) {
            assertFalse(RecoveryQaFilter.allowed(denied[0], denied[1]));
            var response = new MockHttpServletResponse();
            filter.doFilterInternal(new MockHttpServletRequest(denied[0], denied[1]), response,
                    (a,b) -> fail("Unapproved reads and writes must never reach the application"));
            assertEquals(405, response.getStatus());
        }
        assertEquals(requests.length, filter.denialRecords().size());
        assertEquals(requests.length, ((java.util.concurrent.atomic.AtomicInteger)org.springframework.test.util.ReflectionTestUtils.getField(filter,"denied")).get());
        assertEquals("/api/v1/inventory/stocks/{id}", filter.denialRecords().get(4).get("route"));
        assertEquals("/api/v1/inventory/{segment}", filter.denialRecords().get(7).get("route"));
    }
    @Test void diagnosticNeverEmitsIdentifiersUnknownSegmentsOrQueryData() {
        assertEquals("/api/v1/users/{segment}", RecoveryQaFilter.routeTemplate("/api/v1/users/private-customer@example.test?token=private"));
        assertEquals("/api/v1/sales/operations/{uuid}/cancel", RecoveryQaFilter.routeTemplate("/api/v1/sales/operations/12345678-1234-1234-1234-123456789012/cancel"));
        assertEquals("/api/v1/billing/documents/{id}/send", RecoveryQaFilter.routeTemplate("/api/v1/billing/documents/987654/send"));
        assertEquals("/{truncated}", RecoveryQaFilter.routeTemplate("/private".repeat(40)));
    }
    @Test void diagnosticsAreBoundedAndDoNotPermitAnyRejectedRequest() throws Exception {
        var id = new E2eQaConfiguration.Identity("synthetic", "", "", "", "", "", "", "", "");
        var filter = new RecoveryQaFilter(id, null, new AtomicBoolean(true), new ObjectMapper(), null);
        for (int n=0;n<40;n++) {
            var request = new MockHttpServletRequest("POST", "/api/v1/billing/documents/"+n+"/send");
            var response = new MockHttpServletResponse();
            filter.doFilterInternal(request, response, (a,b) -> fail("Denied requests must never reach the application"));
            assertEquals(405, response.getStatus());
        }
        assertEquals(32, filter.denialRecords().size());
        assertEquals(40, ((java.util.concurrent.atomic.AtomicInteger)org.springframework.test.util.ReflectionTestUtils.getField(filter,"denied")).get());
        assertEquals(1, filter.denialRecords().get(0).get("sequence"));
        assertFalse(RecoveryQaFilter.allowed("POST", "/api/v1/billing/documents/1/send"));
        assertTrue(RecoveryQaFilter.allowed("POST", "/api/v1/sales/operations"));
    }
    /**
     * COMM-RECOVERY-2: the commercial gate learns exactly four new routes (the fiscal capability read, the supervision list R0, the
     * operations read R1 of one cash and the administrative close W1 of one cash) and nothing near them.
     */
    @Test void fiscalCapabilitySupervisionReadsAndAdministrativeCloseAreExactAndEverythingNearThemRemainsDenied() throws Exception {
        for (String[] allowed : new String[][]{{"GET", "/api/v1/billing/issuance-status"}, {"GET", "/api/v1/cash-registers"},
                {"GET", "/api/v1/cash-registers/12/operations"}, {"POST", "/api/v1/cash-registers/12/administrative-close"}})
            assertTrue(RecoveryQaFilter.allowed(allowed[0], allowed[1]), allowed[0] + " " + allowed[1]);
        assertFalse(RecoveryQaFilter.allowed("POST", "/api/v1/cash-registers/12/administrative-close", "x=1"));
        assertFalse(RecoveryQaFilter.allowed("POST", "/api/v1/cash-registers/12/administrative-close", ""));
        String[][] denied = {{"POST", "/api/v1/billing/issuance-status"}, {"PUT", "/api/v1/billing/issuance-status"}, {"GET", "/api/v1/billing/issuance-status/1"},
                {"POST", "/api/v1/cash-registers"}, {"PUT", "/api/v1/cash-registers"}, {"DELETE", "/api/v1/cash-registers/12"},
                {"GET", "/api/v1/cash-registers/12/administrative-close"}, {"PUT", "/api/v1/cash-registers/12/administrative-close"},
                {"POST", "/api/v1/cash-registers/administrative-close"}, {"POST", "/api/v1/cash-registers/abc/administrative-close"},
                {"POST", "/api/v1/cash-registers/12/administrative-close/x"}, {"POST", "/api/v1/cash-registers/12/operations"},
                {"GET", "/api/v1/cash-registers/12/operations/1"}, {"GET", "/api/v1/cash-registers/x/operations"},
                {"POST", "/api/v1/cash-registers/12/reopen"}, {"POST", "/api/v1/billing/series"}};
        var id = new E2eQaConfiguration.Identity("synthetic", "", "", "", "", "", "", "", "");
        var filter = new RecoveryQaFilter(id, null, new AtomicBoolean(true), new ObjectMapper(), null);
        for (String[] request : denied) {
            assertFalse(RecoveryQaFilter.allowed(request[0], request[1]), request[0] + " " + request[1]);
            var response = new MockHttpServletResponse();
            filter.doFilterInternal(new MockHttpServletRequest(request[0], request[1]), response, (a, b) -> fail("Reached the application: " + request[1]));
            assertEquals(405, response.getStatus());
        }
        assertEquals("/api/v1/cash-registers/{id}/administrative-close", RecoveryQaFilter.routeTemplate("/api/v1/cash-registers/12/administrative-close"));
        assertEquals("/api/v1/billing/issuance-status", RecoveryQaFilter.routeTemplate("/api/v1/billing/issuance-status"));
    }
    /** SEC-SESSION-1C: the commercial gate accepts the exact logout (to prove real revocation) and nothing near it. */
    @Test void exactLogoutIsAllowedWithoutAQueryAndEveryVariantRemainsDenied() throws Exception {
        var id = new E2eQaConfiguration.Identity("synthetic", "", "", "", "", "", "", "", "");
        var filter = new RecoveryQaFilter(id, null, new AtomicBoolean(true), new ObjectMapper(), null);
        var reached = new AtomicBoolean(); var response = new MockHttpServletResponse();
        filter.doFilterInternal(new MockHttpServletRequest("POST", "/api/v1/auth/logout"), response, (a, b) -> reached.set(true));
        assertTrue(reached.get()); assertEquals(200, response.getStatus()); assertTrue(filter.denialRecords().isEmpty());
        assertTrue(RecoveryQaFilter.allowed("POST", "/api/v1/auth/logout"));
        assertFalse(RecoveryQaFilter.allowed("POST", "/api/v1/auth/logout", "sid=1"));
        assertFalse(RecoveryQaFilter.allowed("POST", "/api/v1/auth/logout", ""));
        String[][] variants = {{"POST", "/api/v1/auth/logout/"}, {"POST", "/api/v1/auth/logout/all"}, {"POST", "/api/v1/auth/logout-all"},
                {"GET", "/api/v1/auth/logout"}, {"PUT", "/api/v1/auth/logout"}, {"DELETE", "/api/v1/auth/logout"}};
        for (String[] variant : variants) {
            var denied = new MockHttpServletResponse();
            filter.doFilterInternal(new MockHttpServletRequest(variant[0], variant[1]), denied, (a, b) -> fail("Variant reached application"));
            assertEquals(405, denied.getStatus(), variant[0] + " " + variant[1]);
        }
        var withQuery = new MockHttpServletRequest("POST", "/api/v1/auth/logout"); withQuery.setQueryString("sid=1");
        var queried = new MockHttpServletResponse();
        filter.doFilterInternal(withQuery, queried, (a, b) -> fail("Logout with a query reached application"));
        assertEquals(405, queried.getStatus());
        assertEquals(variants.length + 1, filter.denialRecords().size());
        assertTrue(filter.denialRecords().stream().allMatch(row -> row.get("route").toString().startsWith("/api/v1/auth/logout")
                || row.get("route").toString().startsWith("/api/v1/auth/{segment}")));
    }
}
