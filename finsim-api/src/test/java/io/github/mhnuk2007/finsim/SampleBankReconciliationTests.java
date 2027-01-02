package io.github.mhnuk2007.finsim;

import static io.github.mhnuk2007.finsim.sim.FaultBehavior.RESPONSE_LOST_AFTER_PROCESSING;
import static org.assertj.core.api.Assertions.assertThat;
import static org.awaitility.Awaitility.await;

import com.jayway.jsonpath.JsonPath;
import io.github.mhnuk2007.finsim.core.AccountRef;
import io.github.mhnuk2007.finsim.core.Transfer;
import io.github.mhnuk2007.finsim.core.TransferState;
import io.github.mhnuk2007.finsim.faults.FaultRuleDto;
import io.github.mhnuk2007.finsim.faults.FaultService;
import io.github.mhnuk2007.finsim.ledger.LedgerService;
import io.github.mhnuk2007.finsim.sim.FaultBehavior;
import io.github.mhnuk2007.finsim.sim.FaultType;
import io.github.mhnuk2007.finsim.simulation.SimulationLifecycleService;
import io.github.mhnuk2007.finsim.transfer.TransferDtos.AccountRefDto;
import io.github.mhnuk2007.finsim.transfer.TransferDtos.CreateTransferRequest;
import io.github.mhnuk2007.finsim.transfer.TransferDtos.MoneyDto;
import io.github.mhnuk2007.finsim.transfer.TransferService;
import io.github.mhnuk2007.finsim.transfer.internal.ParticipantClient;
import java.io.IOException;
import java.math.BigDecimal;
import java.net.InetAddress;
import java.net.ServerSocket;
import java.net.URI;
import java.net.http.HttpClient;
import java.net.http.HttpRequest;
import java.net.http.HttpResponse;
import java.net.http.HttpResponse.BodyHandlers;
import java.nio.file.Path;
import java.time.Duration;
import java.util.List;
import java.util.UUID;
import org.junit.jupiter.api.AfterEach;
import org.junit.jupiter.api.Test;
import org.junit.jupiter.api.condition.EnabledIfEnvironmentVariable;
import org.junit.jupiter.params.ParameterizedTest;
import org.junit.jupiter.params.provider.CsvSource;
import org.springframework.beans.factory.annotation.Autowired;
import org.springframework.boot.test.context.SpringBootTest;
import org.springframework.context.annotation.Import;

@SpringBootTest(
    properties = {
      "FINSIM_BANK_A_URL=http://127.0.0.1:19001",
      "FINSIM_BANK_B_URL=http://127.0.0.1:19002"
    })
@Import(TestcontainersConfiguration.class)
@EnabledIfEnvironmentVariable(named = "FINSIM_RECONCILIATION_JAR", matches = ".+")
class SampleBankReconciliationTests {
  @Autowired SimulationLifecycleService lifecycle;
  @Autowired LedgerService ledger;
  @Autowired TransferService transfers;
  @Autowired FaultService faults;
  @Autowired ParticipantClient participants;

  private static final AccountRef SENDER = AccountRef.of("bank-a", "ACC-1");
  private static final AccountRef RECIPIENT = AccountRef.of("bank-b", "ACC-2");

  @ParameterizedTest(name = "{0} sample balances across a platform reset")
  @CsvSource({"java,1000,100", "python,500,100", "node,1000,250", "go,500,100"})
  void reconcilesByRun(String sample, BigDecimal initialA, BigDecimal initialB) throws Exception {
    try (Bank a = Bank.start(sample, 19001);
        Bank b = Bank.start(sample, 19002)) {
      a.awaitReady();
      b.awaitReady();
      String run = lifecycle.resetToBaseline().simulationRunId();
      Balances from = read(run, SENDER, a);
      Balances to = read(run, RECIPIENT, b);
      from.checkOpening(initialA, "1000");
      to.checkOpening(initialB, "250");

      Payment payment = settle();
      Balances settledA = read(run, SENDER, a);
      Balances settledB = read(run, RECIPIENT, b);
      settledA.checkMovement(from, "-100");
      settledB.checkMovement(to, "100");
      replay(payment);
      assertThat(read(run, SENDER, a)).isEqualTo(settledA);
      assertThat(read(run, RECIPIENT, b)).isEqualTo(settledB);

      // Leave both bank processes running. Inspect the new run before sending anything else.
      String next = lifecycle.resetToBaseline().simulationRunId();
      assertThat(next).isNotEqualTo(run);
      assertThat(lifecycle.status().activeRunId()).isEqualTo(next);
      Balances resetA = read(next, SENDER, a);
      Balances resetB = read(next, RECIPIENT, b);
      resetA.checkOpening(settledA.bank(), "1000");
      resetB.checkOpening(settledB.bank(), "250");

      replay(settle());
      read(next, SENDER, a).checkMovement(resetA, "-100");
      read(next, RECIPIENT, b).checkMovement(resetB, "100");
      for (String id : new String[] {run, next}) {
        assertThat(ledger.auditRunBalances(id).balancedAcrossAllAccounts()).isTrue();
      }
    }
  }

  /**
   * Both Java banks are full (#328). Whatever call of the payment is lost, FinSim ends with the
   * money back at the source or a question for a person, and nothing that arrives late moves any.
   */
  @ParameterizedTest(name = "full banks, {1} at {0}")
  @CsvSource({
    "credit_destination,BEFORE_PROCESSING",
    "credit_destination,RESPONSE_LOST_AFTER_PROCESSING",
    "resolve_credit,RESPONSE_LOST_AFTER_PROCESSING",
    "resolve_reversal,BEFORE_PROCESSING",
    "resolve_reversal,RESPONSE_LOST_AFTER_PROCESSING"
  })
  void fullBanksNeverLoseAPaymentInRecovery(String stage, FaultBehavior behavior) throws Exception {
    // A debit and its refund fit in bank-a, and two credits in bank-b.
    try (Bank a = Bank.start("java", 19001, "--bank.max-ledger-entries=2");
        Bank b = Bank.start("java", 19002, "--bank.max-ledger-entries=2")) {
      a.awaitReady();
      b.awaitReady();
      learnStoreOf(a);
      learnStoreOf(b);
      String run = lifecycle.resetToBaseline().simulationRunId();
      fill(b);
      Balances from = read(run, SENDER, a);
      Balances to = read(run, RECIPIENT, b);

      // The first credit is lost in every case, so that the payment needs recovery.
      boolean lostAgain = !stage.equals("credit_destination");
      loseOneCall(
          "bank-b", "credit_destination", lostAgain ? RESPONSE_LOST_AFTER_PROCESSING : behavior);
      if (lostAgain) {
        loseOneCall(stage.equals("resolve_credit") ? "bank-b" : "bank-a", stage, behavior);
      }
      String id = pay().transfer().getId();
      assertThat(transfers.getTransfer(id).getState()).isEqualTo(TransferState.UNKNOWN);
      read(run, SENDER, a).checkBank(from, "-100");

      // A second payment finds no room in bank-a, which is a refusal that FinSim can rely on.
      Transfer refused = pay().transfer();
      assertThat(refused.getState()).isEqualTo(TransferState.REJECTED);
      assertThat(refused.getReasonCode()).isEqualTo("MS03");
      assertThat(a.get("/sample/ledger")).contains("\"closed\":true");
      read(run, SENDER, a).checkBank(from, "-100");

      Transfer resolved = transfers.resolveTransfer(id);
      if (lostAgain) {
        assertThat(resolved.getState()).isEqualTo(TransferState.UNKNOWN);
        assertThat(resolved.isNeedsManualReview()).isFalse();
        resolved = transfers.resolveTransfer(id);
      }
      assertThat(resolved.getState()).isEqualTo(TransferState.REJECTED);
      assertThat(resolved.getReasonCode()).isEqualTo("MS03");

      // The lost credit arrives after the refund.
      assertThat(b.credit(id, id + "-credit", "100.00").statusCode()).isEqualTo(422);
      assertThat(transfers.resolveTransfer(id).getState()).isEqualTo(TransferState.REJECTED);
      read(run, SENDER, a).checkMovement(from, "0");
      read(run, RECIPIENT, b).checkMovement(to, "0");
      assertThat(ledger.auditRunBalances(run).balancedAcrossAllAccounts()).isTrue();
    }
  }

  /** A restart gives a full bank room again, but takes its evidence away. */
  @Test
  void aFullBankThatIsRestartedAloneLeavesThePaymentToAPerson() throws Exception {
    try (Bank a = Bank.start("java", 19001, "--bank.max-ledger-entries=2")) {
      a.awaitReady();
      learnStoreOf(a);
      String run = lifecycle.resetToBaseline().simulationRunId();
      Balances from = read(run, SENDER, a);
      String id;
      try (Bank b = Bank.start("java", 19002, "--bank.max-ledger-entries=2")) {
        b.awaitReady();
        learnStoreOf(b);
        fill(b);
        loseOneCall("bank-b", "credit_destination", RESPONSE_LOST_AFTER_PROCESSING);
        id = pay().transfer().getId();
        assertThat(b.get("/sample/ledger")).contains("\"closed\":true");
      }
      try (Bank b = Bank.start("java", 19002, "--bank.max-ledger-entries=2")) {
        b.awaitReady();
        for (int i = 0; i < 2; i++) {
          Transfer resolved = transfers.resolveTransfer(id);
          assertThat(resolved.getState()).isEqualTo(TransferState.UNKNOWN);
          assertThat(resolved.isNeedsManualReview()).isTrue();
        }
        read(run, SENDER, a).checkBank(from, "-100");
        assertThat(new BigDecimal(b.balance("ACC-2"))).isEqualByComparingTo("100");
      }
    }
  }

  @AfterEach
  void clearFaults() {
    faults.clearAll();
  }

  /** FinSim still knows the bank of the last test, and a lost call would not correct that. */
  private void learnStoreOf(Bank bank) {
    String url = "http://127.0.0.1:" + bank.port();
    assertThat(participants.queryLegStatus(url, "never-sent", "DEBIT")).isEmpty();
  }

  private static void fill(Bank bank) throws Exception {
    for (String id : new String[] {"fill-1", "fill-2"}) {
      assertThat(bank.credit(id, id + "-credit", "1.00").statusCode()).isEqualTo(201);
    }
  }

  private void loseOneCall(String bank, String stage, FaultBehavior behavior) {
    faults.register(
        new FaultRuleDto(null, bank, FaultType.TIMEOUT, null, 1.0, 1, null, stage, behavior));
  }

  private TransferService.TransferExecutionResult pay() {
    return transfers.executeTransfer("sandbox", UUID.randomUUID().toString(), REQUEST);
  }

  private static final CreateTransferRequest REQUEST =
      new CreateTransferRequest(
          new AccountRefDto("bank-a", "ACC-1"),
          new AccountRefDto("bank-b", "ACC-2"),
          new MoneyDto("100.00", "USD"),
          "RECONCILIATION");

  private record Payment(String key, String id) {}

  private Payment settle() {
    String key = UUID.randomUUID().toString();
    var payment = transfers.executeTransfer("sandbox", key, REQUEST);
    assertThat(payment.isReplay()).isFalse();
    assertThat(payment.transfer().getState()).isEqualTo(TransferState.COMPLETED);
    return new Payment(key, payment.transfer().getId());
  }

  private void replay(Payment original) {
    var replay = transfers.executeTransfer("sandbox", original.key(), REQUEST);
    assertThat(replay.isReplay()).isTrue();
    assertThat(replay.transfer().getId()).isEqualTo(original.id());
  }

  private Balances read(String run, AccountRef account, Bank bank) throws Exception {
    BigDecimal projection =
        ledger.findAccountBalance(run, account, "USD").orElseThrow().settledBalance();
    return new Balances(new BigDecimal(bank.balance(account.accountReference())), projection);
  }

  private record Balances(BigDecimal bank, BigDecimal platform) {
    void checkOpening(BigDecimal expectedBank, String expectedPlatform) {
      assertThat(bank).as("participant opening").isEqualByComparingTo(expectedBank);
      assertThat(platform).as("platform opening").isEqualByComparingTo(expectedPlatform);
    }

    void checkBank(Balances opening, String expected) {
      assertThat(bank.subtract(opening.bank))
          .as("participant movement")
          .isEqualByComparingTo(expected);
    }

    void checkMovement(Balances opening, String expected) {
      checkBank(opening, expected);
      BigDecimal delta = bank.subtract(opening.bank);
      assertThat(platform.subtract(opening.platform))
          .as("platform movement")
          .isEqualByComparingTo(delta);
    }
  }

  private record Bank(Process process, int port) implements AutoCloseable {
    private static final HttpClient HTTP = HttpClient.newHttpClient();

    static Bank start(String sample, int port, String... options) throws IOException {
      // Never use a participant that was already running on a fixture port.
      try (var socket = new ServerSocket(port, 1, InetAddress.getByName("127.0.0.1"))) {
        assertThat(socket.isBound()).isTrue();
      }
      String number = Integer.toString(port);
      ProcessBuilder command =
          switch (sample) {
            case "java" ->
                new ProcessBuilder(
                    Path.of(System.getProperty("java.home"), "bin", "java").toString(),
                    "-jar",
                    System.getenv("FINSIM_RECONCILIATION_JAR"),
                    "--server.address=127.0.0.1",
                    "--server.port=" + number,
                    "--spring.profiles.active=" + (port == 19002 ? "bank-b" : "default"));
            case "python" -> new ProcessBuilder("python3", "reconciliation.py", number);
            case "node" -> new ProcessBuilder("node", "dist/test/reconciliation.js", number);
            case "go" ->
                new ProcessBuilder(
                    "build/reconciliation.test", "-test.run=^TestReconciliationServer$");
            default -> throw new IllegalArgumentException(sample);
          };
      command.command().addAll(List.of(options));
      command.directory(Path.of("..", "samples", "bank-" + sample).toFile());
      command.environment().put("FINSIM_RECONCILIATION_PORT", number);
      return new Bank(command.inheritIO().start(), port);
    }

    void awaitReady() {
      await()
          .atMost(Duration.ofSeconds(60))
          .failFast("Bank exited", () -> !process.isAlive())
          .ignoreExceptionsInstanceOf(IOException.class)
          .until(
              () -> "UP".equals(JsonPath.read(get("/finsim/v1/institution/health"), "$.status")));
    }

    String get(String path) throws IOException, InterruptedException {
      var request =
          HttpRequest.newBuilder(URI.create("http://127.0.0.1:" + port + path))
              .timeout(Duration.ofSeconds(3))
              .GET()
              .build();
      var response = HTTP.send(request, BodyHandlers.ofString());
      assertThat(response.statusCode()).isEqualTo(200);
      return response.body();
    }

    String balance(String account) throws IOException, InterruptedException {
      return JsonPath.read(get("/sample/accounts"), "$['" + account + "']");
    }

    HttpResponse<String> credit(String transactionId, String key, String amount)
        throws IOException, InterruptedException {
      String body =
          """
          {"transactionId":"%s","direction":"CREDIT","accountReference":"ACC-2",\
          "money":{"amount":"%s","currency":"USD"},"reference":"RECONCILIATION",\
          "provenance":"SYNTHETIC"}"""
              .formatted(transactionId, amount);
      var request =
          HttpRequest.newBuilder(URI.create("http://127.0.0.1:" + port + "/finsim/v1/payments"))
              .timeout(Duration.ofSeconds(3))
              .header("Content-Type", "application/json")
              .header("Idempotency-Key", key)
              .POST(HttpRequest.BodyPublishers.ofString(body))
              .build();
      return HTTP.send(request, BodyHandlers.ofString());
    }

    @Override
    public void close() throws InterruptedException {
      process.destroy();
      if (!process.waitFor(5, java.util.concurrent.TimeUnit.SECONDS)) {
        process.destroyForcibly().waitFor();
      }
    }
  }
}
