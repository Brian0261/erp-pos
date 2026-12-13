package com.erppos.backend.erp.sales.application.service;

import com.erppos.backend.erp.security.adapter.security.ErpUserDetails;
import com.erppos.backend.erp.security.domain.RoleName;
import org.springframework.security.authentication.AnonymousAuthenticationToken;
import org.springframework.security.authorization.AuthorizationDeniedException;
import org.springframework.security.core.context.SecurityContextHolder;

import java.util.Set;
import java.util.UUID;

/** Application-level permissions for cash sessions and their financial report. */
public final class CashRegisterAccess {

    private static final UUID UNKNOWN_ACTOR = new UUID(0, 0);

    private CashRegisterAccess() {
    }

    public static ErpUserDetails requireOperator() {
        var authentication = SecurityContextHolder.getContext().getAuthentication();
        if (authentication == null || !authentication.isAuthenticated()
                || authentication instanceof AnonymousAuthenticationToken
                || !(authentication.getPrincipal() instanceof ErpUserDetails actor)
                || !actor.isEnabled() || actor.getId() == null || UNKNOWN_ACTOR.equals(actor.getId())) {
            throw new AuthorizationDeniedException("Access denied");
        }
        Set<RoleName> roles = actor.getRoles();
        if (roles == null || !(roles.contains(RoleName.CAJERO) || hasSupervisoryRole(roles))) {
            throw new AuthorizationDeniedException("Access denied");
        }
        return actor;
    }

    public static boolean canReadAcrossOwners(ErpUserDetails actor) {
        Set<RoleName> roles = actor.getRoles();
        return !roles.contains(RoleName.CAJERO) && hasSupervisoryRole(roles);
    }

    private static boolean hasSupervisoryRole(Set<RoleName> roles) {
        return roles.contains(RoleName.ADMIN) || roles.contains(RoleName.SUPERVISOR);
    }
}
