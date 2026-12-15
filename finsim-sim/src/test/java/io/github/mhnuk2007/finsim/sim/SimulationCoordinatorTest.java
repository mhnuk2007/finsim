package io.github.mhnuk2007.finsim.sim;

import static org.assertj.core.api.Assertions.assertThat;
import static org.assertj.core.api.Assertions.assertThatThrownBy;

import io.github.mhnuk2007.finsim.sim.SimulationCoordinator.TransitionResult;
import io.github.mhnuk2007.finsim.sim.SimulationCoordinator.WorkPermit;
import io.github.mhnuk2007.finsim.sim.SimulationLifecycleExceptions.SimulationBusyException;
import io.github.mhnuk2007.finsim.sim.SimulationLifecycleExceptions.SimulationRestoreFailedException;
import io.github.mhnuk2007.finsim.sim.SimulationLifecycleExceptions.SnapshotIncompatibleException;
import io.github.mhnuk2007.finsim.sim.SimulationLifecycleExceptions.SnapshotIntegrityException;
import java.time.Clock;
import java.time.Duration;
import java.time.Instant;
import java.util.ArrayList;
import java.util.List;
import java.util.concurrent.CountDownLatch;
import java.util.concurrent.ExecutorService;
import java.util.concurrent.Executors;
import java.util.concurrent.Future;
import java.util.concurrent.TimeUnit;
import java.util.concurrent.atomic.AtomicBoolean;
import java.util.concurrent.atomic.AtomicInteger;
import org.junit.jupiter.api.Test;

class SimulationCoordinatorTest {

  private static final Instant T0 = Instant.parse("2026-01-01T00:00:00Z");

  private static final class FakeCounterParticipant implements SnapshotParticipant<Integer> {
    private record PreparedCounter(int targetValue) implements Prepared {}

    private int value;
    private boolean failPrepare;
    private boolean failCommit;
    private final List<String> events = new ArrayList<>();

    @Override
    public String id() {
      return "fake-counter";
    }

    @Override
    public int stateVersion() {
      return 1;
    }

    @Override
    public Integer capture() {
      return value;
    }

    @Override
    public Prepared prepareRestore(Integer state) {
      events.add("prepareRestore:" + state);
      if (failPrepare) {
        throw new SnapshotIntegrityException("Simulated prepare failure");
      }
      return new PreparedCounter(state);
    }

    @Override
    public Prepared prepareReset(SimulationResetContext context) {
      events.add("prepareReset:" + context.targetRunId());
      if (failPrepare) {
        throw new IllegalStateException("Simulated prepareReset failure");
      }
      return new PreparedCounter(0);
    }

    @Override
    public void commit(Prepared prepared) {
      events.add("commit:" + ((PreparedCounter) prepared).targetValue());
      if (failCommit) {
        throw new IllegalStateException("Simulated post-commit failure");
      }
      this.value = ((PreparedCounter) prepared).targetValue();
    }

    @Override
    public void abort(Prepared prepared) {
      events.add("abort:" + ((PreparedCounter) prepared).targetValue());
    }
  }

  @Test
  void capturesRestoresAndResetsClockFaultPrngsAndFakeParticipantDeterministically() {
    VirtualClock clock = VirtualClock.at(T0);
    FaultEvaluator faultEvaluator = new FaultEvaluator();
    FakeCounterParticipant counter = new FakeCounterParticipant();
    String bootId = "boot-1";

    SimulationCoordinator coordinator =
        new SimulationCoordinator(
            bootId,
            Duration.ofSeconds(2),
            List.of(
                new VirtualClockSnapshotParticipant(clock, bootId),
                new FaultEvaluatorSnapshotParticipant(faultEvaluator),
                counter),
            "run-1",
            Clock.systemUTC());

    FaultRule rule = new FaultRule("f1", "bank-b", FaultType.TIMEOUT, null, 0.5, null, 77L);
    AtomicInteger scheduledFired = new AtomicInteger();
    coordinator.runUnderSharedLock(
        () -> {
          clock.advanceBy(Duration.ofMinutes(10));
          clock.scheduleAfter(Duration.ofMinutes(5), 0, "expiry", scheduledFired::incrementAndGet);
          faultEvaluator.evaluate(List.of(rule), "bank-b");
          counter.value = 42;
        });

    CapturedSimulationSnapshot snap =
        coordinator.captureSnapshot("mid-run", "before advance", clock.now());

    // Capture expected deterministic PRNG sequence starting right after snapshot.
    List<Boolean> expectedFaultTail = new ArrayList<>();
    for (int i = 0; i < 10; i++) {
      expectedFaultTail.add(
          faultEvaluator.evaluate(List.of(rule), "bank-b").decision().triggered());
    }
    clock.advanceBy(Duration.ofMinutes(10));
    counter.value = 999;
    assertThat(scheduledFired.get()).isEqualTo(1);

    // Restore snapshot into run-2 and verify exact restoration.
    TransitionResult restored =
        coordinator.restore(snap, "run-2", targetRun -> assertThat(targetRun).isEqualTo("run-2"));
    assertThat(restored.simulationRunId()).isEqualTo("run-2");
    assertThat(restored.lifecycleState()).isEqualTo(SimulationLifecycleState.ACTIVE);
    assertThat(clock.now()).isEqualTo(T0.plus(Duration.ofMinutes(10)));
    assertThat(clock.pendingEventCount()).isEqualTo(1);
    assertThat(counter.value).isEqualTo(42);

    List<Boolean> replayedFaultTail = new ArrayList<>();
    for (int i = 0; i < 10; i++) {
      replayedFaultTail.add(
          faultEvaluator.evaluate(List.of(rule), "bank-b").decision().triggered());
    }
    assertThat(replayedFaultTail).isEqualTo(expectedFaultTail);

    clock.advanceBy(Duration.ofMinutes(5));
    assertThat(scheduledFired.get()).isEqualTo(2);

    // Reset baseline into run-3 clears clock events, PRNGs, and counter.
    ScheduledEventHandle staleHandle =
        clock.scheduleAfter(Duration.ofHours(1), 0, "stale", () -> {});
    TransitionResult resetResult =
        coordinator.reset(new SimulationResetContext("run-3", T0), targetRun -> {});
    assertThat(resetResult.simulationRunId()).isEqualTo("run-3");
    assertThat(resetResult.lifecycleState()).isEqualTo(SimulationLifecycleState.ACTIVE);
    assertThat(clock.now()).isEqualTo(T0);
    assertThat(clock.pendingEventCount()).isZero();
    assertThat(staleHandle.isCancelled()).isTrue();
    assertThat(faultEvaluator.snapshotState().prngStates()).isEmpty();
    assertThat(counter.value).isZero();
  }

  @Test
  void rejectsIncompatibleBootIdVersionOrMissingParticipantWithoutMutatingState() {
    VirtualClock clock = VirtualClock.at(T0);
    FakeCounterParticipant counter = new FakeCounterParticipant();
    counter.value = 10;

    SimulationCoordinator boot1 =
        new SimulationCoordinator(
            "boot-1",
            Duration.ofSeconds(1),
            List.of(new VirtualClockSnapshotParticipant(clock, "boot-1"), counter),
            "run-1",
            Clock.systemUTC());
    CapturedSimulationSnapshot snap1 = boot1.captureSnapshot("s1", null, clock.now());

    VirtualClock clock2 = VirtualClock.at(T0.plusSeconds(30));
    FakeCounterParticipant counter2 = new FakeCounterParticipant();
    counter2.value = 55;
    SimulationCoordinator boot2 =
        new SimulationCoordinator(
            "boot-2",
            Duration.ofSeconds(1),
            List.of(new VirtualClockSnapshotParticipant(clock2, "boot-2"), counter2),
            "run-x",
            Clock.systemUTC());

    assertThatThrownBy(() -> boot2.restore(snap1, "run-y", id -> {}))
        .isInstanceOf(SnapshotIncompatibleException.class);
    assertThat(boot2.status().lifecycleState()).isEqualTo(SimulationLifecycleState.ACTIVE);
    assertThat(boot2.status().activeRunId()).isEqualTo("run-x");
    assertThat(counter2.value).isEqualTo(55);
    assertThat(clock2.now()).isEqualTo(T0.plusSeconds(30));
  }

  @Test
  void preCommitFailureAbortsWithoutMutatingWhilePostCommitFailureEntersFailedRestoreUntilReset() {
    VirtualClock clock = VirtualClock.at(T0);
    FakeCounterParticipant counter = new FakeCounterParticipant();
    counter.value = 7;

    SimulationCoordinator coordinator =
        new SimulationCoordinator(
            "boot-1",
            Duration.ofSeconds(1),
            List.of(new VirtualClockSnapshotParticipant(clock, "boot-1"), counter),
            "run-1",
            Clock.systemUTC());

    CapturedSimulationSnapshot snap = coordinator.captureSnapshot("baseline", null, clock.now());
    counter.value = 12;
    clock.advanceBy(Duration.ofSeconds(20));

    // 1. Pre-commit failure in participant prepareRestore aborts without touching DB or live state.
    counter.failPrepare = true;
    AtomicBoolean dbExecuted = new AtomicBoolean(false);
    assertThatThrownBy(() -> coordinator.restore(snap, "run-2", id -> dbExecuted.set(true)))
        .isInstanceOf(SnapshotIntegrityException.class);
    assertThat(dbExecuted.get()).isFalse();
    assertThat(counter.events).containsExactly("prepareRestore:7");
    assertThat(coordinator.status().lifecycleState()).isEqualTo(SimulationLifecycleState.ACTIVE);
    assertThat(coordinator.status().activeRunId()).isEqualTo("run-1");
    assertThat(counter.value).isEqualTo(12);
    assertThat(clock.now()).isEqualTo(T0.plusSeconds(20));

    // 2. Pre-commit DB failure aborts prepared participants in reverse order and leaves ACTIVE
    // intact.
    counter.failPrepare = false;
    counter.events.clear();
    assertThatThrownBy(
            () ->
                coordinator.restore(
                    snap,
                    "run-2",
                    id -> {
                      throw new RuntimeException("DB tx rolled back");
                    }))
        .isInstanceOf(RuntimeException.class);
    assertThat(counter.events).containsExactly("prepareRestore:7", "abort:7");
    assertThat(coordinator.status().lifecycleState()).isEqualTo(SimulationLifecycleState.ACTIVE);
    assertThat(coordinator.status().activeRunId()).isEqualTo("run-1");
    assertThat(counter.value).isEqualTo(12);

    // 3. Post-commit failure during commit() enters FAILED_RESTORE and blocks work/capture/restore.
    counter.failCommit = true;
    assertThatThrownBy(() -> coordinator.restore(snap, "run-2", id -> {}))
        .isInstanceOf(SimulationRestoreFailedException.class);
    assertThat(coordinator.status().lifecycleState())
        .isEqualTo(SimulationLifecycleState.FAILED_RESTORE);
    assertThatThrownBy(coordinator::acquireWorkPermit)
        .isInstanceOf(SimulationRestoreFailedException.class);
    assertThatThrownBy(() -> coordinator.captureSnapshot("blocked", null, clock.now()))
        .isInstanceOf(SimulationRestoreFailedException.class);
    assertThatThrownBy(() -> coordinator.restore(snap, "run-3", id -> {}))
        .isInstanceOf(SimulationRestoreFailedException.class);

    // 4. Successful baseline reset recovers cleanly from FAILED_RESTORE back to ACTIVE.
    counter.failCommit = false;
    TransitionResult recovered =
        coordinator.reset(new SimulationResetContext("run-3", T0), id -> {});
    assertThat(recovered.lifecycleState()).isEqualTo(SimulationLifecycleState.ACTIVE);
    assertThat(recovered.simulationRunId()).isEqualTo("run-3");
    assertThat(counter.value).isZero();
    assertThat(clock.now()).isEqualTo(T0);
    try (WorkPermit permit = coordinator.acquireWorkPermit()) {
      assertThat(permit.simulationRunId()).isEqualTo("run-3");
    }
  }

  @Test
  void quiescenceRejectsNewWorkDuringDrainAndTimesOutCleanlyWhenInFlightExceedsBudget()
      throws Exception {
    VirtualClock clock = VirtualClock.at(T0);
    SimulationCoordinator coordinator =
        new SimulationCoordinator(
            "boot-1",
            Duration.ofMillis(60),
            List.of(new VirtualClockSnapshotParticipant(clock, "boot-1")),
            "run-1",
            Clock.systemUTC());

    // Holding permit beyond quiesceTimeout causes SIMULATION_BUSY without state corruption.
    try (WorkPermit held = coordinator.acquireWorkPermit()) {
      assertThat(held.simulationRunId()).isEqualTo("run-1");
      assertThatThrownBy(() -> coordinator.reset(new SimulationResetContext("run-2", T0), id -> {}))
          .isInstanceOf(SimulationBusyException.class);
      assertThat(coordinator.status().draining()).isFalse();
      assertThat(coordinator.status().lifecycleState()).isEqualTo(SimulationLifecycleState.ACTIVE);
    }

    // Permit finishes before timeout -> draining succeeds while concurrent new work gets
    // SIMULATION_BUSY.
    SimulationCoordinator slowerDrain =
        new SimulationCoordinator(
            "boot-1",
            Duration.ofSeconds(2),
            List.of(new VirtualClockSnapshotParticipant(clock, "boot-1")),
            "run-1",
            Clock.systemUTC());

    WorkPermit inFlight = slowerDrain.acquireWorkPermit();
    ExecutorService executor = Executors.newSingleThreadExecutor();
    try {
      Future<TransitionResult> resetFuture =
          executor.submit(
              () -> slowerDrain.reset(new SimulationResetContext("run-2", T0), id -> {}));

      // Wait briefly for coordinator to enter draining state.
      long deadline = System.nanoTime() + TimeUnit.SECONDS.toNanos(1);
      while (!slowerDrain.status().draining() && System.nanoTime() < deadline) {
        Thread.onSpinWait();
      }
      assertThat(slowerDrain.status().draining()).isTrue();
      assertThatThrownBy(slowerDrain::acquireWorkPermit)
          .isInstanceOf(SimulationBusyException.class);
      assertThatThrownBy(() -> slowerDrain.captureSnapshot("concurrent", null, clock.now()))
          .isInstanceOf(SimulationBusyException.class);

      inFlight.close();
      TransitionResult done = resetFuture.get(2, TimeUnit.SECONDS);
      assertThat(done.simulationRunId()).isEqualTo("run-2");
      assertThat(done.lifecycleState()).isEqualTo(SimulationLifecycleState.ACTIVE);
    } finally {
      executor.shutdownNow();
    }
  }

  @Test
  void concurrentClockAdvanceUnderSharedPermitAndLifecycleTransitionsNeverDeadlock()
      throws Exception {
    VirtualClock clock = VirtualClock.at(T0);
    FaultEvaluator evaluator = new FaultEvaluator();
    String bootId = "boot-concurrent";
    SimulationCoordinator coordinator =
        new SimulationCoordinator(
            bootId,
            Duration.ofSeconds(2),
            List.of(
                new VirtualClockSnapshotParticipant(clock, bootId),
                new FaultEvaluatorSnapshotParticipant(evaluator)),
            "run-0",
            Clock.systemUTC());

    CapturedSimulationSnapshot baselineSnap =
        coordinator.captureSnapshot("base", null, clock.now());

    int workers = 4;
    CountDownLatch start = new CountDownLatch(1);
    ExecutorService pool = Executors.newFixedThreadPool(workers + 1);
    try {
      List<Future<?>> futures = new ArrayList<>();
      for (int w = 0; w < workers; w++) {
        futures.add(
            pool.submit(
                () -> {
                  start.await();
                  for (int i = 0; i < 40; i++) {
                    try {
                      coordinator.runUnderSharedLock(() -> clock.advanceBy(Duration.ofSeconds(1)));
                    } catch (SimulationBusyException ignored) {
                      // Expected while exclusive lifecycle drain is active.
                    }
                  }
                  return null;
                }));
      }
      futures.add(
          pool.submit(
              () -> {
                start.await();
                for (int i = 1; i <= 10; i++) {
                  try {
                    coordinator.restore(baselineSnap, "run-" + i, id -> {});
                  } catch (SimulationBusyException ignored) {
                    // Acceptable if quiesce contended.
                  }
                }
                return null;
              }));

      start.countDown();
      for (Future<?> f : futures) {
        f.get(10, TimeUnit.SECONDS);
      }
      assertThat(coordinator.status().lifecycleState()).isEqualTo(SimulationLifecycleState.ACTIVE);
      assertThat(coordinator.status().inFlightOperations()).isZero();
    } finally {
      pool.shutdownNow();
    }
  }

  @Test
  void captureSnapshotCallbackHoldsExclusiveBoundary() throws Exception {
    VirtualClock clock = VirtualClock.at(T0);
    String bootId = "boot-cap-cb";
    SimulationCoordinator coordinator =
        new SimulationCoordinator(
            bootId,
            Duration.ofSeconds(1),
            List.of(new VirtualClockSnapshotParticipant(clock, bootId)),
            "run-0",
            Clock.systemUTC());

    CountDownLatch enteredCallback = new CountDownLatch(1);
    CountDownLatch releaseCallback = new CountDownLatch(1);
    ExecutorService pool = Executors.newSingleThreadExecutor();
    try {
      Future<String> future =
          pool.submit(
              () ->
                  coordinator.captureSnapshot(
                      "cb-snap",
                      null,
                      clock.now(),
                      captured -> {
                        enteredCallback.countDown();
                        try {
                          releaseCallback.await(5, TimeUnit.SECONDS);
                        } catch (InterruptedException ex) {
                          Thread.currentThread().interrupt();
                        }
                        return captured.snapshotId();
                      }));

      assertThat(enteredCallback.await(5, TimeUnit.SECONDS)).isTrue();
      assertThat(coordinator.status().draining()).isTrue();
      assertThatThrownBy(coordinator::acquireWorkPermit)
          .isInstanceOf(SimulationBusyException.class);

      releaseCallback.countDown();
      assertThat(future.get(5, TimeUnit.SECONDS)).startsWith("snap-");
      assertThat(coordinator.status().draining()).isFalse();
      try (WorkPermit permit = coordinator.acquireWorkPermit()) {
        assertThat(permit.simulationRunId()).isEqualTo("run-0");
      }
    } finally {
      releaseCallback.countDown();
      pool.shutdownNow();
    }
  }
}
