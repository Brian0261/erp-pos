package com.erppos.backend.integration;

import static org.junit.jupiter.api.Assertions.assertEquals;
import static org.junit.jupiter.api.Assertions.assertNotEquals;
import static org.junit.jupiter.api.Assertions.assertTrue;

import java.nio.file.Files;
import java.nio.file.Path;
import java.sql.DriverManager;
import java.sql.SQLException;
import java.util.List;
import java.util.Map;

import org.junit.jupiter.api.Test;
import org.junit.jupiter.api.Timeout;
import org.testcontainers.containers.Container.ExecResult;
import org.testcontainers.containers.ExecConfig;
import org.testcontainers.postgresql.PostgreSQLContainer;
import org.yaml.snakeyaml.Yaml;

import com.erppos.backend.testcontainers.TestImages;

/**
 * H-32: PostgreSQL ignora {@code archive_timeout} desde que arranca hasta que vence {@code checkpoint_timeout}, porque el checkpointer calcula su
 * primera espera durante la recuperacion. La comprobacion de salud del compose productivo lo rearma. Aqui se ejecuta ESA orden, leida del archivo
 * de despliegue, sobre un PostgreSQL desechable con los dos tiempos reducidos (3 s y 30 s en lugar de 60 s y 5 min).
 */
@Timeout(180)
class ArchiveTimeoutRearmIntegrationTest {
    private static final Path PRODUCTION = Path.of("..", "deploy", "production");
    private static final int ARCHIVE_TIMEOUT = 3;
    /** Muy por encima de {@code archive_timeout} y muy por debajo de {@code checkpoint_timeout}: separa los dos comportamientos. */
    private static final int LIMIT = 12;
    private static final String CHECKPOINTER = " from pg_stat_activity where backend_type = 'checkpointer'";

    private final PostgreSQLContainer pg = new PostgreSQLContainer(TestImages.POSTGRES)
            .withUsername("inktoy_bootstrap").withDatabaseName("postgres")
            .withCommand("postgres", "-c", "fsync=off", "-c", "archive_mode=on", "-c", "archive_command=/bin/true",
                    "-c", "archive_timeout=" + ARCHIVE_TIMEOUT + "s", "-c", "checkpoint_timeout=30s");

    @Test
    void theProductionHealthcheckRestoresArchiveTimeoutAfterAStartAndAfterACrashInPlace() throws Exception {
        String healthcheck = productionHealthcheck();
        assertTrue(Files.readString(PRODUCTION.resolve("postgres/postgresql.conf")).contains("\narchive_timeout = 60s\n"), "RPO: 60 s como maximo");
        pg.start();
        try {
            query("create table activity(id serial)");

            // Control negativo: sin la comprobacion, con escrituras continuas, no hay ningun cambio de segmento. Si esto deja de cumplirse, esta
            // version de PostgreSQL ya no tiene el defecto y el rearme se puede retirar.
            assertEquals("f", rearmed());
            assertEquals(-1, secondsUntilSwitch(), "archive_timeout debia seguir sin efecto");

            assertHealthy(healthcheck);
            assertEquals("t", rearmed());
            assertNotEquals(-1, secondsUntilSwitch(), "tras la comprobacion de salud el segmento debe cambiar por archive_timeout");
            assertRunsOncePerStart(healthcheck);

            // PostgreSQL se recupera dentro del mismo contenedor: el checkpointer es nuevo y el defecto vuelve, sin que el servicio se reinicie.
            crashInPlace();
            assertEquals("f", rearmed());
            assertHealthy(healthcheck);
            assertNotEquals(-1, secondsUntilSwitch(), "tras una caida interna el segmento debe volver a cambiar por archive_timeout");
            assertRunsOncePerStart(healthcheck);

            assertTemporaryServerIsNotHealthy(healthcheck);
        } finally {
            pg.stop();
        }
    }

    /** Escribe sin parar y devuelve a los cuantos segundos cambio el segmento, o -1 si no cambio en {@link #LIMIT} segundos. */
    private int secondsUntilSwitch() throws Exception {
        String segment = query("select pg_walfile_name(pg_current_wal_lsn())");
        double began = Double.parseDouble(query("select extract(epoch from clock_timestamp())"));
        while (true) {
            String[] now = query("insert into activity default values returning extract(epoch from clock_timestamp()) || ' ' ||"
                    + " pg_walfile_name(pg_current_wal_lsn())").split(" ");
            int elapsed = (int) (Double.parseDouble(now[0]) - began);
            if (!now[1].equals(segment)) return elapsed;
            if (elapsed >= LIMIT) return -1;
            Thread.sleep(100);
        }
    }

    private void assertHealthy(String healthcheck) throws Exception {
        ExecResult result = pg.execInContainer("/bin/sh", "-c", healthcheck);
        assertEquals("0||", result.getExitCode() + "|" + result.getStdout() + "|" + result.getStderr());
    }

    private void assertRunsOncePerStart(String healthcheck) throws Exception {
        String loaded = query("select pg_conf_load_time()");
        assertHealthy(healthcheck);
        assertHealthy(healthcheck);
        assertEquals(loaded, query("select pg_conf_load_time()"), "no debe recargar en cada comprobacion");
    }

    private void crashInPlace() throws Exception {
        String before = query("select backend_start" + CHECKPOINTER);
        String started = query("select pg_postmaster_start_time()");
        try (var victim = DriverManager.getConnection(pg.getJdbcUrl(), pg.getUsername(), pg.getPassword());
                var result = victim.createStatement().executeQuery("select pg_backend_pid()")) {
            result.next();
            assertEquals(0, pg.execInContainer("kill", "-9", result.getString(1)).getExitCode());
            for (String now = before; now.equals(before); Thread.sleep(100)) {
                try {
                    now = query("select backend_start" + CHECKPOINTER);
                } catch (SQLException recovering) {
                    now = before;
                }
            }
        }
        assertEquals(started, query("select pg_postmaster_start_time()"), "debe ser el mismo servidor, no un reinicio");
    }

    /**
     * H-38: en la primera inicializacion la imagen aplica {@code initdb/} sobre un servidor temporal sin {@code listen_addresses}, que contesta por el
     * mismo socket y despues se apaga. No debe contar como sano. Se levanta uno igual al lado (otro puerto) y se usa la misma orden.
     */
    private void assertTemporaryServerIsNotHealthy(String healthcheck) throws Exception {
        ExecResult started = pg.execInContainer(ExecConfig.builder().user("postgres").command(new String[] {"/bin/sh", "-c",
                "initdb -D /tmp/temporal -U inktoy_bootstrap -A trust >/dev/null && pg_ctl -D /tmp/temporal -w -l /tmp/temporal.log"
                        + " -o \"-c listen_addresses='' -p 5433 -k /run/postgresql\" start >/dev/null && psql -h /run/postgresql -p 5433 -U inktoy_bootstrap -d postgres -Atc 'select 1'"}).build());
        assertEquals("0|1\n", started.getExitCode() + "|" + started.getStdout(), started.getStderr());
        assertEquals(1, pg.execInContainer("/bin/sh", "-c", "export PGPORT=5433; " + healthcheck).getExitCode());
    }

    /** {@code t} si la configuracion se cargo despues de nacer el checkpointer, es decir, si ya se le desperto. */
    private String rearmed() throws SQLException {
        return query("select pg_conf_load_time() > backend_start" + CHECKPOINTER);
    }

    private String query(String sql) throws SQLException {
        try (var db = DriverManager.getConnection(pg.getJdbcUrl(), pg.getUsername(), pg.getPassword()); var statement = db.createStatement()) {
            if (!statement.execute(sql)) return "";
            try (var rows = statement.getResultSet()) {
                assertTrue(rows.next(), sql);
                return rows.getString(1);
            }
        }
    }

    private static String productionHealthcheck() throws Exception {
        Map<?, ?> compose = new Yaml().load(Files.readString(PRODUCTION.resolve("docker-compose.yml")));
        Map<?, ?> postgres = (Map<?, ?>) ((Map<?, ?>) compose.get("services")).get("postgres");
        List<?> test = (List<?>) ((Map<?, ?>) postgres.get("healthcheck")).get("test");
        assertEquals(List.of("CMD-SHELL"), test.subList(0, test.size() - 1));
        return (String) test.get(1);
    }
}
