package com.erppos.backend.erp.security.application.login;

/** Sin permiso de login disponible (capacidad acotada): se traduce a 503 LOGIN_BUSY sin efectos ni contabilidad. */
public class LoginBusyException extends RuntimeException {
    public LoginBusyException() {
        super("Login capacity exhausted", null, false, false);
    }
}
