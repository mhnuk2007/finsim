package io.github.mhnuk2007.finsim.sim;

import java.time.Instant;
import java.util.Collections;
import java.util.LinkedHashMap;
import java.util.Map;
import java.util.Objects;

/**
 * Immutable simulation snapshot envelope captured across all registered {@link
 * SnapshotParticipant}s under the coordinator's exclusive consistency boundary (ADR 0005 D2/D5).
 */
public record CapturedSimulationSnapshot(
    String snapshotId,
    String name,
    String description,
    String sourceRunId,
    String bootId,
    Instant virtualTimestamp,
    Instant createdAt,
    Map<String, ParticipantStateEntry> participants) {

  /** Versioned per-participant payload captured inside a snapshot. */
  public record ParticipantStateEntry(int stateVersion, Object state) {}

  public CapturedSimulationSnapshot {
    Objects.requireNonNull(snapshotId, "snapshotId must not be null");
    Objects.requireNonNull(name, "name must not be null");
    Objects.requireNonNull(sourceRunId, "sourceRunId must not be null");
    Objects.requireNonNull(bootId, "bootId must not be null");
    Objects.requireNonNull(virtualTimestamp, "virtualTimestamp must not be null");
    Objects.requireNonNull(createdAt, "createdAt must not be null");
    Objects.requireNonNull(participants, "participants must not be null");
    if (snapshotId.isBlank() || name.isBlank() || sourceRunId.isBlank() || bootId.isBlank()) {
      throw new IllegalArgumentException(
          "snapshotId, name, sourceRunId, and bootId must not be blank");
    }
    participants = Collections.unmodifiableMap(new LinkedHashMap<>(participants));
  }
}
