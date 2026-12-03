-- Add nullable virtual_at column to transfer_trace_events for Two-Clocks traces (Issue #209)

ALTER TABLE transfer_trace_events
    ADD COLUMN virtual_at TIMESTAMP WITH TIME ZONE;
