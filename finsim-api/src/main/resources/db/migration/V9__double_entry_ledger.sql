-- Immutable Double-Entry Ledger, Materialized Account Projections, and Run-Scoping Alignment
-- Issues #28, #32 (ADR 0005), #172, #204

-- 1. Add simulation_run_id scoping to existing run-scoped tables so replays do not collide on
-- deterministic idempotency keys and historical ledger rows remain append-only.
ALTER TABLE transfers
    ADD COLUMN simulation_run_id VARCHAR(64) NOT NULL DEFAULT 'default-run';

DO $$
DECLARE
    c_name text;
BEGIN
    FOR c_name IN
        SELECT con.conname
        FROM pg_constraint con
        JOIN pg_class rel ON rel.oid = con.conrelid
        WHERE rel.relname = 'transfers'
          AND con.contype = 'u'
          AND pg_get_constraintdef(con.oid) LIKE '%idempotency_key%'
    LOOP
        EXECUTE format('ALTER TABLE transfers DROP CONSTRAINT %I', c_name);
    END LOOP;
END $$;

ALTER TABLE transfers
    ADD CONSTRAINT uk_transfers_run_idempotency UNIQUE (simulation_run_id, idempotency_key);

CREATE INDEX idx_transfers_run_created ON transfers(simulation_run_id, created_at DESC);

ALTER TABLE transfer_trace_events
    ADD COLUMN simulation_run_id VARCHAR(64) NOT NULL DEFAULT 'default-run';

CREATE INDEX idx_transfer_trace_events_run_transfer
    ON transfer_trace_events(simulation_run_id, transfer_id);

ALTER TABLE atm_withdrawals
    ADD COLUMN simulation_run_id VARCHAR(64) NOT NULL DEFAULT 'default-run';

ALTER TABLE atm_withdrawals
    ADD CONSTRAINT uk_atm_withdrawals_run_adj_key
    UNIQUE (simulation_run_id, adjustment_idempotency_key);

CREATE INDEX idx_atm_withdrawals_run_id ON atm_withdrawals(simulation_run_id);

-- 2. Materialized account balance projections with composite addressing + hold support (#28, #172, #204)
CREATE TABLE accounts (
    id VARCHAR(64) PRIMARY KEY,
    simulation_run_id VARCHAR(64) NOT NULL DEFAULT 'default-run',
    institution_id VARCHAR(64) NOT NULL,
    account_reference VARCHAR(64) NOT NULL,
    currency VARCHAR(3) NOT NULL,
    settled_balance NUMERIC(22, 8) NOT NULL DEFAULT 0.00000000,
    reserved_balance NUMERIC(22, 8) NOT NULL DEFAULT 0.00000000,
    provenance VARCHAR(32) NOT NULL DEFAULT 'SYNTHETIC' CHECK (provenance = 'SYNTHETIC'),
    version BIGINT NOT NULL DEFAULT 0,
    created_at TIMESTAMPTZ NOT NULL DEFAULT CURRENT_TIMESTAMP,
    updated_at TIMESTAMPTZ NOT NULL DEFAULT CURRENT_TIMESTAMP,
    CONSTRAINT chk_accounts_reserved_non_negative CHECK (reserved_balance >= 0),
    CONSTRAINT uk_accounts_run_composite UNIQUE (simulation_run_id, institution_id, account_reference, currency)
);

CREATE INDEX idx_accounts_run_institution
    ON accounts(simulation_run_id, institution_id, account_reference);

-- 3. Append-only Journal Entries header (no updated_at or version per Roadmap Correction 6)
CREATE TABLE journal_entries (
    id VARCHAR(64) PRIMARY KEY,
    simulation_run_id VARCHAR(64) NOT NULL DEFAULT 'default-run',
    transaction_id VARCHAR(64) NOT NULL,
    idempotency_key VARCHAR(128) NOT NULL,
    entry_type VARCHAR(32) NOT NULL CHECK (entry_type IN ('STANDARD', 'OPENING', 'ADJUSTMENT', 'REVERSAL', 'HOLD_CAPTURE')),
    reverses_entry_id VARCHAR(64) REFERENCES journal_entries(id),
    scenario_seed BIGINT NULL,
    virtual_timestamp TIMESTAMPTZ NOT NULL,
    created_at TIMESTAMPTZ NOT NULL DEFAULT CURRENT_TIMESTAMP,
    description TEXT NOT NULL,
    provenance VARCHAR(32) NOT NULL DEFAULT 'SYNTHETIC' CHECK (provenance = 'SYNTHETIC'),
    CONSTRAINT uk_journal_entries_run_idempotency UNIQUE (simulation_run_id, idempotency_key)
);

CREATE INDEX idx_journal_entries_run_tx ON journal_entries(simulation_run_id, transaction_id);
CREATE INDEX idx_journal_entries_reverses ON journal_entries(reverses_entry_id);

-- 4. Append-only Journal Posting lines (single source of financial truth)
CREATE TABLE journal_postings (
    id VARCHAR(64) PRIMARY KEY,
    simulation_run_id VARCHAR(64) NOT NULL DEFAULT 'default-run',
    journal_entry_id VARCHAR(64) NOT NULL REFERENCES journal_entries(id),
    account_id VARCHAR(64) NOT NULL REFERENCES accounts(id),
    direction VARCHAR(6) NOT NULL CHECK (direction IN ('DEBIT', 'CREDIT')),
    amount NUMERIC(22, 8) NOT NULL CHECK (amount > 0),
    currency VARCHAR(3) NOT NULL,
    sequence_num INT NOT NULL,
    provenance VARCHAR(32) NOT NULL DEFAULT 'SYNTHETIC' CHECK (provenance = 'SYNTHETIC'),
    created_at TIMESTAMPTZ NOT NULL DEFAULT CURRENT_TIMESTAMP,
    CONSTRAINT uk_posting_sequence UNIQUE (journal_entry_id, sequence_num)
);

CREATE INDEX idx_postings_account ON journal_postings(account_id, currency);
CREATE INDEX idx_postings_run_account ON journal_postings(simulation_run_id, account_id, currency);

-- 5. Database-level immutability enforcement (Issue #28 / Locked Rule 6)
CREATE OR REPLACE RULE prevent_journal_update AS ON UPDATE TO journal_entries DO INSTEAD NOTHING;
CREATE OR REPLACE RULE prevent_journal_delete AS ON DELETE TO journal_entries DO INSTEAD NOTHING;
CREATE OR REPLACE RULE prevent_posting_update AS ON UPDATE TO journal_postings DO INSTEAD NOTHING;
CREATE OR REPLACE RULE prevent_posting_delete AS ON DELETE TO journal_postings DO INSTEAD NOTHING;

-- 6. Database-level per-currency balanced journal enforcement (Locked Rule 5)
CREATE OR REPLACE FUNCTION enforce_balanced_journal_entry() RETURNS trigger AS $$
DECLARE
    net_delta NUMERIC(22, 8);
BEGIN
    SELECT COALESCE(SUM(CASE WHEN direction = 'DEBIT' THEN amount ELSE -amount END), 0)
    INTO net_delta
    FROM journal_postings
    WHERE journal_entry_id = NEW.journal_entry_id
      AND currency = NEW.currency;

    IF net_delta <> 0 THEN
        RAISE EXCEPTION 'Unbalanced journal entry % for currency % (net delta: %)',
            NEW.journal_entry_id, NEW.currency, net_delta;
    END IF;
    RETURN NULL;
END;
$$ LANGUAGE plpgsql;

CREATE CONSTRAINT TRIGGER chk_journal_postings_balanced
    AFTER INSERT ON journal_postings
    DEFERRABLE INITIALLY DEFERRED
    FOR EACH ROW
    EXECUTE FUNCTION enforce_balanced_journal_entry();
