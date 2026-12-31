package io.github.mhnuk2007.finsim;

import static org.assertj.core.api.Assertions.assertThat;
import static org.assertj.core.api.Assertions.assertThatThrownBy;

import java.nio.file.Path;
import java.sql.Connection;
import java.sql.DriverManager;
import java.sql.ResultSet;
import java.sql.SQLException;
import java.sql.Savepoint;
import java.sql.Statement;
import java.util.ArrayList;
import java.util.List;
import org.flywaydb.core.Flyway;
import org.junit.jupiter.api.DisplayName;
import org.junit.jupiter.api.Test;
import org.junit.jupiter.api.io.TempDir;
import org.testcontainers.containers.PostgreSQLContainer;
import org.testcontainers.junit.jupiter.Container;
import org.testcontainers.junit.jupiter.Testcontainers;
import org.testcontainers.utility.MountableFile;

/**
 * Restores a dump into a fresh PostgreSQL cluster, whose transaction numbers start again below
 * those that sealed the journal entries in the dump (Issue #563).
 */
@Testcontainers
class RestoredJournalSealingTests {

  @Container static final PostgreSQLContainer<?> oldHost = cluster();
  @Container static final PostgreSQLContainer<?> newHost = cluster();

  /** Without autovacuum, so that only this test takes transaction numbers. */
  private static PostgreSQLContainer<?> cluster() {
    return new PostgreSQLContainer<>("postgres:17-alpine")
        .withDatabaseName("finsim")
        .withUsername("finsim")
        .withPassword("finsim")
        .withCommand("postgres", "-c", "fsync=off", "-c", "autovacuum=off");
  }

  @Test
  @DisplayName("Issue #563: a restored entry stays sealed when its transaction number comes again")
  void restoredEntryStaysSealed(@TempDir Path directory) throws Exception {
    Flyway.configure()
        .dataSource(oldHost.getJdbcUrl(), oldHost.getUsername(), oldHost.getPassword())
        .locations("classpath:db/migration")
        .load()
        .migrate();
    try (Connection conn = connect(oldHost, "finsim", "finsim");
        Statement st = conn.createStatement()) {
      st.execute(
          """
          INSERT INTO accounts
            (id, simulation_run_id, institution_id, account_reference, currency, provenance)
          VALUES
            ('acc-a', 'run-1', 'bank-a', 'ACC-1', 'USD', 'SYNTHETIC'),
            ('acc-b', 'run-1', 'bank-b', 'ACC-2', 'USD', 'SYNTHETIC')
          """);
      useTransactionNumbersUpTo(st, currentTransaction(st) + 3000);
      for (String id : List.of("je-copied", "je-inserted")) {
        conn.setAutoCommit(false);
        insertEntry(st, id);
        insertPostings(st, id, 1);
        conn.commit();
        conn.setAutoCommit(true);
        useTransactionNumbersUpTo(st, currentTransaction(st) + 100);
      }
    }

    // A role without superuser rights restores, as a managed database asks for.
    try (Connection conn = connect(newHost, "finsim", "finsim");
        Statement st = conn.createStatement()) {
      st.execute("CREATE ROLE restorer LOGIN PASSWORD 'finsim'");
      st.execute("CREATE DATABASE copied OWNER restorer");
      st.execute("CREATE DATABASE inserted OWNER restorer");
    }
    restore("copied", directory);
    restore("inserted", directory, "--inserts");

    assertStaysSealed("copied", "je-copied");
    assertStaysSealed("inserted", "je-inserted");
  }

  private static void restore(String database, Path directory, String... dumpOptions)
      throws Exception {
    List<String> dump =
        new ArrayList<>(List.of("pg_dump", "-Fc", "-U", "finsim", "-f", "/tmp/finsim.dump"));
    dump.addAll(List.of(dumpOptions));
    dump.add("finsim");
    run(oldHost, dump.toArray(String[]::new));
    Path file = directory.resolve(database + ".dump");
    oldHost.copyFileFromContainer("/tmp/finsim.dump", file.toString());
    newHost.copyFileToContainer(MountableFile.forHostPath(file), "/tmp/finsim.dump");
    run(
        newHost,
        "pg_restore",
        "--exit-on-error",
        "--single-transaction",
        "--no-owner",
        "-U",
        "restorer",
        "-d",
        database,
        "/tmp/finsim.dump");
    try (Connection conn = connect(newHost, database, "restorer");
        Statement st = conn.createStatement()) {
      st.execute("VACUUM FREEZE journal_entries");
      assertThat(
              number(
                  st,
                  """
                  SELECT count(*) FROM journal_entries e, pg_class c
                  WHERE c.oid = 'journal_entries'::regclass AND age(e.xmin) > age(c.relfrozenxid)
                  """))
          .as("frozen entries")
          .isEqualTo(2);
    }
  }

  private static void assertStaysSealed(String database, String entryId) throws SQLException {
    try (Connection conn = connect(newHost, database, "restorer");
        Statement st = conn.createStatement()) {
      long sealedBy =
          number(
              st,
              "SELECT created_xid::text::bigint FROM journal_entries WHERE id = '%s'"
                  .formatted(entryId));
      assertThat(currentTransaction(st)).isLessThan(sealedBy - 1);
      useTransactionNumbersUpTo(st, sealedBy - 1);
      conn.setAutoCommit(false);
      assertThat(currentTransaction(st)).isEqualTo(sealedBy);
      assertThatThrownBy(() -> insertPostings(st, entryId, 3))
          .isInstanceOf(SQLException.class)
          .hasMessageContaining("Cannot append posting to finalized journal entry " + entryId);
      conn.rollback();

      // New entries take their postings in the same transaction, also across its savepoints.
      insertEntry(st, "je-new");
      Savepoint first = conn.setSavepoint();
      insertEntry(st, "je-savepoint");
      conn.releaseSavepoint(first);
      conn.setSavepoint();
      insertPostings(st, "je-new", 1);
      insertPostings(st, "je-savepoint", 1);
      conn.commit();
      assertThat(number(st, "SELECT count(*) FROM journal_postings")).isEqualTo(8);
    }
  }

  private static Connection connect(PostgreSQLContainer<?> host, String database, String user)
      throws SQLException {
    String url =
        "jdbc:postgresql://%s:%d/%s"
            .formatted(
                host.getHost(), host.getMappedPort(PostgreSQLContainer.POSTGRESQL_PORT), database);
    return DriverManager.getConnection(url, user, "finsim");
  }

  private static void run(PostgreSQLContainer<?> host, String... command) throws Exception {
    var result = host.execInContainer(command);
    assertThat(result.getExitCode()).as(result.getStderr()).isZero();
  }

  private static long number(Statement st, String sql) throws SQLException {
    try (ResultSet rs = st.executeQuery(sql)) {
      rs.next();
      return rs.getLong(1);
    }
  }

  private static long currentTransaction(Statement st) throws SQLException {
    return number(st, "SELECT pg_current_xact_id()::text::bigint");
  }

  private static void useTransactionNumbersUpTo(Statement st, long last) throws SQLException {
    st.execute(
        """
        DO $$ BEGIN
          WHILE pg_current_xact_id()::text::bigint < %d LOOP COMMIT; END LOOP;
        END $$
        """
            .formatted(last));
  }

  private static void insertEntry(Statement st, String id) throws SQLException {
    st.execute(
        """
        INSERT INTO journal_entries
          (id, simulation_run_id, transaction_id, idempotency_key, entry_type, virtual_timestamp,
           description, provenance)
        VALUES ('%1$s', 'run-1', 'tx-%1$s', 'key-%1$s', 'STANDARD', now(), 'test', 'SYNTHETIC')
        """
            .formatted(id));
  }

  private static void insertPostings(Statement st, String entryId, int sequence)
      throws SQLException {
    st.execute(
        """
        INSERT INTO journal_postings
          (id, simulation_run_id, journal_entry_id, account_id, direction, amount, currency,
           sequence_num, provenance)
        VALUES
          ('%1$s-%2$d', 'run-1', '%1$s', 'acc-a', 'DEBIT', 5, 'USD', %2$d, 'SYNTHETIC'),
          ('%1$s-%3$d', 'run-1', '%1$s', 'acc-b', 'CREDIT', 5, 'USD', %3$d, 'SYNTHETIC')
        """
            .formatted(entryId, sequence, sequence + 1));
  }
}
