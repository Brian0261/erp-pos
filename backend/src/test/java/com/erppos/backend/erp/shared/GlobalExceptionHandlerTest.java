package com.erppos.backend.erp.shared;

import com.erppos.backend.erp.billing.domain.exception.BillingPreconditionFailedException;
import com.erppos.backend.erp.billing.domain.exception.BillingPreconditionFormatException;
import com.erppos.backend.erp.billing.domain.exception.BillingPreconditionRequiredException;
import com.erppos.backend.erp.quotes.domain.exception.QuoteBusinessRuleException;
import com.erppos.backend.erp.quotes.domain.exception.QuoteConflictException;
import com.erppos.backend.erp.quotes.domain.exception.QuoteNotFoundException;
import com.erppos.backend.erp.sales.domain.exception.SalesConflictException;
import com.erppos.backend.erp.shared.adapter.rest.ApiError;
import com.erppos.backend.erp.shared.adapter.rest.ErrorResponseFactory;
import com.erppos.backend.erp.shared.adapter.rest.GlobalExceptionHandler;
import org.junit.jupiter.api.BeforeEach;
import org.junit.jupiter.api.Test;
import org.springframework.http.HttpStatus;
import org.springframework.http.ResponseEntity;
import org.springframework.mock.web.MockHttpServletRequest;
import org.springframework.orm.ObjectOptimisticLockingFailureException;

import static org.junit.jupiter.api.Assertions.assertEquals;
import static org.junit.jupiter.api.Assertions.assertFalse;
import static org.junit.jupiter.api.Assertions.assertNotNull;
import static org.springframework.http.HttpHeaders.CACHE_CONTROL;

class GlobalExceptionHandlerTest {

    private GlobalExceptionHandler exceptionHandler;
    private MockHttpServletRequest request;

    @BeforeEach
    void setUp() {
        exceptionHandler = new GlobalExceptionHandler(new ErrorResponseFactory());
        request = new MockHttpServletRequest("POST", "/api/v1/quotes/1/convert-to-sale");
        request.setAttribute(ErrorResponseFactory.TRACE_ID_ATTRIBUTE, "test-trace-id");
    }

    @Test
    void shouldMapQuoteConflictExceptionTo409() {
        ResponseEntity<ApiError> response = exceptionHandler.handleConflict(new QuoteConflictException("Quote already converted"), request);

        assertEquals(HttpStatus.CONFLICT, response.getStatusCode());
        assertNotNull(response.getBody());
        assertEquals(409, response.getBody().status());
        assertEquals("Quote already converted", response.getBody().message());
    }

    @Test
    void shouldMapQuoteBusinessRuleExceptionTo422() {
        ResponseEntity<ApiError> response = exceptionHandler.handleBusinessRule(new QuoteBusinessRuleException("Quote is expired and cannot be converted"), request);

        assertEquals(HttpStatus.UNPROCESSABLE_CONTENT, response.getStatusCode());
        assertNotNull(response.getBody());
        assertEquals(422, response.getBody().status());
        assertEquals("Unprocessable Entity", response.getBody().error());
        assertEquals("Quote is expired and cannot be converted", response.getBody().message());
    }

    @Test
    void shouldMapQuoteNotFoundExceptionTo404() {
        ResponseEntity<ApiError> response = exceptionHandler.handleNotFound(new QuoteNotFoundException("Quote not found"), request);

        assertEquals(HttpStatus.NOT_FOUND, response.getStatusCode());
        assertNotNull(response.getBody());
        assertEquals(404, response.getBody().status());
        assertEquals("Quote not found", response.getBody().message());
    }

    @Test
    void shouldMapSalesConflictExceptionTo409() {
        ResponseEntity<ApiError> response = exceptionHandler.handleConflict(new SalesConflictException("El usuario ya tiene una caja abierta."), request);

        assertEquals(HttpStatus.CONFLICT, response.getStatusCode());
        assertNotNull(response.getBody());
        assertEquals(409, response.getBody().status());
        assertEquals("El usuario ya tiene una caja abierta.", response.getBody().message());
    }

    @Test
    void shouldMapMalformedBillingPreconditionTo400() {
        ResponseEntity<ApiError> response = exceptionHandler.handlePreconditionFormat(
                new BillingPreconditionFormatException("If-Match invalido"),
                request
        );

        assertEquals(HttpStatus.BAD_REQUEST, response.getStatusCode());
        assertNotNull(response.getBody());
        assertEquals(400, response.getBody().status());
        assertEquals("If-Match invalido", response.getBody().message());
    }

    @Test
    void shouldMapMissingBillingPreconditionTo428WithoutCaching() {
        String message = "El header If-Match es obligatorio para modificar una serie. Recarga la serie y vuelve a intentarlo con su versión vigente.";

        ResponseEntity<ApiError> response = exceptionHandler.handlePreconditionRequired(
                new BillingPreconditionRequiredException(message),
                request
        );

        assertEquals(HttpStatus.PRECONDITION_REQUIRED, response.getStatusCode());
        assertNotNull(response.getBody());
        assertEquals(428, response.getBody().status());
        assertEquals(message, response.getBody().message());
        assertEquals("no-store", response.getHeaders().getFirst(CACHE_CONTROL));
    }

    @Test
    void shouldMapExplicitAndResidualOptimisticConflictsTo412WithoutOrmDetails() {
        ResponseEntity<ApiError> explicit = exceptionHandler.handlePreconditionFailed(
                new BillingPreconditionFailedException("La serie cambio"),
                request
        );
        ResponseEntity<ApiError> residual = exceptionHandler.handlePreconditionFailed(
                new ObjectOptimisticLockingFailureException("BillingSeriesEntity", 41L),
                request
        );

        assertEquals(HttpStatus.PRECONDITION_FAILED, explicit.getStatusCode());
        assertEquals("La serie cambio", explicit.getBody().message());
        assertEquals(HttpStatus.PRECONDITION_FAILED, residual.getStatusCode());
        assertEquals(412, residual.getBody().status());
        assertEquals(
                "La serie fue modificada concurrentemente. Recarga su estado antes de intentar nuevamente.",
                residual.getBody().message()
        );
    }
    @Test
    void malformedDateMappingIsLimitedToSelectedGetQueries() {
        var ex=new org.springframework.web.method.annotation.MethodArgumentTypeMismatchException("bad",java.time.LocalDate.class,"from",null,new IllegalArgumentException());
        for(String path:java.util.List.of("/api/v1/sales","/api/v1/sales/list-items","/api/v1/reports/sales","/api/v1/reports/top-products"))
            assertEquals(HttpStatus.BAD_REQUEST,exceptionHandler.handleRecoveryIdentifier(ex,new MockHttpServletRequest("GET",path)).getStatusCode());
        assertEquals(HttpStatus.INTERNAL_SERVER_ERROR,exceptionHandler.handleRecoveryIdentifier(ex,new MockHttpServletRequest("GET","/api/v1/reports/inventory-movements")).getStatusCode());
        assertEquals(HttpStatus.INTERNAL_SERVER_ERROR,exceptionHandler.handleRecoveryIdentifier(ex,new MockHttpServletRequest("POST","/api/v1/sales")).getStatusCode());
    }

    // ------------------------------------------------------------------ B5b-1: cuerpos de solicitud ilegibles (B-24)

    private static final String PARSER_DETAIL = "Unexpected character ('x' (code 120)) secret-token-zz9 at [Source: REDACTED; line: 1, column: 20]";

    private static org.springframework.http.converter.HttpMessageNotReadableException unreadable() {
        return new org.springframework.http.converter.HttpMessageNotReadableException(PARSER_DETAIL,
                new RuntimeException("cause secret-token-zz9"), new org.springframework.mock.http.MockHttpInputMessage(new byte[0]));
    }

    private static MockHttpServletRequest post(String path) {
        MockHttpServletRequest request = new MockHttpServletRequest("POST", path);
        request.setAttribute(ErrorResponseFactory.TRACE_ID_ATTRIBUTE, "test-trace-id");
        return request;
    }

    @Test
    void unreadableBodyOnOrdinaryRoutesIs400WithAFixedMessageAndNoParserDetail() {
        ResponseEntity<?> response = exceptionHandler.handleUnreadableBody(unreadable(), post("/api/v1/categories"));

        assertEquals(HttpStatus.BAD_REQUEST, response.getStatusCode());
        ApiError body = (ApiError) response.getBody();
        assertNotNull(body);
        assertEquals(400, body.status());
        assertEquals("Bad Request", body.error());
        assertEquals("Invalid request body", body.message());
        assertEquals("/api/v1/categories", body.path());
        assertEquals("test-trace-id", body.traceId());
        assertFalse(body.toString().contains("secret-token-zz9"), "the parser text and the cause are never returned");
    }

    @Test
    void checkoutRoutesKeepTheirOwnMessage() {
        for (String path : java.util.List.of("/api/v1/sales", "/api/v1/sales/operations", "/api/v1/sales/operations/" + java.util.UUID.randomUUID() + "/complete",
                "/api/v1/quotes/7/convert-to-sale")) {
            ResponseEntity<?> response = exceptionHandler.handleUnreadableBody(unreadable(), post(path));
            assertEquals(HttpStatus.BAD_REQUEST, response.getStatusCode(), path);
            assertEquals("Invalid checkout request format", ((ApiError) response.getBody()).message(), path);
        }
    }

    @Test
    void sensitiveAuthenticationAndStorefrontRoutesKeepTheirPreviousTreatment() {
        ResponseEntity<?> auth = exceptionHandler.handleUnreadableBody(unreadable(), post("/api/v1/auth/sessions/revoke"));
        assertEquals(HttpStatus.BAD_REQUEST, auth.getStatusCode());
        assertEquals("Sensitive request failed", ((ApiError) auth.getBody()).message());

        // Storefront: sin cambios (fuera del alcance autorizado; el Storefront no recibe cuerpos JSON hoy).
        ResponseEntity<?> storefront = exceptionHandler.handleUnreadableBody(unreadable(), post("/api/v1/storefront/orders"));
        assertEquals(HttpStatus.INTERNAL_SERVER_ERROR, storefront.getStatusCode());
    }

    @Test
    void genuineInternalFailuresStayAsSanitized500() {
        for (Exception defect : java.util.List.<Exception>of(
                new IllegalStateException(PARSER_DETAIL),
                new org.springframework.http.converter.HttpMessageConversionException("Type definition error: " + PARSER_DETAIL),
                new org.springframework.http.converter.HttpMessageNotWritableException(PARSER_DETAIL))) {
            ResponseEntity<?> response = exceptionHandler.handleGeneric(defect, post("/api/v1/categories"));
            assertEquals(HttpStatus.INTERNAL_SERVER_ERROR, response.getStatusCode(), defect.getClass().getSimpleName());
            ApiError body = (ApiError) response.getBody();
            assertEquals("Unexpected error", body.message());
            assertFalse(body.toString().contains("secret-token-zz9"));
        }
    }

    @Test
    void onlyReadErrorsAttributableToTheClientAreRoutedToTheBodyHandler() {
        var resolver = new org.springframework.web.method.annotation.ExceptionHandlerMethodResolver(GlobalExceptionHandler.class);
        assertEquals("handleUnreadableBody", resolver.resolveMethodByThrowable(unreadable()).getName());
        assertEquals("handleGeneric", resolver.resolveMethodByThrowable(
                new org.springframework.http.converter.HttpMessageConversionException("definition defect")).getName(),
                "a server-side type definition defect is not a client error");
        assertEquals("handleGeneric", resolver.resolveMethodByThrowable(
                new org.springframework.http.converter.HttpMessageNotWritableException("write")).getName());
        assertEquals("handleGeneric", resolver.resolveMethodByThrowable(new IllegalStateException("x")).getName());
    }
}
