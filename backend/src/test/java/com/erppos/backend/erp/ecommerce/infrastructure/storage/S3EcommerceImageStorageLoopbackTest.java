package com.erppos.backend.erp.ecommerce.infrastructure.storage;

import com.erppos.backend.erp.ecommerce.application.service.EcommerceImageStorageProperties;
import com.erppos.backend.erp.ecommerce.domain.exception.EcommerceBusinessRuleException;
import com.erppos.backend.erp.ecommerce.domain.port.EcommerceImageStoragePort;
import com.erppos.backend.erp.ecommerce.domain.port.EcommerceImageStoragePort.EcommerceImageStorageObject;
import com.erppos.backend.erp.ecommerce.domain.port.EcommerceImageStoragePort.StoredEcommerceImage;
import com.sun.net.httpserver.HttpExchange;
import com.sun.net.httpserver.HttpServer;
import org.junit.jupiter.api.AfterEach;
import org.junit.jupiter.api.BeforeEach;
import org.junit.jupiter.api.Test;
import org.junit.jupiter.api.io.TempDir;
import org.springframework.boot.context.properties.EnableConfigurationProperties;
import org.springframework.boot.test.context.runner.ApplicationContextRunner;
import org.springframework.context.annotation.Configuration;
import org.springframework.context.annotation.Import;
import software.amazon.awssdk.auth.credentials.AwsBasicCredentials;
import software.amazon.awssdk.auth.credentials.StaticCredentialsProvider;
import software.amazon.awssdk.regions.Region;
import software.amazon.awssdk.services.s3.S3Client;
import software.amazon.awssdk.services.s3.model.S3Exception;

import java.io.ByteArrayOutputStream;
import java.io.IOException;
import java.io.InputStream;
import java.io.OutputStream;
import java.net.InetAddress;
import java.net.InetSocketAddress;
import java.net.URI;
import java.nio.charset.StandardCharsets;
import java.nio.file.Files;
import java.nio.file.Path;
import java.security.MessageDigest;
import java.security.NoSuchAlgorithmException;
import java.nio.ByteBuffer;
import java.util.Base64;
import java.util.HashMap;
import java.util.HexFormat;
import java.util.LinkedHashMap;
import java.util.List;
import java.util.Locale;
import java.util.Map;
import java.util.concurrent.CopyOnWriteArrayList;
import java.util.function.Function;
import java.util.zip.CRC32;

import static org.assertj.core.api.Assertions.assertThat;
import static org.assertj.core.api.Assertions.assertThatCode;
import static org.assertj.core.api.Assertions.assertThatThrownBy;

/**
 * PREPROD-GATE-1 B5b-2a: caracterizacion de la integracion S3 real de INKTOY (adaptador + configuracion de produccion + cliente
 * HTTP {@code UrlConnection}) contra un servidor HTTP desechable en loopback, con credenciales, region, bucket y datos sinteticos.
 *
 * <p>Aislamiento: el cliente usa endpoint de loopback y credenciales estaticas sinteticas (nunca la cadena por defecto); los
 * archivos de perfil del SDK apuntan a un archivo vacio temporal (no se leen perfiles personales) y el servicio de metadatos EC2
 * queda deshabilitado. El contexto con {@code provider=s3} solo construye el cliente (sin solicitudes). Esta prueba acredita la
 * compatibilidad local con el formato de cable del SDK; el comportamiento contra AWS real (estilo de host virtual, TLS,
 * credenciales reales, sumas de comprobacion aceptadas por el servicio) queda pendiente de verificacion fuera de este entorno.
 *
 * <p>Cambios de comportamiento del SDK acreditados en B5b-2a (2.25.70 a 2.61.3) con la configuracion de produccion intacta: el
 * modo de reintento por defecto pasa de {@code legacy} (4 intentos) a {@code standard} (3), y la integridad de la subida deja de
 * comprobarse en el cliente contra el ETag (MD5) para enviarse como trailer CRC32 firmado que S3 valida en el servidor.
 */
class S3EcommerceImageStorageLoopbackTest {

    private static final String ACCESS_KEY = "INKTOY-SYNTHETIC-ACCESS-KEY-ID";
    private static final String SECRET_KEY = "inktoy-synthetic-secret-not-a-credential";
    private static final String REGION = "us-west-2";
    private static final String BUCKET = "inktoy-synthetic-bucket";
    private static final String KEY = "tenant_a/ecommerce/products/41/profiles/7/main/cuaderno-a4-1a2b3c4d5e6f.webp";
    private static final String CACHE_CONTROL = "public, max-age=31536000, immutable";
    private static final byte[] BYTES = "RIFF\u0000\u0000\u0000\u0000WEBPVP8 synthetic-inktoy-image".getBytes(StandardCharsets.ISO_8859_1);
    /**
     * Intentos por operacion ante un fallo reintentable (500 de S3) con la configuracion de reintentos por defecto. Linea base
     * AWS SDK 2.25.70: modo {@code legacy}, 4 intentos. Desde B5b-2a (2.61.3): modo {@code standard}, 3 intentos, anunciados en la
     * cabecera {@code amz-sdk-request}.
     */
    private static final int DEFAULT_MAX_ATTEMPTS = 3;

    private static final List<String> ISOLATED_PROPERTIES = List.of(
            "aws.configFile", "aws.sharedCredentialsFile", "aws.disableEc2Metadata", "aws.accessKeyId", "aws.secretAccessKey");

    @TempDir
    Path tempDir;

    private final Map<String, String> savedProperties = new HashMap<>();
    private final List<Recorded> requests = new CopyOnWriteArrayList<>();
    private volatile Function<Recorded, Reply> responder = S3EcommerceImageStorageLoopbackTest::defaultReply;
    private HttpServer server;

    @BeforeEach
    void isolateSdkAndStartLoopbackServer() throws IOException {
        Path emptyProfile = Files.createFile(tempDir.resolve("aws-profile-empty"));
        for (String name : ISOLATED_PROPERTIES) {
            savedProperties.put(name, System.getProperty(name));
        }
        System.setProperty("aws.configFile", emptyProfile.toString());
        System.setProperty("aws.sharedCredentialsFile", emptyProfile.toString());
        System.setProperty("aws.disableEc2Metadata", "true");
        System.clearProperty("aws.accessKeyId");
        System.clearProperty("aws.secretAccessKey");

        server = HttpServer.create(new InetSocketAddress(InetAddress.getLoopbackAddress(), 0), 0);
        server.createContext("/", this::handle);
        server.start();
    }

    @AfterEach
    void stopServerAndRestoreProperties() {
        if (server != null) {
            server.stop(0);
        }
        savedProperties.forEach((name, value) -> {
            if (value == null) {
                System.clearProperty(name);
            } else {
                System.setProperty(name, value);
            }
        });
    }

    @Test
    void providerNoneWiresTheDisabledAdapterAndNoS3Client() {
        contextRunner().withPropertyValues("app.ecommerce.image-storage.provider=none").run(context -> {
            assertThat(context).hasNotFailed();
            assertThat(context).doesNotHaveBean(S3Client.class);
            assertThat(context).doesNotHaveBean(S3EcommerceImageStorageAdapter.class);
            EcommerceImageStoragePort port = context.getBean(EcommerceImageStoragePort.class);
            assertThat(port).isInstanceOf(DisabledEcommerceImageStorageAdapter.class);
            assertThatThrownBy(() -> port.store(storageObject()))
                    .isInstanceOf(EcommerceBusinessRuleException.class)
                    .hasMessage("Ecommerce image storage is not configured");
            assertThatCode(() -> port.delete(KEY)).doesNotThrowAnyException();
        });
        assertThat(requests).isEmpty();
    }

    @Test
    void missingProviderDefaultsToTheDisabledAdapter() {
        contextRunner().run(context -> {
            assertThat(context).hasNotFailed();
            assertThat(context).doesNotHaveBean(S3Client.class);
            assertThat(context.getBean(EcommerceImageStoragePort.class)).isInstanceOf(DisabledEcommerceImageStorageAdapter.class);
        });
        assertThat(requests).isEmpty();
    }

    @Test
    void providerS3WiresTheS3AdapterWithTheConfiguredRegionWithoutContactingAnyEndpoint() {
        contextRunner().withPropertyValues(
                "app.ecommerce.image-storage.provider=s3",
                "app.ecommerce.image-storage.region= " + REGION + " ",
                "app.ecommerce.image-storage.bucket=" + BUCKET).run(context -> {
            assertThat(context).hasNotFailed();
            assertThat(context).doesNotHaveBean(DisabledEcommerceImageStorageAdapter.class);
            assertThat(context.getBean(EcommerceImageStoragePort.class)).isInstanceOf(S3EcommerceImageStorageAdapter.class);
            assertThat(context.getBean(S3Client.class).serviceClientConfiguration().region()).isEqualTo(Region.of(REGION));
        });
        contextRunner().withPropertyValues("app.ecommerce.image-storage.provider=s3", "app.ecommerce.image-storage.region=  ")
                .run(context -> assertThat(context.getBean(S3Client.class).serviceClientConfiguration().region())
                        .isEqualTo(Region.US_EAST_1));
        assertThat(requests).isEmpty();
    }

    @Test
    void storePutsTheObjectThroughTheConfiguredUrlConnectionClient() {
        EcommerceImageStorageProperties properties = properties(CACHE_CONTROL);
        properties.setPublicBaseUrl(" https://cdn.inktoy.test/img/// ");

        StoredEcommerceImage stored;
        try (S3Client client = loopbackClient(properties)) {
            stored = new S3EcommerceImageStorageAdapter(client, properties).store(storageObject());
        }

        assertThat(stored).isEqualTo(new StoredEcommerceImage("S3", BUCKET, KEY, "https://cdn.inktoy.test/img/" + KEY));
        assertThat(requests).hasSize(1);
        Recorded put = requests.get(0);
        assertThat(put.method()).isEqualTo("PUT");
        assertThat(put.rawPath()).isEqualTo("/" + BUCKET + "/" + KEY);
        assertThat(put.header("content-type")).isEqualTo("image/webp");
        assertThat(put.header("cache-control")).isEqualTo(CACHE_CONTROL);
        assertThat(put.header("x-amz-meta-checksum-sha256")).isEqualTo(sha256(BYTES));
        assertThat(put.decodedBody()).isEqualTo(BYTES);
        assertThat(put.declaredDecodedLength()).isEqualTo(BYTES.length);
        assertSignedWithSyntheticCredentials(put);
        assertThat(put.header("user-agent"))
                .containsPattern("(http/|md/http#)UrlConnection")
                .doesNotContainPattern("(?i)apache|netty");
    }

    @Test
    void storeOmitsCacheControlWhenItIsBlank() {
        EcommerceImageStorageProperties properties = properties("   ");
        try (S3Client client = loopbackClient(properties)) {
            new S3EcommerceImageStorageAdapter(client, properties).store(storageObject());
        }
        assertThat(requests).hasSize(1);
        assertThat(requests.get(0).headers()).doesNotContainKey("cache-control");
        assertThat(requests.get(0).decodedBody()).isEqualTo(BYTES);
    }

    @Test
    void storeRejectsMissingBucketOrPublicBaseUrlBeforeAnyRequest() {
        EcommerceImageStorageProperties noBucket = properties(CACHE_CONTROL);
        noBucket.setBucket("  ");
        EcommerceImageStorageProperties noPublicUrl = properties(CACHE_CONTROL);
        noPublicUrl.setPublicBaseUrl(null);
        try (S3Client client = loopbackClient(noBucket)) {
            assertThatThrownBy(() -> new S3EcommerceImageStorageAdapter(client, noBucket).store(storageObject()))
                    .isInstanceOf(EcommerceBusinessRuleException.class)
                    .hasMessage("ECOMMERCE_IMAGE_S3_BUCKET is required");
            assertThatThrownBy(() -> new S3EcommerceImageStorageAdapter(client, noPublicUrl).store(storageObject()))
                    .isInstanceOf(EcommerceBusinessRuleException.class)
                    .hasMessage("ECOMMERCE_IMAGE_PUBLIC_BASE_URL is required");
            assertThatThrownBy(() -> new S3EcommerceImageStorageAdapter(client, noBucket).delete(KEY))
                    .isInstanceOf(EcommerceBusinessRuleException.class)
                    .hasMessage("ECOMMERCE_IMAGE_S3_BUCKET is required");
        }
        assertThat(requests).isEmpty();
    }

    @Test
    void deleteRemovesTheTrimmedKeyAndIgnoresBlankKeys() {
        EcommerceImageStorageProperties properties = properties(CACHE_CONTROL);
        try (S3Client client = loopbackClient(properties)) {
            S3EcommerceImageStorageAdapter adapter = new S3EcommerceImageStorageAdapter(client, properties);
            adapter.delete(null);
            adapter.delete("   ");
            assertThat(requests).isEmpty();
            adapter.delete("  " + KEY + "  ");
        }
        assertThat(requests).hasSize(1);
        Recorded delete = requests.get(0);
        assertThat(delete.method()).isEqualTo("DELETE");
        assertThat(delete.rawPath()).isEqualTo("/" + BUCKET + "/" + KEY);
        assertThat(delete.rawQuery()).isNull();
        assertSignedWithSyntheticCredentials(delete);
    }

    /**
     * Linea base 2.25.70: el cliente comparaba el ETag con el MD5 de lo subido y, si no coincidia, reintentaba y fallaba con
     * {@code SdkClientException}. Desde 2.61.3 la integridad viaja como trailer CRC32 firmado que valida S3 (un ETag que no es MD5,
     * como el de SSE-KMS, ya no rompe la subida); la validacion del trailer por AWS real queda pendiente fuera de este entorno.
     */
    @Test
    void storeSendsASignedCrc32TrailerOfTheUploadedBytesInsteadOfCheckingTheEtag() {
        responder = recorded -> "PUT".equals(recorded.method())
                ? new Reply(200, Map.of("ETag", "\"" + md5("not-the-uploaded-bytes".getBytes(StandardCharsets.UTF_8)) + "\""), new byte[0])
                : defaultReply(recorded);
        EcommerceImageStorageProperties properties = properties(CACHE_CONTROL);
        try (S3Client client = loopbackClient(properties)) {
            new S3EcommerceImageStorageAdapter(client, properties).store(storageObject());
        }
        assertThat(requests).hasSize(1);
        Recorded put = requests.get(0);
        assertThat(put.header("x-amz-content-sha256")).isEqualTo("STREAMING-AWS4-HMAC-SHA256-PAYLOAD-TRAILER");
        assertThat(put.header("x-amz-sdk-checksum-algorithm")).isEqualTo("CRC32");
        assertThat(put.header("x-amz-trailer")).isEqualTo("x-amz-checksum-crc32");
        assertThat(put.decodedBody()).isEqualTo(BYTES);
        assertThat(put.trailers())
                .containsEntry("x-amz-checksum-crc32", crc32Base64(BYTES))
                .containsKey("x-amz-trailer-signature");
    }

    @Test
    void accessDeniedPropagatesAsS3ExceptionWithoutRetry() {
        responder = recorded -> new Reply(403, Map.of("Content-Type", "application/xml"), errorXml("AccessDenied", "Access Denied"));
        EcommerceImageStorageProperties properties = properties(CACHE_CONTROL);
        try (S3Client client = loopbackClient(properties)) {
            S3EcommerceImageStorageAdapter adapter = new S3EcommerceImageStorageAdapter(client, properties);
            assertThatThrownBy(() -> adapter.store(storageObject()))
                    .isInstanceOfSatisfying(S3Exception.class, ex -> {
                        assertThat(ex.statusCode()).isEqualTo(403);
                        assertThat(ex.awsErrorDetails().errorCode()).isEqualTo("AccessDenied");
                    });
        }
        assertThat(requests).hasSize(1);
    }

    @Test
    void serverErrorIsRetriedByTheSdkAndThenPropagated() {
        responder = recorded -> new Reply(500, Map.of("Content-Type", "application/xml"), errorXml("InternalError", "Synthetic failure"));
        EcommerceImageStorageProperties properties = properties(CACHE_CONTROL);
        try (S3Client client = loopbackClient(properties)) {
            S3EcommerceImageStorageAdapter adapter = new S3EcommerceImageStorageAdapter(client, properties);
            assertThatThrownBy(() -> adapter.delete(KEY))
                    .isInstanceOfSatisfying(S3Exception.class, ex -> {
                        assertThat(ex.statusCode()).isEqualTo(500);
                        assertThat(ex.awsErrorDetails().errorCode()).isEqualTo("InternalError");
                    });
        }
        assertThat(requests).hasSize(DEFAULT_MAX_ATTEMPTS).allSatisfy(r -> assertThat(r.method()).isEqualTo("DELETE"));
        for (int attempt = 1; attempt <= DEFAULT_MAX_ATTEMPTS; attempt++) {
            assertThat(requests.get(attempt - 1).header("amz-sdk-request")).isEqualTo("attempt=" + attempt + "; max=" + DEFAULT_MAX_ATTEMPTS);
        }
    }

    private ApplicationContextRunner contextRunner() {
        return new ApplicationContextRunner().withUserConfiguration(StorageWiring.class);
    }

    private S3Client loopbackClient(EcommerceImageStorageProperties properties) {
        return S3EcommerceImageStorageConfiguration.clientBuilder(properties)
                .endpointOverride(URI.create("http://127.0.0.1:" + server.getAddress().getPort()))
                .credentialsProvider(StaticCredentialsProvider.create(AwsBasicCredentials.create(ACCESS_KEY, SECRET_KEY)))
                .build();
    }

    private static EcommerceImageStorageProperties properties(String cacheControl) {
        EcommerceImageStorageProperties properties = new EcommerceImageStorageProperties();
        properties.setProvider("s3");
        properties.setRegion(REGION);
        properties.setBucket(BUCKET);
        properties.setPublicBaseUrl("https://cdn.inktoy.test/img");
        properties.setCacheControl(cacheControl);
        return properties;
    }

    private static EcommerceImageStorageObject storageObject() {
        return new EcommerceImageStorageObject(KEY, BYTES.clone(), "image/webp", BYTES.length, sha256(BYTES), "cuaderno.webp");
    }

    private void assertSignedWithSyntheticCredentials(Recorded recorded) {
        assertThat(recorded.header("authorization"))
                .startsWith("AWS4-HMAC-SHA256 Credential=" + ACCESS_KEY + "/")
                .contains("/" + REGION + "/s3/aws4_request");
        assertThat(recorded.headers().values()).noneMatch(value -> value.contains(SECRET_KEY));
        assertThat(new String(recorded.rawBody(), StandardCharsets.ISO_8859_1)).doesNotContain(SECRET_KEY);
    }

    private void handle(HttpExchange exchange) throws IOException {
        try {
            Map<String, String> headers = new LinkedHashMap<>();
            exchange.getRequestHeaders().forEach((name, values) -> headers.put(name.toLowerCase(Locale.ROOT), String.join(",", values)));
            byte[] raw;
            try (InputStream in = exchange.getRequestBody()) {
                raw = in.readAllBytes();
            }
            Recorded recorded = new Recorded(exchange.getRequestMethod(), exchange.getRequestURI().getRawPath(),
                    exchange.getRequestURI().getRawQuery(), headers, raw);
            requests.add(recorded);
            Reply reply = responder.apply(recorded);
            reply.headers().forEach((name, value) -> exchange.getResponseHeaders().add(name, value));
            exchange.getResponseHeaders().add("x-amz-request-id", "SYNTHETIC" + requests.size());
            if (reply.body().length == 0) {
                exchange.sendResponseHeaders(reply.status(), -1);
            } else {
                exchange.sendResponseHeaders(reply.status(), reply.body().length);
                try (OutputStream out = exchange.getResponseBody()) {
                    out.write(reply.body());
                }
            }
        } finally {
            exchange.close();
        }
    }

    private static Reply defaultReply(Recorded recorded) {
        if ("PUT".equals(recorded.method())) {
            return new Reply(200, Map.of("ETag", "\"" + md5(recorded.decodedBody()) + "\""), new byte[0]);
        }
        if ("DELETE".equals(recorded.method())) {
            return new Reply(204, Map.of(), new byte[0]);
        }
        return new Reply(400, Map.of("Content-Type", "application/xml"), errorXml("InvalidRequest", "Unexpected request"));
    }

    private static byte[] errorXml(String code, String message) {
        return ("<?xml version=\"1.0\" encoding=\"UTF-8\"?><Error><Code>" + code + "</Code><Message>" + message
                + "</Message><RequestId>SYNTHETIC</RequestId></Error>").getBytes(StandardCharsets.UTF_8);
    }

    private static String sha256(byte[] bytes) {
        return digest("SHA-256", bytes);
    }

    private static String crc32Base64(byte[] bytes) {
        CRC32 crc32 = new CRC32();
        crc32.update(bytes);
        return Base64.getEncoder().encodeToString(ByteBuffer.allocate(4).putInt((int) crc32.getValue()).array());
    }

    private static String md5(byte[] bytes) {
        return digest("MD5", bytes);
    }

    private static String digest(String algorithm, byte[] bytes) {
        try {
            return HexFormat.of().formatHex(MessageDigest.getInstance(algorithm).digest(bytes));
        } catch (NoSuchAlgorithmException ex) {
            throw new IllegalStateException(ex);
        }
    }

    @Configuration(proxyBeanMethods = false)
    @EnableConfigurationProperties
    @Import({EcommerceImageStorageProperties.class, S3EcommerceImageStorageConfiguration.class,
            S3EcommerceImageStorageAdapter.class, DisabledEcommerceImageStorageAdapter.class})
    static class StorageWiring {
    }

    private record Reply(int status, Map<String, String> headers, byte[] body) {
    }

    /** Solicitud recibida; decodifica el cuerpo {@code aws-chunked} (con o sin firma por fragmento y trailers) si se usa. */
    private record Recorded(String method, String rawPath, String rawQuery, Map<String, String> headers, byte[] rawBody) {

        String header(String name) {
            return headers.get(name);
        }

        boolean chunked() {
            String encoding = headers.getOrDefault("content-encoding", "");
            String contentSha = headers.getOrDefault("x-amz-content-sha256", "");
            return encoding.contains("aws-chunked") || contentSha.startsWith("STREAMING-");
        }

        long declaredDecodedLength() {
            return Long.parseLong(chunked() ? headers.get("x-amz-decoded-content-length") : headers.get("content-length"));
        }

        byte[] decodedBody() {
            if (!chunked()) {
                return rawBody;
            }
            ByteArrayOutputStream out = new ByteArrayOutputStream();
            int position = 0;
            while (position < rawBody.length) {
                int lineEnd = indexOfCrlf(rawBody, position);
                String line = new String(rawBody, position, lineEnd - position, StandardCharsets.ISO_8859_1);
                int size = Integer.parseInt(line.split(";", 2)[0].trim(), 16);
                position = lineEnd + 2;
                if (size == 0) {
                    break;
                }
                out.write(rawBody, position, size);
                position += size + 2;
            }
            return out.toByteArray();
        }

        /** Trailers {@code aws-chunked} posteriores al fragmento final de tamano 0. */
        Map<String, String> trailers() {
            Map<String, String> trailers = new LinkedHashMap<>();
            if (!chunked()) {
                return trailers;
            }
            int position = 0;
            while (position < rawBody.length) {
                int lineEnd = indexOfCrlf(rawBody, position);
                int size = Integer.parseInt(new String(rawBody, position, lineEnd - position, StandardCharsets.ISO_8859_1)
                        .split(";", 2)[0].trim(), 16);
                position = lineEnd + 2;
                if (size == 0) {
                    break;
                }
                position += size + 2;
            }
            while (position < rawBody.length) {
                int lineEnd = indexOfCrlf(rawBody, position);
                String line = new String(rawBody, position, lineEnd - position, StandardCharsets.ISO_8859_1);
                position = lineEnd + 2;
                if (line.isEmpty()) {
                    break;
                }
                String[] parts = line.split(":", 2);
                trailers.put(parts[0].trim().toLowerCase(Locale.ROOT), parts.length > 1 ? parts[1].trim() : "");
            }
            return trailers;
        }

        private static int indexOfCrlf(byte[] data, int from) {
            for (int i = from; i + 1 < data.length; i++) {
                if (data[i] == '\r' && data[i + 1] == '\n') {
                    return i;
                }
            }
            throw new IllegalStateException("Malformed aws-chunked body");
        }
    }
}
