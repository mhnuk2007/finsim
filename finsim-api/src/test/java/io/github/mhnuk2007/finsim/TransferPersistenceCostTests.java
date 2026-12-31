package io.github.mhnuk2007.finsim;

import static org.assertj.core.api.Assertions.assertThat;
import static org.assertj.core.api.Assertions.assertThatThrownBy;
import static org.mockito.ArgumentMatchers.any;
import static org.mockito.ArgumentMatchers.anyString;
import static org.mockito.ArgumentMatchers.eq;
import static org.mockito.Mockito.doThrow;
import static org.mockito.Mockito.never;
import static org.mockito.Mockito.verify;
import static org.mockito.Mockito.when;

import io.github.mhnuk2007.finsim.authorization.AuthorizationDtos.AuthorizeRequest;
import io.github.mhnuk2007.finsim.authorization.AuthorizationService;
import io.github.mhnuk2007.finsim.core.StageEntry;
import io.github.mhnuk2007.finsim.core.Transfer;
import io.github.mhnuk2007.finsim.core.TransferState;
import io.github.mhnuk2007.finsim.transfer.TransferDtos.AccountRefDto;
import io.github.mhnuk2007.finsim.transfer.TransferDtos.CreateTransferRequest;
import io.github.mhnuk2007.finsim.transfer.TransferDtos.MoneyDto;
import io.github.mhnuk2007.finsim.transfer.TransferDtos.TraceEventDto;
import io.github.mhnuk2007.finsim.transfer.TransferService;
import io.github.mhnuk2007.finsim.transfer.internal.ParticipantClient;
import io.github.mhnuk2007.finsim.transfer.internal.ParticipantClient.LegRequestPayload;
import io.github.mhnuk2007.finsim.transfer.internal.ParticipantClient.LegResponsePayload;
import io.github.mhnuk2007.finsim.transfer.internal.ParticipantClient.PaymentCallOutcome;
import io.github.mhnuk2007.finsim.transfer.internal.TransferStageEntity;
import io.github.mhnuk2007.finsim.transfer.internal.TransferTraceRecorder;
import jakarta.persistence.EntityManagerFactory;
import java.util.ArrayList;
import java.util.List;
import java.util.Optional;
import java.util.UUID;
import java.util.concurrent.CompletableFuture;
import java.util.concurrent.CyclicBarrier;
import java.util.concurrent.TimeUnit;
import org.hibernate.SessionFactory;
import org.hibernate.stat.Statistics;
import org.junit.jupiter.api.BeforeEach;
import org.junit.jupiter.api.DisplayName;
import org.junit.jupiter.api.Test;
import org.springframework.beans.factory.annotation.Autowired;
import org.springframework.boot.test.context.SpringBootTest;
import org.springframework.context.annotation.Import;
import org.springframework.dao.DataAccessResourceFailureException;
import org.springframework.jdbc.core.JdbcTemplate;
import org.springframework.test.context.bean.override.mockito.MockitoBean;
import org.springframework.test.context.bean.override.mockito.MockitoSpyBean;
import org.springframework.transaction.support.TransactionSynchronizationManager;

/** Issue #326: what the stored history of a transfer costs, and that it survives a failure. */
@SpringBootTest(
    properties = {
      "spring.jpa.properties.hibernate.generate_statistics=true",
      "finsim.transfer.stale-in-progress-after=PT0S"
    })
@Import(TestcontainersConfiguration.class)
class TransferPersistenceCostTests {

  /** Read-only transactions count among the commits. */
  private record Cost(long statements, long commits, long stagesLoaded) {}

  @MockitoBean ParticipantClient participantClient;
  @MockitoSpyBean TransferTraceRecorder recorder;
  @Autowired TransferService transfers;
  @Autowired AuthorizationService authorizations;
  @Autowired EntityManagerFactory entityManagerFactory;
  @Autowired JdbcTemplate jdbc;

  @BeforeEach
  void banksAcceptEachLeg() {
    legsAnswer(PaymentCallOutcome.completed("ack"));
  }

  @Test
  @DisplayName("A payment stays within its budget of statements and commits")
  void paymentsStayWithinBudget() {
    assertCost(
        "clean", new Cost(34, 13, 0), () -> expect(TransferState.COMPLETED, transfer("USD")));
    assertCost(
        "rejected by FinSim",
        new Cost(15, 5, 0),
        () -> expect(TransferState.REJECTED, transfer("XYZ")));

    String key = key();
    transfer(key, "USD");
    assertCost(
        "duplicate",
        new Cost(3, 1, 4),
        () -> expect(TransferState.COMPLETED, transfer(key, "USD")));

    String authorization = authorize();
    assertCost(
        "capture", new Cost(36, 17, 0), () -> authorizations.capture(authorization, key(), null));

    legsAnswer(PaymentCallOutcome.rejected("AM04", "Insufficient funds"));
    assertCost(
        "rejected by the source",
        new Cost(26, 9, 0),
        () -> expect(TransferState.REJECTED, transfer("USD")));
  }

  @Test
  @DisplayName("Each resolution reads the history once, however long it has become")
  void resolutionReadsTheHistoryOnce() {
    String id = unknownTransfer();
    when(participantClient.queryLegStatus(any(), eq(id), eq("DEBIT")))
        .thenThrow(new IllegalStateException("bank is down"));

    for (int attempt = 1; attempt <= 10; attempt++) {
      int history = stages(id).size();
      assertCost(
          "resolution " + attempt,
          new Cost(12, 8, history),
          () -> expect(TransferState.UNKNOWN, transfers.resolveTransfer(id)));
      assertThat(stages(id)).hasSize(history + 1).endsWith("query_debit");
    }
    assertThat(events(id)).contains("debit_source IN_PROGRESS -> UNKNOWN");
  }

  @Test
  @DisplayName("Two resolutions at once store the stage of only one, and both keep their trace")
  void resolutionsAtOnceAppendOneStage() {
    String id = unknownTransfer();
    CyclicBarrier bothRead = new CyclicBarrier(2);
    when(participantClient.queryLegStatus(any(), eq(id), eq("DEBIT")))
        .thenAnswer(call -> answer(id, "DEBIT", "COMPLETED"));
    when(participantClient.queryLegStatus(any(), eq(id), eq("CREDIT")))
        .thenAnswer(
            call -> {
              bothRead.await(20, TimeUnit.SECONDS);
              return answer(id, "CREDIT", "ACCEPTED");
            });
    List<String> before = stages(id);

    CompletableFuture<Transfer> other =
        CompletableFuture.supplyAsync(() -> transfers.resolveTransfer(id));
    assertThat(transfers.resolveTransfer(id).getState()).isEqualTo(TransferState.UNKNOWN);
    assertThat(other.join().getState()).isEqualTo(TransferState.UNKNOWN);

    List<String> after = new ArrayList<>(before);
    after.add("query_credit");
    assertThat(stages(id)).isEqualTo(after);
    assertThat(events(id)).filteredOn("query_credit"::equals).hasSize(4);

    when(participantClient.queryLegStatus(any(), eq(id), eq("CREDIT")))
        .thenAnswer(call -> answer(id, "CREDIT", "COMPLETED"));
    assertThat(transfers.resolveTransfer(id).getState()).isEqualTo(TransferState.COMPLETED);
    after.add("resolve");
    assertThat(stages(id)).isEqualTo(after);
  }

  @Test
  @DisplayName("A failure in the middle of a group of events stores none of them")
  void failedGroupLeavesNoEvent() {
    String id = unknownTransfer();
    when(participantClient.queryLegStatus(any(), eq(id), eq("DEBIT"))).thenReturn(Optional.empty());
    doThrow(new DataAccessResourceFailureException("connection lost"))
        .doCallRealMethod()
        .when(recorder)
        .recordStateChange(eq(id), eq("resolve"), any(), any(), any());
    List<String> before = stages(id);

    assertThatThrownBy(() -> transfers.resolveTransfer(id))
        .isInstanceOf(DataAccessResourceFailureException.class);
    assertThat(transfers.getTransfer(id).getState()).isEqualTo(TransferState.UNKNOWN);
    assertThat(stages(id)).isEqualTo(before);
    assertThat(events(id)).contains("query_debit").doesNotContain("resolve");

    assertThat(transfers.resolveTransfer(id).getState()).isEqualTo(TransferState.REJECTED);
    assertThat(events(id))
        .contains("debit_source IN_PROGRESS -> UNKNOWN")
        .endsWith("resolve", "resolve UNKNOWN -> REJECTED")
        .containsOnlyOnce("resolve");
  }

  @Test
  @DisplayName(
      "A stop between the first save and its events leaves a transfer that can be resolved")
  void stopAfterTheFirstSaveIsRecoverable() {
    doThrow(new IllegalStateException("stopped"))
        .doCallRealMethod()
        .when(recorder)
        .recordStage(anyString(), eq("accepted"), any());
    String key = key();

    assertThatThrownBy(() -> transfer(key, "USD")).hasMessage("stopped");
    verify(participantClient, never()).applyLeg(any(), any(), any());
    String id =
        jdbc.queryForObject(
            "select id from transfers where idempotency_key = ?", String.class, key);
    assertThat(transfers.getTransfer(id).getState()).isEqualTo(TransferState.IN_PROGRESS);
    assertThat(stages(id)).containsExactly("created", "accepted", "debit_source");
    assertThat(events(id)).isEmpty();

    when(participantClient.queryLegStatus(any(), eq(id), eq("DEBIT"))).thenReturn(Optional.empty());
    assertThat(transfers.resolveTransfer(id).getState()).isEqualTo(TransferState.REJECTED);
    assertThat(stages(id))
        .containsExactly("created", "accepted", "debit_source", "stale_recovery", "resolve");
    assertThat(events(id))
        .startsWith("stale_recovery", "stale_recovery IN_PROGRESS -> UNKNOWN")
        .endsWith("resolve", "resolve UNKNOWN -> REJECTED");
  }

  private void assertCost(String operation, Cost budget, Runnable action) {
    Statistics statistics = entityManagerFactory.unwrap(SessionFactory.class).getStatistics();
    statistics.clear();
    action.run();
    Cost cost =
        new Cost(
            statistics.getPrepareStatementCount(),
            statistics.getSuccessfulTransactionCount(),
            statistics.getEntityStatistics(TransferStageEntity.class.getName()).getLoadCount());
    assertThat(cost)
        .as(operation)
        .satisfies(
            c -> assertThat(c.statements()).isLessThanOrEqualTo(budget.statements()),
            c -> assertThat(c.commits()).isLessThanOrEqualTo(budget.commits()),
            c -> assertThat(c.stagesLoaded()).isLessThanOrEqualTo(budget.stagesLoaded()));
  }

  private static void expect(TransferState state, Transfer transfer) {
    assertThat(transfer.getState()).isEqualTo(state);
  }

  private void legsAnswer(PaymentCallOutcome outcome) {
    when(participantClient.applyLeg(any(), any(), any(LegRequestPayload.class)))
        .thenAnswer(
            call -> {
              assertNoTransaction();
              return outcome;
            });
  }

  private static Optional<LegResponsePayload> answer(String id, String leg, String status) {
    assertNoTransaction();
    return Optional.of(new LegResponsePayload(id, leg, status, null, "ack", "SYNTHETIC"));
  }

  private static void assertNoTransaction() {
    assertThat(TransactionSynchronizationManager.isActualTransactionActive()).isFalse();
  }

  private String unknownTransfer() {
    legsAnswer(PaymentCallOutcome.timedOut("no answer"));
    Transfer transfer = transfer("USD");
    expect(TransferState.UNKNOWN, transfer);
    return transfer.getId();
  }

  private Transfer transfer(String currency) {
    return transfer(key(), currency);
  }

  private Transfer transfer(String key, String currency) {
    return transfers
        .executeTransfer(
            "sandbox",
            key,
            new CreateTransferRequest(
                new AccountRefDto("bank-a", "ACC-1"),
                new AccountRefDto("bank-b", "ACC-2"),
                new MoneyDto("1.00", currency),
                "PERSISTENCE-COST"))
        .transfer();
  }

  private String authorize() {
    return authorizations
        .authorize(
            key(),
            new AuthorizeRequest(
                "sandbox",
                new AccountRefDto("bank-a", "ACC-1"),
                new AccountRefDto("bank-b", "ACC-2"),
                new MoneyDto("1.00", "USD"),
                "PT2H",
                null))
        .authorization()
        .authorizationId();
  }

  private static String key() {
    return "persistence-cost-" + UUID.randomUUID();
  }

  private List<String> stages(String id) {
    return transfers.getTransfer(id).getStageHistory().stream().map(StageEntry::stage).toList();
  }

  /** The stage of each event in order, and for a change of state the two states too. */
  private List<String> events(String id) {
    return transfers.getTrace(id).events().stream()
        .map(TransferPersistenceCostTests::describe)
        .toList();
  }

  private static String describe(TraceEventDto event) {
    return event.toState() == null
        ? event.stage()
        : "%s %s -> %s".formatted(event.stage(), event.fromState(), event.toState());
  }
}
