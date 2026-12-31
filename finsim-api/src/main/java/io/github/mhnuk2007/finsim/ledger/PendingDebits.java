package io.github.mhnuk2007.finsim.ledger;

import io.github.mhnuk2007.finsim.core.AccountRef;
import java.math.BigDecimal;

/**
 * Debits that a participant may have applied, or may still apply, and that have no journal entry
 * yet. Implemented by the module that dispatches them.
 */
@FunctionalInterface
public interface PendingDebits {

  BigDecimal total(String simulationRunId, AccountRef account, String currency);
}
