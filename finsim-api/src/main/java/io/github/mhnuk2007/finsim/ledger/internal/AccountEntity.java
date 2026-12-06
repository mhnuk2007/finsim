package io.github.mhnuk2007.finsim.ledger.internal;

import io.github.mhnuk2007.finsim.core.AccountBalance;
import io.github.mhnuk2007.finsim.core.AccountRef;
import io.github.mhnuk2007.finsim.core.LedgerInvariants;
import io.github.mhnuk2007.finsim.core.PostingDirection;
import io.github.mhnuk2007.finsim.core.Provenance;
import jakarta.persistence.Column;
import jakarta.persistence.Entity;
import jakarta.persistence.Id;
import jakarta.persistence.Table;
import jakarta.persistence.UniqueConstraint;
import jakarta.persistence.Version;
import java.math.BigDecimal;
import java.time.Instant;
import java.util.Objects;

/**
 * Materialized per-run account projection supporting composite {@code (institutionId,
 * accountReference, currency)} addressing and authorization hold reservations.
 */
@Entity
@Table(
    name = "accounts",
    uniqueConstraints =
        @UniqueConstraint(
            name = "uk_accounts_run_composite",
            columnNames = {"simulation_run_id", "institution_id", "account_reference", "currency"}))
public class AccountEntity {

  @Id
  @Column(name = "id", length = 64)
  private String id;

  @Column(name = "simulation_run_id", nullable = false, length = 64)
  private String simulationRunId;

  @Column(name = "institution_id", nullable = false, length = 64)
  private String institutionId;

  @Column(name = "account_reference", nullable = false, length = 64)
  private String accountReference;

  @Column(name = "currency", nullable = false, length = 3)
  private String currency;

  @Column(name = "settled_balance", nullable = false, precision = 22, scale = 8)
  private BigDecimal settledBalance;

  @Column(name = "reserved_balance", nullable = false, precision = 22, scale = 8)
  private BigDecimal reservedBalance;

  @Column(name = "provenance", nullable = false, length = 32)
  private String provenance;

  @Version
  @Column(name = "version", nullable = false)
  private Long version;

  @Column(name = "created_at", nullable = false, updatable = false)
  private Instant createdAt;

  @Column(name = "updated_at", nullable = false)
  private Instant updatedAt;

  protected AccountEntity() {}

  public void applyPosting(PostingDirection direction, BigDecimal amount, Instant at) {
    Objects.requireNonNull(direction, "direction must not be null");
    BigDecimal normalized = LedgerInvariants.normalize(amount);
    BigDecimal delta = direction == PostingDirection.CREDIT ? normalized : normalized.negate();
    this.settledBalance = LedgerInvariants.normalize(this.settledBalance.add(delta));
    this.updatedAt = Objects.requireNonNull(at, "at must not be null");
  }

  public void reserve(BigDecimal amount, Instant at) {
    BigDecimal normalized = LedgerInvariants.normalize(amount);
    if (normalized.signum() <= 0) {
      throw new IllegalArgumentException("hold amount must be strictly positive: " + normalized);
    }
    this.reservedBalance = LedgerInvariants.normalize(this.reservedBalance.add(normalized));
    this.updatedAt = Objects.requireNonNull(at, "at must not be null");
  }

  public void releaseReservation(BigDecimal amount, Instant at) {
    BigDecimal normalized = LedgerInvariants.normalize(amount);
    if (normalized.signum() < 0) {
      throw new IllegalArgumentException("release amount must not be negative: " + normalized);
    }
    BigDecimal updated = LedgerInvariants.normalize(this.reservedBalance.subtract(normalized));
    if (updated.signum() < 0) {
      throw new IllegalStateException(
          "reservedBalance cannot become negative: " + updated.toPlainString());
    }
    this.reservedBalance = updated;
    this.updatedAt = Objects.requireNonNull(at, "at must not be null");
  }

  public BigDecimal availableBalance() {
    return LedgerInvariants.normalize(settledBalance.subtract(reservedBalance));
  }

  public AccountBalance toDomain() {
    return new AccountBalance(
        id,
        simulationRunId,
        AccountRef.of(institutionId, accountReference),
        currency,
        settledBalance,
        reservedBalance,
        Provenance.valueOf(provenance));
  }

  public String getId() {
    return id;
  }

  public String getSimulationRunId() {
    return simulationRunId;
  }

  public String getInstitutionId() {
    return institutionId;
  }

  public String getAccountReference() {
    return accountReference;
  }

  public String getCurrency() {
    return currency;
  }

  public BigDecimal getSettledBalance() {
    return LedgerInvariants.normalize(settledBalance);
  }

  public BigDecimal getReservedBalance() {
    return LedgerInvariants.normalize(reservedBalance);
  }

  public String getProvenance() {
    return provenance;
  }

  public Long getVersion() {
    return version;
  }

  public Instant getCreatedAt() {
    return createdAt;
  }

  public Instant getUpdatedAt() {
    return updatedAt;
  }
}
