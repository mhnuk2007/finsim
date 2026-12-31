package io.github.mhnuk2007.finsim.transfer.internal;

import io.github.mhnuk2007.finsim.core.AccountRef;
import io.github.mhnuk2007.finsim.ledger.PendingDebits;
import java.math.BigDecimal;
import org.springframework.stereotype.Component;

/** Reads pending debits from the stored transfers, so they outlast a restart. */
@Component
class TransferPendingDebits implements PendingDebits {

  private final TransferRepository transfers;

  TransferPendingDebits(TransferRepository transfers) {
    this.transfers = transfers;
  }

  @Override
  public BigDecimal total(String simulationRunId, AccountRef account, String currency) {
    return transfers.sumPendingDebits(
        simulationRunId, account.institutionId(), account.accountReference(), currency);
  }
}
