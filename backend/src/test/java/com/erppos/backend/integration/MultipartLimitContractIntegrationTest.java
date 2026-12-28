package com.erppos.backend.integration;

import static org.junit.jupiter.api.Assertions.assertEquals;
import static org.junit.jupiter.api.Assertions.assertFalse;
import static org.junit.jupiter.api.Assertions.assertTrue;

import java.io.ByteArrayOutputStream;
import java.net.URI;
import java.net.http.HttpClient;
import java.net.http.HttpRequest;
import java.net.http.HttpResponse;
import java.nio.charset.StandardCharsets;
import java.util.List;
import java.util.concurrent.atomic.AtomicInteger;

import org.junit.jupiter.api.AfterAll;
import org.junit.jupiter.api.BeforeAll;
import org.junit.jupiter.api.Test;
import org.junit.jupiter.api.Timeout;
import org.springframework.beans.factory.config.BeanPostProcessor;
import org.springframework.boot.builder.SpringApplicationBuilder;
import org.springframework.context.ConfigurableApplicationContext;

import com.erppos.backend.BackendApplication;
import com.erppos.backend.erp.catalog.application.usecase.ProductImportUseCase;
import com.fasterxml.jackson.databind.JsonNode;
import com.fasterxml.jackson.databind.ObjectMapper;

/**
 * B5a: limites y contrato de carga {@code multipart/form-data} sobre un servidor HTTP REAL (Tomcat; MockMvc no aplica los
 * limites del contenedor). Congela el resultado actual (10 MB por archivo y por peticion, {@code application.yaml}) con un
 * archivo sintetico de ceros: dentro del limite el endpoint responde por su propia validacion de contenido; por encima del
 * limite la peticion se rechaza. Una migracion a Tomcat 11 / Framework 7 que acepte la carga excesiva, filtre detalles
 * internos o cambie el resultado del archivo invalido debe hacer fallar esta prueba. Sin datos reales.
 *
 * <p>Frente a una carga excesiva Tomcat 10.1 cierra la conexion antes de completar la respuesta (observado: el cliente ve
 * un cierre de conexion); el cliente puede ver tambien un 4xx/5xx segun la carrera entre respuesta y cierre, por eso el
 * criterio es "nunca aceptada" y no un estado exacto. Es una caracterizacion, no una aprobacion del comportamiento.
 */
@Timeout(180)
class MultipartLimitContractIntegrationTest {

    /**
     * Estado observado en 3.5.16 para un archivo dentro del limite pero sin formato XLSX valido (congelado): HALLAZGO
     * PREEXISTENTE, un error de cliente termina en 500 generico (el cuerpo no filtra internos). Si cambia a 400/422 debe
     * aceptarse de forma consciente.
     */
    static final int EXPECTED_INVALID_FILE_STATUS = 500;

    /** Cuenta las veces que la peticion LLEGO al caso de uso (sin anotaciones de estereotipo: no se registra por escaneo en otras pruebas). */
    static final AtomicInteger PREVIEW_CALLS = new AtomicInteger();

    static class CountingConfiguration {
        @org.springframework.context.annotation.Bean
        static BeanPostProcessor previewCallCounter() {
            return new BeanPostProcessor() {
                @Override
                public Object postProcessAfterInitialization(Object bean, String name) {
                    if (!(bean instanceof ProductImportUseCase)) return bean;
                    return java.lang.reflect.Proxy.newProxyInstance(bean.getClass().getClassLoader(), new Class<?>[]{ProductImportUseCase.class}, (proxy, method, args) -> {
                        if (method.getName().equals("preview")) PREVIEW_CALLS.incrementAndGet();
                        try {
                            return method.invoke(bean, args);
                        } catch (java.lang.reflect.InvocationTargetException failure) {
                            throw failure.getCause();
                        }
                    });
                }
            };
        }
    }

    private static final ObjectMapper JSON = new ObjectMapper();
    private static final HttpClient HTTP = HttpClient.newHttpClient();
    private static ConfigurableApplicationContext app;

    @BeforeAll
    static void start() {
        app = new SpringApplicationBuilder(BackendApplication.class, CountingConfiguration.class).run(
                "--server.port=0", "--server.address=127.0.0.1", "--spring.main.banner-mode=off",
                "--spring.datasource.url=" + AbstractSessionIntegrationTest.POSTGRES.getJdbcUrl(),
                "--spring.datasource.username=" + AbstractSessionIntegrationTest.POSTGRES.getUsername(),
                "--spring.datasource.password=" + AbstractSessionIntegrationTest.POSTGRES.getPassword(),
                "--spring.flyway.url=" + AbstractSessionIntegrationTest.POSTGRES.getJdbcUrl(),
                "--spring.flyway.user=" + AbstractSessionIntegrationTest.POSTGRES.getUsername(),
                "--spring.flyway.password=" + AbstractSessionIntegrationTest.POSTGRES.getPassword(),
                "--spring.flyway.placeholders.harden_default_seed_users=false",
                "--spring.flyway.placeholders.harden_default_seed_users_include_admin=false");
    }

    @AfterAll
    static void stop() {
        if (app != null) app.close();
    }

    private static URI uri(String path) {
        return URI.create("http://127.0.0.1:" + app.getEnvironment().getProperty("local.server.port") + path);
    }

    private static String adminHandle() throws Exception {
        HttpResponse<String> login = HTTP.send(HttpRequest.newBuilder(uri("/api/v1/auth/login"))
                .header("Content-Type", "application/json").header("Origin", SessionTestSupport.ORIGIN)
                .POST(HttpRequest.BodyPublishers.ofString("{\"usernameOrEmail\":\"admin@erp.local\",\"password\":\"Admin123!\"}")).build(), HttpResponse.BodyHandlers.ofString());
        assertEquals(200, login.statusCode());
        String cookie = login.headers().firstValue("Set-Cookie").orElseThrow();
        JsonNode body = JSON.readTree(login.body());
        return new SessionTestSupport.Handle(cookie.substring(SessionTestSupport.COOKIE.length() + 1, cookie.indexOf(';')),
                body.path("bindingId").asText(), body.path("csrfToken").asText()).value();
    }

    private static HttpResponse<String> upload(String handle, int bytes) throws Exception {
        String boundary = "----b5a" + System.nanoTime();
        ByteArrayOutputStream body = new ByteArrayOutputStream(bytes + 512);
        body.write(("--" + boundary + "\r\nContent-Disposition: form-data; name=\"file\"; filename=\"synthetic.xlsx\"\r\n"
                + "Content-Type: application/octet-stream\r\n\r\n").getBytes(StandardCharsets.UTF_8));
        body.write(new byte[bytes]);
        body.write(("\r\n--" + boundary + "--\r\n").getBytes(StandardCharsets.UTF_8));
        HttpRequest request = SessionTestSupport.apply(HttpRequest.newBuilder(uri("/api/v1/products/import/preview")), handle)
                .header("Content-Type", "multipart/form-data; boundary=" + boundary)
                .POST(HttpRequest.BodyPublishers.ofByteArray(body.toByteArray())).build();
        try {
            return HTTP.send(request, HttpResponse.BodyHandlers.ofString());
        } catch (java.io.IOException connectionClosedWhileSending) {
            return null; // el servidor corto la conexion al exceder el limite: es una denegacion observable
        }
    }

    @Test
    void anOversizedUploadIsRejectedAndNeverLeaksInternals() throws Exception {
        int callsBefore = PREVIEW_CALLS.get();
        HttpResponse<String> response = upload(adminHandle(), 10 * 1024 * 1024 + 1024);
        int status = response == null ? -2 : response.statusCode();
        assertEquals(callsBefore, PREVIEW_CALLS.get(), "the oversized part must be rejected by the container/framework BEFORE the controller reaches the use case");
        assertTrue(status == -2 || status >= 400, "an upload above the limit must be rejected (-2 = connection closed by the server), got " + status
                + (response == null ? "" : " body=" + response.body()));
        if (response != null) assertNoLeak(response.body());
    }

    @Test
    void anInLimitUploadWithoutAValidSpreadsheetIsAnsweredByTheEndpointItself() throws Exception {
        int callsBefore = PREVIEW_CALLS.get();
        HttpResponse<String> response = upload(adminHandle(), 64 * 1024);
        assertEquals(callsBefore + 1, PREVIEW_CALLS.get(), "an in-limit part must reach the use case exactly once");
        assertEquals(EXPECTED_INVALID_FILE_STATUS, response.statusCode(), "in-limit invalid file status (frozen); body=" + response.body());
        assertNoLeak(response.body());
    }

    private static void assertNoLeak(String body) {
        for (String leak : List.of("Exception", "org.apache", "springframework", "at com.", "Caused by", "FileSizeLimit"))
            assertFalse(body.contains(leak), "the error body must not leak internals: " + leak + " in " + body);
    }
}
