package com.erppos.backend.erp.ecommerce.infrastructure.storage;

import org.junit.jupiter.api.Test;
import software.amazon.awssdk.core.util.VersionInfo;
import software.amazon.awssdk.http.SdkHttpService;
import software.amazon.awssdk.http.async.SdkAsyncHttpService;
import software.amazon.awssdk.thirdparty.jackson.core.Version;
import software.amazon.awssdk.thirdparty.jackson.core.json.PackageVersion;

import java.util.List;
import java.util.ServiceLoader;

import static org.assertj.core.api.Assertions.assertThat;

/**
 * PREPROD-GATE-1 B5b-2a: guardas del classpath del AWS SDK acreditado.
 *
 * <ul>
 *   <li>El unico cliente HTTP del SDK disponible es {@code url-connection-client} (el que fija
 *   {@link S3EcommerceImageStorageConfiguration}); {@code apache5-client} y {@code netty-nio-client} quedan excluidos en el POM.</li>
 *   <li>El SDK no retrocede por debajo de lo acreditado y el jackson-core que sombrea queda fuera de los rangos afectados por
 *   CVE-2026-142547 (R-1, B-28): corregido en 2.21.10 y, para las lineas 2.22 y 2.23, solo en 2.23.1. El escaner no ve esa copia.</li>
 * </ul>
 */
class AwsSdkClasspathGuardTest {

    private static final String URL_CONNECTION_SERVICE = "software.amazon.awssdk.http.urlconnection.UrlConnectionSdkHttpService";

    @Test
    void urlConnectionIsTheOnlySdkHttpClientOnTheClasspath() {
        List<String> sync = ServiceLoader.load(SdkHttpService.class).stream().map(provider -> provider.type().getName()).toList();
        List<String> async = ServiceLoader.load(SdkAsyncHttpService.class).stream().map(provider -> provider.type().getName()).toList();

        assertThat(sync).containsExactly(URL_CONNECTION_SERVICE);
        assertThat(async).isEmpty();
    }

    @Test
    void sdkAndShadedJacksonDoNotRegressBelowTheAccreditedVersions() {
        assertThat(compare(VersionInfo.SDK_VERSION, "2.61.7")).as("AWS SDK %s", VersionInfo.SDK_VERSION).isGreaterThanOrEqualTo(0);

        Version shaded = PackageVersion.VERSION;
        assertThat(shaded.getMajorVersion()).as("jackson-core sombreado %s", shaded).isEqualTo(2);
        // compare() y no Version.compareTo(): este ordena antes por grupo y artefacto, y frente a una version sin ellos siempre da "mayor".
        String fixed = shaded.getMinorVersion() <= 21 ? "2.21.10" : "2.23.1";
        assertThat(compare(shaded.toString(), fixed)).as("jackson-core sombreado %s, corregido desde %s", shaded, fixed).isGreaterThanOrEqualTo(0);
    }

    private static int compare(String actual, String minimum) {
        String[] a = actual.split("[.-]");
        String[] m = minimum.split("[.-]");
        for (int i = 0; i < 3; i++) {
            int diff = Integer.compare(Integer.parseInt(a[i]), Integer.parseInt(m[i]));
            if (diff != 0) {
                return diff;
            }
        }
        return 0;
    }
}
