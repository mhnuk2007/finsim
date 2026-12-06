package io.github.mhnuk2007.finsim.ledger;

import io.github.mhnuk2007.finsim.core.AccountRef;
import java.math.BigDecimal;

/** Domain and lifecycle exceptions exposed by the {@code finsim.ledger} module. */
public final class LedgerExceptions {

  private LedgerExceptions() {}

  public static class InsufficientAvailableBalanceException extends RuntimeException {
    public InsufficientAvailableBalanceException(
        AccountRef account, String currency, BigDecimal available, BigDecimal requested) {
      super(
          "Insufficient available balance on %s:%s (%s): available=%s, requested=%s"
              .formatted(
                  account.institutionId(),
                  account.accountReference(),
                  currency,
                  available.toPlainString(),
                  requested.toPlainString()));
    }
  }

  public static class InsufficientReservedBalanceException extends RuntimeException {
    public InsufficientReservedBalanceException(
        AccountRef account, String currency, BigDecimal reserved, BigDecimal requested) {
      super(
          "Insufficient reserved balance on %s:%s (%s): reserved=%s, requested=%s"
              .formatted(
                  account.institutionId(),
                  account.accountReference(),
                  currency,
                  reserved.toPlainString(),
                  requested.toPlainString()));
    }
  }

  public static class AccountNotFoundException extends RuntimeException {
    public AccountNotFoundException(String simulationRunId, AccountRef account, String currency) {
      super(
          "Account %s:%s (%s) not found in run '%s'"
              .formatted(
                  account.institutionId(), account.accountReference(), currency, simulationRunId));
    }
  }

  public static class JournalEntryNotFoundException extends RuntimeException {
    public JournalEntryNotFoundException(String entryId) {
      super("Journal entry not found: " + entryId);
    }
  }

  public static class DuplicateJournalIdempotencyException extends RuntimeException {
    public DuplicateJournalIdempotencyException(String simulationRunId, String idempotencyKey) {
      super(
          "Conflicting journal entry already exists in run '%s' for idempotencyKey '%s'"
              .formatted(simulationRunId, idempotencyKey));
    }
  }
}
