package com.erppos.backend.erp.security.adapter.security;

import java.io.IOException;

import org.slf4j.Logger;
import org.slf4j.LoggerFactory;
import org.springframework.http.HttpHeaders;
import org.springframework.http.HttpMethod;
import org.springframework.security.authentication.UsernamePasswordAuthenticationToken;
import org.springframework.security.core.context.SecurityContextHolder;
import org.springframework.security.web.authentication.WebAuthenticationDetailsSource;
import org.springframework.stereotype.Component;
import org.springframework.util.AntPathMatcher;
import org.springframework.web.filter.OncePerRequestFilter;

import com.erppos.backend.erp.security.application.SecurityAuditLogger;
import com.erppos.backend.erp.security.application.SessionAdmissionService;
import com.erppos.backend.erp.security.application.SessionAdmissionService.Admission;
import com.erppos.backend.erp.security.application.port.SessionStoreUnavailableException;
import com.erppos.backend.erp.security.domain.session.AdmissionDecision;
import com.erppos.backend.erp.security.infrastructure.jwt.InvalidSessionTokenException;
import com.erppos.backend.erp.security.infrastructure.jwt.JwtTokenService;
import com.erppos.backend.erp.security.infrastructure.jwt.SessionTokenClaims;

import jakarta.servlet.FilterChain;
import jakarta.servlet.ServletException;
import jakarta.servlet.http.HttpServletRequest;
import jakarta.servlet.http.HttpServletResponse;

/**
 * Admision de credenciales bearer: parseo unico, un SELECT y principal con roles vivos. Fail-closed: ninguna
 * excepcion de la verificacion escapa del filtro (se marca {@link AuthFailure}, se limpia el contexto y la cadena
 * continua; el entry point responde 401/503/500). La ejecucion del controlador queda FUERA del bloque protegido,
 * de modo que sus errores nunca se clasifican como errores de autenticacion.
 */
@Component
public class JwtAuthenticationFilter extends OncePerRequestFilter {

    private static final Logger LOGGER = LoggerFactory.getLogger(JwtAuthenticationFilter.class);
    private static final String BEARER_PREFIX = "Bearer ";
    private static final AntPathMatcher MATCHER = new AntPathMatcher();
    /** Peticiones que no cuentan como actividad (verificacion automatica y cierre de sesion). */
    private static final String ME_PATH = "/api/v1/auth/me";
    private static final String LOGOUT_PATH = "/api/v1/auth/logout";

    private final JwtTokenService jwtTokenService;
    private final SessionAdmissionService admissionService;
    private final SecurityAuditLogger audit;

    public JwtAuthenticationFilter(JwtTokenService jwtTokenService, SessionAdmissionService admissionService,
                                   SecurityAuditLogger audit) {
        this.jwtTokenService = jwtTokenService;
        this.admissionService = admissionService;
        this.audit = audit;
    }

    @Override
    protected boolean shouldNotFilter(HttpServletRequest request) {
        String path = pathOf(request);
        for (String pattern : SecurityConfig.PUBLIC_PATHS) {
            if (MATCHER.match(pattern, path)) {
                return true;
            }
        }
        return HttpMethod.GET.matches(request.getMethod()) && MATCHER.match(SecurityConfig.PUBLIC_GET_PATH, path);
    }

    @Override
    protected void doFilterInternal(HttpServletRequest request, HttpServletResponse response, FilterChain filterChain)
            throws ServletException, IOException {
        String authHeader = request.getHeader(HttpHeaders.AUTHORIZATION);
        if (authHeader != null && authHeader.regionMatches(true, 0, BEARER_PREFIX, 0, BEARER_PREFIX.length())
                && SecurityContextHolder.getContext().getAuthentication() == null) {
            authenticate(request, authHeader.substring(BEARER_PREFIX.length()));
        }
        filterChain.doFilter(request, response);
    }

    private void authenticate(HttpServletRequest request, String token) {
        try {
            SessionTokenClaims claims = jwtTokenService.parse(token);
            Admission admission = admissionService.admit(claims, countsAsActivity(request));
            if (admission.decision() == AdmissionDecision.ADMITTED) {
                ErpUserDetails principal = admission.principal();
                UsernamePasswordAuthenticationToken authentication = new UsernamePasswordAuthenticationToken(
                        principal, null, principal.getAuthorities());
                authentication.setDetails(new WebAuthenticationDetailsSource().buildDetails(request));
                SecurityContextHolder.getContext().setAuthentication(authentication);
            } else {
                audit.admissionRejected(admission.decision());
                fail(request, AuthFailure.INVALID_TOKEN);
            }
        } catch (InvalidSessionTokenException ex) {
            audit.invalidToken(ex.getReason().name());
            fail(request, AuthFailure.INVALID_TOKEN);
        } catch (SessionStoreUnavailableException ex) {
            audit.storeUnavailable("admission");
            fail(request, AuthFailure.UNAVAILABLE);
        } catch (RuntimeException ex) {
            LOGGER.error("Unexpected failure while verifying the session credential", ex);
            fail(request, AuthFailure.ERROR);
        }
    }

    private static void fail(HttpServletRequest request, AuthFailure failure) {
        SecurityContextHolder.clearContext();
        request.setAttribute(AuthFailure.ATTRIBUTE, failure);
    }

    private static boolean countsAsActivity(HttpServletRequest request) {
        String path = pathOf(request);
        return !ME_PATH.equals(path) && !LOGOUT_PATH.equals(path);
    }

    private static String pathOf(HttpServletRequest request) {
        String uri = request.getRequestURI();
        String context = request.getContextPath();
        return context != null && !context.isEmpty() && uri.startsWith(context) ? uri.substring(context.length()) : uri;
    }
}
