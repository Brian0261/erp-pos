package com.erppos.backend.erp.security.adapter.rest;

import java.util.Arrays;
import java.util.List;
import java.util.Optional;
import java.util.stream.Collectors;

import org.springframework.http.HttpHeaders;
import org.springframework.http.MediaType;
import org.springframework.http.ResponseCookie;
import org.springframework.http.ResponseEntity;
import org.springframework.security.core.Authentication;
import org.springframework.web.bind.annotation.GetMapping;
import org.springframework.web.bind.annotation.PostMapping;
import org.springframework.web.bind.annotation.RequestBody;
import org.springframework.web.bind.annotation.RequestMapping;
import org.springframework.web.bind.annotation.RestController;

import com.erppos.backend.erp.security.adapter.security.AuthHttp;
import com.erppos.backend.erp.security.adapter.security.SessionCookieAuthenticationFilter;
import com.erppos.backend.erp.security.application.AuthApplicationService;
import com.erppos.backend.erp.security.application.AuthApplicationService.LoginCommand;
import com.erppos.backend.erp.security.application.AuthRejectedException;
import com.erppos.backend.erp.security.application.AuthRejection;
import com.erppos.backend.erp.security.application.AuthResult;
import com.erppos.backend.erp.security.application.SecurityAuditLogger;
import com.erppos.backend.erp.security.application.SessionAdmissionService;
import com.erppos.backend.erp.security.application.login.ClientAddressResolver;
import com.erppos.backend.erp.security.application.port.AuthSessionStore.PresentedCredential;
import com.erppos.backend.erp.security.application.password.PasswordPolicy;
import com.erppos.backend.erp.security.application.sensitive.SensitiveActionVerifier;
import com.erppos.backend.erp.security.domain.SecurityUser;
import com.erppos.backend.erp.security.domain.session.AdmissionDecision;
import com.erppos.backend.erp.security.infrastructure.config.AuthSecuritySettings;
import com.erppos.backend.erp.security.infrastructure.credential.SessionCredentialCodec;

import jakarta.servlet.http.Cookie;
import jakarta.servlet.http.HttpServletRequest;
import jakarta.validation.Valid;
import jakarta.validation.constraints.NotEmpty;
import jakarta.validation.constraints.Size;
import com.fasterxml.jackson.annotation.JsonProperty;
import com.fasterxml.jackson.annotation.JsonAnySetter;

/**
 * Entradas de autenticación, cambio propio, consulta y cierre. La cookie solo se establece tras un commit acreditado.
 */
@RestController
@RequestMapping("/api/v1/auth")
public class AuthController {

    private final AuthApplicationService authApplicationService;
    private final SessionAdmissionService admissionService;
    private final SessionCredentialCodec codec;
    private final ClientAddressResolver addressResolver;
    private final AuthSecuritySettings settings;
    private final SecurityAuditLogger audit;
    private final SensitiveActionVerifier sensitive;

    public AuthController(AuthApplicationService authApplicationService, SessionAdmissionService admissionService,
                          SessionCredentialCodec codec, ClientAddressResolver addressResolver,
                          AuthSecuritySettings settings, SecurityAuditLogger audit, SensitiveActionVerifier sensitive) {
        this.authApplicationService = authApplicationService;
        this.admissionService = admissionService;
        this.codec = codec;
        this.addressResolver = addressResolver;
        this.settings = settings;
        this.audit = audit;
        this.sensitive = sensitive;
    }

    @PostMapping(path = "/login", consumes = MediaType.APPLICATION_JSON_VALUE)
    public ResponseEntity<SessionStateResponse> login(@Valid @RequestBody LoginRequest request, HttpServletRequest http) {
        List<Cookie> cookies = cookiesNamed(http);
        if (cookies.size() > 1) {
            throw new AuthRejectedException(AuthRejection.AMBIGUOUS_CREDENTIAL);
        }
        PresentedCredential presented = null;
        if (cookies.size() == 1) {
            Optional<SessionCredentialCodec.Parsed> parsed = codec.parse(cookies.get(0).getValue());
            if (parsed.isPresent()) {
                presented = AuthApplicationService.presented(parsed.get());
                parsed.get().clear();
            }
        }
        AuthResult result = authApplicationService.login(new LoginCommand(request.usernameOrEmail(), request.password(),
                request.expectedBinding(), presented, addressResolver.resolve(http)));
        return sessionEstablished(result);
    }

    public record PasswordChange(
            @NotEmpty @Size(max = PasswordPolicy.MAX_VERIFICATION_UNITS)
            @JsonProperty(access = JsonProperty.Access.WRITE_ONLY) String currentPassword,
            @NotEmpty @Size(max = PasswordPolicy.MAX_VERIFICATION_UNITS)
            @JsonProperty(access = JsonProperty.Access.WRITE_ONLY) String newPassword) {
        @JsonAnySetter
        public void rejectExtraField(String name, Object ignored) {
            throw new IllegalArgumentException("Unexpected password change field");
        }

        @Override public String toString() { return "PasswordChange[redacted]"; }
    }

    @PostMapping(path = "/password/change", consumes = MediaType.APPLICATION_JSON_VALUE)
    public ResponseEntity<SessionStateResponse> changePassword(@Valid @RequestBody PasswordChange change) {
        return sessionEstablished(sensitive.changePassword(change.currentPassword(), change.newPassword()));
    }

    private ResponseEntity<SessionStateResponse> sessionEstablished(AuthResult result) {
        return ResponseEntity.ok()
                .header(HttpHeaders.CACHE_CONTROL, "no-store")
                .header(HttpHeaders.SET_COOKIE, AuthHttp.sessionCookie(settings.cookieName(), result.cookieValue()).toString())
                .body(SessionStateResponse.from(result));
    }

    /**
     * Bootstrap de verificacion: la identidad y la vinculacion verificadas por el servidor. No requiere vinculacion (es
     * como el cliente la aprende), no cuenta como actividad y nunca emite cookies.
     */
    @GetMapping("/session")
    public ResponseEntity<SessionStateResponse> session(Authentication authentication, HttpServletRequest http) {
        SecurityUser user = authApplicationService.currentUser(authentication);
        SessionCookieAuthenticationFilter.AdmittedSession admitted = (SessionCookieAuthenticationFilter.AdmittedSession)
                http.getAttribute(SessionCookieAuthenticationFilter.SESSION_ATTRIBUTE);
        String csrf = (String) http.getAttribute(SessionCookieAuthenticationFilter.CSRF_ATTRIBUTE);
        return ResponseEntity.ok().header(HttpHeaders.CACHE_CONTROL, "no-store")
                .body(new SessionStateResponse(admitted.bindingId(), admitted.expiresAt(), csrf, toUserResponse(user)));
    }

    /** Revoca la sesion del principal autenticado (sin cuerpo ni identificadores del cliente). Idempotente. */
    @PostMapping("/logout")
    public ResponseEntity<Void> logout(Authentication authentication) {
        authApplicationService.logout(authentication);
        return ResponseEntity.noContent().header(HttpHeaders.CACHE_CONTROL, "no-store")
                .header(HttpHeaders.SET_COOKIE, expiredCookie().toString()).build();
    }

    /**
     * Descarte focal de una cookie INVALIDA (terminada, sustituida, malformada o ambigua) para permitir una autenticacion
     * nueva. NO escribe en PostgreSQL, no revoca ni enlaza sesiones, no entrega datos protegidos y nunca descarta una
     * cookie admitida como valida (409 CREDENTIAL_VALID, sin Set-Cookie). Sin cookie: 204 sin Set-Cookie. Si el almacen
     * no esta disponible: 503 sin Set-Cookie (fail-closed). No es una revocacion.
     */
    @PostMapping(path = "/credential/discard", consumes = MediaType.APPLICATION_JSON_VALUE)
    public ResponseEntity<Void> discard(HttpServletRequest http) {
        List<Cookie> cookies = cookiesNamed(http);
        if (cookies.isEmpty()) {
            audit.credentialDiscarded(false);
            return ResponseEntity.noContent().header(HttpHeaders.CACHE_CONTROL, "no-store").build();
        }
        if (cookies.size() == 1) {
            Optional<SessionCredentialCodec.Parsed> parsed = codec.parse(cookies.get(0).getValue());
            if (parsed.isPresent()) {
                try {
                    if (admissionService.admit(parsed.get()).decision() == AdmissionDecision.ADMITTED) {
                        throw new AuthRejectedException(AuthRejection.CREDENTIAL_VALID);
                    }
                } finally {
                    parsed.get().clear();
                }
            }
        }
        audit.credentialDiscarded(true);
        return ResponseEntity.noContent().header(HttpHeaders.CACHE_CONTROL, "no-store")
                .header(HttpHeaders.SET_COOKIE, expiredCookie().toString()).build();
    }

    /**
     * Verificacion de la sesion (perfil vivo). Entrega ademas el token CSRF derivado en una cabecera, para que la pestana lo
     * conozca sin una segunda solicitud; el cuerpo conserva su contrato. Sin Set-Cookie. No cuenta como actividad.
     */
    @GetMapping("/me")
    public ResponseEntity<UserMeResponse> me(Authentication authentication, HttpServletRequest http) {
        SecurityUser currentUser = authApplicationService.currentUser(authentication);
        ResponseEntity.BodyBuilder response = ResponseEntity.ok().header(HttpHeaders.CACHE_CONTROL, "no-store");
        Object csrf = http.getAttribute(SessionCookieAuthenticationFilter.CSRF_ATTRIBUTE);
        if (csrf instanceof String token) {
            response.header(AuthHttp.CSRF_RESPONSE_HEADER, token);
        }
        return response.body(toUserResponse(currentUser));
    }

    private List<Cookie> cookiesNamed(HttpServletRequest request) {
        Cookie[] all = request.getCookies();
        if (all == null) {
            return List.of();
        }
        String name = settings.cookieName();
        return Arrays.stream(all).filter(c -> name.equals(c.getName())).toList();
    }

    private ResponseCookie expiredCookie() {
        return ResponseCookie.from(settings.cookieName(), "").httpOnly(true).secure(true).sameSite("Strict").path("/")
                .maxAge(0).build();
    }

    private UserMeResponse toUserResponse(SecurityUser user) {
        return new UserMeResponse(
                user.id(),
                user.username(),
                user.email(),
                user.roles().stream().map(Enum::name).collect(Collectors.toSet())
        );
    }
}
