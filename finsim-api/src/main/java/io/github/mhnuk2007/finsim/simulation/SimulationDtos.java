package io.github.mhnuk2007.finsim.simulation;

import io.github.mhnuk2007.finsim.sim.SimulationLifecycleState;
import java.time.Instant;

/** Public DTO contracts for {@code /api/v1/clock} and {@code /api/v1/simulations} services. */
public final class SimulationDtos {

  private SimulationDtos() {}

  public record VirtualClockState(
      Instant virtualNow, Instant baseline, int pendingEvents, boolean controlEnabled) {}

  public record AdvanceClockRequest(String advanceBy, String advanceTo) {}

  public record AdvanceClockResponse(
      Instant previousVirtualTime, Instant virtualNow, int drainedEvents) {}

  public record SimulationErrorResponse(String code, String message) {}

  public record CreateSnapshotRequest(String name, String description) {}

  public record SimulationSnapshotSummary(
      String snapshotId,
      String name,
      String description,
      String sourceRunId,
      String bootId,
      Instant virtualTimestamp,
      Instant createdAt,
      String checksumSha256) {}

  public record SimulationTransitionResponse(
      String simulationRunId,
      String snapshotId,
      SimulationLifecycleState lifecycleStatus,
      Instant virtualNow,
      long durationMs) {}

  public record SimulationStatusResponse(
      String activeRunId,
      SimulationLifecycleState lifecycleStatus,
      String bootId,
      Instant virtualNow,
      int inFlightOperations,
      boolean draining,
      boolean controlEnabled) {}
}
