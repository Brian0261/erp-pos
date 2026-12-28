package com.erppos.backend.erp.security.adapter.security;

import java.util.List;

import org.springframework.beans.factory.annotation.Value;
import org.springframework.boot.ApplicationRunner;
import org.springframework.context.annotation.Bean;
import org.springframework.context.annotation.Configuration;
import org.springframework.http.HttpMethod;
import org.springframework.jdbc.core.JdbcTemplate;
import org.springframework.security.config.annotation.method.configuration.EnableMethodSecurity;
import org.springframework.security.config.annotation.web.builders.HttpSecurity;
import org.springframework.security.config.http.SessionCreationPolicy;
import org.springframework.security.config.web.PathPatternRequestMatcherBuilderFactoryBean;
import org.springframework.security.web.SecurityFilterChain;
import org.springframework.security.web.access.intercept.AuthorizationFilter;
import org.springframework.security.web.context.RequestAttributeSecurityContextRepository;
import org.springframework.security.web.csrf.CsrfFilter;
import org.springframework.security.web.savedrequest.NullRequestCache;
import org.springframework.security.web.util.matcher.RequestMatcher;
import org.springframework.web.cors.CorsConfiguration;
import org.springframework.web.cors.CorsConfigurationSource;
import org.springframework.web.cors.UrlBasedCorsConfigurationSource;

import com.erppos.backend.erp.security.application.password.PasswordPolicy;
import com.erppos.backend.erp.security.infrastructure.config.AuthSecuritySettings;
import com.erppos.backend.erp.security.infrastructure.credential.MixedPasswordEncoder;

import jakarta.servlet.DispatcherType;

/**
 * Cadena de seguridad del ERP (SEC-SESSION-1D). Orden efectivo (verificado por prueba contra FilterChainProxy):
 * CORS -> {@link RequestOriginGuardFilter} -> {@link SessionCookieAuthenticationFilter} -> {@code CsrfFilter} de Spring
 * -> ExceptionTranslation -> {@code AuthorizationFilter} -> {@link SessionActivityFilter}. Sin HttpSession, sin
 * JSESSIONID, sin RequestCache, sin LogoutFilter, sin formulario de login ni Basic.
 */
@Configuration
@EnableMethodSecurity
public class SecurityConfig {

    private final RequestOriginGuardFilter originGuardFilter;
    private final SessionCookieAuthenticationFilter cookieAuthenticationFilter;
    private final SessionActivityFilter activityFilter;
    private final RestAuthenticationEntryPoint authenticationEntryPoint;
    private final RestAccessDeniedHandler accessDeniedHandler;
    private final AuthSecuritySettings settings;

    public SecurityConfig(RequestOriginGuardFilter originGuardFilter,
                          SessionCookieAuthenticationFilter cookieAuthenticationFilter,
                          SessionActivityFilter activityFilter,
                          RestAuthenticationEntryPoint authenticationEntryPoint,
                          RestAccessDeniedHandler accessDeniedHandler,
                          AuthSecuritySettings settings) {
        this.originGuardFilter = originGuardFilter;
        this.cookieAuthenticationFilter = cookieAuthenticationFilter;
        this.activityFilter = activityFilter;
        this.authenticationEntryPoint = authenticationEntryPoint;
        this.accessDeniedHandler = accessDeniedHandler;
        this.settings = settings;
    }

    @Bean
    public SecurityFilterChain securityFilterChain(HttpSecurity http) throws Exception {
        http
                .cors(cors -> cors.configurationSource(corsConfigurationSource()))
                .csrf(csrf -> csrf
                        .csrfTokenRepository(new SessionDerivedCsrfTokenRepository())
                        .csrfTokenRequestHandler(new HeaderOnlyCsrfTokenRequestHandler())
                        .requireCsrfProtectionMatcher(csrfRequired()))
                .sessionManagement(session -> session.sessionCreationPolicy(SessionCreationPolicy.STATELESS))
                .securityContext(context -> context.securityContextRepository(new RequestAttributeSecurityContextRepository()))
                .requestCache(cache -> cache.requestCache(new NullRequestCache()))
                .logout(logout -> logout.disable())
                .exceptionHandling(ex -> ex
                        .authenticationEntryPoint(authenticationEntryPoint)
                        .accessDeniedHandler(accessDeniedHandler)
                )
                .authorizeHttpRequests(auth -> auth
                        // Solo el despacho de ERROR (cuerpo generico de Boot, sin detalles). /error pedido directamente sigue autenticado.
                        .dispatcherTypeMatchers(DispatcherType.ERROR).permitAll()
                        .requestMatchers(AuthHttp.PUBLIC_PATHS).permitAll()
                        .requestMatchers(HttpMethod.GET, AuthHttp.PUBLIC_GET_PATH).permitAll()
                        .anyRequest().authenticated()
                )
                // Ambos antes de CsrfFilter: con el mismo ancla se conserva el orden de registro (origen y luego cookie).
                .addFilterBefore(originGuardFilter, CsrfFilter.class)
                .addFilterBefore(cookieAuthenticationFilter, CsrfFilter.class)
                .addFilterAfter(activityFilter, AuthorizationFilter.class);

        return http.build();
    }

    /**
     * B5b-0 (preparacion para Spring Security 7): los {@code requestMatchers(String...)} de esta cadena se construyen con
     * {@code PathPatternRequestMatcher}, el comportamiento por defecto de Security 7, en lugar de los deprecados
     * {@code MvcRequestMatcher}/{@code AntPathRequestMatcher} que Security 6.5 elige sin este bean. Mismos patrones y mismas
     * decisiones (acreditado por {@code PublicRouteParityIntegrationTest} y {@code RoleAuthorizationMatrixIntegrationTest}).
     * No afecta a {@link AuthHttp}, que conserva su propio comparador sobre la URI cruda.
     */
    @Bean
    PathPatternRequestMatcherBuilderFactoryBean pathPatternRequestMatcherBuilder() {
        return new PathPatternRequestMatcherBuilderFactoryBean();
    }

    /** CSRF exigido en todo metodo no seguro de una sesion admitida. Login y descarte no tienen sesion admitida (ver guard de origen). */
    static RequestMatcher csrfRequired() {
        return request -> !AuthHttp.isSafeMethod(request.getMethod())
                && request.getAttribute(SessionCookieAuthenticationFilter.CSRF_ATTRIBUTE) != null;
    }

    /**
     * CORS restringido al unico origen del ERP, sin credenciales: el navegador sirve la SPA y la API bajo el mismo
     * origen (proxy), por lo que CORS no es el mecanismo de acceso. Que el origen permitido sea exactamente el del ERP
     * evita depender de que el proxy conserve la cabecera Host. Storefront consume la API desde su servidor (SSR).
     */
    @Bean
    public CorsConfigurationSource corsConfigurationSource() {
        CorsConfiguration configuration = new CorsConfiguration();
        configuration.setAllowedOrigins(List.of(settings.publicOrigin()));
        configuration.setAllowedMethods(List.of("GET", "POST", "PUT", "PATCH", "DELETE", "OPTIONS"));
        configuration.setAllowedHeaders(List.of(
                "Content-Type",
                "Accept",
                "Origin",
                "X-Trace-Id",
                "If-Match",
                AuthHttp.BINDING_HEADER,
                AuthHttp.CSRF_HEADER
        ));
        configuration.setExposedHeaders(List.of("ETag"));
        configuration.setAllowCredentials(false);

        UrlBasedCorsConfigurationSource source = new UrlBasedCorsConfigurationSource();
        source.registerCorsConfiguration("/**", configuration);
        return source;
    }

    @Bean
    public MixedPasswordEncoder passwordEncoder(@Value("${app.security.auth.argon-login-only:false}") boolean argonOnly) {
        return new MixedPasswordEncoder(argonOnly || settings.profile().isProductive());
    }

    @Bean
    public PasswordPolicy passwordPolicy() {
        return new PasswordPolicy();
    }

    @Bean
    ApplicationRunner checkArgonCutover(MixedPasswordEncoder encoder, JdbcTemplate jdbc) {
        return args -> {
            if (encoder.argonLoginOnly()) {
                jdbc.query("select password_hash from users where active", row -> {
                    if (!MixedPasswordEncoder.isArgon2id(row.getString(1))) {
                        throw new IllegalStateException("Active accounts must be reprovisioned before Argon2id-only access");
                    }
                });
            }
        };
    }
}
