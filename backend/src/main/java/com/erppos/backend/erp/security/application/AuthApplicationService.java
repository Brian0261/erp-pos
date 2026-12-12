package com.erppos.backend.erp.security.application;

import java.util.UUID;

import org.springframework.security.authentication.AccountStatusException;
import org.springframework.security.authentication.AuthenticationManager;
import org.springframework.security.authentication.BadCredentialsException;
import org.springframework.security.authentication.InternalAuthenticationServiceException;
import org.springframework.security.authentication.UsernamePasswordAuthenticationToken;
import org.springframework.security.core.Authentication;
import org.springframework.security.core.AuthenticationException;
import org.springframework.stereotype.Service;

import com.erppos.backend.erp.security.adapter.security.ErpUserDetails;
import com.erppos.backend.erp.security.application.login.LoginBusyException;
import com.erppos.backend.erp.security.application.login.LoginPermitGate;
import com.erppos.backend.erp.security.application.login.LoginThrottleService;
import com.erppos.backend.erp.security.application.port.AuthSessionStore;
import com.erppos.backend.erp.security.application.port.AuthSessionStore.CreateSessionCommand;
import com.erppos.backend.erp.security.application.port.AuthSessionStore.PresentedCredential;
import com.erppos.backend.erp.security.application.port.AuthSessionStore.SessionCreation;
import com.erppos.backend.erp.security.application.port.SessionStoreUnavailableException;
import com.erppos.backend.erp.security.domain.SecurityUser;
import com.erppos.backend.erp.security.infrastructure.credential.SessionCredentialCodec;
import com.erppos.backend.erp.security.infrastructure.session.PersistenceFailureClassifier;

@Service
public class AuthApplicationService {

    /**
     * BCrypt solo usa los primeros 72 bytes de la contrasena y {@code matches} los trunca EN SILENCIO (una contrasena de 72
     * bytes aceptaria cualquier sufijo). La aplicacion no puede crear contrasenas mayores (el codificador las rechaza), asi
     * que ninguna cuenta legitima las tiene: una entrada mayor se rechaza con la misma respuesta generica, nunca se trunca.
     */
    static final int BCRYPT_MAX_PASSWORD_BYTES = 72;

    /** Solicitud de login ya normalizada por el adaptador HTTP. {@code presented} y {@code expectedBinding} pueden ser nulos. */
    public record LoginCommand(String usernameOrEmail, String password, UUID expectedBinding,
                               PresentedCredential presented, String source) {
        @Override
        public String toString() {
            return "LoginCommand[redacted]";
        }
    }

    private final AuthenticationManager authenticationManager;
    private final SessionCredentialCodec codec;
    private final AuthSessionStore sessionStore;
    private final LoginPermitGate permitGate;
    private final LoginThrottleService throttle;
    private final SecurityAuditLogger audit;

    public AuthApplicationService(AuthenticationManager authenticationManager, SessionCredentialCodec codec,
                                  AuthSessionStore sessionStore, LoginPermitGate permitGate,
                                  LoginThrottleService throttle, SecurityAuditLogger audit) {
        this.authenticationManager = authenticationManager;
        this.codec = codec;
        this.sessionStore = sessionStore;
        this.permitGate = permitGate;
        this.throttle = throttle;
        this.audit = audit;
    }

    /**
     * Orden: permiso (antes de cualquier consulta) -> throttle (transaccion propia ya confirmada) -> BCrypt fuera de
     * cualquier transaccion -> coincidencia entre la cuenta contabilizada y el principal autenticado -> transaccion
     * corta de sesion (locks, reevaluacion con el instante posterior a los locks, INSERT con cuota y enlace de la
     * predecesora). La cookie solo se emite con el commit acreditado ({@link SessionStoreUnavailableException} con
     * resultado desconocido nunca produce cookie).
     */
    public AuthResult login(LoginCommand command) {
        LoginPermitGate.Permit permit;
        try {
            permit = permitGate.acquire();
        } catch (LoginBusyException ex) {
            throw new AuthRejectedException(AuthRejection.LOGIN_BUSY, java.time.Duration.ofSeconds(2));
        }
        try (permit) {
            LoginThrottleService.Ticket ticket;
            try {
                ticket = throttle.admit(command.usernameOrEmail(), command.source());
            } catch (SessionStoreUnavailableException ex) {
                audit.storeUnavailable("login-throttle");
                throw ex;
            }
            if (command.password().getBytes(java.nio.charset.StandardCharsets.UTF_8).length > BCRYPT_MAX_PASSWORD_BYTES) {
                // El intento ya consumio su cupo; no se compara nada ni se recorta la entrada.
                audit.loginRejected("PASSWORD_EXCEEDS_BCRYPT_LIMIT");
                throw new AuthRejectedException(AuthRejection.INVALID_CREDENTIALS);
            }
            ErpUserDetails user = authenticate(command);
            if (!ticket.matchesPrincipal(user.getId())) {
                // El identificador cambio de propietario entre la contabilidad y la autenticacion: nunca elude el limite.
                audit.loginRejected("THROTTLE_ACCOUNT_MISMATCH");
                throw new AuthRejectedException(AuthRejection.INVALID_CREDENTIALS);
            }
            SessionCredentialCodec.Issued issued = codec.issue();
            SessionCreation created;
            try {
                created = sessionStore.create(new CreateSessionCommand(user.getId(), user.getSecurityVersion(),
                        issued.sessionId(), issued.bindingId(), issued.credentialHash(), command.presented(),
                        command.expectedBinding()));
            } catch (SessionStoreUnavailableException ex) {
                audit.storeUnavailable("login-create-session");
                throw ex;
            }
            switch (created.outcome()) {
                case CREATED -> {
                    // Commit acreditado: ahora se puede entregar la credencial.
                }
                case ACCOUNT_STALE -> {
                    // La cuenta cambio (version/estado) entre la autenticacion y el commit: no se adopta una version nueva.
                    audit.loginRejected("STALE_ACCOUNT_STATE");
                    throw new AuthRejectedException(AuthRejection.INVALID_CREDENTIALS);
                }
                case QUOTA_EXCEEDED -> {
                    audit.loginRejected("SESSION_QUOTA");
                    throw new AuthRejectedException(AuthRejection.SESSION_QUOTA_EXCEEDED, created.retryAfter());
                }
                case CONTEXT_MISMATCH -> {
                    audit.loginRejected("CONTEXT_MISMATCH");
                    throw new AuthRejectedException(AuthRejection.LOGIN_CONTEXT_MISMATCH);
                }
                case SUPERSEDED -> {
                    audit.loginRejected("PREDECESSOR_SUPERSEDED");
                    throw new AuthRejectedException(AuthRejection.LOGIN_SUPERSEDED);
                }
                case SESSION_PRESENT -> {
                    audit.loginRejected("SESSION_PRESENT");
                    throw new AuthRejectedException(AuthRejection.LOGIN_SESSION_PRESENT);
                }
                case SESSION_CHANGED -> {
                    audit.loginRejected("SESSION_CHANGED");
                    throw new AuthRejectedException(AuthRejection.LOGIN_SESSION_CHANGED);
                }
            }
            audit.loginSucceeded(user.getId(), created.sessionId());
            return new AuthResult(issued.cookieValue(), issued.bindingId(), issued.csrfToken(), created.expiresAt(),
                    user.toDomain());
        }
    }

    private ErpUserDetails authenticate(LoginCommand command) {
        Authentication authentication;
        try {
            authentication = authenticationManager.authenticate(
                    new UsernamePasswordAuthenticationToken(command.usernameOrEmail(), command.password()));
        } catch (AccountStatusException ex) {
            // Cuenta inactiva/bloqueada/expirada verificada DESPUES de la contrasena: misma respuesta generica.
            audit.loginRejected("ACCOUNT_STATUS");
            throw new AuthRejectedException(AuthRejection.INVALID_CREDENTIALS);
        } catch (BadCredentialsException ex) {
            audit.loginRejected("BAD_CREDENTIALS");
            throw new AuthRejectedException(AuthRejection.INVALID_CREDENTIALS);
        } catch (InternalAuthenticationServiceException ex) {
            if (PersistenceFailureClassifier.isTransient(ex)) {
                audit.storeUnavailable("login-authenticate");
                throw new SessionStoreUnavailableException("Authentication store unavailable", ex);
            }
            throw ex;
        } catch (AuthenticationException ex) {
            audit.loginRejected("AUTHENTICATION_ERROR");
            throw new AuthRejectedException(AuthRejection.INVALID_CREDENTIALS);
        }
        return (ErpUserDetails) authentication.getPrincipal();
    }

    /** Revoca solo la sesion del principal admitido (sin identificadores del cliente). Idempotente. */
    public void logout(Authentication authentication) {
        if (authentication == null || !(authentication.getPrincipal() instanceof ErpUserDetails user)
                || user.getSessionId() == null) {
            throw new BadCredentialsException("Unauthorized");
        }
        boolean effective = sessionStore.revoke(user.getSessionId(), user.getId());
        audit.sessionRevoked(user.getId(), user.getSessionId(), effective, "LOGOUT");
    }

    public SecurityUser currentUser(Authentication authentication) {
        if (authentication == null || !(authentication.getPrincipal() instanceof ErpUserDetails userDetails)) {
            throw new BadCredentialsException("Unauthorized");
        }
        return userDetails.toDomain();
    }

    /** Hash del secreto presentado para el almacen (el secreto en claro no sale del adaptador). */
    public static PresentedCredential presented(SessionCredentialCodec.Parsed parsed) {
        return new PresentedCredential(parsed.sessionId(), SessionCredentialCodec.hash(parsed.secret()));
    }
}
