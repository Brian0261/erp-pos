package com.erppos.backend.testcontainers;

/**
 * B-23 (PREPROD-GATE-1 B5b-0): imagenes de contenedor de las pruebas, fijadas por digest del indice OCI/Docker
 * (multiplataforma; en linux/amd64 resuelve al manifiesto indicado). Ninguna prueba usa etiquetas moviles: una etiqueta como
 * {@code postgres:16-alpine} cambia de contenido sin aviso y {@code latest} puede saltar de version mayor.
 *
 * <p>Fuente unica para todas las clases de prueba con PostgreSQL. La imagen de Ryuk (reaper de Testcontainers) se fija en
 * {@code src/test/resources/testcontainers.properties} ({@code ryuk.container.image}); {@link #RYUK} la replica para que
 * {@code PinnedTestImagesContractTest} compruebe ambas. Procedimiento de actualizacion controlada:
 * {@code docs/qa/PREPROD_GATE_1_B5B0_PREPARATION.md} (seccion de imagenes).
 */
public final class TestImages {

    /**
     * {@code postgres:16-alpine} tal como se acredito en B5a (PostgreSQL 16.16, Alpine 3.25.1): indice
     * {@code sha256:e7642ac3...}; manifiesto linux/amd64 {@code sha256:a21b89cb...}. Es tambien la imagen de los gates
     * oficiales Auth y Commercial ({@code frontend/e2e/qa/run-qa.mjs}, {@code run-recovery.mjs}).
     */
    public static final String POSTGRES = "postgres@sha256:e7642ac3e515e24afb33f63eb6a21f3326e4c0ae6110129f5ef206ee48502c93";

    /**
     * {@code testcontainers/ryuk:0.14.0}, indice {@code sha256:7c1a8a9a...} (linux/amd64 {@code sha256:f0456560...}), la version por
     * defecto de Testcontainers 2.0.5 (decision del propietario en el cierre de B5b-1; la 0.13.0 acreditada antes era
     * {@code sha256:31b31269...} y es el retorno).
     */
    public static final String RYUK = "testcontainers/ryuk@sha256:7c1a8a9a47c780ed0f983770a662f80deb115d95cce3e2daa3d12115b8cd28f0";

    private TestImages() {
    }
}
