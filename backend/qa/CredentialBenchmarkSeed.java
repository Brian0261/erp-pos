import java.sql.DriverManager;

import com.erppos.backend.erp.security.infrastructure.credential.MixedPasswordEncoder;

/** Creates the Argon2id cohort only in the disposable benchmark database. */
class CredentialBenchmarkSeed {
    public static void main(String[] args) throws Exception {
        String port = System.getenv("INKTOY_BENCH_PORT");
        if (port == null || !port.matches("[0-9]{1,5}")) throw new IllegalArgumentException("QA port required");
        try (var db = DriverManager.getConnection("jdbc:postgresql://127.0.0.1:" + port + "/qa_candidate",
                     "qa_perf", System.getenv("INKTOY_BENCH_DB_PASSWORD"));
             var check = db.prepareStatement("select current_database(),current_user,inet_server_port()");
             var setup = db.prepareStatement("insert into users(username,email,password_hash) values(?,?,?)")) {
            try (var rows = check.executeQuery()) {
                if (!rows.next() || !rows.getString(1).equals("qa_candidate")
                        || !rows.getString(2).equals("qa_perf") || rows.getInt(3) != 5432) {
                    throw new IllegalStateException("QA identity mismatch");
                }
            }
            var encoder = new MixedPasswordEncoder(true);
            for (int i = 0; i < 8; i++) {
                String name = "credential_qa_" + i;
                setup.setString(1, name);
                setup.setString(2, name + "@synthetic.invalid");
                setup.setString(3, encoder.encode(System.getenv("INKTOY_BENCH_PASSWORD")));
                setup.addBatch();
            }
            db.setAutoCommit(false);
            setup.executeBatch();
            db.commit();
        } catch (Exception ex) {
            System.err.println("QA_ARGON_SEED_FAILED");
            System.exit(1);
        }
    }
}
