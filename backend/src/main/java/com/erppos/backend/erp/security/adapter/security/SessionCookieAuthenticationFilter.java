package com.erppos.backend.erp.security.adapter.security;

import java.io.IOException;
import java.time.Instant;
import java.util.Collections;
import java.util.List;
import java.util.Optional;
import java.util.UUID;

import org.slf4j.Logger;
import org.slf4j.LoggerFactory;
import org.springframework.http.HttpHeaders;
import org.springframework.http.HttpStatus;
import org.springframework.security.authentication.UsernamePasswordAuthenticationToken;
import org.springframework.security.core.context.SecurityContextHolder;
import org.springframework.security.web.authentication.WebAuthenticationDetailsSource;
import org.springframework.stereotype.Component;
import org.springframework.web.filter.OncePerRequestFilter;

import com.erppos.backend.erp.security.application.SecurityAuditLogger;
import com.erppos.backend.erp.security.application.SessionAdmissionService;
import com.erppos.backend.erp.security.application.SessionAdmissionService.Admission;
import com.erppos.backend.erp.security.application.port.SessionStoreUnavailableException;
import com.erppos.backend.erp.security.domain.session.AdmissionDecision;
import com.erppos.backend.erp.security.infrastructure.config.AuthSecuritySettings;
import com.erppos.backend.erp.security.infrastructure.credential.SessionCredentialCodec;

import jakarta.servlet.FilterChain;
import jakarta.servlet.ServletException;
import jakarta.servlet.http.Cookie;
import jakarta.servlet.http.HttpServletRequest;
import jakarta.servlet.http.HttpServletResponse;

/**
 * Admision por cookie de sesion opaca, en este orden exacto: (a) rechazo de cualquier {@code Authorization} (el bearer
 * ya no existe) sin tocar la base de datos; (b) parseo unico de la cookie (0 = anonimo, mas de una = ambigua);
 * (c) admision con una sola consulta, sin escrituras; (d) vinculacion obligatoria ({@code X-Inktoy-Session}: 428
 * ausente, 409 distinta); (e) contexto con un principal SIN secreto y atributos de la peticion para CSRF y actividad.
 * Fail-closed: ninguna excepcion de la verificacion escapa (se marca {@link AuthFailure}, se limpia el contexto y la
 * cadena continua hasta el entry point 401/503/500). La ejecucion del controlador queda fuera del bloque protegido.
 */
@Component
public class SessionCookieAuthenticationFilter extends OncePerRequestFilter {

    /** Token CSRF esperado de la sesion admitida (derivado del secreto; el secreto nunca sale del filtro). */
    public static final String CSRF_ATTRIBUTE = SessionCookieAuthenticationFilter.class.getName() + ".csrf";
    /** {@link ActivityCandidate} de la peticion admitida, consumido por {@link SessionActivityFilter}. */
    public static final String ACTIVITY_ATTRIBUTE = SessionCookieAuthenticationFilter.class.getName() + ".activity";

    /** Datos publicos de la sesion admitida para el bootstrap (vinculacion y expiracion absoluta; sin secretos). */
    public static final String SESSION_ATTRIBUTE = SessionCookieAuthenticationFilter.class.getName() + ".session";
    static final String REAUTH_CREDENTIAL = SessionCookieAuthenticationFilter.class.getName() + ".reauth";

    public record ActivityCandidate(UUID sessionId, Instant admittedAt) {
    }

    public record AdmittedSession(UUID bindingId, Instant expiresAt) {
    }

    private static final Logger LOGGER = LoggerFactory.getLogger(SessionCookieAuthenticationFilter.class);

    private final SessionCredentialCodec codec;
    private final SessionAdmissionService admissionService;
    private final AuthSecuritySettings settings;
    private final AuthErrorWriter writer;
    private final SecurityAuditLogger audit;

    public SessionCookieAuthenticationFilter(SessionCredentialCodec codec, SessionAdmissionService admissionService,
                                             AuthSecuritySettings settings, AuthErrorWriter writer,
                                             SecurityAuditLogger audit) {
        this.codec = codec;
        this.admissionService = admissionService;
        this.settings = settings;
        this.writer = writer;
        this.audit = audit;
    }

    @Override
    protected boolean shouldNotFilter(HttpServletRequest request) {
        return AuthHttp.isPublic(request);
    }

    @Override
    protected void doFilterInternal(HttpServletRequest request, HttpServletResponse response, FilterChain chain)
            throws ServletException, IOException {
        if (SecurityContextHolder.getContext().getAuthentication() == null && !authenticate(request, response)) {
            return;
        }
        chain.doFilter(request, response);
    }

    /** @return false si ya se escribio una respuesta definitiva (vinculacion) y la cadena no debe continuar. */
    private boolean authenticate(HttpServletRequest request, HttpServletResponse response) throws IOException {
        if (request.getHeader(HttpHeaders.AUTHORIZATION) != null) {
            audit.guardRejected("legacy-authorization");
            fail(request, AuthFailure.LEGACY_CREDENTIAL);
            return true;
        }
        List<Cookie> cookies = cookiesNamed(request);
        if (cookies.isEmpty()) {
            return true;                                    // anonimo: el entry point responde 401 si la ruta lo exige
        }
        if (cookies.size() > 1) {
            audit.guardRejected("ambiguous-credential");
            fail(request, AuthFailure.AMBIGUOUS);
            return true;
        }
        Optional<SessionCredentialCodec.Parsed> parsed = codec.parse(cookies.get(0).getValue());
        if (parsed.isEmpty()) {
            audit.guardRejected("malformed-credential");
            fail(request, AuthFailure.INVALID_CREDENTIAL);
            return true;
        }
        SessionCredentialCodec.Parsed credential = parsed.get();
        try {
            Admission admission = admissionService.admit(credential);
            if (admission.decision() != AdmissionDecision.ADMITTED) {
                audit.admissionRejected(admission.decision());
                fail(request, admission.superseded() ? AuthFailure.SUPERSEDED
                        : admission.ended() ? AuthFailure.ENDED : AuthFailure.INVALID_CREDENTIAL);
                return true;
            }
            if (!AuthHttp.SESSION_PATH.equals(AuthHttp.pathOf(request)) && !bindingMatches(request, response, admission)) {
                return false;
            }
            ErpUserDetails principal = admission.principal();
            UsernamePasswordAuthenticationToken authentication = new UsernamePasswordAuthenticationToken(
                    principal, null, principal.getAuthorities());
            authentication.setDetails(new WebAuthenticationDetailsSource().buildDetails(request));
            SecurityContextHolder.getContext().setAuthentication(authentication);
            request.setAttribute(CSRF_ATTRIBUTE, admission.csrfToken());
            request.setAttribute(SESSION_ATTRIBUTE, new AdmittedSession(principal.getBindingId(), admission.expiresAt()));
            if (AuthHttp.formallyReauthenticates(AuthHttp.pathOf(request))) {
                request.setAttribute(REAUTH_CREDENTIAL,
                        com.erppos.backend.erp.security.application.AuthApplicationService.presented(credential));
            }
            if (admission.touchEligible() && countsAsActivity(request)) {
                request.setAttribute(ACTIVITY_ATTRIBUTE, new ActivityCandidate(principal.getSessionId(), admission.admittedAt()));
            }
        } catch (SessionStoreUnavailableException ex) {
            audit.storeUnavailable("admission");
            fail(request, AuthFailure.UNAVAILABLE);
        } catch (RuntimeException ex) {
            LOGGER.error("Unexpected failure while verifying the session credential", ex);
            fail(request, AuthFailure.ERROR);
        } finally {
            credential.clear();
        }
        return true;
    }

    /** 428 si falta, 409 si es distinta, duplicada o malformada. Sin efectos: la peticion no llega al controlador. */
    private boolean bindingMatches(HttpServletRequest request, HttpServletResponse response, Admission admission)
            throws IOException {
        List<String> values = Collections.list(request.getHeaders(AuthHttp.BINDING_HEADER));
        if (values.isEmpty()) {
            audit.guardRejected("binding-missing");
            writer.write(request, response, HttpStatus.PRECONDITION_REQUIRED, "BINDING_REQUIRED",
                    "Session binding required", AuthHttp.NOT_APPLIED);
            return false;
        }
        UUID presented = values.size() == 1 ? parseUuid(values.get(0)) : null;
        if (presented == null || !presented.equals(admission.principal().getBindingId())) {
            audit.guardRejected("binding-mismatch");
            writer.write(request, response, HttpStatus.CONFLICT, "AUTH_SESSION_MISMATCH",
                    "Session binding mismatch", AuthHttp.NOT_APPLIED);
            return false;
        }
        return true;
    }

    private List<Cookie> cookiesNamed(HttpServletRequest request) {
        Cookie[] all = request.getCookies();
        if (all == null) {
            return List.of();
        }
        String name = settings.cookieName();
        return java.util.Arrays.stream(all).filter(c -> name.equals(c.getName())).toList();
    }

    private static UUID parseUuid(String value) {
        if (value == null || value.length() != 36) {
            return null;
        }
        try {
            return UUID.fromString(value);
        } catch (IllegalArgumentException ex) {
            return null;
        }
    }

    /** Verificacion automatica, bootstrap y cierre de sesion no cuentan como actividad. */
    private static boolean countsAsActivity(HttpServletRequest request) {
        String path = AuthHttp.pathOf(request);
        if (AuthHttp.sensitive(path)) return false;
        return !AuthHttp.ME_PATH.equals(path) && !AuthHttp.SESSION_PATH.equals(path) && !AuthHttp.LOGOUT_PATH.equals(path);
    }

    private static void fail(HttpServletRequest request, AuthFailure failure) {
        SecurityContextHolder.clearContext();
        request.setAttribute(AuthFailure.ATTRIBUTE, failure);
    }
}
