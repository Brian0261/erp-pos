package com.erppos.backend.erp.billing;

import com.erppos.backend.erp.billing.application.service.FiscalIssuanceGate;
import com.erppos.backend.erp.billing.application.service.GatedElectronicDocumentUseCase;
import com.erppos.backend.erp.billing.application.usecase.CreateElectronicDocumentFromSaleCommand;
import com.erppos.backend.erp.billing.application.usecase.ElectronicDocumentUseCase;
import com.erppos.backend.erp.billing.domain.exception.FiscalIssuanceDisabledException;
import com.erppos.backend.erp.billing.domain.model.ElectronicDocumentType;
import com.erppos.backend.erp.billing.domain.model.FiscalIssuanceMode;
import com.erppos.backend.erp.security.infrastructure.config.AuthSecurityProperties;
import com.erppos.backend.erp.security.infrastructure.config.AuthSecuritySettings;
import org.junit.jupiter.api.Test;
import org.junit.jupiter.params.ParameterizedTest;
import org.junit.jupiter.params.provider.NullSource;
import org.junit.jupiter.params.provider.ValueSource;

import java.util.List;
import java.util.function.Consumer;

import static org.junit.jupiter.api.Assertions.assertEquals;
import static org.junit.jupiter.api.Assertions.assertFalse;
import static org.junit.jupiter.api.Assertions.assertSame;
import static org.junit.jupiter.api.Assertions.assertThrows;
import static org.mockito.Mockito.mock;
import static org.mockito.Mockito.verify;
import static org.mockito.Mockito.verifyNoMoreInteractions;
import static org.mockito.Mockito.when;

/** COMM-RECOVERY-2 B1: matriz del perfil y cobertura de las cinco mutaciones fiscales. Sin Spring ni base de datos. */
class FiscalIssuanceGateTest {

    private static AuthSecuritySettings settings(String profile) {
        var properties = new AuthSecurityProperties();
        properties.setDeploymentProfile(profile);
        properties.setEnvironment("test");
        properties.setPublicOrigin("http://erp-test.localhost:4200");
        properties.setThrottleKey("VGVzdFRocm90dGxlS2V5LU5vdFNlY3JldC0zMkJ5dGVzIQ==");
        if (profile != null && (profile.trim().equalsIgnoreCase("preprod") || profile.trim().equalsIgnoreCase("production"))) {
            properties.setPublicOrigin("https://erp.example.com");
            properties.getClientAddress().setMode("trusted-proxy");
            properties.getClientAddress().setTrustedProxies(List.of("10.0.0.0/8"));
        }
        return new AuthSecuritySettings(properties);
    }

    @ParameterizedTest
    @ValueSource(strings = {"local", "qa", "LOCAL", "QA", " qa ", "Local"})
    void onlyTheIsolatedProfilesKeepTheSimulation(String profile) {
        assertEquals(FiscalIssuanceMode.SIMULATION, new FiscalIssuanceGate(settings(profile)).mode(), profile);
    }

    @ParameterizedTest
    @ValueSource(strings = {"preprod", "production", "PRODUCTION", " Preprod "})
    void productiveProfilesAreDisabledAndRejectBeforeAnyEffect(String profile) {
        var gate = new FiscalIssuanceGate(settings(profile));
        assertEquals(FiscalIssuanceMode.DISABLED, gate.mode(), profile);
        assertFalse(gate.enabled());
        assertThrows(FiscalIssuanceDisabledException.class, gate::assertEnabled);
    }

    /** Un perfil ausente, desconocido o invalido nunca llega a habilitar la simulacion: la configuracion de Auth no arranca. */
    @ParameterizedTest
    @NullSource
    @ValueSource(strings = {"", " ", "prod", "staging", "dev", "test", "localhost", "local qa", "qa2", "local,qa", "BETA", "0", "true", "simulation"})
    void absentUnknownOrInvalidProfilesNeverEnableTheSimulation(String profile) {
        assertThrows(IllegalStateException.class, () -> settings(profile), String.valueOf(profile));
    }

    @Test
    void anyProfileThatIsNotExplicitlyIsolatedResolvesToDisabled() {
        assertEquals(FiscalIssuanceMode.DISABLED, FiscalIssuanceGate.resolve(null));
        assertEquals(FiscalIssuanceMode.DISABLED, new FiscalIssuanceGate(null).mode());
        for (var profile : AuthSecuritySettings.Profile.values()) {
            boolean isolated = profile == AuthSecuritySettings.Profile.LOCAL || profile == AuthSecuritySettings.Profile.QA;
            assertEquals(isolated ? FiscalIssuanceMode.SIMULATION : FiscalIssuanceMode.DISABLED, FiscalIssuanceGate.resolve(profile), profile.name());
        }
    }

    @Test
    void theRejectionIsAStableBillingConflictWithItsOwnCode() {
        var ex = new FiscalIssuanceDisabledException();
        assertEquals("FISCAL_ISSUANCE_DISABLED", ex.code());
        assertEquals(true, ex instanceof com.erppos.backend.erp.billing.domain.exception.BillingConflictException);
    }

    @Test
    void disabledGateRejectsEveryMutationBeforeTouchingTheService() {
        var delegate = mock(ElectronicDocumentUseCase.class);
        var useCase = new GatedElectronicDocumentUseCase(delegate, new FiscalIssuanceGate(settings("production")));
        var command = new CreateElectronicDocumentFromSaleCommand(ElectronicDocumentType.RECEIPT, 1L, null, null);
        List<Consumer<ElectronicDocumentUseCase>> mutations = List.of(
                u -> u.createFromSale(1L, command), u -> u.generateXml(1L), u -> u.sign(1L), u -> u.send(1L), u -> u.retrySend(1L));
        for (var mutation : mutations) assertThrows(FiscalIssuanceDisabledException.class, () -> mutation.accept(useCase));
        verifyNoMoreInteractions(delegate);
    }

    @Test
    void disabledGateStillServesAuthorizedHistoricalReads() {
        var delegate = mock(ElectronicDocumentUseCase.class);
        var useCase = new GatedElectronicDocumentUseCase(delegate, new FiscalIssuanceGate(settings("preprod")));
        useCase.list(null, null, null, null, null);
        useCase.getById(7L);
        useCase.items(7L);
        useCase.getXml(7L);
        useCase.evidence(7L);
        useCase.history(7L);
        verify(delegate).list(null, null, null, null, null);
        verify(delegate).getById(7L);
        verify(delegate).items(7L);
        verify(delegate).getXml(7L);
        verify(delegate).evidence(7L);
        verify(delegate).history(7L);
        verifyNoMoreInteractions(delegate);
    }

    @Test
    void simulationDelegatesMutationsUnchanged() {
        var delegate = mock(ElectronicDocumentUseCase.class);
        var signed = mock(com.erppos.backend.erp.billing.domain.model.ElectronicDocument.class);
        when(delegate.sign(9L)).thenReturn(signed);
        var useCase = new GatedElectronicDocumentUseCase(delegate, new FiscalIssuanceGate(settings("qa")));
        assertSame(signed, useCase.sign(9L));
        useCase.generateXml(9L);
        useCase.send(9L);
        useCase.retrySend(9L);
        verify(delegate).generateXml(9L);
        verify(delegate).send(9L);
        verify(delegate).retrySend(9L);
    }
}
