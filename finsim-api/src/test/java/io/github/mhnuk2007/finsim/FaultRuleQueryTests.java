package io.github.mhnuk2007.finsim;

import static org.assertj.core.api.Assertions.assertThat;

import io.github.mhnuk2007.finsim.faults.FaultRuleDto;
import io.github.mhnuk2007.finsim.faults.FaultService;
import io.github.mhnuk2007.finsim.faults.internal.FaultRuleEntity;
import io.github.mhnuk2007.finsim.faults.internal.FaultRuleRepository;
import io.github.mhnuk2007.finsim.sim.FaultBehavior;
import io.github.mhnuk2007.finsim.sim.FaultEvaluator;
import io.github.mhnuk2007.finsim.sim.FaultType;
import jakarta.persistence.EntityManagerFactory;
import java.time.Instant;
import java.util.ArrayList;
import java.util.Arrays;
import java.util.List;
import java.util.Locale;
import java.util.concurrent.CompletableFuture;
import java.util.concurrent.CyclicBarrier;
import java.util.concurrent.TimeUnit;
import java.util.function.Supplier;
import java.util.stream.IntStream;
import java.util.stream.Stream;
import org.hibernate.SessionFactory;
import org.junit.jupiter.api.AfterEach;
import org.junit.jupiter.api.BeforeEach;
import org.junit.jupiter.api.DisplayName;
import org.junit.jupiter.api.Test;
import org.junit.jupiter.params.ParameterizedTest;
import org.junit.jupiter.params.provider.Arguments;
import org.junit.jupiter.params.provider.MethodSource;
import org.springframework.beans.factory.annotation.Autowired;
import org.springframework.boot.test.context.SpringBootTest;
import org.springframework.context.annotation.Import;

/** Issue #566: an outbound call loads only the rules that can still trigger. */
@SpringBootTest
@Import(TestcontainersConfiguration.class)
class FaultRuleQueryTests {

  private static final String BANK = "bank-566";
  private static final int CALLERS = 4;

  private record Step(String winner, FaultEvaluator.SnapshotState draws, List<FaultRuleDto> left) {}

  @Autowired FaultService faults;
  @Autowired FaultRuleRepository repository;
  @Autowired EntityManagerFactory entityManagerFactory;

  @BeforeEach
  @AfterEach
  void clear() {
    faults.clearAll();
  }

  static Stream<Arguments> histories() {
    return Stream.of(
        Arguments.of("unlimited", Arrays.asList(null, null), 2, "rule-0"),
        Arguments.of("positive", Arrays.asList(2, 1), 2, "rule-0"),
        Arguments.of("used up", Arrays.asList(0, 0), 0, null),
        Arguments.of("mixed", Arrays.asList(0, null, 0, 3), 2, "rule-1"));
  }

  @ParameterizedTest(name = "{0}")
  @MethodSource("histories")
  @DisplayName("Used-up rules are not loaded, and stay in the table")
  void onlyRulesWithUsesLeftAreLoaded(
      String history, List<Integer> counts, int active, String winner) {
    List<FaultRuleEntity> rules = new ArrayList<>();
    for (int i = 0; i < counts.size(); i++) {
      rules.add(
          rule("rule-" + i, BANK.toUpperCase(Locale.ROOT), 1.0, counts.get(i), null, null, i));
    }
    rules.add(rule("elsewhere", "bank-other", 1.0, null, null, null, -1));
    repository.saveAll(rules);

    assertThat(rulesLoadedBy(() -> call("DEBIT"), winner)).isEqualTo(active);

    assertThat(repository.findInRegistrationOrder()).hasSize(counts.size() + 1);
    assertThat(faults.listActive()).hasSize(active + 1).isEqualTo(faults.snapshotActiveRules());
  }

  @Test
  @DisplayName("Used-up rules between the others change no decision, draw or count")
  void usedUpRulesChangeNothing() {
    // The two rules in the middle share a position, so that their IDs decide.
    List<FaultRuleEntity> active =
        List.of(
            rule("z-staged", BANK, 0.5, 2, 42L, "DEBIT", 1),
            rule("b-tied", BANK.toUpperCase(Locale.ROOT), 0.5, null, 7L, null, 3),
            rule("a-tied", BANK, 0.5, 3, 11L, null, 3),
            rule("0-last", BANK, 1.0, null, null, "CREDIT", 5));
    List<Step> expected = replay(active);

    List<FaultRuleEntity> withUsedUp = new ArrayList<>(active);
    for (int position = 0; position <= 6; position++) {
      withUsedUp.add(rule("used-up-" + position, BANK, 1.0, 0, 5L, null, position));
    }

    assertThat(expected).extracting(Step::winner).contains("z-staged", "b-tied", "a-tied");
    assertThat(replay(withUsedUp)).isEqualTo(expected);
  }

  @Test
  @DisplayName("One of several calls at once gets the last use, and it can be used once it is back")
  void lastUseIsTakenOnceAndComesBack() {
    repository.saveAll(
        List.of(
            rule("used-up", BANK, 1.0, 0, null, null, 1),
            rule("last-use", BANK, 1.0, 1, null, null, 2)));

    for (int round = 0; round < 3; round++) {
      assertThat(callAtOnce(false)).containsExactly("last-use");
    }
    assertThat(callAtOnce(true)).containsExactly("last-use");

    assertThat(callAtOnce(true)).isEmpty();
    assertThat(rulesLoadedBy(() -> call("DEBIT"), null)).isZero();
  }

  /** The winners among calls that start together. Unless kept, each use is given back after all. */
  private List<String> callAtOnce(boolean keep) {
    CyclicBarrier together = new CyclicBarrier(CALLERS);
    var calls =
        IntStream.range(0, CALLERS)
            .mapToObj(
                i ->
                    CompletableFuture.supplyAsync(
                        () -> {
                          try (var ignored = faults.trackUses()) {
                            await(together);
                            String winner = call("DEBIT");
                            await(together);
                            if (keep) {
                              faults.confirmUses();
                            }
                            return winner == null ? "" : winner;
                          }
                        },
                        task -> new Thread(task).start()))
            .toList();
    return calls.stream().map(CompletableFuture::join).filter(w -> !w.isEmpty()).toList();
  }

  private static void await(CyclicBarrier barrier) {
    try {
      barrier.await(20, TimeUnit.SECONDS);
    } catch (Exception ex) {
      throw new IllegalStateException(ex);
    }
  }

  private List<Step> replay(List<FaultRuleEntity> rules) {
    faults.clearAll();
    repository.saveAll(rules);
    List<Step> steps = new ArrayList<>();
    for (int i = 0; i < 16; i++) {
      String winner = call(i % 2 == 0 ? "debit_source" : "credit_destination");
      steps.add(new Step(winner, faults.evaluator().snapshotState(), faults.listActive()));
    }
    return steps;
  }

  private String call(String stage) {
    var decision = faults.evaluateOutboundCall(BANK, stage);
    return decision.triggered() ? decision.matchedRule().faultId() : null;
  }

  private long rulesLoadedBy(Supplier<String> call, String expectedWinner) {
    var statistics = entityManagerFactory.unwrap(SessionFactory.class).getStatistics();
    boolean wasEnabled = statistics.isStatisticsEnabled();
    statistics.setStatisticsEnabled(true);
    try {
      statistics.clear();
      assertThat(call.get()).isEqualTo(expectedWinner);
      return statistics.getEntityStatistics(FaultRuleEntity.class.getName()).getLoadCount();
    } finally {
      statistics.setStatisticsEnabled(wasEnabled);
    }
  }

  private static FaultRuleEntity rule(
      String id,
      String target,
      double probability,
      Integer remaining,
      Long seed,
      String stage,
      long position) {
    return new FaultRuleEntity(
        id,
        target,
        FaultType.TIMEOUT,
        null,
        probability,
        remaining,
        seed,
        stage,
        FaultBehavior.BEFORE_PROCESSING,
        Instant.EPOCH,
        position);
  }
}
