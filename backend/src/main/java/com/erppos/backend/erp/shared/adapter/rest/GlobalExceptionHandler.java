package com.erppos.backend.erp.shared.adapter.rest;

import com.erppos.backend.erp.catalog.domain.exception.CatalogBusinessRuleException;
import com.erppos.backend.erp.catalog.domain.exception.CatalogConflictException;
import com.erppos.backend.erp.catalog.domain.exception.CatalogNotFoundException;
import com.erppos.backend.erp.billing.domain.exception.BillingBusinessRuleException;
import com.erppos.backend.erp.billing.domain.exception.BillingConflictException;
import com.erppos.backend.erp.billing.domain.exception.BillingNotFoundException;
import com.erppos.backend.erp.billing.domain.exception.BillingPreconditionFailedException;
import com.erppos.backend.erp.billing.domain.exception.BillingPreconditionFormatException;
import com.erppos.backend.erp.billing.domain.exception.BillingPreconditionRequiredException;
import com.erppos.backend.erp.ecommerce.adapter.dto.storefront.PublicErrorResponse;
import com.erppos.backend.erp.ecommerce.domain.exception.EcommerceBusinessRuleException;
import com.erppos.backend.erp.ecommerce.domain.exception.EcommerceConflictException;
import com.erppos.backend.erp.ecommerce.domain.exception.EcommerceNotFoundException;
import com.erppos.backend.erp.inventory.domain.exception.InventoryBusinessRuleException;
import com.erppos.backend.erp.inventory.domain.exception.InventoryConflictException;
import com.erppos.backend.erp.inventory.domain.exception.InventoryNotFoundException;
import com.erppos.backend.erp.integrations.domain.exception.IntegrationBusinessRuleException;
import com.erppos.backend.erp.integrations.domain.exception.IntegrationNotFoundException;
import com.erppos.backend.erp.purchases.domain.exception.PurchaseBusinessRuleException;
import com.erppos.backend.erp.purchases.domain.exception.PurchaseConflictException;
import com.erppos.backend.erp.purchases.domain.exception.PurchaseNotFoundException;
import com.erppos.backend.erp.quotes.domain.exception.QuoteBusinessRuleException;
import com.erppos.backend.erp.quotes.domain.exception.QuoteConflictException;
import com.erppos.backend.erp.quotes.domain.exception.QuoteNotFoundException;
import com.erppos.backend.erp.sales.domain.exception.SalesBusinessRuleException;
import com.erppos.backend.erp.sales.domain.exception.SalesConflictException;
import com.erppos.backend.erp.sales.domain.exception.SalesNotFoundException;
import com.erppos.backend.erp.reports.domain.exception.ReportBusinessRuleException;
import com.erppos.backend.erp.reports.domain.exception.ReportNotFoundException;
import jakarta.servlet.http.HttpServletRequest;
import jakarta.validation.ConstraintViolationException;
import org.slf4j.Logger;
import org.slf4j.LoggerFactory;
import org.springframework.dao.DataIntegrityViolationException;
import org.springframework.dao.OptimisticLockingFailureException;
import org.springframework.http.HttpStatus;
import org.springframework.http.HttpHeaders;
import org.springframework.http.ResponseEntity;
import org.springframework.security.authentication.BadCredentialsException;
import org.springframework.security.authorization.AuthorizationDeniedException;
import org.springframework.validation.BindException;
import org.springframework.validation.FieldError;
import org.springframework.web.bind.MethodArgumentNotValidException;
import org.springframework.web.bind.MissingServletRequestParameterException;
import org.springframework.web.bind.annotation.ExceptionHandler;
import org.springframework.web.bind.annotation.RestControllerAdvice;
import org.springframework.web.method.annotation.HandlerMethodValidationException;
import org.springframework.web.method.annotation.MethodArgumentTypeMismatchException;
import org.springframework.web.servlet.resource.NoResourceFoundException;
import org.springframework.web.server.ResponseStatusException;

import java.time.Instant;
import java.util.stream.Collectors;

@RestControllerAdvice
public class GlobalExceptionHandler {

    private static final Logger LOGGER = LoggerFactory.getLogger(GlobalExceptionHandler.class);

    /** PREPROD-GATE-1 B5b-2b: etiqueta publica del 422 de regla de negocio. Spring 7 llama "Unprocessable Content" al estado. */
    private static final String BUSINESS_RULE_ERROR = "Unprocessable Entity";

    private final ErrorResponseFactory errorResponseFactory;

    public GlobalExceptionHandler(ErrorResponseFactory errorResponseFactory) {
        this.errorResponseFactory = errorResponseFactory;
    }

    @ExceptionHandler(com.erppos.backend.erp.sales.domain.exception.PriceConfirmationRequiredException.class)
    public ResponseEntity<com.erppos.backend.erp.sales.adapter.dto.PriceConfirmationErrorResponse> handlePriceConfirmation(
            com.erppos.backend.erp.sales.domain.exception.PriceConfirmationRequiredException ex, HttpServletRequest request) {
        ApiError base = errorResponseFactory.build(request, HttpStatus.CONFLICT, ex.getMessage());
        return ResponseEntity.status(HttpStatus.CONFLICT).header(HttpHeaders.CACHE_CONTROL, "no-store")
                .body(new com.erppos.backend.erp.sales.adapter.dto.PriceConfirmationErrorResponse(base.timestamp(), base.status(),
                        base.error(), base.message(), base.path(), base.traceId(), "PRICE_CONFIRMATION_REQUIRED",
                        ex.confirmedTotal(), ex.proposedTotal(), ex.changes()));
    }

    @ExceptionHandler(MethodArgumentNotValidException.class)
    public ResponseEntity<ApiError> handleValidation(MethodArgumentNotValidException ex, HttpServletRequest request) {
        String message = ex.getBindingResult()
                .getFieldErrors()
                .stream()
                .map(this::formatFieldError)
                .collect(Collectors.joining("; "));
        return ResponseEntity.badRequest().body(errorResponseFactory.build(request, HttpStatus.BAD_REQUEST, message));
    }

    @ExceptionHandler(com.erppos.backend.erp.sales.domain.exception.SaleOperationConflictException.class)
    public ResponseEntity<java.util.Map<String, Object>> handleSaleOperationConflict(
            com.erppos.backend.erp.sales.domain.exception.SaleOperationConflictException ex, HttpServletRequest request) {
        ApiError base = errorResponseFactory.build(request, HttpStatus.CONFLICT, ex.getMessage());
        java.util.Map<String, Object> body = new java.util.LinkedHashMap<>();
        body.put("timestamp", base.timestamp()); body.put("status", base.status()); body.put("error", base.error());
        body.put("message", base.message()); body.put("path", base.path()); body.put("traceId", base.traceId()); body.put("code", ex.code());
        return ResponseEntity.status(HttpStatus.CONFLICT).header(HttpHeaders.CACHE_CONTROL, "no-store").body(body);
    }

    /** COMM-RECOVERY-2 B1: rechazo determinista, previo a cualquier efecto, con codigo estable para la interfaz. */
    @ExceptionHandler(com.erppos.backend.erp.billing.domain.exception.FiscalIssuanceDisabledException.class)
    public ResponseEntity<java.util.Map<String, Object>> handleFiscalIssuanceDisabled(
            com.erppos.backend.erp.billing.domain.exception.FiscalIssuanceDisabledException ex, HttpServletRequest request) {
        ApiError base = errorResponseFactory.build(request, HttpStatus.CONFLICT, ex.getMessage());
        java.util.Map<String, Object> body = new java.util.LinkedHashMap<>();
        body.put("timestamp", base.timestamp()); body.put("status", base.status()); body.put("error", base.error());
        body.put("message", base.message()); body.put("path", base.path()); body.put("traceId", base.traceId()); body.put("code", ex.code());
        return ResponseEntity.status(HttpStatus.CONFLICT).header(HttpHeaders.CACHE_CONTROL, "no-store").body(body);
    }

    /** COMM-RECOVERY-2 B2: cierre de caja definitivamente no aplicado, con codigo estable. */
    @ExceptionHandler(com.erppos.backend.erp.sales.domain.exception.CashCloseConflictException.class)
    public ResponseEntity<java.util.Map<String, Object>> handleCashCloseConflict(
            com.erppos.backend.erp.sales.domain.exception.CashCloseConflictException ex, HttpServletRequest request) {
        ApiError base = errorResponseFactory.build(request, HttpStatus.CONFLICT, ex.getMessage());
        java.util.Map<String, Object> body = new java.util.LinkedHashMap<>();
        body.put("timestamp", base.timestamp()); body.put("status", base.status()); body.put("error", base.error());
        body.put("message", base.message()); body.put("path", base.path()); body.put("traceId", base.traceId()); body.put("code", ex.code());
        return ResponseEntity.status(HttpStatus.CONFLICT).header(HttpHeaders.CACHE_CONTROL, "no-store").body(body);
    }

    /**
     * Cuerpo de la solicitud ilegible o no interpretable (JSON malformado o truncado, contenido sobrante tras el documento,
     * tipo incompatible, fecha invalida, anidamiento excesivo, cuerpo ausente): es un error atribuible al cliente y Spring
     * lo clasifica como {@link org.springframework.http.converter.HttpMessageNotReadableException} (400), distinto de
     * {@code HttpMessageConversionException}/{@code InvalidDefinitionException}, que son defectos del servidor y siguen en
     * {@link #handleGeneric} (500). B5b-1: con Jackson 3 el contenido sobrante deja de tolerarse y este camino pasa a ser el
     * habitual; antes solo el checkout devolvia 400 y el resto terminaba en 500 generico (H-B5a-1/H-B5a-2, B-24).
     *
     * <p>El mensaje es fijo: nunca se devuelve ni se registra el texto de la excepcion (los analizadores citan fragmentos del
     * cuerpo), solo las clases. Las rutas sensibles de autenticacion y el Storefront conservan su tratamiento previo.
     */
    @ExceptionHandler(org.springframework.http.converter.HttpMessageNotReadableException.class)
    public ResponseEntity<?> handleUnreadableBody(org.springframework.http.converter.HttpMessageNotReadableException ex, HttpServletRequest request) {
        String path = request.getRequestURI();
        if (path.equals("/api/v1/sales") || path.startsWith("/api/v1/sales/operations") || path.matches("/api/v1/quotes/[^/]+/convert-to-sale")) {
            return ResponseEntity.badRequest().body(errorResponseFactory.build(request, HttpStatus.BAD_REQUEST, "Invalid checkout request format"));
        }
        if (com.erppos.backend.erp.security.adapter.security.AuthHttp.sensitive(path) || isStorefrontRequest(request)) {
            return handleGeneric(ex, request);
        }
        Throwable cause = ex.getCause();
        LOGGER.warn("Unreadable request body on {} {}: {}{}", request.getMethod(), path, ex.getClass().getSimpleName(),
                cause == null ? "" : " <- " + cause.getClass().getSimpleName());
        return ResponseEntity.badRequest().body(errorResponseFactory.build(request, HttpStatus.BAD_REQUEST, "Invalid request body"));
    }

    @ExceptionHandler(ConstraintViolationException.class)
    public ResponseEntity<ApiError> handleConstraintViolation(ConstraintViolationException ex, HttpServletRequest request) {
        return ResponseEntity.badRequest().body(errorResponseFactory.build(request, HttpStatus.BAD_REQUEST, ex.getMessage()));
    }

    @ExceptionHandler(MethodArgumentTypeMismatchException.class)
    public ResponseEntity<?> handleRecoveryIdentifier(MethodArgumentTypeMismatchException ex,HttpServletRequest request) {
        if ("GET".equals(request.getMethod()) && java.time.LocalDate.class.equals(ex.getRequiredType())
                && java.util.Set.of("from", "to").contains(ex.getName())
                && java.util.Set.of("/api/v1/sales", "/api/v1/sales/list-items", "/api/v1/reports/sales", "/api/v1/reports/top-products").contains(request.getRequestURI()))
            return ResponseEntity.badRequest().body(errorResponseFactory.build(request, HttpStatus.BAD_REQUEST, "Invalid date; use YYYY-MM-DD"));
        if(request.getRequestURI().startsWith("/api/v1/sales/operations"))
            return ResponseEntity.badRequest().body(errorResponseFactory.build(request,HttpStatus.BAD_REQUEST,"Invalid operation identifier or query parameter"));
        return handleGeneric(ex,request);
    }

    @ExceptionHandler({org.springframework.dao.PessimisticLockingFailureException.class,
            org.springframework.dao.QueryTimeoutException.class,org.springframework.transaction.TransactionTimedOutException.class})
    public ResponseEntity<?> handleCommercialLock(Exception ex,HttpServletRequest request) {
        return handleSaleOperationConflict(new com.erppos.backend.erp.sales.domain.exception.SaleOperationConflictException(
                "OPERATION_BUSY","The operation could not acquire its resources. Consult the same identity before retrying."),request);
    }

    @ExceptionHandler(org.springframework.jdbc.UncategorizedSQLException.class)
    public ResponseEntity<?> handleCommercialSqlWait(org.springframework.jdbc.UncategorizedSQLException ex,HttpServletRequest request) {
        String state=ex.getSQLException().getSQLState();
        String path=request.getRequestURI();
        if((path.startsWith("/api/v1/sales") || path.startsWith("/api/v1/quotes")
                || path.startsWith("/api/v1/billing") || path.startsWith("/api/v1/admin"))
                && java.util.Set.of("55P03","40P01","57014").contains(state)) return handleCommercialLock(ex,request);
        return handleGeneric(ex,request);
    }

    @ExceptionHandler(ResponseStatusException.class)
    public ResponseEntity<?> handleResponseStatus(ResponseStatusException ex, HttpServletRequest request) {
        HttpStatus status = HttpStatus.valueOf(ex.getStatusCode().value());
        if (isStorefrontRequest(request)) {
            return ResponseEntity.status(status)
                    .body(new PublicErrorResponse(
                            Instant.now(),
                            status.value(),
                            publicErrorCode(status),
                            ex.getReason() == null ? defaultPublicMessage(status) : ex.getReason(),
                            request.getRequestURI(),
                            traceId(request)
                    ));
        }
        return ResponseEntity.status(status)
                .body(errorResponseFactory.build(request, status, ex.getReason() == null ? status.getReasonPhrase() : ex.getReason()));
    }

    @ExceptionHandler(BadCredentialsException.class)
    public ResponseEntity<ApiError> handleBadCredentials(BadCredentialsException ex, HttpServletRequest request) {
        return ResponseEntity.status(HttpStatus.UNAUTHORIZED)
                .body(errorResponseFactory.build(request, HttpStatus.UNAUTHORIZED, "Invalid credentials"));
    }

    @ExceptionHandler({CatalogNotFoundException.class, InventoryNotFoundException.class, PurchaseNotFoundException.class, SalesNotFoundException.class, QuoteNotFoundException.class, BillingNotFoundException.class, ReportNotFoundException.class, IntegrationNotFoundException.class, EcommerceNotFoundException.class})
    public ResponseEntity<ApiError> handleNotFound(RuntimeException ex, HttpServletRequest request) {
        return ResponseEntity.status(HttpStatus.NOT_FOUND)
                .body(errorResponseFactory.build(request, HttpStatus.NOT_FOUND, ex.getMessage()));
    }

    @ExceptionHandler(BillingPreconditionFormatException.class)
    public ResponseEntity<ApiError> handlePreconditionFormat(
            BillingPreconditionFormatException ex,
            HttpServletRequest request
    ) {
        return ResponseEntity.badRequest()
                .body(errorResponseFactory.build(request, HttpStatus.BAD_REQUEST, ex.getMessage()));
    }

    @ExceptionHandler(BillingPreconditionRequiredException.class)
    public ResponseEntity<ApiError> handlePreconditionRequired(
            BillingPreconditionRequiredException ex,
            HttpServletRequest request
    ) {
        return ResponseEntity.status(HttpStatus.PRECONDITION_REQUIRED)
                .header(HttpHeaders.CACHE_CONTROL, "no-store")
                .body(errorResponseFactory.build(request, HttpStatus.PRECONDITION_REQUIRED, ex.getMessage()));
    }

    @ExceptionHandler({BillingPreconditionFailedException.class, OptimisticLockingFailureException.class})
    public ResponseEntity<ApiError> handlePreconditionFailed(Exception ex, HttpServletRequest request) {
        String message = ex instanceof BillingPreconditionFailedException
                ? ex.getMessage()
                : "La serie fue modificada concurrentemente. Recarga su estado antes de intentar nuevamente.";
        return ResponseEntity.status(HttpStatus.PRECONDITION_FAILED)
                .body(errorResponseFactory.build(request, HttpStatus.PRECONDITION_FAILED, message));
    }

    @ExceptionHandler({CatalogConflictException.class, InventoryConflictException.class, PurchaseConflictException.class, SalesConflictException.class, QuoteConflictException.class, BillingConflictException.class, EcommerceConflictException.class, DataIntegrityViolationException.class})
    public ResponseEntity<ApiError> handleConflict(Exception ex, HttpServletRequest request) {
        String message = (ex instanceof CatalogConflictException
                || ex instanceof InventoryConflictException
                || ex instanceof PurchaseConflictException
                || ex instanceof SalesConflictException
                || ex instanceof QuoteConflictException
                || ex instanceof BillingConflictException
                || ex instanceof EcommerceConflictException)
                ? ex.getMessage()
                : "Conflict: duplicated value";
        return ResponseEntity.status(HttpStatus.CONFLICT)
                .body(errorResponseFactory.build(request, HttpStatus.CONFLICT, message));
    }

    @ExceptionHandler({CatalogBusinessRuleException.class, InventoryBusinessRuleException.class, PurchaseBusinessRuleException.class, SalesBusinessRuleException.class, QuoteBusinessRuleException.class, BillingBusinessRuleException.class, ReportBusinessRuleException.class, IntegrationBusinessRuleException.class, EcommerceBusinessRuleException.class})
    public ResponseEntity<ApiError> handleBusinessRule(RuntimeException ex, HttpServletRequest request) {
        return ResponseEntity.status(HttpStatus.UNPROCESSABLE_CONTENT)
                .body(errorResponseFactory.build(request, HttpStatus.UNPROCESSABLE_CONTENT, BUSINESS_RULE_ERROR, ex.getMessage()));
    }

    @ExceptionHandler(AuthorizationDeniedException.class)
    public ResponseEntity<ApiError> handleAuthorizationDenied(AuthorizationDeniedException ex, HttpServletRequest request) {
        return ResponseEntity.status(HttpStatus.FORBIDDEN)
                .body(errorResponseFactory.build(request, HttpStatus.FORBIDDEN, "Access denied"));
    }

    @ExceptionHandler(NoResourceFoundException.class)
    public ResponseEntity<?> handleNoResourceFound(NoResourceFoundException ex, HttpServletRequest request) {
        if (isStorefrontRequest(request)) {
            return ResponseEntity.status(HttpStatus.NOT_FOUND)
                    .body(new PublicErrorResponse(
                            Instant.now(),
                            HttpStatus.NOT_FOUND.value(),
                            "PUBLIC_RESOURCE_NOT_FOUND",
                            "Public resource not found",
                            request.getRequestURI(),
                            traceId(request)
                    ));
        }
        return handleGeneric(ex, request);
    }

    /**
     * Metodo HTTP no permitido en una ruta existente: 405 con {@code Allow} (RFC 9110, 15.5.6) y el cuerpo de error
     * sanitizado de siempre, en lugar del 500 generico. Las peticiones Storefront conservan su comportamiento previo.
     */
    @ExceptionHandler(org.springframework.web.HttpRequestMethodNotSupportedException.class)
    public ResponseEntity<?> handleMethodNotSupported(org.springframework.web.HttpRequestMethodNotSupportedException ex,
                                                      HttpServletRequest request) {
        if (isStorefrontRequest(request)) {
            return handleGeneric(ex, request);
        }
        ResponseEntity.BodyBuilder response = ResponseEntity.status(HttpStatus.METHOD_NOT_ALLOWED);
        java.util.Set<org.springframework.http.HttpMethod> supported = ex.getSupportedHttpMethods();
        if (supported != null && !supported.isEmpty()) {
            response.allow(supported.toArray(new org.springframework.http.HttpMethod[0]));
        }
        return response.body(errorResponseFactory.build(request, HttpStatus.METHOD_NOT_ALLOWED, "Method not allowed"));
    }

    @ExceptionHandler(Exception.class)
    public ResponseEntity<?> handleGeneric(Exception ex, HttpServletRequest request) {
        if (com.erppos.backend.erp.security.adapter.security.AuthHttp.sensitive(request.getRequestURI())) {
            boolean malformed = ex instanceof org.springframework.http.converter.HttpMessageNotReadableException
                    || ex instanceof org.springframework.web.bind.MissingServletRequestParameterException
                    || ex instanceof MethodArgumentTypeMismatchException;
            HttpStatus status = malformed ? HttpStatus.BAD_REQUEST : HttpStatus.INTERNAL_SERVER_ERROR;
            LOGGER.warn("Sensitive request failed: {}", ex.getClass().getSimpleName());
            return ResponseEntity.status(status).body(errorResponseFactory.build(request, status, "Sensitive request failed"));
        }
        LOGGER.error("Unhandled exception while processing {} {}", request.getMethod(), request.getRequestURI(), ex);
        if (isStorefrontRequest(request)) {
            if (isStorefrontInvalidRequestException(ex)) {
                return ResponseEntity.badRequest()
                        .body(new PublicErrorResponse(
                                Instant.now(),
                                HttpStatus.BAD_REQUEST.value(),
                                "PUBLIC_INVALID_REQUEST",
                                "Invalid public request",
                                request.getRequestURI(),
                                traceId(request)
                        ));
            }
            return ResponseEntity.internalServerError()
                    .body(new PublicErrorResponse(
                            Instant.now(),
                            HttpStatus.INTERNAL_SERVER_ERROR.value(),
                            "PUBLIC_INTERNAL_ERROR",
                            "Unexpected public error",
                            request.getRequestURI(),
                            traceId(request)
                    ));
        }
        return ResponseEntity.internalServerError()
                .body(errorResponseFactory.build(request, HttpStatus.INTERNAL_SERVER_ERROR, "Unexpected error"));
    }

    private String formatFieldError(FieldError fieldError) {
        return fieldError.getField() + " " + fieldError.getDefaultMessage();
    }

    private boolean isStorefrontRequest(HttpServletRequest request) {
        return request.getRequestURI().startsWith("/api/v1/storefront/");
    }

    private String traceId(HttpServletRequest request) {
        String traceId = (String) request.getAttribute(ErrorResponseFactory.TRACE_ID_ATTRIBUTE);
        return traceId == null ? "N/A" : traceId;
    }

    // Los ResponseStatusException 422 llegan como UNPROCESSABLE_CONTENT (HttpStatus.valueOf) y usan el codigo generico: no hay
    // productor en produccion y el comportamiento se conserva (Http422ContractTest).
    private String publicErrorCode(HttpStatus status) {
        if (status == HttpStatus.BAD_REQUEST) {
            return "PUBLIC_INVALID_REQUEST";
        }
        if (status == HttpStatus.NOT_FOUND) {
            return "PUBLIC_RESOURCE_NOT_FOUND";
        }
        return "PUBLIC_INTERNAL_ERROR";
    }

    private String defaultPublicMessage(HttpStatus status) {
        if (status == HttpStatus.BAD_REQUEST) {
            return "Invalid public request";
        }
        if (status == HttpStatus.NOT_FOUND) {
            return "Public resource not found";
        }
        return "Unexpected public error";
    }

    private boolean isStorefrontInvalidRequestException(Exception ex) {
        return ex instanceof MethodArgumentTypeMismatchException
                || ex instanceof MissingServletRequestParameterException
                || ex instanceof BindException
                || ex instanceof HandlerMethodValidationException;
    }
}
