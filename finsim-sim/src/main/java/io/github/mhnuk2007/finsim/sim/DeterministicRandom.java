package io.github.mhnuk2007.finsim.sim;

import java.util.Objects;
import java.util.Random;

/** Deterministic pseudo-random number generator for reproducible fault evaluation. */
public final class DeterministicRandom {

  /** Immutable PRNG cursor capturing seed and draw count for snapshot/restore. */
  public record State(long seed, long drawIndex) {
    public State {
      if (drawIndex < 0) {
        throw new IllegalArgumentException("drawIndex must not be negative: " + drawIndex);
      }
    }
  }

  private static final Random SEED_GENERATOR = new Random();

  private final long seed;
  private final Random random;
  private long drawIndex;

  public DeterministicRandom(Long seed) {
    this.seed = seed != null ? seed : nextGeneratedSeed();
    this.random = new Random(this.seed);
    this.drawIndex = 0L;
  }

  private DeterministicRandom(long seed, long drawIndex) {
    this.seed = seed;
    this.random = new Random(seed);
    for (long i = 0; i < drawIndex; i++) {
      this.random.nextDouble();
    }
    this.drawIndex = drawIndex;
  }

  private static long nextGeneratedSeed() {
    synchronized (SEED_GENERATOR) {
      return SEED_GENERATOR.nextLong();
    }
  }

  /** Reconstructs a PRNG positioned at the captured {@code (seed, drawIndex)}. */
  public static DeterministicRandom fromState(State state) {
    Objects.requireNonNull(state, "state must not be null");
    return new DeterministicRandom(state.seed(), state.drawIndex());
  }

  public synchronized double nextDouble() {
    drawIndex++;
    return random.nextDouble();
  }

  public synchronized int nextInt(int bound) {
    drawIndex++;
    return random.nextInt(bound);
  }

  public long seed() {
    return seed;
  }

  public synchronized long drawIndex() {
    return drawIndex;
  }

  /** Captures an immutable snapshot of this PRNG's seed and current draw offset. */
  public synchronized State snapshotState() {
    return new State(seed, drawIndex);
  }
}
