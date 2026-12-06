package io.github.mhnuk2007.finsim.core;

import java.math.BigDecimal;
import java.util.ArrayList;
import java.util.LinkedHashMap;
import java.util.List;
import java.util.Map;
import java.util.Objects;

/** Pure exact-decimal double-entry accounting invariants and projection calculations. */
public final class LedgerInvariants {

  public static final String DEFAULT_SIMULATION_RUN_ID = "default-run";
  public static final int SCALE = 8;
  public static final BigDecimal ZERO = BigDecimal.ZERO.setScale(SCALE);

  private LedgerInvariants() {}

  /**
   * Verifies that postings balance independently per currency ({@code SUM(DEBIT) == SUM(CREDIT)}).
   *
   * @throws UnbalancedJournalException if any currency has non-zero net debit/credit difference
   */
  public static void assertBalanced(List<JournalPosting> postings) {
    Objects.requireNonNull(postings, "postings must not be null");
    if (postings.isEmpty()) {
      throw new IllegalArgumentException("journal entry must contain at least one posting");
    }

    Map<String, BigDecimal[]> totalsByCurrency = new LinkedHashMap<>();
    for (JournalPosting posting : postings) {
      Objects.requireNonNull(posting, "posting element must not be null");
      String currency = posting.money().currency();
      BigDecimal[] totals =
          totalsByCurrency.computeIfAbsent(currency, k -> new BigDecimal[] {ZERO, ZERO});
      BigDecimal normalizedAmount = normalize(posting.money().amount());
      if (posting.direction() == PostingDirection.DEBIT) {
        totals[0] = totals[0].add(normalizedAmount);
      } else {
        totals[1] = totals[1].add(normalizedAmount);
      }
    }

    for (Map.Entry<String, BigDecimal[]> entry : totalsByCurrency.entrySet()) {
      BigDecimal debits = entry.getValue()[0];
      BigDecimal credits = entry.getValue()[1];
      if (debits.compareTo(credits) != 0) {
        throw new UnbalancedJournalException(entry.getKey(), debits, credits);
      }
    }
  }

  /** Computes {@code SUM(CREDIT) - SUM(DEBIT)} for a specific account and currency. */
  public static BigDecimal computeSettledBalance(
      List<JournalPosting> postings, AccountRef account, String currency) {
    Objects.requireNonNull(postings, "postings must not be null");
    Objects.requireNonNull(account, "account must not be null");
    Objects.requireNonNull(currency, "currency must not be null");

    BigDecimal credits = ZERO;
    BigDecimal debits = ZERO;
    for (JournalPosting posting : postings) {
      if (posting.account().equals(account) && posting.money().currency().equals(currency)) {
        BigDecimal normalized = normalize(posting.money().amount());
        if (posting.direction() == PostingDirection.CREDIT) {
          credits = credits.add(normalized);
        } else {
          debits = debits.add(normalized);
        }
      }
    }
    return normalize(credits.subtract(debits));
  }

  /** Creates exact offsetting postings ({@code DEBIT <-> CREDIT}) preserving sequence order. */
  public static List<JournalPosting> invertPostings(List<JournalPosting> original) {
    Objects.requireNonNull(original, "original postings must not be null");
    List<JournalPosting> inverted = new ArrayList<>(original.size());
    int seq = 1;
    for (JournalPosting posting : original) {
      inverted.add(posting.inverted(seq++));
    }
    return List.copyOf(inverted);
  }

  public static BigDecimal normalize(BigDecimal amount) {
    Objects.requireNonNull(amount, "amount must not be null");
    return amount.setScale(SCALE);
  }
}
