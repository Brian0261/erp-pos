package com.erppos.backend.erp.security.application;

import java.util.UUID;

import org.springframework.security.authentication.BadCredentialsException;
import org.springframework.security.core.Authentication;
import org.springframework.security.core.userdetails.UserDetailsService;
import org.springframework.security.core.userdetails.UsernameNotFoundException;
import org.springframework.stereotype.Service;

import com.erppos.backend.erp.security.adapter.security.ErpUserDetails;
import com.erppos.backend.erp.security.application.login.LoginBusyException;
import com.erppos.backend.erp.security.application.login.LoginPermitGate;
import com.erppos.backend.erp.security.application.login.LoginThrottleService;
import com.erppos.backend.erp.security.application.password.PasswordPolicy;
import com.erppos.backend.erp.security.application.port.AuthSessionStore;
import com.erppos.backend.erp.security.application.port.AuthSessionStore.CreateSessionCommand;
import com.erppos.backend.erp.security.application.port.AuthSessionStore.PresentedCredential;
import com.erppos.backend.erp.security.application.port.AuthSessionStore.SessionCreation;
import com.erppos.backend.erp.security.application.port.PasswordAttemptStore;
import com.erppos.backend.erp.security.application.port.PasswordAttemptStore.Outcome;
import com.erppos.backend.erp.security.application.port.SessionStoreUnavailableException;
import com.erppos.backend.erp.security.domain.SecurityUser;
import com.erppos.backend.erp.security.infrastructure.credential.MixedPasswordEncoder;
import com.erppos.backend.erp.security.infrastructure.credential.SessionCredentialCodec;
import com.erppos.backend.erp.security.infrastructure.session.PersistenceFailureClassifier;

@Service
public class AuthApplicationService {

    /** Solicitud de login ya normalizada por el adaptador HTTP. {@code presented} y {@code expectedBinding} pueden ser nulos. */
    public record LoginCommand(String usernameOrEmail, String password, UUID expectedBinding,
                               PresentedCredential presented, String source) {
        @Override
        public String toString() {
            return "LoginCommand[redacted]";
        }
    }

    private final UserDetailsService users;
    private final MixedPasswordEncoder passwords;
    private final PasswordAttemptStore attempts;
    private final SessionCredentialCodec codec;
    private final AuthSessionStore sessionStore;
    private final LoginPermitGate permitGate;
    private final LoginThrottleService throttle;
    private final SecurityAuditLogger audit;

    public AuthApplicationService(UserDetailsService users, MixedPasswordEncoder passwords, PasswordAttemptStore attempts,
                                  SessionCredentialCodec codec,
                                  AuthSessionStore sessionStore, LoginPermitGate permitGate,
                                  LoginThrottleService throttle, SecurityAuditLogger audit) {
        this.users = users;
        this.passwords = passwords;
        this.attempts = attempts;
        this.codec = codec;
        this.sessionStore = sessionStore;
        this.permitGate = permitGate;
        this.throttle = throttle;
        this.audit = audit;
    }

    /**
     * Orden: permiso (antes de cualquier consulta) -> throttle (transaccion propia ya confirmada) -> KDF fuera de
     * cualquier transaccion -> coincidencia entre la cuenta contabilizada y el principal autenticado -> transaccion
     * corta de sesion (locks, reevaluacion con el instante posterior a los locks, INSERT con cuota y enlace de la
     * predecesora). La cookie solo se emite con el commit acreditado ({@link SessionStoreUnavailableException} con
     * resultado desconocido nunca produce cookie).
     */
    public AuthResult login(LoginCommand command) {
        if (!PasswordPolicy.validVerificationInput(command.password())) {
            throw new AuthRejectedException(AuthRejection.INVALID_REQUEST);
        }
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
            VerifiedLogin verified = authenticate(command, ticket);
            ErpUserDetails user = verified.user();
            SessionCredentialCodec.Issued issued = codec.issue();
            SessionCreation created;
            try {
                created = sessionStore.create(new CreateSessionCommand(user.getId(), user.getSecurityVersion(),
                        issued.sessionId(), issued.bindingId(), issued.credentialHash(), command.presented(),
                        command.expectedBinding(), verified.attempt()));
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

    private VerifiedLogin authenticate(LoginCommand command, LoginThrottleService.Ticket ticket) {
        ErpUserDetails user;
        try {
            user = (ErpUserDetails) users.loadUserByUsername(command.usernameOrEmail());
        } catch (UsernameNotFoundException ex) {
            user = null;
        } catch (RuntimeException ex) {
            if (PersistenceFailureClassifier.isTransient(ex) || ex instanceof org.springframework.transaction.TransactionException) {
                audit.storeUnavailable("login-authenticate");
                throw new SessionStoreUnavailableException("Authentication store unavailable", ex);
            }
            throw ex;
        }
        boolean eligible = user != null && ticket.matchesPrincipal(user.getId()) && user.isEnabled()
                && user.isAccountNonExpired() && user.isAccountNonLocked() && user.isCredentialsNonExpired();
        String hash = eligible ? user.getPassword() : null;
        PasswordAttemptStore.Attempt reserved = null;
        boolean verifiable = passwords.canVerifyLogin(command.password(), hash);
        if (verifiable) {
            var admission = attempts.reserve(PasswordAttemptStore.Owner.login(user.getId(), user.getSecurityVersion()));
            reserved = admission.attempt();
            if (reserved == null) hash = null;
        }
        MixedPasswordEncoder.Result result;
        try {
            result = passwords.verifyLogin(command.password(), hash);
        } catch (RuntimeException ex) {
            if (reserved != null) attempts.finish(reserved, Outcome.NOT_EVALUATED);
            throw new SessionStoreUnavailableException("Password verification unavailable", ex);
        }
        if (reserved != null) {
            if (result == MixedPasswordEncoder.Result.MATCH) return new VerifiedLogin(user, reserved);
            attempts.finish(reserved, Outcome.WRONG);
        }
        audit.loginRejected(verifiable && reserved == null ? "PASSWORD_FACTOR_NOT_ADMITTED" : eligible ? switch (result) {
            case BCRYPT_LIMIT -> "PASSWORD_EXCEEDS_BCRYPT_LIMIT";
            case UNSUPPORTED -> "UNSUPPORTED_CREDENTIAL_FORMAT";
            default -> "BAD_CREDENTIALS";
        } : "ACCOUNT_NOT_ELIGIBLE");
        throw new AuthRejectedException(AuthRejection.INVALID_CREDENTIALS);
    }

    private record VerifiedLogin(ErpUserDetails user, PasswordAttemptStore.Attempt attempt) {}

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
