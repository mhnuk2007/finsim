package io.github.mhnuk2007.finsim.simulation;

import io.github.mhnuk2007.finsim.sim.SimulationCoordinator.WorkPermit;
import io.github.mhnuk2007.finsim.sim.VirtualClock;
import io.github.mhnuk2007.finsim.simulation.SimulationDtos.AdvanceClockRequest;
import io.github.mhnuk2007.finsim.simulation.SimulationDtos.AdvanceClockResponse;
import io.github.mhnuk2007.finsim.simulation.SimulationDtos.VirtualClockState;
import io.github.mhnuk2007.finsim.simulation.SimulationExceptions.InvalidSimulationRequestException;
import java.time.Duration;
import java.time.Instant;
import java.time.OffsetDateTime;
import java.time.format.DateTimeParseException;
import java.util.concurrent.locks.ReentrantLock;
import org.springframework.beans.factory.annotation.Autowired;
import org.springframework.stereotype.Service;

/**
 * Thread-safe application service managing shared {@link VirtualClock} queries and lock-serialized
 * time advances behind {@link SimulationControlGuard} and the shared simulation lifecycle gate
 * (fixed lock order: lifecycle gate {@code ->} virtual clock lock).
 */
@Service
public class VirtualClockService {

  private final VirtualClock virtualClock;
  private final SimulationControlGuard controlGuard;
  private final SimulationRunContext runContext;
  private final ReentrantLock clockLock = new ReentrantLock();

  @Autowired
  public VirtualClockService(
      VirtualClock virtualClock,
      SimulationControlGuard controlGuard,
      SimulationRunContext runContext) {
    this.virtualClock = virtualClock;
    this.controlGuard = controlGuard;
    this.runContext = runContext;
  }

  public VirtualClockService(VirtualClock virtualClock, SimulationControlGuard controlGuard) {
    this(virtualClock, controlGuard, null);
  }

  public VirtualClockState currentState() {
    clockLock.lock();
    try {
      return new VirtualClockState(
          virtualClock.now(),
          virtualClock.baseline(),
          virtualClock.pendingEventCount(),
          controlGuard.isControlEnabled());
    } finally {
      clockLock.unlock();
    }
  }

  public AdvanceClockResponse advance(AdvanceClockRequest request) {
    controlGuard.requireControlEnabled("POST /api/v1/clock/advance");
    if (request == null) {
      throw new InvalidSimulationRequestException(
          "Request body is required with exactly one of 'advanceBy' or 'advanceTo'.");
    }

    boolean hasAdvanceBy = request.advanceBy() != null && !request.advanceBy().isBlank();
    boolean hasAdvanceTo = request.advanceTo() != null && !request.advanceTo().isBlank();
    if (hasAdvanceBy == hasAdvanceTo) {
      throw new InvalidSimulationRequestException(
          "Specify exactly one of 'advanceBy' or 'advanceTo' (mutually exclusive).");
    }

    if (hasAdvanceBy) {
      Duration delta = parsePositiveDuration(request.advanceBy());
      try (WorkPermit ignored = SimulationRunContext.acquirePermitOrDefault(runContext)) {
        clockLock.lock();
        try {
          Instant previous = virtualClock.now();
          int drained = virtualClock.advanceBy(delta);
          Instant now = virtualClock.now();
          return new AdvanceClockResponse(previous, now, drained);
        } finally {
          clockLock.unlock();
        }
      }
    }

    Instant target = parseTargetInstant(request.advanceTo());
    try (WorkPermit ignored = SimulationRunContext.acquirePermitOrDefault(runContext)) {
      clockLock.lock();
      try {
        Instant previous = virtualClock.now();
        if (target.isBefore(previous)) {
          throw new InvalidSimulationRequestException(
              "advanceTo target '%s' must not precede current virtualNow '%s'."
                  .formatted(target, previous));
        }
        int drained = virtualClock.advanceTo(target);
        Instant now = virtualClock.now();
        return new AdvanceClockResponse(previous, now, drained);
      } finally {
        clockLock.unlock();
      }
    }
  }

  private static Duration parsePositiveDuration(String raw) {
    Duration parsed;
    try {
      parsed = Duration.parse(raw.trim());
    } catch (DateTimeParseException ex) {
      throw new InvalidSimulationRequestException(
          "advanceBy must be a valid ISO-8601 duration (e.g. 'PT24H'): " + raw);
    }
    if (parsed.isZero() || parsed.isNegative()) {
      throw new InvalidSimulationRequestException(
          "advanceBy must be strictly positive (got '" + raw + "').");
    }
    return parsed;
  }

  private static Instant parseTargetInstant(String raw) {
    try {
      return OffsetDateTime.parse(raw.trim()).toInstant();
    } catch (DateTimeParseException ex) {
      throw new InvalidSimulationRequestException(
          "advanceTo must be a valid ISO-8601 timestamp with offset or 'Z' (e.g. '2026-01-02T00:00:00Z'): "
              + raw);
    }
  }
}
