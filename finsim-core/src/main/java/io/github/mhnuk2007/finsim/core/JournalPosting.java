package io.github.mhnuk2007.finsim.core;

import java.util.Objects;
import java.util.UUID;

/**
 * Immutable posting line belonging to a {@link JournalEntry}. Amounts are always strictly positive
 * exact decimals with currency attached.
 */
public record JournalPosting(
    String id, AccountRef account, PostingDirection direction, Money money, int sequenceNum) {

  public JournalPosting {
    Objects.requireNonNull(id, "id must not be null");
    if (id.isBlank()) {
      throw new IllegalArgumentException("id must not be blank");
    }
    Objects.requireNonNull(account, "account must not be null");
    Objects.requireNonNull(direction, "direction must not be null");
    Objects.requireNonNull(money, "money must not be null");
    if (money.amount().signum() <= 0) {
      throw new IllegalArgumentException(
          "posting amount must be strictly positive: " + money.amount());
    }
    if (sequenceNum < 1) {
      throw new IllegalArgumentException("sequenceNum must be >= 1: " + sequenceNum);
    }
  }

  public static JournalPosting debit(AccountRef account, Money money, int sequenceNum) {
    return new JournalPosting(
        UUID.randomUUID().toString(), account, PostingDirection.DEBIT, money, sequenceNum);
  }

  public static JournalPosting credit(AccountRef account, Money money, int sequenceNum) {
    return new JournalPosting(
        UUID.randomUUID().toString(), account, PostingDirection.CREDIT, money, sequenceNum);
  }

  public JournalPosting inverted(int newSequenceNum) {
    return new JournalPosting(
        UUID.randomUUID().toString(), account, direction.opposite(), money, newSequenceNum);
  }
}
