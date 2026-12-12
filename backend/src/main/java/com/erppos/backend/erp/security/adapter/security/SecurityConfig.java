package com.erppos.backend.erp.security.adapter.security;

import java.util.List;

import org.springframework.context.annotation.Bean;
import org.springframework.context.annotation.Configuration;
import org.springframework.http.HttpMethod;
import org.springframework.security.authentication.AuthenticationManager;
import org.springframework.security.authentication.ProviderManager;
import org.springframework.security.authentication.dao.DaoAuthenticationProvider;
import org.springframework.security.config.annotation.method.configuration.EnableMethodSecurity;
import org.springframework.security.config.annotation.web.builders.HttpSecurity;
import org.springframework.security.config.http.SessionCreationPolicy;
import org.springframework.security.authentication.AccountStatusUserDetailsChecker;
import org.springframework.security.core.userdetails.UserDetailsService;
import org.springframework.security.crypto.bcrypt.BCryptPasswordEncoder;
import org.springframework.security.crypto.password.PasswordEncoder;
import org.springframework.security.web.SecurityFilterChain;
import org.springframework.security.web.access.intercept.AuthorizationFilter;
import org.springframework.security.web.context.RequestAttributeSecurityContextRepository;
import org.springframework.security.web.csrf.CsrfFilter;
import org.springframework.security.web.savedrequest.NullRequestCache;
import org.springframework.security.web.util.matcher.RequestMatcher;
import org.springframework.web.cors.CorsConfiguration;
import org.springframework.web.cors.CorsConfigurationSource;
import org.springframework.web.cors.UrlBasedCorsConfigurationSource;

import com.erppos.backend.erp.security.infrastructure.config.AuthSecuritySettings;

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
    public SecurityFilterChain securityFilterChain(HttpSecurity http, DaoAuthenticationProvider daoAuthenticationProvider)
            throws Exception {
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
                .authenticationProvider(daoAuthenticationProvider)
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

    /** CSRF exigido en todo metodo no seguro de una sesion admitida. Login y descarte no tienen sesion admitida (ver guard de origen). */
    static RequestMatcher csrfRequired() {
        return request -> !AuthHttp.isSafeMethod(request.getMethod())
                && request.getAttribute(SessionCookieAuthenticationFilter.CSRF_ATTRIBUTE) != null;
    }

    @Bean
    public DaoAuthenticationProvider daoAuthenticationProvider(UserDetailsService userDetailsService, PasswordEncoder passwordEncoder) {
        DaoAuthenticationProvider provider = new DaoAuthenticationProvider(userDetailsService);
        provider.setPasswordEncoder(passwordEncoder);
        // F-1: el estado de la cuenta (inactiva, bloqueada, expirada, credenciales expiradas) se comprueba DESPUES de
        // verificar la contrasena, de modo que una cuenta desactivada no produce una respuesta distinguible antes
        // de la autenticacion. Se conservan todos los controles de cuenta de Spring Security.
        provider.setPreAuthenticationChecks(user -> { });
        provider.setPostAuthenticationChecks(new AccountStatusUserDetailsChecker());
        return provider;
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
    public PasswordEncoder passwordEncoder() {
        return new BCryptPasswordEncoder();
    }

    @Bean
    public AuthenticationManager authenticationManager(DaoAuthenticationProvider daoAuthenticationProvider) {
        return new ProviderManager(daoAuthenticationProvider);
    }
}
