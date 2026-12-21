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
 *   <li>El SDK y el jackson-core que sombrea no retroceden por debajo de lo acreditado. CVE-2026-142547 (jackson-core, corregido
 *   en 2.21.10) sigue presente en el sombreado de 2.61.3: estas guardas impiden una regresion, no declaran el riesgo resuelto.</li>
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
        assertThat(compare(VersionInfo.SDK_VERSION, "2.61.3")).as("AWS SDK %s", VersionInfo.SDK_VERSION).isGreaterThanOrEqualTo(0);

        Version shaded = PackageVersion.VERSION;
        assertThat(shaded.getMajorVersion()).as("jackson-core sombreado %s", shaded).isEqualTo(2);
        assertThat(shaded.compareTo(new Version(2, 21, 8, null, null, null))).as("jackson-core sombreado %s", shaded)
                .isGreaterThanOrEqualTo(0);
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
