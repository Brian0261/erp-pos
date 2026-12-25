package com.erppos.backend.integration;

import static org.junit.jupiter.api.Assertions.assertEquals;
import static org.junit.jupiter.api.Assertions.assertInstanceOf;

import java.lang.reflect.Field;
import java.util.List;

import org.junit.jupiter.api.Test;
import org.springframework.beans.factory.annotation.Autowired;
import org.springframework.boot.webmvc.test.autoconfigure.AutoConfigureMockMvc;
import org.springframework.boot.webmvc.test.autoconfigure.MockMvcPrint;
import org.springframework.security.web.FilterChainProxy;
import org.springframework.security.web.SecurityFilterChain;
import org.springframework.security.web.access.intercept.AuthorizationFilter;
import org.springframework.security.web.access.intercept.RequestMatcherDelegatingAuthorizationManager;
import org.springframework.security.web.util.matcher.RequestMatcherEntry;
import org.springframework.test.annotation.DirtiesContext;

/**
 * B5b-0 (preparacion para Spring Security 7): las reglas de autorizacion por ruta de la cadena del ERP usan
 * {@code PathPatternRequestMatcher} (el comportamiento por defecto de Security 7) y ninguna usa los deprecados
 * {@code MvcRequestMatcher}/{@code AntPathRequestMatcher} (ni el envoltorio {@code DispatcherServletDelegatingRequestMatcher}
 * que Security 6.5 crea sin el bean {@code PathPatternRequestMatcherBuilderFactoryBean}).
 *
 * <p>Complementa, no sustituye, a las pruebas de comportamiento: la equivalencia de decisiones la acreditan las 51 sondas de
 * {@code PublicRouteParityIntegrationTest} y las 60 decisiones de {@code RoleAuthorizationMatrixIntegrationTest}. La lista
 * literal (orden, tipo y descripcion de cada regla) se observo en 3.5.16 con el bean y se congela aqui: incluye la regla de
 * despacho ERROR, las 5 rutas publicas de {@code AuthHttp.PUBLIC_PATHS}, la lectura publica GET de Storefront y la
 * denegacion por defecto ({@code anyRequest().authenticated()}) al final. Se lee por reflexion el campo privado
 * {@code mappings} de {@link RequestMatcherDelegatingAuthorizationManager}: si su forma cambia en una version futura, esta
 * prueba debe revisarse, no relajarse.
 *
 * <p>B5b-1 (Spring Security 7.2.1): el bean preparatorio de B5b-0 se retiro; la lista no cambia porque {@code PathPatternRequestMatcher}
 * es ya el comportamiento por defecto de Security 7 (la lista es identica, sin cambios de expectativa).
 */
@AutoConfigureMockMvc(print = MockMvcPrint.NONE)
@DirtiesContext(classMode = DirtiesContext.ClassMode.AFTER_CLASS)
class PathPatternRequestMatcherAdoptionIntegrationTest extends AbstractHttpIntegrationTest {

    private static final List<String> EXPECTED_RULES = List.of(
            "DispatcherTypeRequestMatcher | DispatcherTypeRequestMatcher{dispatcherType=ERROR, httpMethod=null}",
            "PathPatternRequestMatcher | PathPattern [/api/v1/auth/login]",
            "PathPatternRequestMatcher | PathPattern [/api/v1/auth/credential/discard]",
            "PathPatternRequestMatcher | PathPattern [/actuator/health]",
            "PathPatternRequestMatcher | PathPattern [/api/v1/health]",
            "PathPatternRequestMatcher | PathPattern [/api/v1/health/**]",
            "PathPatternRequestMatcher | PathPattern [GET /api/v1/storefront/**]",
            "AnyRequestMatcher | any request");

    @Autowired FilterChainProxy springSecurityFilterChain;

    @Test
    void everyRouteRuleOfTheErpChainIsAPathPatternRequestMatcherAndDenyByDefaultIsLast() throws Exception {
        List<SecurityFilterChain> chains = springSecurityFilterChain.getFilterChains();
        assertEquals(1, chains.size(), "a single security filter chain");
        AuthorizationFilter authorization = chains.get(0).getFilters().stream()
                .filter(AuthorizationFilter.class::isInstance).map(AuthorizationFilter.class::cast).findFirst().orElseThrow();
        RequestMatcherDelegatingAuthorizationManager manager =
                assertInstanceOf(RequestMatcherDelegatingAuthorizationManager.class, authorization.getAuthorizationManager());
        Field field = RequestMatcherDelegatingAuthorizationManager.class.getDeclaredField("mappings");
        field.setAccessible(true);
        List<?> mappings = (List<?>) field.get(manager);
        List<String> rules = mappings.stream().map(RequestMatcherEntry.class::cast)
                .map(entry -> entry.getRequestMatcher().getClass().getSimpleName() + " | " + entry.getRequestMatcher()).toList();
        assertEquals(EXPECTED_RULES, rules);
    }
}
