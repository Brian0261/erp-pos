import java.io.Console;
import java.sql.Connection;
import java.sql.DriverManager;
import java.sql.SQLException;
import java.util.Arrays;
import java.util.Properties;
import java.util.UUID;

import com.erppos.backend.erp.security.application.password.PasswordPolicy;
import com.erppos.backend.erp.security.infrastructure.credential.MixedPasswordEncoder;

/** Runs only from the maintenance bundle. User identity comes from PostgreSQL, never from command flags. */
public final class CredentialMaintenance {
    private record Intervention(UUID user, String username, String email, boolean applied) {}

    private CredentialMaintenance() {}

    public static void main(String[] args) {
        Console console = System.console();
        if (console == null || args.length != 2 || !(args[0].equals("alta") || args[0].equals("restablecer"))) {
            System.err.println("Uso en terminal presencial: java -jar credential-maintenance.jar alta|restablecer UUID_INTERVENCION");
            System.exit(2);
        }
        try {
            execute(console, args[0].equals("alta") ? "CREATE" : "RESET", UUID.fromString(args[1]));
        } catch (PasswordPolicy.Rejected ex) {
            console.printf("La política rechazó la contraseña (%s).%n", ex.reason());
            System.exit(2);
        } catch (SQLException ex) {
            console.printf("La intervención no se pudo confirmar. Consulta su estado autorizado antes de actuar.%n");
            System.exit(3);
        } catch (IllegalArgumentException | IllegalStateException ex) {
            console.printf("Entrada o entorno de mantenimiento inválido.%n");
            System.exit(2);
        }
    }

    private static void execute(Console console, String operation, UUID interventionId) throws SQLException {
        String url = console.readLine("URL JDBC de mantenimiento, sin usuario, contraseña ni opciones: ");
        if (url == null || !url.matches("jdbc:postgresql://[A-Za-z0-9.:-]+/[A-Za-z0-9_-]+")) {
            throw new IllegalArgumentException();
        }
        String operator = console.readLine("Usuario nominal de PostgreSQL: ");
        if (operator == null || operator.isBlank()) throw new IllegalArgumentException();
        Intervention target;
        try (Connection db = connect(console, url, operator)) {
            target = approvedTarget(db, interventionId, operation);
        }
        if (target.applied()) {
            console.printf("Intervención ya confirmada. UUID: %s%n", target.user());
            return;
        }
        console.printf("Objetivo aprobado: %s · %s · %s%n", target.user(), target.username(), target.email());
        if (!target.user().toString().equals(console.readLine("Repite el UUID tras verificar a la persona: "))) {
            throw new IllegalArgumentException();
        }
        String hash = establishPassword(console, target);
        try (Connection db = connect(console, url, operator)) {
            db.setAutoCommit(false);
            try (var statement = db.prepareStatement(
                    "select public.apply_credential_intervention(?, ?, ?, ?)")) {
                statement.setObject(1, interventionId);
                statement.setObject(2, target.user());
                statement.setString(3, operation);
                statement.setString(4, hash);
                try (var rows = statement.executeQuery()) {
                    if (!rows.next() || rows.getLong(1) < 0 || rows.wasNull() || rows.next()) throw new SQLException();
                }
            }
            db.commit();
        }
        console.printf("Intervención confirmada. UUID: %s%n", target.user());
    }

    private static Connection connect(Console console, String url, String operator) throws SQLException {
        char[] pass = console.readPassword("Credencial de acceso de mantenimiento: ");
        if (pass == null || pass.length == 0) throw new IllegalArgumentException();
        Properties config = new Properties();
        config.setProperty("user", operator);
        config.setProperty("password", new String(pass));
        config.setProperty("sslmode", "verify-full");
        config.setProperty("connectTimeout", "5");
        config.setProperty("socketTimeout", "15");
        Connection db;
        try {
            db = DriverManager.getConnection(url, config);
        } finally {
            Arrays.fill(pass, '\0');
            config.remove("password");
        }
        try (var statement = db.createStatement();
             var rows = statement.executeQuery("""
                     select session_user, current_setting('log_parameter_max_length'),
                         current_setting('log_parameter_max_length_on_error')
                     """)) {
            if (!rows.next() || !operator.equals(rows.getString(1)) || !"0".equals(rows.getString(2))
                    || !"0".equals(rows.getString(3))) throw new SQLException();
            return db;
        } catch (SQLException ex) {
            db.close();
            throw ex;
        }
    }

    private static Intervention approvedTarget(Connection db, UUID id, String operation) throws SQLException {
        try (var statement = db.prepareStatement("select * from public.read_credential_intervention(?)")) {
            statement.setObject(1, id);
            try (var rows = statement.executeQuery()) {
                if (!rows.next() || !operation.equals(rows.getString("operation"))) throw new SQLException();
                return new Intervention(rows.getObject("target_user_id", UUID.class),
                        rows.getString("username"), rows.getString("email"), rows.getBoolean("applied"));
            }
        }
    }

    private static String establishPassword(Console console, Intervention target) {
        char[] password = console.readPassword("Contraseña nueva, introducida por su titular: ");
        char[] confirmation = console.readPassword("Confirmación: ");
        try {
            if (password == null || confirmation == null || !Arrays.equals(password, confirmation)) {
                throw new IllegalArgumentException();
            }
            String value = new String(password);
            new PasswordPolicy().requireNew(value, target.username(), target.email());
            return new MixedPasswordEncoder().encode(value);
        } finally {
            if (password != null) Arrays.fill(password, '\0');
            if (confirmation != null) Arrays.fill(confirmation, '\0');
        }
    }
}
