package com.erppos.backend.erp.billing.application.service;

import com.erppos.backend.erp.billing.domain.exception.FiscalIssuanceDisabledException;
import com.erppos.backend.erp.billing.domain.model.FiscalIssuanceMode;
import com.erppos.backend.erp.billing.domain.port.FiscalIssuanceCapabilityPort;
import com.erppos.backend.erp.security.infrastructure.config.AuthSecuritySettings;
import org.springframework.stereotype.Component;

/**
 * COMM-RECOVERY-2 B1. Compuerta fail-closed de la emision fiscal integrada.
 *
 * <p>Solo los perfiles de despliegue aislados {@code local} y {@code qa} conservan la simulacion fiscal. {@code preprod} y
 * {@code production} la dejan en DISABLED, y cualquier valor futuro o ausente tambien (el perfil lo valida y lo exige el modulo
 * de autenticacion al arrancar: un perfil ausente, desconocido o invalido impide iniciar la aplicacion, nunca habilita la
 * simulacion). Se lee el perfil efectivo ya validado, solo lectura, para que ambos modulos no puedan discrepar por una
 * ortografia alternativa de la propiedad.</p>
 *
 * <p>El modo depende unicamente del perfil de despliegue: ninguna serie, perfil tributario, ambiente fiscal, accion ADMIN
 * o configuracion comercial puede reactivarlo.</p>
 */
@Component
public class FiscalIssuanceGate implements FiscalIssuanceCapabilityPort {

    private final FiscalIssuanceMode mode;

    public FiscalIssuanceGate(AuthSecuritySettings settings) {
        this.mode = resolve(settings == null ? null : settings.profile());
    }

    public static FiscalIssuanceMode resolve(AuthSecuritySettings.Profile profile) {
        if (profile == null) {
            return FiscalIssuanceMode.DISABLED;
        }
        return switch (profile) {
            case LOCAL, QA -> FiscalIssuanceMode.SIMULATION;
            default -> FiscalIssuanceMode.DISABLED;
        };
    }

    @Override
    public FiscalIssuanceMode mode() {
        return mode;
    }

    /** Debe invocarse antes de cualquier lectura con bloqueo, escritura, correlativo o llamada externa. */
    public void assertEnabled() {
        if (mode() != FiscalIssuanceMode.SIMULATION) {
            throw new FiscalIssuanceDisabledException();
        }
    }
}
