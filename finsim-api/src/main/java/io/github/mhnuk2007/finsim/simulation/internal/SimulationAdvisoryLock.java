package io.github.mhnuk2007.finsim.simulation.internal;

import org.springframework.jdbc.core.JdbcTemplate;
import org.springframework.stereotype.Component;

/**
 * Serializes startup initialization and simulation lifecycle transitions across FinSim instances
 * using PostgreSQL transaction-scoped advisory locks ({@code pg_advisory_xact_lock}).
 */
@Component
public class SimulationAdvisoryLock {

  // Deterministic 64-bit lock ID derived from "FINSIM32"
  static final long LIFECYCLE_LOCK_KEY = 0x46494E53494D3332L;

  private final JdbcTemplate jdbcTemplate;

  public SimulationAdvisoryLock(JdbcTemplate jdbcTemplate) {
    this.jdbcTemplate = jdbcTemplate;
  }

  /**
   * Acquires the transaction-scoped simulation lifecycle advisory lock in PostgreSQL. Must be
   * called inside an active transaction; automatically released on commit or rollback.
   */
  public void acquireInTransaction() {
    jdbcTemplate.queryForObject(
        "SELECT pg_advisory_xact_lock(?)", Object.class, LIFECYCLE_LOCK_KEY);
  }
}
