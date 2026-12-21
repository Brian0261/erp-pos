package com.erppos.backend.testcontainers;

import static org.junit.jupiter.api.Assertions.assertEquals;
import static org.junit.jupiter.api.Assertions.assertTrue;

import java.io.InputStream;
import java.nio.charset.StandardCharsets;
import java.nio.file.Files;
import java.nio.file.Path;
import java.sql.Connection;
import java.sql.DriverManager;
import java.sql.ResultSet;
import java.util.ArrayList;
import java.util.List;
import java.util.Map;
import java.util.Properties;
import java.util.regex.Matcher;
import java.util.regex.Pattern;
import java.util.stream.Stream;

import org.junit.jupiter.api.Test;
import org.testcontainers.DockerClientFactory;
import org.testcontainers.postgresql.PostgreSQLContainer;

import com.github.dockerjava.api.DockerClient;
import com.github.dockerjava.api.model.Container;

/**
 * B-23 (PREPROD-GATE-1 B5b-0): las imagenes de contenedor de las pruebas estan fijadas por digest y son las que realmente se
 * ejecutan. Comprueba (1) la forma {@code repositorio@sha256:<64 hex>} de {@link TestImages}; (2) que la configuracion efectiva
 * de Testcontainers usa el Ryuk fijado en {@code testcontainers.properties}; (3) que ninguna clase de prueba crea un
 * contenedor con una etiqueta literal (movil) en lugar de {@link TestImages}; y (4) sobre Docker real, que el contenedor de
 * PostgreSQL y el reaper de esta sesion se crearon con esas referencias y que el servidor es PostgreSQL 16.16.
 */
class PinnedTestImagesContractTest {

    private static final Pattern PINNED = Pattern.compile("[a-z0-9]+(?:[._/-][a-z0-9]+)*@sha256:[0-9a-f]{64}");
    /** Creacion de contenedor o nombre de imagen con un literal de texto como argumento. */
    private static final Pattern LITERAL_IMAGE = Pattern.compile(
            "(?:new\\s+(?:PostgreSQLContainer|GenericContainer)\\s*(?:<[^>]*>)?\\s*\\(|DockerImageName\\.parse\\s*\\()\\s*\"([^\"]*)\"");
    /** Referencia textual a las imagenes conocidas por etiqueta. */
    private static final Pattern TAGGED_REFERENCE = Pattern.compile("\"(?:postgres|testcontainers/ryuk):[^\"]*\"");

    @Test
    void imageReferencesArePinnedByDigest() {
        assertTrue(PINNED.matcher(TestImages.POSTGRES).matches(), TestImages.POSTGRES);
        assertTrue(PINNED.matcher(TestImages.RYUK).matches(), TestImages.RYUK);
        assertTrue(TestImages.POSTGRES.startsWith("postgres@sha256:"), "official postgres repository");
        assertTrue(TestImages.RYUK.startsWith("testcontainers/ryuk@sha256:"), "official reaper repository");
    }

    @Test
    void theEffectiveReaperImageIsThePinnedOne() throws Exception {
        Properties classpath = new Properties();
        try (InputStream in = getClass().getClassLoader().getResourceAsStream("testcontainers.properties")) {
            assertTrue(in != null, "testcontainers.properties must be on the test classpath");
            classpath.load(in);
        }
        assertEquals(TestImages.RYUK, classpath.getProperty("ryuk.container.image"));
        assertEquals(TestImages.RYUK, org.testcontainers.utility.TestcontainersConfiguration.getInstance()
                        .getEnvVarOrProperty("ryuk.container.image", null),
                "user or environment configuration must not override the pinned reaper");
    }

    @Test
    void noTestCreatesAContainerFromAMovingTag() throws Exception {
        Path root = Path.of("src", "test", "java");
        assertTrue(Files.isDirectory(root), "runs from the backend module directory: " + root.toAbsolutePath());
        List<String> offenders = new ArrayList<>();
        try (Stream<Path> files = Files.walk(root)) {
            for (Path file : files.filter(f -> f.toString().endsWith(".java")).toList()) {
                if (file.getFileName().toString().equals(PinnedTestImagesContractTest.class.getSimpleName() + ".java")) continue;
                String source = Files.readString(file, StandardCharsets.UTF_8);
                Matcher literal = LITERAL_IMAGE.matcher(source);
                while (literal.find()) offenders.add(root.relativize(file) + ": " + literal.group(1));
                Matcher tagged = TAGGED_REFERENCE.matcher(source);
                while (tagged.find()) offenders.add(root.relativize(file) + ": " + tagged.group());
            }
        }
        assertEquals(List.of(), offenders, "use TestImages (digest) instead of a tag");
    }

    @Test
    void thePostgresContainerAndTheReaperOfThisSessionRunThePinnedImages() throws Exception {
        try (PostgreSQLContainer postgres = new PostgreSQLContainer(TestImages.POSTGRES)) {
            postgres.start();
            DockerClient docker = DockerClientFactory.instance().client();
            assertEquals(TestImages.POSTGRES, docker.inspectContainerCmd(postgres.getContainerId()).exec().getConfig().getImage());
            List<String> repoDigests = docker.inspectImageCmd(TestImages.POSTGRES).exec().getRepoDigests();
            assertTrue(repoDigests != null && repoDigests.contains(TestImages.POSTGRES), "local image identity: " + repoDigests);

            List<String> reapers = docker.listContainersCmd().withShowAll(true)
                    .withLabelFilter(Map.of("org.testcontainers.sessionId", DockerClientFactory.SESSION_ID)).exec().stream()
                    .map(Container::getImage).filter(image -> image.startsWith("testcontainers/ryuk")).toList();
            if (reapers.isEmpty()) {
                reapers = docker.listContainersCmd().withShowAll(true)
                        .withNameFilter(List.of("testcontainers-ryuk-" + DockerClientFactory.SESSION_ID)).exec().stream()
                        .map(Container::getImage).toList();
            }
            assertEquals(List.of(TestImages.RYUK), reapers, "the reaper of this session");

            try (Connection connection = DriverManager.getConnection(postgres.getJdbcUrl(), postgres.getUsername(), postgres.getPassword());
                 ResultSet row = connection.createStatement().executeQuery("show server_version")) {
                assertTrue(row.next());
                assertEquals("16.16", row.getString(1), "PostgreSQL version of the pinned image");
            }
        }
    }
}
