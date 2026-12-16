package com.erppos.backend.e2e;

import com.erppos.backend.erp.security.adapter.rest.OwnSessionController;
import jakarta.servlet.http.HttpServletRequest;
import java.lang.reflect.Type;
import java.util.List;
import java.util.UUID;
import org.springframework.boot.test.context.TestComponent;
import org.springframework.core.MethodParameter;
import org.springframework.http.HttpInputMessage;
import org.springframework.http.HttpStatus;
import org.springframework.http.converter.HttpMessageConverter;
import org.springframework.jdbc.core.JdbcTemplate;
import org.springframework.jdbc.core.namedparam.NamedParameterJdbcTemplate;
import org.springframework.web.bind.annotation.ControllerAdvice;
import org.springframework.web.server.ResponseStatusException;
import org.springframework.web.servlet.mvc.method.annotation.RequestBodyAdviceAdapter;

import javax.sql.DataSource;
import java.util.Map;

/** Separate, test-only session policy for the dedicated Commercial fixture. */
final class RecoverySessionQaPolicy {
    static final int FIXTURE = 11;
    private static final String ROOT = "/api/v1/auth/sessions";
    private static final String RECEIPTS = "/api/v1/auth/sensitive-actions/";
    private static final String PASSWORD_CHANGE = "/api/v1/auth/password/change";
    private static final String BINDING = "X-Inktoy-Session";
    private static final String UUID_PATH = "[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}";
    private final E2eQaConfiguration.Identity identity;
    private final NamedParameterJdbcTemplate jdbc;

    RecoverySessionQaPolicy(E2eQaConfiguration.Identity identity, DataSource dataSource) {
        this.identity = identity;
        this.jdbc = new NamedParameterJdbcTemplate(new JdbcTemplate(dataSource));
    }

    static boolean reserved(String path) {
        return path.equals(ROOT) || path.startsWith(ROOT + "/") || path.startsWith(RECEIPTS)
                || path.equals(PASSWORD_CHANGE);
    }

    static boolean routeAllowed(String method, String path, String query) {
        if ("GET".equals(method) && ROOT.equals(path)) return query == null;
        if ("POST".equals(method) && (path.equals(ROOT + "/revoke") || path.equals(ROOT + "/revoke-others")
                || path.equals(PASSWORD_CHANGE))) {
            return query == null;
        }
        return "GET".equals(method) && path.matches(RECEIPTS + UUID_PATH)
                && query != null
                && query.matches("operation=SESSION_REVOKED&targetDigest=[0-9a-f]{64}");
    }

    boolean allows(HttpServletRequest request) {
        if (!routeAllowed(request.getMethod(), request.getRequestURI(), request.getQueryString())
                || !identity.runId().equals(request.getHeader("X-QA-Proxy-Run"))) return false;
        String binding = request.getHeader(BINDING);
        return binding != null && binding.matches(UUID_PATH)
                && owns(List.of(UUID.fromString(binding)));
    }

    boolean owns(List<UUID> refs) {
        if (refs == null || refs.isEmpty() || refs.size() > 100 || refs.stream().anyMatch(java.util.Objects::isNull)) {
            return false;
        }
        Integer found = jdbc.queryForObject("""
                select count(*) from auth_sessions s join users u on u.id=s.user_id
                where u.active and u.username=:fixture and s.binding_id in (:refs)
                """, Map.of("fixture", identity.username() + "_" + FIXTURE, "refs", refs), Integer.class);
        return found != null && found == refs.size();
    }

    @TestComponent
    @ControllerAdvice(assignableTypes = OwnSessionController.class)
    static class Targets extends RequestBodyAdviceAdapter {
        private final RecoverySessionQaPolicy policy;

        Targets(RecoverySessionQaPolicy policy) { this.policy = policy; }

        @Override
        public boolean supports(MethodParameter parameter, Type type, Class<? extends HttpMessageConverter<?>> converter) {
            return type == OwnSessionController.Revoke.class || type == OwnSessionController.Others.class;
        }

        @Override
        public Object afterBodyRead(Object body, HttpInputMessage input, MethodParameter parameter, Type type,
                                    Class<? extends HttpMessageConverter<?>> converter) {
            List<UUID> refs = body instanceof OwnSessionController.Revoke intent
                    ? intent.sessionRefs() : ((OwnSessionController.Others) body).expectedSessionRefs();
            if (!policy.owns(refs)) throw new ResponseStatusException(HttpStatus.FORBIDDEN, "QA_SESSION_TARGET_DENIED");
            return body;
        }
    }
}
