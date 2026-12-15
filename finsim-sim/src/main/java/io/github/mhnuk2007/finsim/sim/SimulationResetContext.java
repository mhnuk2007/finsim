package io.github.mhnuk2007.finsim.sim;

import java.time.Instant;
import java.util.Objects;

/** Context supplied to participants when preparing a baseline reset (ADR 0005 D6). */
public record SimulationResetContext(String targetRunId, Instant baselineVirtualTime) {

  public SimulationResetContext {
    Objects.requireNonNull(targetRunId, "targetRunId must not be null");
    if (targetRunId.isBlank()) {
      throw new IllegalArgumentException("targetRunId must not be blank");
    }
    Objects.requireNonNull(baselineVirtualTime, "baselineVirtualTime must not be null");
  }
}
