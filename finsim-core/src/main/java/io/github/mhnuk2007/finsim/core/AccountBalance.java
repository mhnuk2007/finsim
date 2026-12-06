package io.github.mhnuk2007.finsim.core;

import java.math.BigDecimal;
import java.util.Objects;

/**
 * Materialized balance projection for a composite account within a simulation run. Enforces Roadmap
 * Correction 2 ({@code available + reserved == total}) and non-negative {@code reservedBalance}.
 */
public record AccountBalance(
    String id,
    String simulationRunId,
    AccountRef account,
    String currency,
    BigDecimal settledBalance,
    BigDecimal reservedBalance,
    Provenance provenance) {

  public AccountBalance {
    Objects.requireNonNull(id, "id must not be null");
    if (id.isBlank()) {
      throw new IllegalArgumentException("id must not be blank");
    }
    Objects.requireNonNull(simulationRunId, "simulationRunId must not be null");
    if (simulationRunId.isBlank()) {
      throw new IllegalArgumentException("simulationRunId must not be blank");
    }
    Objects.requireNonNull(account, "account must not be null");
    Objects.requireNonNull(currency, "currency must not be null");
    settledBalance = LedgerInvariants.normalize(settledBalance);
    reservedBalance = LedgerInvariants.normalize(reservedBalance);
    if (reservedBalance.signum() < 0) {
      throw new IllegalArgumentException(
          "reservedBalance must not be negative: " + reservedBalance);
    }
    if (provenance != Provenance.SYNTHETIC) {
      throw new IllegalArgumentException("provenance must be SYNTHETIC");
    }
  }

  public BigDecimal availableBalance() {
    return LedgerInvariants.normalize(settledBalance.subtract(reservedBalance));
  }

  public void assertConservation() {
    if (reservedBalance.signum() < 0) {
      throw new IllegalStateException("reservedBalance is negative: " + reservedBalance);
    }
    BigDecimal recomposedTotal = availableBalance().add(reservedBalance);
    if (recomposedTotal.compareTo(settledBalance) != 0) {
      throw new IllegalStateException(
          "Conservation violation: available + reserved (%s) != settled (%s)"
              .formatted(recomposedTotal.toPlainString(), settledBalance.toPlainString()));
    }
  }
}
