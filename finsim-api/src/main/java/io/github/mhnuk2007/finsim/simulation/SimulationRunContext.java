package io.github.mhnuk2007.finsim.simulation;

import io.github.mhnuk2007.finsim.core.LedgerInvariants;
import io.github.mhnuk2007.finsim.sim.SimulationCoordinator;
import io.github.mhnuk2007.finsim.sim.SimulationCoordinator.WorkPermit;
import java.util.ArrayDeque;
import java.util.Deque;
import java.util.Objects;
import java.util.function.Supplier;
import org.springframework.stereotype.Component;

/**
 * Provides active simulation run ID resolution and shared {@link SimulationCoordinator.WorkPermit}
 * lifecycle gating for mutating simulation modules without exposing coordinator internals.
 */
@Component
public class SimulationRunContext {

  private final SimulationCoordinator coordinator;
  private final ThreadLocal<Deque<String>> scopedRunIds = ThreadLocal.withInitial(ArrayDeque::new);

  public SimulationRunContext(SimulationCoordinator coordinator) {
    this.coordinator = Objects.requireNonNull(coordinator, "coordinator must not be null");
  }

  /**
   * Acquires a shared work permit on {@link SimulationCoordinator} and binds its {@code
   * simulationRunId} to the current thread until {@link WorkPermit#close()}.
   */
  public WorkPermit acquireWorkPermit() {
    WorkPermit delegate = coordinator.acquireWorkPermit();
    Deque<String> stack = scopedRunIds.get();
    stack.push(delegate.simulationRunId());
    return new WorkPermit() {
      private boolean closed;

      @Override
      public String simulationRunId() {
        return delegate.simulationRunId();
      }

      @Override
      public void close() {
        if (!closed) {
          closed = true;
          try {
            popRunId();
          } finally {
            delegate.close();
          }
        }
      }
    };
  }

  /**
   * Executes an action with an explicit {@code simulationRunId} bound on the current thread (used
   * when resolving an existing in-flight or UNKNOWN transaction in its originating run).
   */
  public <T> T executeWithRunId(String runId, Supplier<T> action) {
    Objects.requireNonNull(action, "action must not be null");
    String effectiveRunId = runId != null && !runId.isBlank() ? runId : activeRunId();
    scopedRunIds.get().push(effectiveRunId);
    try {
      return action.get();
    } finally {
      popRunId();
    }
  }

  /** Returns the thread-scoped {@code simulationRunId} if inside a permit, else the active run. */
  public String activeRunId() {
    Deque<String> stack = scopedRunIds.get();
    if (!stack.isEmpty()) {
      return stack.peek();
    }
    return coordinator.status().activeRunId();
  }

  /** Null-safe lookup helper falling back to {@link LedgerInvariants#DEFAULT_SIMULATION_RUN_ID}. */
  public static String resolveRunId(SimulationRunContext context) {
    return context != null ? context.activeRunId() : LedgerInvariants.DEFAULT_SIMULATION_RUN_ID;
  }

  /** Null-safe permit helper for unit tests constructed without {@link SimulationRunContext}. */
  public static WorkPermit acquirePermitOrDefault(SimulationRunContext context) {
    if (context != null) {
      return context.acquireWorkPermit();
    }
    return new WorkPermit() {
      @Override
      public String simulationRunId() {
        return LedgerInvariants.DEFAULT_SIMULATION_RUN_ID;
      }

      @Override
      public void close() {}
    };
  }

  /** Null-safe run-ID scoping helper for resolving existing historical/in-flight entities. */
  public static <T> T executeWithRunIdOrDefault(
      SimulationRunContext context, String runId, Supplier<T> action) {
    if (context != null) {
      return context.executeWithRunId(runId, action);
    }
    return action.get();
  }

  private void popRunId() {
    Deque<String> stack = scopedRunIds.get();
    if (!stack.isEmpty()) {
      stack.pop();
    }
    if (stack.isEmpty()) {
      scopedRunIds.remove();
    }
  }
}
