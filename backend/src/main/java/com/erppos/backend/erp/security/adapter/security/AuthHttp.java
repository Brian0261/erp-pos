package com.erppos.backend.erp.security.adapter.security;

import java.util.Set;

import org.springframework.util.AntPathMatcher;

import jakarta.servlet.http.HttpServletRequest;
import org.springframework.http.ResponseCookie;

/** Constantes y utilidades del contrato HTTP de autenticacion (SEC-SESSION-1D). */
public final class AuthHttp {

    /** Vinculacion obligatoria de solicitudes protegidas: UUID publico (no secreto) de la sesion que el cliente cree usar. */
    public static final String BINDING_HEADER = "X-Inktoy-Session";
    public static final String CSRF_HEADER = "X-XSRF-TOKEN";
    /** Token CSRF de la sesion verificada (solo en /auth/me; no se expone entre origenes: CORS solo expone ETag). */
    public static final String CSRF_RESPONSE_HEADER = "X-Inktoy-Csrf";
    /** not-applied: rollback/ausencia de efectos acreditados por el servidor. unknown: el commit pudo ocurrir. Sin cabecera: incierto. */
    public static final String OUTCOME_HEADER = "X-Inktoy-Auth-Outcome";
    public static final String CODE_HEADER = "X-Inktoy-Auth-Code";
    public static final String NOT_APPLIED = "not-applied";
    public static final String UNKNOWN = "unknown";

    public static final String AUTH_PREFIX = "/api/v1/auth/";
    public static final String LOGIN_PATH = "/api/v1/auth/login";
    public static final String LOGOUT_PATH = "/api/v1/auth/logout";
    public static final String SESSION_PATH = "/api/v1/auth/session";
    public static final String DISCARD_PATH = "/api/v1/auth/credential/discard";
    public static final String ME_PATH = "/api/v1/auth/me";
    public static final String PASSWORD_CHANGE_PATH = "/api/v1/auth/password/change";

    public static ResponseCookie sessionCookie(String name, String value) {
        return ResponseCookie.from(name, value).httpOnly(true).secure(true).sameSite("Strict").path("/").build();
    }

    /** Rutas publicas (sin admision de sesion). El login y el descarte gestionan la cookie por si mismos. */
    public static final String[] PUBLIC_PATHS = {LOGIN_PATH, DISCARD_PATH, "/actuator/health", "/api/v1/health", "/api/v1/health/**"};
    public static final String PUBLIC_GET_PATH = "/api/v1/storefront/**";

    static final Set<String> SAFE_METHODS = Set.of("GET", "HEAD", "OPTIONS", "TRACE");
    private static final AntPathMatcher MATCHER = new AntPathMatcher();

    private AuthHttp() {
    }

    public static boolean sensitive(String path) {
        return path.equals(PASSWORD_CHANGE_PATH) || path.startsWith(AUTH_PREFIX + "sessions")
                || path.startsWith(AUTH_PREFIX + "sensitive-actions/")
                || path.equals("/api/v1/billing/company-profile") || path.endsWith("/permanent-delete")
                || path.endsWith("/deletion-eligibility") || path.startsWith("/api/v1/admin/test-data-cleanup/");
    }

    static boolean formallyReauthenticates(String path) {
        return path.equals(PASSWORD_CHANGE_PATH) || path.equals(AUTH_PREFIX + "sessions/revoke")
                || path.equals(AUTH_PREFIX + "sessions/revoke-others");
    }

    public static String pathOf(HttpServletRequest request) {
        String uri = request.getRequestURI();
        String context = request.getContextPath();
        return context != null && !context.isEmpty() && uri.startsWith(context) ? uri.substring(context.length()) : uri;
    }

    public static boolean isSafeMethod(String method) {
        return SAFE_METHODS.contains(method);
    }

    public static boolean isPublic(HttpServletRequest request) {
        String path = pathOf(request);
        for (String pattern : PUBLIC_PATHS) {
            if (MATCHER.match(pattern, path)) {
                return true;
            }
        }
        return "GET".equals(request.getMethod()) && MATCHER.match(PUBLIC_GET_PATH, path);
    }

    /** Lecturas publicas sin credenciales (Storefront SSR y health): no llevan Origin ni Fetch Metadata de navegador. */
    public static boolean isPublicRead(HttpServletRequest request) {
        String path = pathOf(request);
        String method = request.getMethod();
        if (!"GET".equals(method) && !"HEAD".equals(method)) {
            return false;
        }
        return MATCHER.match(PUBLIC_GET_PATH, path) || MATCHER.match("/actuator/health", path)
                || MATCHER.match("/api/v1/health", path) || MATCHER.match("/api/v1/health/**", path);
    }

    public static boolean isAuthRoute(HttpServletRequest request) {
        return pathOf(request).startsWith(AUTH_PREFIX);
    }
}
