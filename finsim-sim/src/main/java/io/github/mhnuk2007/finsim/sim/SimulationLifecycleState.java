package io.github.mhnuk2007.finsim.sim;

/**
 * Framework-independent lifecycle state of the coordinated simulation environment (ADR 0005 D1/D4).
 */
public enum SimulationLifecycleState {
  ACTIVE,
  RESTORE_PENDING,
  FAILED_RESTORE
}
