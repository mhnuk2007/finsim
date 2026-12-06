package io.github.mhnuk2007.finsim.ledger;

import io.github.mhnuk2007.finsim.core.AccountRef;
import io.github.mhnuk2007.finsim.core.JournalEntryType;
import io.github.mhnuk2007.finsim.core.Money;
import io.github.mhnuk2007.finsim.core.PostingDirection;
import java.math.BigDecimal;
import java.time.Instant;
import java.util.List;

/** Public DTOs, commands, and audit reports exposed by the {@code finsim.ledger} module. */
public final class LedgerDtos {

  private LedgerDtos() {}

  public record PostingLine(AccountRef account, PostingDirection direction, Money money) {}

  public record PostJournalCommand(
      String simulationRunId,
      String transactionId,
      String idempotencyKey,
      JournalEntryType entryType,
      String reversesEntryId,
      Long scenarioSeed,
      Instant virtualTimestamp,
      String description,
      List<PostingLine> postings) {}

  public record OpeningBalanceAllocation(AccountRef account, Money money) {}

  public record AccountBalanceView(
      String accountId,
      String simulationRunId,
      AccountRef account,
      String currency,
      BigDecimal settledBalance,
      BigDecimal reservedBalance,
      BigDecimal availableBalance,
      String provenance) {}

  public record JournalPostingView(
      String id,
      String accountId,
      AccountRef account,
      PostingDirection direction,
      BigDecimal amount,
      String currency,
      int sequenceNum) {}

  public record JournalEntryView(
      String id,
      String simulationRunId,
      String transactionId,
      String idempotencyKey,
      JournalEntryType entryType,
      String reversesEntryId,
      Long scenarioSeed,
      Instant virtualTimestamp,
      Instant createdAt,
      String description,
      String provenance,
      List<JournalPostingView> postings) {}

  public record AuditDiscrepancy(
      String accountId,
      AccountRef account,
      String currency,
      BigDecimal materializedSettled,
      BigDecimal computedFromPostings) {}

  public record LedgerAuditReport(
      String simulationRunId,
      int accountsAudited,
      boolean balancedAcrossAllAccounts,
      List<AuditDiscrepancy> discrepancies) {}
}
