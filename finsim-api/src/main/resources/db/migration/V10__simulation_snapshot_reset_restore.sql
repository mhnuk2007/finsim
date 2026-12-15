-- Simulation Lifecycle State, Named Snapshots, and Deterministic Run Coordination
-- Issue #32 (PR 2/4), ADR 0005 (D1, D3, D4, D5)

-- Single-row active simulation run & lifecycle state guard.
-- lifecycle_status transitions cleanly across ACTIVE, RESTORE_PENDING, and FAILED_RESTORE.
CREATE TABLE simulation_state (
    id               INT          PRIMARY KEY CHECK (id = 1),
    active_run_id    VARCHAR(64)  NOT NULL,
    lifecycle_status VARCHAR(32)  NOT NULL CHECK (lifecycle_status IN ('ACTIVE', 'RESTORE_PENDING', 'FAILED_RESTORE')),
    boot_id          VARCHAR(64)  NOT NULL,
    updated_at       TIMESTAMPTZ  NOT NULL DEFAULT CURRENT_TIMESTAMP
);

-- Named simulation snapshots with immutable metadata, serialized participant payloads,
-- source lineage, boot affinity, and SHA-256 content checksum for integrity verification.
CREATE TABLE simulation_snapshots (
    snapshot_id        VARCHAR(64)  PRIMARY KEY,
    name               VARCHAR(128) NOT NULL,
    description        TEXT,
    source_run_id      VARCHAR(64)  NOT NULL,
    boot_id            VARCHAR(64)  NOT NULL,
    virtual_timestamp  TIMESTAMPTZ  NOT NULL,
    payload_json       TEXT         NOT NULL,
    checksum_sha256    VARCHAR(64)  NOT NULL,
    created_at         TIMESTAMPTZ  NOT NULL DEFAULT CURRENT_TIMESTAMP
);

CREATE INDEX idx_simulation_snapshots_created_at
    ON simulation_snapshots (created_at DESC);
