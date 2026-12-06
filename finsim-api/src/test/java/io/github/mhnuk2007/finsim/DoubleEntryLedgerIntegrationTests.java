package io.github.mhnuk2007.finsim;

import static org.assertj.core.api.Assertions.assertThat;
import static org.assertj.core.api.Assertions.assertThatThrownBy;

import io.github.mhnuk2007.finsim.core.AccountRef;
import io.github.mhnuk2007.finsim.core.JournalEntryType;
import io.github.mhnuk2007.finsim.core.Money;
import io.github.mhnuk2007.finsim.core.PostingDirection;
import io.github.mhnuk2007.finsim.core.UnbalancedJournalException;
import io.github.mhnuk2007.finsim.ledger.LedgerDtos.AccountBalanceView;
import io.github.mhnuk2007.finsim.ledger.LedgerDtos.JournalEntryView;
import io.github.mhnuk2007.finsim.ledger.LedgerDtos.LedgerAuditReport;
import io.github.mhnuk2007.finsim.ledger.LedgerDtos.OpeningBalanceAllocation;
import io.github.mhnuk2007.finsim.ledger.LedgerDtos.PostJournalCommand;
import io.github.mhnuk2007.finsim.ledger.LedgerDtos.PostingLine;
import io.github.mhnuk2007.finsim.ledger.LedgerExceptions.DuplicateJournalIdempotencyException;
import io.github.mhnuk2007.finsim.ledger.LedgerExceptions.InsufficientAvailableBalanceException;
import io.github.mhnuk2007.finsim.ledger.LedgerService;
import io.github.mhnuk2007.finsim.sim.DeterministicRandom;
import java.math.BigDecimal;
import java.time.Instant;
import java.util.List;
import java.util.UUID;
import org.junit.jupiter.api.DisplayName;
import org.junit.jupiter.api.Test;
import org.springframework.beans.factory.annotation.Autowired;
import org.springframework.boot.test.context.SpringBootTest;
import org.springframework.context.annotation.Import;
import org.springframework.dao.DataAccessException;
import org.springframework.jdbc.core.JdbcTemplate;
import org.springframework.transaction.PlatformTransactionManager;
import org.springframework.transaction.support.TransactionTemplate;

@SpringBootTest
@Import(TestcontainersConfiguration.class)
class DoubleEntryLedgerIntegrationTests {

  @Autowired LedgerService ledgerService;
  @Autowired JdbcTemplate jdbcTemplate;
  @Autowired PlatformTransactionManager transactionManager;

  private static String uniqueRunId(String prefix) {
    return prefix + "-" + UUID.randomUUID().toString().substring(0, 8);
  }

  @Test
  @DisplayName(
      "Issue #28 AC1: Submitting $100 debit and $99 credit throws UnbalancedJournalException and persists nothing")
  void unbalancedJournalWritesNothingToDatabase() {
    String runId = uniqueRunId("unbal");
    AccountRef src = AccountRef.of("bank-a", "ACC-UNBAL-1");
    AccountRef dst = AccountRef.of("bank-b", "ACC-UNBAL-2");

    assertThatThrownBy(
            () ->
                ledgerService.postEntry(
                    new PostJournalCommand(
                        runId,
                        "tx-unbal",
                        "idem-unbal",
                        JournalEntryType.STANDARD,
                        null,
                        null,
                        Instant.parse("2026-01-01T00:00:00Z"),
                        "Unbalanced entry",
                        List.of(
                            new PostingLine(
                                src, PostingDirection.DEBIT, Money.of("100.00000000", "USD")),
                            new PostingLine(
                                dst, PostingDirection.CREDIT, Money.of("99.00000000", "USD"))))))
        .isInstanceOf(UnbalancedJournalException.class);

    Integer entryCount =
        jdbcTemplate.queryForObject(
            "SELECT COUNT(*) FROM journal_entries WHERE simulation_run_id = ?",
            Integer.class,
            runId);
    Integer postingCount =
        jdbcTemplate.queryForObject(
            "SELECT COUNT(*) FROM journal_postings WHERE simulation_run_id = ?",
            Integer.class,
            runId);
    assertThat(entryCount).isZero();
    assertThat(postingCount).isZero();
  }

  @Test
  @DisplayName(
      "Issue #28 Locked Rule 5: PostgreSQL deferred constraint trigger rejects unbalanced raw SQL insert at commit")
  void databaseConstraintTriggerRejectsRawSqlUnbalancedEntry() {
    String runId = uniqueRunId("db-trig");
    String accId = UUID.randomUUID().toString();
    String entryId = UUID.randomUUID().toString();
    Instant now = Instant.parse("2026-01-01T00:00:00Z");

    jdbcTemplate.update(
        "INSERT INTO accounts (id, simulation_run_id, institution_id, account_reference, currency) VALUES (?, ?, 'bank-a', 'RAW-1', 'USD')",
        accId,
        runId);

    TransactionTemplate tx = new TransactionTemplate(transactionManager);
    assertThatThrownBy(
            () ->
                tx.executeWithoutResult(
                    status -> {
                      jdbcTemplate.update(
                          "INSERT INTO journal_entries (id, simulation_run_id, transaction_id, idempotency_key, entry_type, virtual_timestamp, description) VALUES (?, ?, 'tx-raw', 'idem-raw', 'STANDARD', ?, 'raw sql')",
                          entryId,
                          runId,
                          java.sql.Timestamp.from(now));
                      jdbcTemplate.update(
                          "INSERT INTO journal_postings (id, simulation_run_id, journal_entry_id, account_id, direction, amount, currency, sequence_num) VALUES (?, ?, ?, ?, 'DEBIT', 50.00000000, 'USD', 1)",
                          UUID.randomUUID().toString(),
                          runId,
                          entryId,
                          accId);
                    }))
        .isInstanceOf(DataAccessException.class)
        .hasStackTraceContaining("Unbalanced journal entry");

    Integer entryCount =
        jdbcTemplate.queryForObject(
            "SELECT COUNT(*) FROM journal_entries WHERE id = ?", Integer.class, entryId);
    assertThat(entryCount).isZero();
  }

  @Test
  @DisplayName("Issue #28 AC2: Multi-currency $50 USD + 50 EUR balances independently per currency")
  void multiCurrencySegregationBalancesPerCurrency() {
    String runId = uniqueRunId("multi-ccy");
    AccountRef a = AccountRef.of("bank-a", "ACC-MC");
    AccountRef b = AccountRef.of("bank-b", "ACC-MC");

    JournalEntryView saved =
        ledgerService.postEntry(
            new PostJournalCommand(
                runId,
                "tx-mc",
                "idem-mc",
                JournalEntryType.STANDARD,
                null,
                7L,
                Instant.parse("2026-01-01T00:00:00Z"),
                "USD and EUR transfer",
                List.of(
                    new PostingLine(a, PostingDirection.DEBIT, Money.of("50.00000000", "USD")),
                    new PostingLine(b, PostingDirection.CREDIT, Money.of("50.00000000", "USD")),
                    new PostingLine(a, PostingDirection.DEBIT, Money.of("50.00000000", "EUR")),
                    new PostingLine(b, PostingDirection.CREDIT, Money.of("50.00000000", "EUR")))));

    assertThat(saved.postings()).hasSize(4);
    assertThat(ledgerService.findAccountBalance(runId, a, "USD").orElseThrow().settledBalance())
        .isEqualByComparingTo("-50.00000000");
    assertThat(ledgerService.findAccountBalance(runId, b, "EUR").orElseThrow().settledBalance())
        .isEqualByComparingTo("50.00000000");
    assertThat(ledgerService.auditRunBalances(runId).balancedAcrossAllAccounts()).isTrue();
  }

  @Test
  @DisplayName(
      "Issue #28 AC3: PostgreSQL rules prevent UPDATE and DELETE on journal_entries and journal_postings")
  void databaseRulesPreventUpdateAndDelete() {
    String runId = uniqueRunId("immut");
    AccountRef a = AccountRef.of("bank-a", "ACC-IMMUT");
    AccountRef b = AccountRef.of("bank-b", "ACC-IMMUT");

    JournalEntryView entry =
        ledgerService.postEntry(
            new PostJournalCommand(
                runId,
                "tx-immut",
                "idem-immut",
                JournalEntryType.STANDARD,
                null,
                null,
                Instant.parse("2026-01-01T00:00:00Z"),
                "Original immutable description",
                List.of(
                    new PostingLine(a, PostingDirection.DEBIT, Money.of("75.00000000", "USD")),
                    new PostingLine(b, PostingDirection.CREDIT, Money.of("75.00000000", "USD")))));

    int updatedEntries =
        jdbcTemplate.update(
            "UPDATE journal_entries SET description = 'tampered' WHERE id = ?", entry.id());
    int deletedEntries =
        jdbcTemplate.update("DELETE FROM journal_entries WHERE id = ?", entry.id());
    int updatedPostings =
        jdbcTemplate.update(
            "UPDATE journal_postings SET amount = 999.00000000 WHERE journal_entry_id = ?",
            entry.id());
    int deletedPostings =
        jdbcTemplate.update("DELETE FROM journal_postings WHERE journal_entry_id = ?", entry.id());

    assertThat(updatedEntries).isZero();
    assertThat(deletedEntries).isZero();
    assertThat(updatedPostings).isZero();
    assertThat(deletedPostings).isZero();

    JournalEntryView reloaded = ledgerService.findEntryById(entry.id()).orElseThrow();
    assertThat(reloaded.description()).isEqualTo("Original immutable description");
    assertThat(reloaded.postings()).hasSize(2);
    assertThat(reloaded.postings().getFirst().amount()).isEqualByComparingTo("75.00000000");

    // Reversal adds a new entry without changing historical entry
    JournalEntryView reversal =
        ledgerService.reverseEntry(
            entry.id(),
            "idem-immut-rev",
            JournalEntryType.REVERSAL,
            Instant.parse("2026-01-01T00:01:00Z"),
            "Offsetting reversal");
    assertThat(reversal.reversesEntryId()).isEqualTo(entry.id());
    assertThat(ledgerService.findAccountBalance(runId, a, "USD").orElseThrow().settledBalance())
        .isEqualByComparingTo("0.00000000");
    assertThat(ledgerService.findAccountBalance(runId, b, "USD").orElseThrow().settledBalance())
        .isEqualByComparingTo("0.00000000");
  }

  @Test
  @DisplayName(
      "Issue #28 AC4: Opening balances + 1,000 randomized transfers pass balance projection equivalence audit")
  void thousandRandomizedTransfersPassAuditEquivalence() {
    String runId = uniqueRunId("audit-1k");
    List<AccountRef> accounts =
        List.of(
            AccountRef.of("bank-a", "ACC-1"),
            AccountRef.of("bank-a", "ACC-2"),
            AccountRef.of("bank-b", "ACC-1"),
            AccountRef.of("bank-b", "ACC-2"),
            AccountRef.of("bank-c", "ACC-1"));

    ledgerService.postOpeningBalances(
        runId,
        "opening-" + runId,
        Instant.parse("2026-01-01T00:00:00Z"),
        12345L,
        accounts.stream()
            .map(acc -> new OpeningBalanceAllocation(acc, Money.of("100000.00000000", "USD")))
            .toList());

    DeterministicRandom rng = new DeterministicRandom(28172L);
    for (int i = 0; i < 1000; i++) {
      int fromIdx = rng.nextInt(accounts.size());
      int toIdx = (fromIdx + 1 + rng.nextInt(accounts.size() - 1)) % accounts.size();
      long minorUnits = 1L + rng.nextInt(500_00); // $0.01 .. $500.00
      BigDecimal amount = BigDecimal.valueOf(minorUnits, 2).setScale(8);
      String txId = "rand-tx-" + i;
      ledgerService.postEntry(
          new PostJournalCommand(
              runId,
              txId,
              txId + ":post",
              JournalEntryType.STANDARD,
              null,
              28172L,
              Instant.parse("2026-01-01T00:00:00Z").plusSeconds(i),
              "Randomized transfer " + i,
              List.of(
                  new PostingLine(
                      accounts.get(fromIdx), PostingDirection.DEBIT, new Money(amount, "USD")),
                  new PostingLine(
                      accounts.get(toIdx), PostingDirection.CREDIT, new Money(amount, "USD")))));
    }

    LedgerAuditReport report = ledgerService.auditRunBalances(runId);
    assertThat(report.accountsAudited()).isEqualTo(accounts.size() + 1); // +1 FIXTURE_EQUITY
    assertThat(report.balancedAcrossAllAccounts()).isTrue();
    assertThat(report.discrepancies()).isEmpty();

    BigDecimal netSumAllAccounts =
        ledgerService.listAccountBalances(runId).stream()
            .map(AccountBalanceView::settledBalance)
            .reduce(BigDecimal.ZERO, BigDecimal::add);
    assertThat(netSumAllAccounts).isEqualByComparingTo(BigDecimal.ZERO);
  }

  @Test
  @DisplayName(
      "Issue #28 AC5: Authorization hold reservation, partial release, and capture preserve conservation invariant")
  void holdReservationLifecyclePreservesConservation() {
    String runId = uniqueRunId("holds");
    AccountRef cardholder = AccountRef.of("bank-a", "CARD-1");
    AccountRef merchant = AccountRef.of("merchant-1", "SETTLE-1");
    Instant t0 = Instant.parse("2026-01-01T00:00:00Z");

    ledgerService.postOpeningBalances(
        runId,
        "open-hold-" + runId,
        t0,
        null,
        List.of(new OpeningBalanceAllocation(cardholder, Money.of("200.00000000", "USD"))));

    // Place $120 hold -> settled stays 200, reserved = 120, available = 80
    AccountBalanceView held = ledgerService.placeHold(runId, cardholder, Money.of("120.00", "USD"));
    assertThat(held.settledBalance()).isEqualByComparingTo("200.00000000");
    assertThat(held.reservedBalance()).isEqualByComparingTo("120.00000000");
    assertThat(held.availableBalance()).isEqualByComparingTo("80.00000000");

    // Placing another $90 exceeds $80 available -> rejected
    assertThatThrownBy(() -> ledgerService.placeHold(runId, cardholder, Money.of("90.00", "USD")))
        .isInstanceOf(InsufficientAvailableBalanceException.class);

    // Partial release of $20 -> reserved = 100, available = 100
    AccountBalanceView released =
        ledgerService.releaseHold(runId, cardholder, Money.of("20.00", "USD"));
    assertThat(released.settledBalance()).isEqualByComparingTo("200.00000000");
    assertThat(released.reservedBalance()).isEqualByComparingTo("100.00000000");
    assertThat(released.availableBalance()).isEqualByComparingTo("100.00000000");

    // Partial capture $75 with $25 remainder released -> settled = 125, reserved = 0, available =
    // 125
    JournalEntryView capture =
        ledgerService.captureHold(
            runId,
            cardholder,
            merchant,
            Money.of("75.00", "USD"),
            Money.of("25.00", "USD"),
            "auth-cap-1",
            "idem-cap-1",
            t0.plusSeconds(30),
            "Partial card capture");
    assertThat(capture.entryType()).isEqualTo(JournalEntryType.HOLD_CAPTURE);

    AccountBalanceView afterCapture =
        ledgerService.findAccountBalance(runId, cardholder, "USD").orElseThrow();
    assertThat(afterCapture.settledBalance()).isEqualByComparingTo("125.00000000");
    assertThat(afterCapture.reservedBalance()).isEqualByComparingTo("0.00000000");
    assertThat(afterCapture.availableBalance()).isEqualByComparingTo("125.00000000");

    AccountBalanceView merchantAfter =
        ledgerService.findAccountBalance(runId, merchant, "USD").orElseThrow();
    assertThat(merchantAfter.settledBalance()).isEqualByComparingTo("75.00000000");
    assertThat(ledgerService.auditRunBalances(runId).balancedAcrossAllAccounts()).isTrue();
  }

  @Test
  @DisplayName(
      "ADR 0005 / #28: Identical idempotency keys are isolated across distinct simulationRunIds")
  void idempotencyKeysAreScopedPerSimulationRun() {
    String run1 = uniqueRunId("run-a");
    String run2 = uniqueRunId("run-b");
    AccountRef a = AccountRef.of("bank-a", "ACC-RUN");
    AccountRef b = AccountRef.of("bank-b", "ACC-RUN");
    Instant t0 = Instant.parse("2026-01-01T00:00:00Z");

    List<PostingLine> lines =
        List.of(
            new PostingLine(a, PostingDirection.DEBIT, Money.of("40.00000000", "USD")),
            new PostingLine(b, PostingDirection.CREDIT, Money.of("40.00000000", "USD")));

    JournalEntryView e1 =
        ledgerService.postEntry(
            new PostJournalCommand(
                run1,
                "tx-shared",
                "shared-idem",
                JournalEntryType.STANDARD,
                null,
                1L,
                t0,
                "Run 1",
                lines));
    JournalEntryView e2 =
        ledgerService.postEntry(
            new PostJournalCommand(
                run2,
                "tx-shared",
                "shared-idem",
                JournalEntryType.STANDARD,
                null,
                1L,
                t0,
                "Run 2",
                lines));

    assertThat(e1.id()).isNotEqualTo(e2.id());
    assertThat(
            ledgerService
                .postEntry(
                    new PostJournalCommand(
                        run1,
                        "tx-shared",
                        "shared-idem",
                        JournalEntryType.STANDARD,
                        null,
                        1L,
                        t0,
                        "Run 1",
                        lines))
                .id())
        .isEqualTo(e1.id());

    assertThatThrownBy(
            () ->
                ledgerService.postEntry(
                    new PostJournalCommand(
                        run1,
                        "tx-other",
                        "shared-idem",
                        JournalEntryType.STANDARD,
                        null,
                        1L,
                        t0,
                        "Conflict",
                        lines)))
        .isInstanceOf(DuplicateJournalIdempotencyException.class);
  }
}
