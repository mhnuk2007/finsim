package io.github.mhnuk2007.finsim.sim;

import static org.assertj.core.api.Assertions.assertThat;

import com.fasterxml.jackson.databind.JsonNode;
import com.fasterxml.jackson.databind.ObjectMapper;
import io.github.mhnuk2007.finsim.sim.ScenarioDefinition.AccountEndpoint;
import io.github.mhnuk2007.finsim.sim.ScenarioDefinition.AccountSpec;
import io.github.mhnuk2007.finsim.sim.ScenarioDefinition.AssertionsSpec;
import io.github.mhnuk2007.finsim.sim.ScenarioDefinition.BalanceAssertion;
import io.github.mhnuk2007.finsim.sim.ScenarioDefinition.FaultRuleSpec;
import io.github.mhnuk2007.finsim.sim.ScenarioDefinition.ParticipantSpec;
import io.github.mhnuk2007.finsim.sim.ScenarioDefinition.StepAction;
import io.github.mhnuk2007.finsim.sim.ScenarioDefinition.StepSpec;
import io.github.mhnuk2007.finsim.sim.ScenarioExecutor.StepOutcome;
import io.github.mhnuk2007.finsim.sim.ScenarioRunner.ReplayReport;
import java.io.IOException;
import java.math.BigDecimal;
import java.nio.file.Files;
import java.nio.file.Path;
import java.util.ArrayList;
import java.util.LinkedHashMap;
import java.util.List;
import java.util.Map;
import java.util.Optional;
import java.util.concurrent.atomic.AtomicBoolean;
import java.util.concurrent.atomic.AtomicInteger;
import org.junit.jupiter.api.Test;

class Adr0001FourCaseRecoveryFixtureTest {

  private static final ObjectMapper MAPPER = new ObjectMapper();

  private static JsonNode loadSharedFixture() throws IOException {
    Path direct = Path.of("contract/fixtures/adr0001-unknown-recovery-cases.json");
    Path parent = Path.of("../contract/fixtures/adr0001-unknown-recovery-cases.json");
    Path resolved = Files.exists(direct) ? direct : parent;
    return MAPPER.readTree(resolved.toFile());
  }

  @Test
  void runsSharedFourCaseFixtureDeterministicallyWithOrderedStatusCallsAndReplayIdempotency()
      throws Exception {
    JsonNode root = loadSharedFixture();
    String network = root.path("network").asText();
    JsonNode transferNode = root.path("transfer");
    String fromAccount =
        transferNode.path("from").path("institutionId").asText()
            + ":"
            + transferNode.path("from").path("accountReference").asText();
    String toAccount =
        transferNode.path("to").path("institutionId").asText()
            + ":"
            + transferNode.path("to").path("accountReference").asText();
    BigDecimal amount = new BigDecimal(transferNode.path("money").path("amount").asText());
    String currency = transferNode.path("money").path("currency").asText();
    String reference = transferNode.path("reference").asText();
    BigDecimal initialA =
        new BigDecimal(root.path("initialBalances").path("bank-a:ACC-1").asText());
    BigDecimal initialB =
        new BigDecimal(root.path("initialBalances").path("bank-b:ACC-2").asText());

    for (JsonNode testCase : root.path("cases")) {
      String caseId = testCase.path("id").asText();
      JsonNode faultNode = testCase.path("fault");
      JsonNode initialNode = testCase.path("initialTransfer");
      JsonNode resolveNode = testCase.path("resolve");

      String txId = "tx-301-" + caseId;
      String idemKey = "idem-301-" + caseId;

      List<BalanceAssertion> finalBalanceAssertions = new ArrayList<>();
      resolveNode
          .path("expectedBalances")
          .fields()
          .forEachRemaining(
              e ->
                  finalBalanceAssertions.add(
                      new BalanceAssertion(
                          AccountEndpoint.parse(e.getKey(), "account"),
                          new BigDecimal(e.getValue().asText()))));

      ScenarioDefinition scenario =
          new ScenarioDefinition(
              ScenarioDefinition.SUPPORTED_VERSION,
              "adr0001-" + caseId,
              caseId,
              network,
              301L,
              List.of(
                  new ParticipantSpec(
                      "bank-a", List.of(new AccountSpec("ACC-1", initialA, currency, false))),
                  new ParticipantSpec(
                      "bank-b", List.of(new AccountSpec("ACC-2", initialB, currency, false)))),
              List.of(
                  new FaultRuleSpec(
                      "flt-" + caseId,
                      faultNode.path("target").asText(),
                      faultNode.path("stage").asText(),
                      FaultType.valueOf(faultNode.path("type").asText()),
                      FaultBehavior.valueOf(faultNode.path("behavior").asText()),
                      null,
                      new BigDecimal(faultNode.path("probability").asText("1.0")),
                      faultNode.path("times").asInt(),
                      null)),
              List.of(
                  new StepSpec(
                      1,
                      StepAction.TRANSFER,
                      txId,
                      idemKey,
                      null,
                      AccountEndpoint.parse(fromAccount, "from"),
                      AccountEndpoint.parse(toAccount, "to"),
                      amount,
                      currency,
                      reference,
                      initialNode.path("state").asText(),
                      initialNode.path("pendingAction").asText(),
                      null),
                  new StepSpec(
                      2,
                      StepAction.RESOLVE,
                      txId,
                      null,
                      1,
                      null,
                      null,
                      null,
                      null,
                      null,
                      resolveNode.path("expectedState").asText(),
                      resolveNode.path("expectedPendingAction").asText(),
                      resolveNode.path("expectedReasonCode").isNull()
                          ? null
                          : resolveNode.path("expectedReasonCode").asText())),
              new AssertionsSpec(finalBalanceAssertions, null));

      AtomicInteger debits = new AtomicInteger();
      AtomicInteger credits = new AtomicInteger();
      AtomicInteger reversals = new AtomicInteger();
      List<String> resolveStatusCalls = new ArrayList<>();

      ScenarioRunner runner =
          new ScenarioRunner(
              () -> {
                debits.set(0);
                credits.set(0);
                reversals.set(0);
                resolveStatusCalls.clear();
                InMemoryScenarioEnvironment delegate = new InMemoryScenarioEnvironment();
                return new TrackingExecutor(
                    delegate, debits, credits, reversals, resolveStatusCalls);
              });

      ReplayReport report = runner.runWithReplayVerification(scenario);
      assertThat(report.passed()).as("case %s replay report", caseId).isTrue();
      assertThat(report.initialRun().steps()).hasSize(2);

      // Assert initial state before resolve
      StepOutcome step1 = report.initialRun().steps().get(0);
      assertThat(step1.state()).as(caseId).isEqualTo(initialNode.path("state").asText());
      assertThat(step1.pendingAction())
          .as(caseId)
          .isEqualTo(initialNode.path("pendingAction").asText());

      // Assert terminal state after resolve
      StepOutcome step2 = report.initialRun().steps().get(1);
      assertThat(step2.state()).as(caseId).isEqualTo(resolveNode.path("expectedState").asText());
      assertThat(step2.pendingAction())
          .as(caseId)
          .isEqualTo(resolveNode.path("expectedPendingAction").asText());
      assertThat(step2.needsManualReview())
          .as(caseId)
          .isEqualTo(resolveNode.path("expectedNeedsManualReview").asBoolean());
      if (resolveNode.path("expectedReasonCode").isNull()) {
        assertThat(step2.reasonCode()).as(caseId).isNull();
      } else {
        assertThat(step2.reasonCode())
            .as(caseId)
            .isEqualTo(resolveNode.path("expectedReasonCode").asText());
      }

      // Assert exact ordered status calls
      List<String> expectedCalls = new ArrayList<>();
      for (JsonNode c : resolveNode.path("expectedStatusCalls")) {
        expectedCalls.add(
            c.path("target").asText()
                + ":"
                + c.path("leg").asText()
                + ":"
                + c.path("httpStatus").asInt());
      }
      assertThat(resolveStatusCalls)
          .as("ordered status calls for %s", caseId)
          .containsExactlyElementsOf(expectedCalls);

      // Assert whether CREDIT was re-sent on RESOLVE
      long resolveCreditPosts =
          report.initialRun().rawTrace().stream()
              .filter(
                  e ->
                      "OUTBOUND_CALL".equals(e.kind())
                          && "POST".equals(e.httpMethod())
                          && "resolve_credit".equals(e.stage()))
              .count();
      assertThat(resolveCreditPosts)
          .as("resolve_credit resend count for %s", caseId)
          .isEqualTo(resolveNode.path("expectedResentCredit").asBoolean() ? 1L : 0L);

      // Assert one financial effect per successful leg
      JsonNode effectsNode = resolveNode.path("expectedEffects");
      assertThat(debits.get())
          .as("debit count for %s", caseId)
          .isEqualTo(effectsNode.path("debitCount").asInt());
      assertThat(credits.get())
          .as("credit count for %s", caseId)
          .isEqualTo(effectsNode.path("creditCount").asInt());
      assertThat(reversals.get())
          .as("reversal count for %s", caseId)
          .isEqualTo(effectsNode.path("reversalCount").asInt());

      // Assert key replay after terminal resolution preserves transactionId & exact balances
      InMemoryScenarioEnvironment replayCheckEnv = new InMemoryScenarioEnvironment();
      replayCheckEnv.initialize(scenario);
      replayCheckEnv.executeTransfer(scenario.steps().get(0), txId, idemKey);
      replayCheckEnv.executeResolve(scenario.steps().get(1), txId);
      StepOutcome replayStep =
          replayCheckEnv.executeTransfer(scenario.steps().get(0), txId + "-ignored", idemKey);
      assertThat(replayStep.transactionId()).isEqualTo(txId);
      assertThat(replayStep.state()).isEqualTo(resolveNode.path("expectedState").asText());
      resolveNode
          .path("expectedBalances")
          .fields()
          .forEachRemaining(
              e ->
                  assertThat(replayCheckEnv.balances().get(e.getKey()))
                      .isEqualByComparingTo(e.getValue().asText()));
    }
  }

  @Test
  void coversPendingAndUnavailableStatusExplicitRefusalAndLostReversalReply() {
    BigDecimal initialA = new BigDecimal("1000.00");
    BigDecimal initialB = new BigDecimal("500.00");
    AtomicBoolean queryUnavailable = new AtomicBoolean(true);
    AtomicBoolean creditAcceptedPending = new AtomicBoolean(true);

    Map<String, BigDecimal> balances = new LinkedHashMap<>();
    balances.put("bank-a:ACC-1", initialA);
    balances.put("bank-b:ACC-2", initialB);

    // 1. Unavailable debit status query + ACCEPTED credit status query stay UNKNOWN before
    // completing
    BaseScenarioExecutor pendingExecutor =
        new BaseScenarioExecutor() {
          private final Map<String, Map<String, Object>> applied = new LinkedHashMap<>();

          @Override
          protected void onInitialize(ScenarioDefinition scenario) {
            applied.clear();
          }

          @Override
          protected LegDispatchResult dispatchPaymentLeg(
              String targetInstitution,
              String idempotencyKey,
              Map<String, Object> payload,
              boolean sleepOnDelay,
              int delayMs) {
            String txId = String.valueOf(payload.get("transactionId"));
            String dir = String.valueOf(payload.get("direction"));
            applied.put(
                targetInstitution + ":" + txId + ":" + dir,
                Map.of(
                    "transactionId",
                    txId,
                    "direction",
                    dir,
                    "status",
                    "COMPLETED",
                    "provenance",
                    "SYNTHETIC"));
            return LegDispatchResult.completed("ref-" + idempotencyKey);
          }

          @Override
          protected void onDebitConfirmed(
              String institutionId, String accountReference, BigDecimal amount) {
            balances.computeIfPresent(
                institutionId + ":" + accountReference, (k, v) -> v.subtract(amount));
          }

          @Override
          protected void onCreditConfirmed(
              String institutionId, String accountReference, BigDecimal amount) {
            balances.computeIfPresent(
                institutionId + ":" + accountReference, (k, v) -> v.add(amount));
          }

          @Override
          protected String paymentEndpointForTrace(String targetInstitution) {
            return "/finsim/v1/payments";
          }

          @Override
          protected String statusEndpointForTrace(
              String targetInstitution, String transactionId, String direction) {
            return "/finsim/v1/payments/" + transactionId + "?leg=" + direction;
          }

          @Override
          protected Optional<LegQueryResult> fetchLegStatus(
              String targetInstitution, String transactionId, String direction) {
            if ("bank-a".equals(targetInstitution) && queryUnavailable.get()) {
              throw new LegQueryFailedException("status endpoint unavailable");
            }
            if ("bank-b".equals(targetInstitution) && creditAcceptedPending.get()) {
              Map<String, Object> raw =
                  Map.of(
                      "transactionId",
                      transactionId,
                      "direction",
                      direction,
                      "status",
                      "ACCEPTED",
                      "provenance",
                      "SYNTHETIC");
              return Optional.of(new LegQueryResult("ACCEPTED", null, null, raw));
            }
            Map<String, Object> rec =
                applied.get(targetInstitution + ":" + transactionId + ":" + direction);
            if (rec == null) {
              return Optional.empty();
            }
            return Optional.of(new LegQueryResult("COMPLETED", null, "ref", rec));
          }

          @Override
          public Map<String, BigDecimal> balances() {
            return balances;
          }
        };

    ScenarioDefinition pendingScenario =
        new ScenarioDefinition(
            ScenarioDefinition.SUPPORTED_VERSION,
            "pending-unavailable",
            null,
            "sandbox",
            301L,
            List.of(
                new ParticipantSpec(
                    "bank-a", List.of(new AccountSpec("ACC-1", initialA, "USD", false))),
                new ParticipantSpec(
                    "bank-b", List.of(new AccountSpec("ACC-2", initialB, "USD", false)))),
            List.of(
                new FaultRuleSpec(
                    "lost-debit",
                    "bank-a",
                    "DEBIT",
                    FaultType.TIMEOUT,
                    FaultBehavior.RESPONSE_LOST_AFTER_PROCESSING,
                    null,
                    BigDecimal.ONE,
                    1,
                    null)),
            List.of(
                new StepSpec(
                    1,
                    StepAction.TRANSFER,
                    "tx-pending-301",
                    "idem-pending-301",
                    null,
                    AccountEndpoint.parse("bank-a:ACC-1", "from"),
                    AccountEndpoint.parse("bank-b:ACC-2", "to"),
                    new BigDecimal("100.00"),
                    "USD",
                    "PENDING-TEST",
                    null,
                    null,
                    null),
                new StepSpec(
                    2,
                    StepAction.RESOLVE,
                    "tx-pending-301",
                    null,
                    1,
                    null,
                    null,
                    null,
                    null,
                    null,
                    null,
                    null,
                    null)),
            AssertionsSpec.empty());

    pendingExecutor.initialize(pendingScenario);
    StepOutcome initial =
        pendingExecutor.executeTransfer(
            pendingScenario.steps().get(0), "tx-pending-301", "idem-pending-301");
    assertThat(initial.state()).isEqualTo("UNKNOWN");

    StepOutcome duringUnavailable =
        pendingExecutor.executeResolve(pendingScenario.steps().get(1), "tx-pending-301");
    assertThat(duringUnavailable.state()).isEqualTo("UNKNOWN");

    queryUnavailable.set(false);
    StepOutcome duringAccepted =
        pendingExecutor.executeResolve(pendingScenario.steps().get(1), "tx-pending-301");
    assertThat(duringAccepted.state()).isEqualTo("UNKNOWN");
    assertThat(duringAccepted.pendingAction()).isEqualTo("RETRY_CREDIT");
    assertThat(balances.get("bank-b:ACC-2")).isEqualByComparingTo("500.00");

    creditAcceptedPending.set(false);
    StepOutcome completed =
        pendingExecutor.executeResolve(pendingScenario.steps().get(1), "tx-pending-301");
    assertThat(completed.state()).isEqualTo("COMPLETED");
    assertThat(completed.pendingAction()).isEqualTo("NONE");
    assertThat(balances.get("bank-a:ACC-1")).isEqualByComparingTo("900.00");
    assertThat(balances.get("bank-b:ACC-2")).isEqualByComparingTo("600.00");

    // 2. Explicit credit refusal (ACC-CLOSED AC04) after lost debit ACK + lost reversal ACK
    ScenarioDefinition lostRevScenario =
        new ScenarioDefinition(
            ScenarioDefinition.SUPPORTED_VERSION,
            "lost-rev-after-debit-lost-ack",
            null,
            "sandbox",
            302L,
            List.of(
                new ParticipantSpec(
                    "bank-a", List.of(new AccountSpec("ACC-1", initialA, "USD", false))),
                new ParticipantSpec(
                    "bank-b",
                    List.of(new AccountSpec("ACC-CLOSED", BigDecimal.ZERO, "USD", true)))),
            List.of(
                new FaultRuleSpec(
                    "lost-debit",
                    "bank-a",
                    "DEBIT",
                    FaultType.TIMEOUT,
                    FaultBehavior.RESPONSE_LOST_AFTER_PROCESSING,
                    null,
                    BigDecimal.ONE,
                    1,
                    null),
                new FaultRuleSpec(
                    "lost-rev",
                    "bank-a",
                    "REVERSAL",
                    FaultType.TIMEOUT,
                    FaultBehavior.RESPONSE_LOST_AFTER_PROCESSING,
                    null,
                    BigDecimal.ONE,
                    1,
                    null)),
            List.of(
                new StepSpec(
                    1,
                    StepAction.TRANSFER,
                    "tx-rev-301",
                    "idem-rev-301",
                    null,
                    AccountEndpoint.parse("bank-a:ACC-1", "from"),
                    AccountEndpoint.parse("bank-b:ACC-CLOSED", "to"),
                    new BigDecimal("100.00"),
                    "USD",
                    "REV-TEST",
                    null,
                    null,
                    null),
                new StepSpec(
                    2,
                    StepAction.RESOLVE,
                    "tx-rev-301",
                    null,
                    1,
                    null,
                    null,
                    null,
                    null,
                    null,
                    null,
                    null,
                    null)),
            AssertionsSpec.empty());

    InMemoryScenarioEnvironment revEnv = new InMemoryScenarioEnvironment();
    revEnv.initialize(lostRevScenario);
    StepOutcome s1 =
        revEnv.executeTransfer(lostRevScenario.steps().get(0), "tx-rev-301", "idem-rev-301");
    assertThat(s1.state()).isEqualTo("UNKNOWN");

    StepOutcome s2 = revEnv.executeResolve(lostRevScenario.steps().get(1), "tx-rev-301");
    assertThat(s2.state()).isEqualTo("UNKNOWN");
    assertThat(s2.pendingAction()).isEqualTo("REVERSE_DEBIT");

    // Second resolve queries <txId>-rev?leg=CREDIT -> 200 COMPLETED -> settles without refunding
    // twice
    StepOutcome s3 = revEnv.executeResolve(lostRevScenario.steps().get(1), "tx-rev-301");
    assertThat(s3.state()).isEqualTo("REJECTED");
    assertThat(s3.reasonCode()).isEqualTo("AC04");
    assertThat(s3.pendingAction()).isEqualTo("NONE");
    assertThat(revEnv.balances().get("bank-a:ACC-1")).isEqualByComparingTo("1000.00");
  }

  private static final class TrackingExecutor extends BaseScenarioExecutor {
    private final InMemoryScenarioEnvironment delegate;
    private final AtomicInteger debits;
    private final AtomicInteger credits;
    private final AtomicInteger reversals;
    private final List<String> resolveStatusCalls;

    TrackingExecutor(
        InMemoryScenarioEnvironment delegate,
        AtomicInteger debits,
        AtomicInteger credits,
        AtomicInteger reversals,
        List<String> resolveStatusCalls) {
      this.delegate = delegate;
      this.debits = debits;
      this.credits = credits;
      this.reversals = reversals;
      this.resolveStatusCalls = resolveStatusCalls;
    }

    @Override
    protected void onInitialize(ScenarioDefinition scenario) {
      delegate.initialize(scenario);
    }

    @Override
    protected LegDispatchResult dispatchPaymentLeg(
        String targetInstitution,
        String idempotencyKey,
        Map<String, Object> payload,
        boolean sleepOnDelay,
        int delayMs) {
      return delegate.dispatchPaymentLeg(
          targetInstitution, idempotencyKey, payload, sleepOnDelay, delayMs);
    }

    @Override
    protected String paymentEndpointForTrace(String targetInstitution) {
      return "/finsim/v1/payments";
    }

    @Override
    protected String statusEndpointForTrace(
        String targetInstitution, String transactionId, String direction) {
      return "/finsim/v1/payments/" + transactionId + "?leg=" + direction;
    }

    @Override
    protected Optional<LegQueryResult> fetchLegStatus(
        String targetInstitution, String transactionId, String direction) {
      Optional<LegQueryResult> result =
          delegate.fetchLegStatus(targetInstitution, transactionId, direction);
      resolveStatusCalls.add(
          targetInstitution + ":" + direction + ":" + (result.isPresent() ? 200 : 404));
      return result;
    }

    @Override
    protected void onDebitConfirmed(
        String institutionId, String accountReference, BigDecimal amount) {
      debits.incrementAndGet();
      delegate.onDebitConfirmed(institutionId, accountReference, amount);
    }

    @Override
    protected void onCreditConfirmed(
        String institutionId, String accountReference, BigDecimal amount) {
      credits.incrementAndGet();
      delegate.onCreditConfirmed(institutionId, accountReference, amount);
    }

    @Override
    protected void onReversalConfirmed(
        String institutionId, String accountReference, BigDecimal amount) {
      reversals.incrementAndGet();
      delegate.onReversalConfirmed(institutionId, accountReference, amount);
    }

    @Override
    public Map<String, BigDecimal> balances() {
      return delegate.balances();
    }
  }
}
