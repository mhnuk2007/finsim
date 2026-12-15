package io.github.mhnuk2007.finsim.sim;

import io.github.mhnuk2007.finsim.sim.SimulationLifecycleExceptions.SnapshotIncompatibleException;
import io.github.mhnuk2007.finsim.sim.SimulationLifecycleExceptions.SnapshotIntegrityException;
import java.time.Instant;
import java.util.Objects;

/**
 * {@link SnapshotParticipant} for {@link VirtualClock} with boot-scoped compatibility validation
 * (ADR 0005 D2/D5).
 */
public final class VirtualClockSnapshotParticipant
    implements SnapshotParticipant<VirtualClockSnapshotParticipant.State> {

  public static final String PARTICIPANT_ID = "virtual-clock";
  public static final int STATE_VERSION = 1;

  /** Immutable captured clock state bound to its originating JVM {@code bootId}. */
  public record State(String bootId, VirtualClockSnapshot clockSnapshot) {}

  private record PreparedClockState(VirtualClockSnapshot snapshot, Instant resetBaseline)
      implements Prepared {}

  private final VirtualClock virtualClock;
  private final String bootId;

  public VirtualClockSnapshotParticipant(VirtualClock virtualClock, String bootId) {
    this.virtualClock = Objects.requireNonNull(virtualClock, "virtualClock must not be null");
    Objects.requireNonNull(bootId, "bootId must not be null");
    if (bootId.isBlank()) {
      throw new IllegalArgumentException("bootId must not be blank");
    }
    this.bootId = bootId;
  }

  @Override
  public String id() {
    return PARTICIPANT_ID;
  }

  @Override
  public int stateVersion() {
    return STATE_VERSION;
  }

  @Override
  public State capture() {
    return new State(bootId, virtualClock.snapshot());
  }

  @Override
  public Prepared prepareRestore(State state) {
    if (state == null || state.clockSnapshot() == null || state.bootId() == null) {
      throw new SnapshotIntegrityException("Virtual clock snapshot state is incomplete.");
    }
    if (!bootId.equals(state.bootId())) {
      throw new SnapshotIncompatibleException(
          "Virtual clock snapshot bootId '%s' does not match active bootId '%s'."
              .formatted(state.bootId(), bootId));
    }
    if (virtualClock instanceof DiscreteVirtualClock
        && state.clockSnapshot().owner() != virtualClock) {
      throw new SnapshotIncompatibleException(
          "Virtual clock snapshot belongs to a different VirtualClock instance.");
    }
    return new PreparedClockState(state.clockSnapshot(), null);
  }

  @Override
  public Prepared prepareReset(SimulationResetContext context) {
    Objects.requireNonNull(context, "context must not be null");
    return new PreparedClockState(null, context.baselineVirtualTime());
  }

  @Override
  public void commit(Prepared prepared) {
    PreparedClockState state = castPrepared(prepared);
    if (state.snapshot() != null) {
      virtualClock.restore(state.snapshot());
    } else {
      virtualClock.reset(state.resetBaseline());
    }
  }

  @Override
  public void abort(Prepared prepared) {
    castPrepared(prepared);
    // Prepare phase allocates no live resources and performs no mutation.
  }

  private static PreparedClockState castPrepared(Prepared prepared) {
    if (!(prepared instanceof PreparedClockState state)) {
      throw new IllegalArgumentException("Unexpected prepared state type: " + prepared);
    }
    return state;
  }
}
