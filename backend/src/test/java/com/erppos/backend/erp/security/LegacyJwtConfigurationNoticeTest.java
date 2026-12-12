package com.erppos.backend.erp.security;

import static org.assertj.core.api.Assertions.assertThatCode;
import static org.mockito.ArgumentMatchers.anyString;
import static org.mockito.Mockito.mock;
import static org.mockito.Mockito.never;
import static org.mockito.Mockito.verify;
import static org.mockito.Mockito.when;

import org.junit.jupiter.api.Test;
import org.springframework.core.env.Environment;

import com.erppos.backend.erp.security.infrastructure.config.LegacyJwtConfigurationNotice;

/** D19a revisado: la configuracion JWT/CORS obsoleta se ignora y solo se advierte por NOMBRE, nunca se lee su valor. */
class LegacyJwtConfigurationNoticeTest {

    @Test
    void warnsByNameWithoutEverReadingAnyValue() {
        Environment environment = mock(Environment.class);
        when(environment.containsProperty("JWT_SECRET")).thenReturn(true);
        when(environment.containsProperty("app.security.jwt.expiration-ms")).thenReturn(true);
        assertThatCode(() -> new LegacyJwtConfigurationNotice(environment).warn()).doesNotThrowAnyException();
        verify(environment, never()).getProperty(anyString());
        verify(environment, never()).getProperty(anyString(), anyString());
        verify(environment, never()).getRequiredProperty(anyString());
    }

    @Test
    void staysSilentWhenNothingObsoleteIsConfigured() {
        Environment environment = mock(Environment.class);
        assertThatCode(() -> new LegacyJwtConfigurationNotice(environment).warn()).doesNotThrowAnyException();
    }
}
