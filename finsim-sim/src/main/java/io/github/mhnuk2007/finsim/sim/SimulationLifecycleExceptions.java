package io.github.mhnuk2007.finsim.sim;

/** Typed exceptions raised by {@link SimulationCoordinator} lifecycle operations (ADR 0005 D7). */
public final class SimulationLifecycleExceptions {

  private SimulationLifecycleExceptions() {}

  public static class SimulationLifecycleException extends RuntimeException {
    public SimulationLifecycleException(String message) {
      super(message);
    }

    public SimulationLifecycleException(String message, Throwable cause) {
      super(message, cause);
    }
  }

  /** Raised when lifecycle operations overlap or quiesce timeout expires (HTTP 409). */
  public static final class SimulationBusyException extends SimulationLifecycleException {
    public SimulationBusyException(String message) {
      super(message);
    }
  }

  /** Raised when a requested snapshot ID does not exist (HTTP 404). */
  public static final class SnapshotNotFoundException extends SimulationLifecycleException {
    public SnapshotNotFoundException(String message) {
      super(message);
    }
  }

  /** Raised when a snapshot belongs to an incompatible boot, version, or runtime (HTTP 422). */
  public static final class SnapshotIncompatibleException extends SimulationLifecycleException {
    public SnapshotIncompatibleException(String message) {
      super(message);
    }
  }

  /** Raised when snapshot checksum or structural integrity validation fails (HTTP 422). */
  public static final class SnapshotIntegrityException extends SimulationLifecycleException {
    public SnapshotIntegrityException(String message) {
      super(message);
    }

    public SnapshotIntegrityException(String message, Throwable cause) {
      super(message, cause);
    }
  }

  /** Raised when post-DB-commit restore fails or work runs under FAILED_RESTORE (HTTP 500). */
  public static final class SimulationRestoreFailedException extends SimulationLifecycleException {
    public SimulationRestoreFailedException(String message) {
      super(message);
    }

    public SimulationRestoreFailedException(String message, Throwable cause) {
      super(message, cause);
    }
  }
}
