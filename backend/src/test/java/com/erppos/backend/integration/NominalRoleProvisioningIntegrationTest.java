package com.erppos.backend.integration;

import static org.junit.jupiter.api.Assertions.assertEquals;
import static org.junit.jupiter.api.Assertions.assertFalse;
import static org.junit.jupiter.api.Assertions.assertNotEquals;
import static org.junit.jupiter.api.Assertions.assertThrows;
import static org.junit.jupiter.api.Assertions.assertTrue;

import java.nio.file.Path;
import java.sql.Connection;
import java.sql.DriverManager;
import java.sql.SQLException;
import java.time.LocalDate;
import java.util.ArrayList;
import java.util.List;
import java.util.Map;
import java.util.UUID;

import org.flywaydb.core.Flyway;
import org.junit.jupiter.api.AfterAll;
import org.junit.jupiter.api.BeforeAll;
import org.junit.jupiter.api.Test;
import org.junit.jupiter.api.TestInstance;
import org.junit.jupiter.api.Timeout;
import org.testcontainers.containers.Container.ExecResult;
import org.testcontainers.images.builder.Transferable;
import org.testcontainers.postgresql.PostgreSQLContainer;
import org.testcontainers.utility.MountableFile;

import com.erppos.backend.erp.security.infrastructure.credential.MixedPasswordEncoder;
import com.erppos.backend.testcontainers.TestImages;

/**
 * H-29: el aprovisionamiento nominal de despliegue funciona con sus propios archivos y sin permisos manuales. Ejecuta los scripts REALES de
 * {@code deploy/production} (identidades, endurecimiento y {@code provision-nominal-role.sh}) sobre un PostgreSQL desechable; solo se sustituye
 * {@code lib.sh}, para que {@code docker compose exec} sea una llamada local. TLS y {@code pg_hba.conf} se acreditan con el compose productivo.
 */
@TestInstance(TestInstance.Lifecycle.PER_CLASS)
@Timeout(180)
class NominalRoleProvisioningIntegrationTest {
    private static final Path PRODUCTION = Path.of("..", "deploy", "production");
    private static final String SCRIPTS = "/inktoy/scripts/";
    private static final String APPROVER = "inktoy_credential_approver";
    private static final String OPERATOR = "inktoy_credential_operator";
    private static final String EMERGENCY = "inktoy_credential_emergency";
    private static final String UNTIL = LocalDate.now().plusDays(30).toString();

    private final String migratorPassword = secret();
    private final PostgreSQLContainer pg = new PostgreSQLContainer(TestImages.POSTGRES)
            .withUsername("inktoy_bootstrap").withDatabaseName("postgres").withPassword(secret())
            // Como postgresql.conf de despliegue: V33 no aplica credenciales si los parametros pudieran llegar al registro.
            .withCommand("postgres", "-c", "fsync=off", "-c", "log_parameter_max_length=0", "-c", "log_parameter_max_length_on_error=0")
            .withCopyToContainer(Transferable.of(secret()), "/run/secrets/web_db_password")
            .withCopyToContainer(Transferable.of(migratorPassword), "/run/secrets/migrator_db_password")
            .withCopyFileToContainer(script("postgres/initdb/10-provision-identities.sh"), "/docker-entrypoint-initdb.d/10-provision-identities.sh")
            .withCopyFileToContainer(script("postgres/harden-after-migration.sql"), "/inktoy/harden.sql")
            .withCopyFileToContainer(script("scripts/provision-nominal-role.sh"), SCRIPTS + "provision-nominal-role.sh")
            .withCopyToContainer(Transferable.of("dc() { shift; [ \"$1\" != -T ] || shift; shift; \"$@\"; }\n"), SCRIPTS + "lib.sh");

    @BeforeAll
    void installLikeProduction() throws Exception {
        pg.start();
        // La misma ventana temporal del migrador que abre y cierra migrate.sh.
        asBootstrap("alter role inktoy_migrator login; grant inktoy_credential_owner to inktoy_migrator with inherit true, set true;"
                + " grant create on schema public to inktoy_credential_owner");
        Flyway.configure().dataSource(url("inktoy"), "inktoy_migrator", migratorPassword)
                .placeholders(Map.of("harden_default_seed_users", "true", "harden_default_seed_users_include_admin", "true"))
                .load().migrate();
        assertHardened();
    }

    @AfterAll
    void stop() {
        pg.stop();
    }

    @Test
    void functionalAccountsConnectWithExactlyTheirGroupAndNothingElse() throws Exception {
        String approver = create("qa_apr_basic", "approver"), operator = create("qa_ope_basic", "operator");
        assertEquals(List.of(APPROVER), groups("qa_apr_basic"));
        assertEquals(List.of(OPERATOR), groups("qa_ope_basic"));
        assertEquals("t,f,f,f,f,f,2", text("""
                select concat_ws(',', rolcanlogin, rolsuper, rolcreaterole, rolcreatedb, rolreplication, rolbypassrls, rolconnlimit)
                  from pg_roles where rolname='qa_ope_basic'"""));
        assertEquals("0", text("select count(*) from pg_auth_members m where m.member='qa_ope_basic'::regrole and (m.admin_option or m.set_option)"));
        for (var account : Map.of("qa_apr_basic", approver, "qa_ope_basic", operator).entrySet()) {
            try (var db = as(account.getKey(), account.getValue())) {
                for (String forbidden : List.of("select 1 from users", "select 1 from auth_credential_intervention", "select 1 from sales",
                        "update users set active=false", "create table t(i int)", "create temp table t(i int)", "set role inktoy_credential_owner",
                        "set role " + APPROVER, "grant " + EMERGENCY + " to " + account.getKey())) {
                    assertEquals("42501", assertThrows(SQLException.class, () -> execute(db, forbidden), forbidden).getSQLState(), forbidden);
                }
            }
        }
        // CONNECT: solo el propietario y los cuatro roles previstos; ni PUBLIC ni `emergency` por si solo.
        assertEquals("inktoy_backup,inktoy_credential_approver,inktoy_credential_operator,inktoy_migrator,inktoy_web", text("""
                select string_agg(coalesce(r.rolname, 'PUBLIC'), ',' order by coalesce(r.rolname, 'PUBLIC')) from pg_database d
                 cross join lateral aclexplode(d.datacl) a left join pg_roles r on r.oid=a.grantee
                 where d.datname='inktoy' and a.privilege_type='CONNECT'"""));
        assertEquals("42501", assertThrows(SQLException.class,
                () -> DriverManager.getConnection(url("postgres"), "qa_ope_basic", operator)).getSQLState());
        assertEquals("28P01", assertThrows(SQLException.class, () -> as("qa_ope_basic", "otra")).getSQLState());
    }

    @Test
    void invalidRequestsAndActiveAccountsAreRejectedWithoutChanges() throws Exception {
        for (String request : List.of("--group emergency --valid-until " + UNTIL, "--group approver --group operator --valid-until " + UNTIL,
                "--group operator --group emergency --group approver --valid-until " + UNTIL, "--group owner --valid-until " + UNTIL,
                "--group operator", "--group operator --valid-until infinity", "--group operator --valid-until " + LocalDate.now().minusDays(1),
                "--action add-emergency --group operator", "--action promote --group operator")) {
            assertNotEquals(0, run("qa_invalid", secret(), request.split(" ")).getExitCode(), request);
            assertEquals("0", text("select count(*) from pg_roles where rolname='qa_invalid'"), request);
        }
        for (String reserved : List.of("inktoy_web", "postgres", "pg_monitor", "Mayus", "qa;drop")) {
            assertEquals(2, run(reserved, secret(), "--group", "operator", "--valid-until", UNTIL).getExitCode(), reserved);
        }
        String password = create("qa_active", "operator");
        assertNotEquals(0, run("qa_active", secret(), "--group", "operator", "--group", "emergency", "--valid-until", UNTIL).getExitCode());
        assertNotEquals(0, run("qa_active", secret(), "--group", "approver", "--valid-until", UNTIL).getExitCode());
        assertNotEquals(0, run("qa_active", null, "--action", "add-emergency", "--group", "approver").getExitCode());
        assertEquals(List.of(OPERATOR), groups("qa_active"));
        as("qa_active", password).close();
    }

    @Test
    void privilegedInterventionNeedsTwoHoldersWithExplicitAndReversibleEmergency() throws Exception {
        String approver = create("qa_apr_duo", "approver"), operator = create("qa_ope_duo", "operator"), other = create("qa_ope_other", "operator");
        UUID user = UUID.randomUUID(), id = UUID.randomUUID();
        try (var approving = as("qa_apr_duo", approver); var operating = as("qa_ope_duo", operator); var foreign = as("qa_ope_other", other)) {
            assertDenied(() -> approve(approving, id, user, "qa_ope_duo", true));
            succeed("qa_apr_duo", "add-emergency", "approver");
            assertDenied(() -> approve(approving, id, user, "qa_ope_duo", true));
            succeed("qa_ope_duo", "add-emergency", "operator");
            succeed("qa_ope_duo", "add-emergency", "operator");
            assertEquals(List.of(EMERGENCY, OPERATOR), groups("qa_ope_duo"));
            assertDenied(() -> approve(approving, id, user, "qa_apr_duo", true));
            assertDenied(() -> approve(operating, id, user, "qa_ope_other", false));
            approve(approving, id, user, "qa_ope_duo", true);
            assertDenied(() -> apply(foreign, id, user));
            assertDenied(() -> apply(approving, id, user));
            succeed("qa_ope_duo", "remove-emergency", "operator");
            assertEquals(List.of(OPERATOR), groups("qa_ope_duo"));
            assertDenied(() -> apply(operating, id, user));
            succeed("qa_ope_duo", "add-emergency", "operator");
            apply(operating, id, user);
        }
        assertEquals("ADMIN|qa_apr_duo|qa_ope_duo", text("""
                select r.name || '|' || i.approved_by || '|' || i.approved_operator from auth_credential_intervention i
                  join user_roles ur on ur.user_id=i.target_user_id join roles r on r.id=ur.role_id
                 where i.consumed_at is not null and i.target_user_id='%s'""".formatted(user)));
    }

    @Test
    void incompleteProvisioningNeverLeavesAnActiveAccountAndCanBeRepeated() throws Exception {
        var mismatch = pg.execInContainer("bash", "-c", "printf 'una-frase\\notra-frase\\n' | bash " + SCRIPTS
                + "provision-nominal-role.sh --role qa_partial --group operator --group emergency --valid-until " + UNTIL);
        assertNotEquals(0, mismatch.getExitCode());
        assertTrue(mismatch.getStderr().contains("NOMINAL_WITHDRAWN"), mismatch.getStderr());
        assertEquals("0", text("select count(*) from pg_roles where rolname='qa_partial'"));

        // Corte abrupto entre la preparacion y la activacion: queda sin LOGIN; repetir create aplica solo lo pedido ahora.
        asBootstrap("create role qa_partial nologin; grant " + OPERATOR + ", " + EMERGENCY + " to qa_partial");
        String password = create("qa_partial", "operator");
        assertEquals(List.of(OPERATOR), groups("qa_partial"));
        as("qa_partial", password).close();
    }

    @Test
    void disableClosesSessionsAndRemovesEveryPrivilege() throws Exception {
        String password = create("qa_leaving", "approver");
        try (var open = as("qa_leaving", password)) {
            assertEquals(0, run("qa_leaving", null, "--action", "disable").getExitCode());
            assertThrows(SQLException.class, () -> execute(open, "select 1"));
        }
        assertEquals(List.of(), groups("qa_leaving"));
        assertEquals("f,t", text("select concat_ws(',', rolcanlogin, rolpassword is null) from pg_authid where rolname='qa_leaving'"));
        assertThrows(SQLException.class, () -> as("qa_leaving", password));
        asBootstrap("create role qa_unrelated login");
        assertNotEquals(0, run("qa_unrelated", null, "--action", "disable").getExitCode());
        assertEquals("t", text("select rolcanlogin from pg_roles where rolname='qa_unrelated'"));
    }

    @Test
    void hardeningRejectsWiderConnectAndAccountsWithBothFunctionalGroups() throws Exception {
        asBootstrap("create role qa_drift login");
        for (String[] drift : new String[][] {
                {"grant connect on database inktoy to public", "revoke connect on database inktoy from public"},
                {"grant connect on database inktoy to qa_drift", "revoke connect on database inktoy from qa_drift"},
                {"grant " + APPROVER + ", " + OPERATOR + " to qa_drift", "revoke " + APPROVER + ", " + OPERATOR + " from qa_drift"}}) {
            asBootstrap(drift[0]);
            ExecResult hardened = harden();
            asBootstrap(drift[1]);
            assertNotEquals(0, hardened.getExitCode(), drift[0]);
            assertTrue(hardened.getStderr().contains("HARDEN_FAILED"), hardened.getStderr());
        }
        asBootstrap("revoke connect on database inktoy from " + APPROVER + ", " + OPERATOR);
        assertNotEquals(0, run("qa_no_connect", secret(), "--group", "operator", "--valid-until", UNTIL).getExitCode());
        assertHardened();
        as("qa_after_hardening", create("qa_after_hardening", "operator")).close();
    }

    private String create(String role, String... groups) throws Exception {
        String password = secret();
        List<String> args = new ArrayList<>(List.of("--action", "create", "--valid-until", UNTIL));
        for (String group : groups) args.addAll(List.of("--group", group));
        ExecResult created = run(role, password, args.toArray(String[]::new));
        assertEquals(0, created.getExitCode(), created.getStderr());
        assertFalse((created.getStdout() + created.getStderr()).contains(password));
        return password;
    }

    private void succeed(String role, String action, String group) throws Exception {
        ExecResult result = run(role, null, "--action", action, "--group", group);
        assertEquals(0, result.getExitCode(), result.getStderr());
    }

    private ExecResult run(String role, String password, String... args) throws Exception {
        String typed = password == null ? "" : password;
        List<String> command = new ArrayList<>(List.of("bash", "-c",
                "typed=$1; shift; printf '%s\\n%s\\n' \"$typed\" \"$typed\" | bash " + SCRIPTS + "provision-nominal-role.sh --env-file e --profile-file p \"$@\"",
                "_", typed, "--role", role));
        command.addAll(List.of(args));
        return pg.execInContainer(command.toArray(String[]::new));
    }

    private ExecResult harden() throws Exception {
        return pg.execInContainer("psql", "-v", "ON_ERROR_STOP=1", "--no-psqlrc", "-U", "inktoy_bootstrap", "-d", "inktoy", "-f", "/inktoy/harden.sql");
    }

    private void assertHardened() throws Exception {
        ExecResult hardened = harden();
        assertEquals(0, hardened.getExitCode(), hardened.getStderr());
        assertTrue(hardened.getStdout().contains("HARDEN_OK"));
    }

    private static void approve(Connection db, UUID id, UUID user, String operator, boolean privileged) throws SQLException {
        try (var call = db.prepareStatement("select public.approve_credential_intervention(?,'CREATE',?,?::name,10,?,?,?,?)")) {
            call.setObject(1, id);
            call.setObject(2, user);
            call.setString(3, operator);
            call.setString(4, "qa-" + user);
            call.setString(5, "qa-" + user + "@synthetic.invalid");
            call.setString(6, privileged ? "ADMIN" : "CAJERO");
            call.setBoolean(7, privileged);
            call.execute();
        }
    }

    private static void apply(Connection db, UUID id, UUID user) throws SQLException {
        try (var call = db.prepareStatement("select public.apply_credential_intervention(?,?,'CREATE',?)")) {
            call.setObject(1, id);
            call.setObject(2, user);
            call.setString(3, new MixedPasswordEncoder().encode("Frase sintética " + user));
            call.execute();
        }
    }

    private static void assertDenied(org.junit.jupiter.api.function.Executable action) {
        assertEquals("42501", assertThrows(SQLException.class, action).getSQLState());
    }

    private List<String> groups(String role) throws SQLException {
        String names = text("select coalesce(string_agg(g.rolname, ',' order by g.rolname), '') from pg_auth_members m join pg_roles g on g.oid=m.roleid"
                + " where m.member='" + role + "'::regrole");
        return names.isEmpty() ? List.of() : List.of(names.split(","));
    }

    private String text(String query) throws SQLException {
        try (var db = bootstrap(); var rows = db.createStatement().executeQuery(query)) {
            assertTrue(rows.next());
            String value = rows.getString(1);
            assertFalse(rows.next());
            return value;
        }
    }

    private void asBootstrap(String sql) throws SQLException {
        try (var db = bootstrap()) {
            execute(db, sql);
        }
    }

    private static void execute(Connection db, String sql) throws SQLException {
        try (var statement = db.createStatement()) {
            statement.execute(sql);
        }
    }

    private Connection bootstrap() throws SQLException {
        return as(pg.getUsername(), pg.getPassword());
    }

    /** Conexion TCP con contrasena (SCRAM) a la base InkToy. */
    private Connection as(String user, String password) throws SQLException {
        return DriverManager.getConnection(url("inktoy"), user, password);
    }

    private String url(String database) {
        return "jdbc:postgresql://" + pg.getHost() + ":" + pg.getMappedPort(5432) + "/" + database;
    }

    private static MountableFile script(String relative) {
        return MountableFile.forHostPath(PRODUCTION.resolve(relative), 0755);
    }

    private static String secret() {
        return "qa-" + UUID.randomUUID();
    }
}
