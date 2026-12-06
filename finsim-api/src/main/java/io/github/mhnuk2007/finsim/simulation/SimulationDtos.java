package io.github.mhnuk2007.finsim.simulation;

import java.time.Instant;

/** Public DTO contracts for {@code /api/v1/clock} endpoints. */
public final class SimulationDtos {

  private SimulationDtos() {}

  public record VirtualClockState(
      Instant virtualNow, Instant baseline, int pendingEvents, boolean controlEnabled) {}

  public record AdvanceClockRequest(String advanceBy, String advanceTo) {}

  public record AdvanceClockResponse(
      Instant previousVirtualTime, Instant virtualNow, int drainedEvents) {}

  public record SimulationErrorResponse(String code, String message) {}
}
