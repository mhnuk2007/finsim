-- Keep restored journal entries sealed (Issue #563). created_xid counts in the cluster that wrote
-- the entry. After pg_restore into a fresh cluster, whose counter starts again near the bottom, a
-- later transaction can have the number of an old entry. The row itself tells them apart: an entry
-- of the current transaction, or of one of its savepoints, is never older than the transaction.
CREATE OR REPLACE FUNCTION enforce_posting_entry_unsealed() RETURNS trigger AS $$
DECLARE
    entry_xid xid8;
    older BOOLEAN;
BEGIN
    SELECT created_xid, age(xmin) > age(pg_current_xact_id()::xid) INTO entry_xid, older
    FROM journal_entries
    WHERE id = NEW.journal_entry_id;

    IF NOT FOUND THEN
        RAISE EXCEPTION 'Journal entry % does not exist', NEW.journal_entry_id;
    END IF;

    IF entry_xid <> pg_current_xact_id() OR older THEN
        RAISE EXCEPTION 'Cannot append posting to finalized journal entry % (entry xid %, current xid %)',
            NEW.journal_entry_id, entry_xid, pg_current_xact_id();
    END IF;
    RETURN NEW;
END;
$$ LANGUAGE plpgsql;
