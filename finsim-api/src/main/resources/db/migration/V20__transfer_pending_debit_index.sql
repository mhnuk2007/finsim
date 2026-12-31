-- Placing a hold sums the unresolved transfers of one account while it holds the account's row lock.
CREATE INDEX idx_transfers_pending_debits
    ON transfers (simulation_run_id, from_institution, from_account, currency)
    WHERE state NOT IN ('COMPLETED', 'REJECTED');
