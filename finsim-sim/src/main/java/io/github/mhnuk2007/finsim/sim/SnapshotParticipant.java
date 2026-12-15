package io.github.mhnuk2007.finsim.sim;

/**
 * Contract for module-owned mutable simulation participants coordinated under ADR 0005 D2.
 *
 * <p>Implementations must perform all validation and object construction inside {@link
 * #prepareRestore(Object)} or {@link #prepareReset(SimulationResetContext)} without mutating live
 * state, and keep {@link #commit(Prepared)} infallible and minimal (e.g., an atomic swap).
 *
 * @param <S> immutable captured state representation for this participant
 */
public interface SnapshotParticipant<S> {

  /** Opaque prepared-state handle produced in prepare phase and consumed in commit/abort. */
  interface Prepared {}

  /**
   * Unique participant identifier (for example {@code virtual-clock} or {@code fault-evaluator}).
   */
  String id();

  /** Monotonic schema version of this participant's captured state {@code S}. */
  int stateVersion();

  /** Captures an immutable snapshot under the coordinator's exclusive consistency boundary. */
  S capture();

  /**
   * Validates {@code state} and builds prepared restoration state without mutating live state.
   *
   * @throws SnapshotIncompatibleException when version, boot ID, or ownership is incompatible
   * @throws SnapshotIntegrityException when captured state is malformed or inconsistent
   */
  Prepared prepareRestore(S state);

  /** Validates and prepares clean baseline state without mutating live state. */
  Prepared prepareReset(SimulationResetContext context);

  /** Activates {@code prepared} state; must be minimal and non-failing once prepare succeeds. */
  void commit(Prepared prepared);

  /** Discards {@code prepared} state cleanly when a restore/reset aborts before commit. */
  void abort(Prepared prepared);
}
