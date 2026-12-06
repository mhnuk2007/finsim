package io.github.mhnuk2007.finsim.core;

import java.time.Instant;
import java.util.HashSet;
import java.util.List;
import java.util.Objects;
import java.util.Set;
import java.util.UUID;

/**
 * Append-only double-entry journal entry header paired with its balanced {@link JournalPosting}
 * legs. Balanced per currency at construction time.
 */
public record JournalEntry(
    String id,
    String simulationRunId,
    String transactionId,
    String idempotencyKey,
    JournalEntryType entryType,
    String reversesEntryId,
    Long scenarioSeed,
    Instant virtualTimestamp,
    String description,
    Provenance provenance,
    List<JournalPosting> postings) {

  public JournalEntry {
    requireNonBlank(id, "id");
    requireNonBlank(simulationRunId, "simulationRunId");
    requireNonBlank(transactionId, "transactionId");
    requireNonBlank(idempotencyKey, "idempotencyKey");
    Objects.requireNonNull(entryType, "entryType must not be null");
    Objects.requireNonNull(virtualTimestamp, "virtualTimestamp must not be null");
    Objects.requireNonNull(description, "description must not be null");
    if (provenance != Provenance.SYNTHETIC) {
      throw new IllegalArgumentException(
          "provenance must be SYNTHETIC for simulated ledger entries");
    }
    Objects.requireNonNull(postings, "postings must not be null");
    List<JournalPosting> copy = List.copyOf(postings);
    Set<Integer> seenSequences = new HashSet<>(copy.size());
    for (JournalPosting posting : copy) {
      if (!seenSequences.add(posting.sequenceNum())) {
        throw new IllegalArgumentException(
            "duplicate sequenceNum in journal entry: " + posting.sequenceNum());
      }
    }
    LedgerInvariants.assertBalanced(copy);
    postings = copy;
  }

  /**
   * Builds a new offsetting {@link JournalEntry} ({@link JournalEntryType#REVERSAL} or {@link
   * JournalEntryType#ADJUSTMENT}) inverting every posting leg of this entry.
   */
  public JournalEntry reverse(
      String newIdempotencyKey,
      JournalEntryType reversalType,
      Instant reversalVirtualTimestamp,
      String reversalDescription) {
    if (reversalType != JournalEntryType.REVERSAL && reversalType != JournalEntryType.ADJUSTMENT) {
      throw new IllegalArgumentException(
          "reversalType must be REVERSAL or ADJUSTMENT: " + reversalType);
    }
    return new JournalEntry(
        UUID.randomUUID().toString(),
        simulationRunId,
        transactionId,
        newIdempotencyKey,
        reversalType,
        id,
        scenarioSeed,
        reversalVirtualTimestamp,
        reversalDescription,
        Provenance.SYNTHETIC,
        LedgerInvariants.invertPostings(postings));
  }

  private static void requireNonBlank(String value, String field) {
    Objects.requireNonNull(value, field + " must not be null");
    if (value.isBlank()) {
      throw new IllegalArgumentException(field + " must not be blank");
    }
  }
}
