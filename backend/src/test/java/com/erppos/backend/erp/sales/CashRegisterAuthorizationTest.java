package com.erppos.backend.erp.sales;

import com.erppos.backend.erp.reports.application.service.ReportsApplicationService;
import com.erppos.backend.erp.reports.domain.port.ReportsQueryPort;
import com.erppos.backend.erp.sales.application.service.CashRegisterApplicationService;
import com.erppos.backend.erp.sales.application.usecase.CloseCashRegisterCommand;
import com.erppos.backend.erp.sales.application.usecase.OpenCashRegisterCommand;
import com.erppos.backend.erp.sales.domain.exception.SalesNotFoundException;
import com.erppos.backend.erp.sales.domain.port.CashRegisterRepositoryPort;
import com.erppos.backend.erp.security.adapter.security.ErpUserDetails;
import com.erppos.backend.erp.security.domain.RoleName;
import org.junit.jupiter.api.AfterEach;
import org.junit.jupiter.api.Test;
import org.junit.jupiter.params.ParameterizedTest;
import org.junit.jupiter.params.provider.Arguments;
import org.junit.jupiter.params.provider.MethodSource;
import org.junit.jupiter.params.provider.ValueSource;
import org.springframework.security.authentication.AnonymousAuthenticationToken;
import org.springframework.security.authentication.UsernamePasswordAuthenticationToken;
import org.springframework.security.authorization.AuthorizationDeniedException;
import org.springframework.security.core.Authentication;
import org.springframework.security.core.authority.SimpleGrantedAuthority;
import org.springframework.security.core.context.SecurityContextHolder;

import java.math.BigDecimal;
import java.util.List;
import java.util.Set;
import java.util.UUID;
import java.util.stream.Stream;

import static org.junit.jupiter.api.Assertions.assertThrows;
import static org.mockito.Mockito.mock;
import static org.mockito.Mockito.verify;
import static org.mockito.Mockito.verifyNoInteractions;
import static org.mockito.Mockito.verifyNoMoreInteractions;

class CashRegisterAuthorizationTest {

    private static final UUID ACTOR = UUID.randomUUID();
    private final CashRegisterRepositoryPort cash = mock(CashRegisterRepositoryPort.class);
    private final ReportsQueryPort queries = mock(ReportsQueryPort.class);
    private final CashRegisterApplicationService registers = new CashRegisterApplicationService(cash);
    private final ReportsApplicationService reports = new ReportsApplicationService(queries);

    @AfterEach
    void clearSecurityContext() {
        SecurityContextHolder.clearContext();
    }

    @ParameterizedTest(name = "{0}")
    @MethodSource("invalidActors")
    void invalidActorCannotEnterAnyCashOperation(String description, Authentication authentication) {
        SecurityContextHolder.getContext().setAuthentication(authentication);
        assertThrows(AuthorizationDeniedException.class, () -> registers.open(new OpenCashRegisterCommand(BigDecimal.ZERO, null)));
        assertThrows(AuthorizationDeniedException.class, registers::current);
        assertThrows(AuthorizationDeniedException.class, () -> registers.getById(1L));
        assertThrows(AuthorizationDeniedException.class, () -> registers.close(1L, new CloseCashRegisterCommand(BigDecimal.ZERO, null)));
        assertThrows(AuthorizationDeniedException.class, () -> reports.cashRegister(1L));
        verifyNoInteractions(cash, queries);
    }

    @ParameterizedTest
    @ValueSource(strings = {"ADMIN", "SUPERVISOR"})
    void mixedRolesSelectOwnCashAndDenyReportBeforeQuery(String supervisor) {
        authenticate(actor(ACTOR, true, Set.of(RoleName.CAJERO, RoleName.valueOf(supervisor))));
        assertThrows(SalesNotFoundException.class, () -> registers.getById(1L));
        assertThrows(AuthorizationDeniedException.class, () -> reports.cashRegister(1L));
        verify(cash).findByIdAndOwner(1L, ACTOR);
        verifyNoMoreInteractions(cash);
        verifyNoInteractions(queries);
    }

    @Test
    void supervisorClosureSelectsOnlyOwnRowUnderLockBeforeReadingStateOrCalculating() {
        authenticate(actor(ACTOR, true, Set.of(RoleName.SUPERVISOR)));
        assertThrows(SalesNotFoundException.class, () -> registers.close(1L, new CloseCashRegisterCommand(BigDecimal.ZERO, null)));
        verify(cash).findByIdAndOwnerForUpdate(1L, ACTOR);
        verifyNoMoreInteractions(cash);
    }

    private static Stream<Arguments> invalidActors() {
        var admin = actor(ACTOR, true, Set.of(RoleName.ADMIN));
        return Stream.of(
                Arguments.of("missing", null),
                Arguments.of("anonymous", new AnonymousAuthenticationToken("synthetic", admin,
                        List.of(new SimpleGrantedAuthority("ROLE_ANONYMOUS")))),
                Arguments.of("wrong principal type", UsernamePasswordAuthenticationToken.authenticated(
                        "external", null, admin.getAuthorities())),
                Arguments.of("unauthenticated", UsernamePasswordAuthenticationToken.unauthenticated(admin, null)),
                Arguments.of("unknown UUID", authenticated(actor(new UUID(0, 0), true, Set.of(RoleName.ADMIN)))),
                Arguments.of("missing UUID", authenticated(actor(null, true, Set.of(RoleName.ADMIN)))),
                Arguments.of("disabled", authenticated(actor(ACTOR, false, Set.of(RoleName.ADMIN)))),
                Arguments.of("no roles", authenticated(actor(ACTOR, true, Set.of()))),
                Arguments.of("insufficient roles", authenticated(actor(ACTOR, true, Set.of(RoleName.ALMACENERO))))
        );
    }

    private static ErpUserDetails actor(UUID id, boolean active, Set<RoleName> roles) {
        return new ErpUserDetails(id, "actor", "actor@example.invalid", null, active, roles);
    }

    private static Authentication authenticated(ErpUserDetails actor) {
        return UsernamePasswordAuthenticationToken.authenticated(actor, null, actor.getAuthorities());
    }

    private static void authenticate(ErpUserDetails actor) {
        SecurityContextHolder.getContext().setAuthentication(authenticated(actor));
    }
}
