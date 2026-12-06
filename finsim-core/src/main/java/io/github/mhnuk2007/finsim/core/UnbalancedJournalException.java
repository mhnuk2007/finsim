package io.github.mhnuk2007.finsim.core;

import java.math.BigDecimal;
import java.util.Objects;

/**
 * Thrown when a journal entry fails the zero-sum per-currency invariant ({@code SUM(DEBIT) ==
 * SUM(CREDIT)}).
 */
public class UnbalancedJournalException extends RuntimeException {

  private final String currency;
  private final BigDecimal debitsTotal;
  private final BigDecimal creditsTotal;

  public UnbalancedJournalException(
      String currency, BigDecimal debitsTotal, BigDecimal creditsTotal) {
    super(
        "Unbalanced journal for currency %s: debits=%s, credits=%s"
            .formatted(
                Objects.requireNonNull(currency, "currency"),
                Objects.requireNonNull(debitsTotal, "debitsTotal").toPlainString(),
                Objects.requireNonNull(creditsTotal, "creditsTotal").toPlainString()));
    this.currency = currency;
    this.debitsTotal = debitsTotal;
    this.creditsTotal = creditsTotal;
  }

  public String getCurrency() {
    return currency;
  }

  public BigDecimal getDebitsTotal() {
    return debitsTotal;
  }

  public BigDecimal getCreditsTotal() {
    return creditsTotal;
  }
}
