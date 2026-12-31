package io.github.mhnuk2007.finsim;

import static org.assertj.core.api.Assertions.assertThat;
import static org.assertj.core.api.Assertions.assertThatThrownBy;
import static org.mockito.ArgumentMatchers.any;
import static org.mockito.ArgumentMatchers.anyString;
import static org.mockito.Mockito.when;

import com.zaxxer.hikari.HikariDataSource;
import io.github.mhnuk2007.finsim.authorization.AuthorizationDtos.AuthorizeRequest;
import io.github.mhnuk2007.finsim.authorization.AuthorizationException;
import io.github.mhnuk2007.finsim.authorization.AuthorizationService;
import io.github.mhnuk2007.finsim.core.AccountRef;
import io.github.mhnuk2007.finsim.core.AuthorizationState;
import io.github.mhnuk2007.finsim.core.Transfer;
import io.github.mhnuk2007.finsim.core.TransferState;
import io.github.mhnuk2007.finsim.ledger.LedgerDtos.AccountBalanceView;
import io.github.mhnuk2007.finsim.ledger.LedgerService;
import io.github.mhnuk2007.finsim.registry.Capability;
import io.github.mhnuk2007.finsim.registry.InstitutionType;
import io.github.mhnuk2007.finsim.registry.RegisterInstitution;
import io.github.mhnuk2007.finsim.registry.Registry;
import io.github.mhnuk2007.finsim.simulation.SimulationExceptions.SnapshotReconciliationRequiredException;
import io.github.mhnuk2007.finsim.simulation.SimulationLifecycleService;
import io.github.mhnuk2007.finsim.transfer.AtmWithdrawalDtos.AtmWithdrawalRequest;
import io.github.mhnuk2007.finsim.transfer.AtmWithdrawalService;
import io.github.mhnuk2007.finsim.transfer.TransferDtos.AccountRefDto;
import io.github.mhnuk2007.finsim.transfer.TransferDtos.CreateTransferRequest;
import io.github.mhnuk2007.finsim.transfer.TransferDtos.MoneyDto;
import io.github.mhnuk2007.finsim.transfer.TransferService;
import io.github.mhnuk2007.finsim.transfer.internal.ParticipantClient;
import io.github.mhnuk2007.finsim.transfer.internal.ParticipantClient.AtmCallOutcome;
import io.github.mhnuk2007.finsim.transfer.internal.ParticipantClient.AtmDispenseRequestPayload;
import io.github.mhnuk2007.finsim.transfer.internal.ParticipantClient.AtmDispenseResponsePayload;
import io.github.mhnuk2007.finsim.transfer.internal.ParticipantClient.LegRequestPayload;
import io.github.mhnuk2007.finsim.transfer.internal.ParticipantClient.LegResponsePayload;
import io.github.mhnuk2007.finsim.transfer.internal.ParticipantClient.PaymentCallOutcome;
import java.math.BigDecimal;
import java.util.List;
import java.util.Map;
import java.util.Optional;
import java.util.Set;
import java.util.UUID;
import java.util.concurrent.Callable;
import java.util.concurrent.ConcurrentHashMap;
import java.util.concurrent.CountDownLatch;
import java.util.concurrent.Executors;
import java.util.concurrent.TimeUnit;
import java.util.function.Function;
import org.junit.jupiter.api.BeforeEach;
import org.junit.jupiter.api.DisplayName;
import org.junit.jupiter.api.Test;
import org.junit.jupiter.params.ParameterizedTest;
import org.junit.jupiter.params.provider.EnumSource;
import org.springframework.beans.factory.annotation.Autowired;
import org.springframework.boot.test.context.SpringBootTest;
import org.springframework.context.annotation.Import;
import org.springframework.test.context.bean.override.mockito.MockitoBean;
import org.springframework.transaction.support.TransactionSynchronizationManager;

/** Issue #564: a hold and a debit that is on its way to a participant never use the same funds. */
@SpringBootTest(properties = "finsim.transfer.stale-in-progress-after=PT0S")
@Import(TestcontainersConfiguration.class)
class HoldAdmissionIntegrationTests {

  private enum Operation {
    PAYMENT,
    WITHDRAWAL
  }

  private static final AccountRefDto CARDHOLDER = new AccountRefDto("bank-a", "ACC-1");
  private static final AccountRefDto MERCHANT = new AccountRefDto("bank-b", "ACC-2");
  private static final String ATM = "atm-holds";

  @MockitoBean ParticipantClient participant;
  @Autowired TransferService transfers;
  @Autowired AtmWithdrawalService withdrawals;
  @Autowired AuthorizationService authorizations;
  @Autowired LedgerService ledger;
  @Autowired SimulationLifecycleService lifecycle;
  @Autowired Registry registry;
  @Autowired HikariDataSource pool;

  /** What the banks hold, and each leg they applied. */
  private final Map<String, BigDecimal> bankBalances = new ConcurrentHashMap<>();

  private final Set<String> applied = ConcurrentHashMap.newKeySet();
  private final Map<String, AtmDispenseResponsePayload> dispensed = new ConcurrentHashMap<>();
  private volatile Function<LegRequestPayload, PaymentCallOutcome> bank;
  private volatile boolean atmDispenses;

  @BeforeEach
  void setUp() {
    lifecycle.resetToBaseline();
    registry.register(
        new RegisterInstitution(
            ATM,
            "ATM",
            InstitutionType.ATM,
            "http://localhost:9015",
            Set.of(Capability.CASH_DISPENSE, Capability.STATUS_QUERY)));
    registry.addMember("sandbox", ATM);
    bankBalances.put("ACC-1", new BigDecimal("1000"));
    bankBalances.put("ACC-2", new BigDecimal("250"));
    bank = this::apply;
    atmDispenses = true;

    when(participant.applyLeg(anyString(), anyString(), any()))
        .thenAnswer(
            call -> {
              assertNoTransaction();
              return bank.apply(call.getArgument(2));
            });
    when(participant.queryLegStatus(anyString(), anyString(), anyString()))
        .thenAnswer(
            call -> {
              assertNoTransaction();
              String id = call.getArgument(1);
              String leg = call.getArgument(2);
              return applied.contains(id + ":" + leg)
                  ? Optional.of(
                      new LegResponsePayload(id, leg, "COMPLETED", null, "ack", "SYNTHETIC"))
                  : Optional.empty();
            });
    when(participant.dispenseCash(anyString(), anyString(), any()))
        .thenAnswer(call -> dispense(call.getArgument(2)));
    when(participant.queryAtmDispenseStatus(anyString(), anyString()))
        .thenAnswer(call -> Optional.ofNullable(dispensed.get(call.<String>getArgument(1))));
  }

  @ParameterizedTest
  @EnumSource(Operation.class)
  @DisplayName("A debit that was admitted first keeps its funds from a later hold")
  void admittedDebitKeepsItsFunds(Operation operation) throws Exception {
    Transfer transfer =
        whileDebitIsOnItsWay(
            operation,
            "200",
            () -> {
              assertThat(pool.getHikariPoolMXBean().getActiveConnections()).isZero();
              assertHoldRefused(CARDHOLDER, "900");
              assertBalance("1000", "0");
              authorize(CARDHOLDER, "800");
              // Another account is free to go on.
              authorize(MERCHANT, "250");
            });

    assertThat(transfer.getState()).isEqualTo(TransferState.COMPLETED);
    assertBalance("800", "800");
    assertDebitedOnce(transfer);
  }

  @ParameterizedTest
  @EnumSource(Operation.class)
  @DisplayName("A hold that was placed first keeps its funds from a later debit")
  void placedHoldKeepsItsFunds(Operation operation) {
    authorize(CARDHOLDER, "900");

    Transfer refused = run(operation, "200");
    assertThat(refused.getState()).isEqualTo(TransferState.REJECTED);
    assertThat(refused.getReasonCode()).isEqualTo("AM04");
    assertThat(applied).isEmpty();
    assertThat(ledger.listEntriesForTransaction(runId(), refused.getId())).isEmpty();

    Transfer affordable = run(operation, "100");
    assertThat(affordable.getState()).isEqualTo(TransferState.COMPLETED);
    assertBalance("900", "900");
    assertDebitedOnce(affordable);
  }

  @ParameterizedTest
  @EnumSource(Operation.class)
  @DisplayName("Two debits beside a hold cannot both use the last available funds")
  void debitsBesideAHoldDoNotShareFunds(Operation operation) throws Exception {
    authorize(CARDHOLDER, "900");

    Transfer first =
        whileDebitIsOnItsWay(
            operation,
            "60",
            () -> {
              Transfer second = run(operation, "60");
              assertThat(second.getState()).isEqualTo(TransferState.REJECTED);
              assertThat(second.getReasonCode()).isEqualTo("AM04");
            });

    assertThat(first.getState()).isEqualTo(TransferState.COMPLETED);
    assertBalance("940", "900");
    assertDebitedOnce(first);
  }

  @ParameterizedTest
  @EnumSource(Operation.class)
  @DisplayName("A debit whose answer was lost counts until it is resolved")
  void lostAnswerKeepsTheFunds(Operation operation) {
    bank =
        leg -> {
          PaymentCallOutcome outcome = apply(leg);
          return leg.direction().equals("DEBIT") ? PaymentCallOutcome.timedOut("lost") : outcome;
        };
    Transfer unknown = run(operation, "200");
    assertThat(unknown.getState()).isEqualTo(TransferState.UNKNOWN);
    assertHoldRefused(CARDHOLDER, "900");
    authorize(CARDHOLDER, "700");
    assertThatThrownBy(() -> lifecycle.captureSnapshot("unresolved", null))
        .isInstanceOf(SnapshotReconciliationRequiredException.class);

    Transfer resolved = transfers.resolveTransfer(unknown.getId());
    assertThat(transfers.resolveTransfer(unknown.getId()).getState())
        .isEqualTo(resolved.getState());
    if (operation == Operation.PAYMENT) {
      assertThat(resolved.getState()).isEqualTo(TransferState.COMPLETED);
      assertBalance("800", "700");
    } else {
      // The dispense was never sent, so the withdrawal is compensated.
      assertThat(resolved.getState()).isEqualTo(TransferState.REJECTED);
      assertBalance("1000", "700");
    }
    assertDebitedOnce(resolved);
  }

  @ParameterizedTest
  @EnumSource(Operation.class)
  @DisplayName("A stop right after the dispatch leaves a transfer that keeps the funds")
  void stopAfterDispatchKeepsTheFunds(Operation operation) {
    bank =
        leg -> {
          apply(leg);
          throw new IllegalStateException("stopped");
        };
    assertThatThrownBy(() -> run(operation, "200")).hasMessage("stopped");
    String id = applied.iterator().next().split(":")[0];
    assertThat(transfers.getTransfer(id).getState()).isEqualTo(TransferState.IN_PROGRESS);
    assertHoldRefused(CARDHOLDER, "900");
    authorize(CARDHOLDER, "800");

    bank = this::apply;
    Transfer resolved = transfers.resolveTransfer(id);
    assertThat(resolved.getState())
        .isEqualTo(
            operation == Operation.PAYMENT ? TransferState.COMPLETED : TransferState.REJECTED);
    assertBalance(operation == Operation.PAYMENT ? "800" : "1000", "800");
    assertDebitedOnce(resolved);
  }

  @ParameterizedTest
  @EnumSource(Operation.class)
  @DisplayName("A debit that was not applied gives its funds back")
  void debitThatWasNotAppliedFreesTheFunds(Operation operation) {
    bank = leg -> PaymentCallOutcome.rejected("AC04", "closed");
    assertThat(run(operation, "200").getState()).isEqualTo(TransferState.REJECTED);

    bank = leg -> PaymentCallOutcome.timedOut("not delivered");
    Transfer unknown = run(operation, "200");
    assertHoldRefused(CARDHOLDER, "1000");
    assertThat(transfers.resolveTransfer(unknown.getId()).getState())
        .isEqualTo(TransferState.REJECTED);

    authorize(CARDHOLDER, "1000");
    assertBalance("1000", "1000");
    assertThat(applied).isEmpty();
  }

  @ParameterizedTest
  @EnumSource(Operation.class)
  @DisplayName("A capture uses its own hold while another debit is on its way")
  void captureUsesItsOwnHold(Operation operation) throws Exception {
    Transfer transfer =
        whileDebitIsOnItsWay(
            operation,
            "200",
            () -> {
              String id = authorize(CARDHOLDER, "800");
              assertThat(authorizations.capture(id, key(), null).state())
                  .isEqualTo(AuthorizationState.CAPTURED);
              assertBalance("200", "0");
            });

    assertThat(transfer.getState()).isEqualTo(TransferState.COMPLETED);
    assertBalance("0", "0");
    assertDebitedOnce(transfer);
  }

  @ParameterizedTest
  @EnumSource(Operation.class)
  @DisplayName("A debit that is given back restores the account, and a snapshot repeats the result")
  void reversalRestoresTheAccount(Operation operation) {
    authorize(CARDHOLDER, "800");
    atmDispenses = false;
    bank =
        leg ->
            leg.accountReference().equals("ACC-2")
                ? PaymentCallOutcome.rejected("AC04", "closed")
                : apply(leg);

    Transfer reversed = run(operation, "200");
    assertThat(reversed.getState()).isEqualTo(TransferState.REJECTED);
    assertBalance("1000", "800");
    assertDebitedOnce(reversed);
    for (AccountRef clearing :
        List.of(LedgerService.TRANSFER_CLEARING, LedgerService.ATM_CLEARING)) {
      ledger
          .findAccountBalance(runId(), clearing, "USD")
          .ifPresent(balance -> assertThat(balance.settledBalance()).isZero());
    }

    String snapshot = lifecycle.captureSnapshot("settled", null).snapshotId();
    lifecycle.restoreSnapshot(snapshot);
    assertBalance("1000", "800");
    assertHoldRefused(CARDHOLDER, "201");
    authorize(CARDHOLDER, "200");
  }

  @Test
  @DisplayName("A debit counts on an account that the ledger had not seen before")
  void debitOfANewAccountCounts() throws Exception {
    AccountRefDto unseen = new AccountRefDto("bank-a", "ACC-NEW");
    bankBalances.put("ACC-NEW", new BigDecimal("200"));

    whileOnItsWay(
        () -> pay(unseen, MERCHANT, "200"),
        () -> {
          pay(MERCHANT, unseen, "250");
          assertHoldRefused(unseen, "51");
          authorize(unseen, "50");
        });

    AccountBalanceView balance = balance(unseen);
    assertThat(balance.settledBalance()).isEqualByComparingTo("50");
    assertThat(balance.reservedBalance()).isEqualByComparingTo("50");
  }

  /** Runs {@code meanwhile} after the debit was sent and before the bank applies it. */
  private Transfer whileDebitIsOnItsWay(Operation operation, String amount, Runnable meanwhile)
      throws Exception {
    return whileOnItsWay(() -> run(operation, amount), meanwhile);
  }

  private Transfer whileOnItsWay(Callable<Transfer> operation, Runnable meanwhile)
      throws Exception {
    CountDownLatch sent = new CountDownLatch(1);
    CountDownLatch goOn = new CountDownLatch(1);
    bank =
        leg -> {
          bank = this::apply;
          sent.countDown();
          await(goOn);
          return apply(leg);
        };
    try (var threads = Executors.newVirtualThreadPerTaskExecutor()) {
      var running = threads.submit(operation);
      try {
        await(sent);
        meanwhile.run();
      } finally {
        goOn.countDown();
      }
      return running.get(20, TimeUnit.SECONDS);
    }
  }

  private static void await(CountDownLatch latch) {
    try {
      assertThat(latch.await(20, TimeUnit.SECONDS)).isTrue();
    } catch (InterruptedException ex) {
      throw new IllegalStateException(ex);
    }
  }

  private PaymentCallOutcome apply(LegRequestPayload leg) {
    assertThat(applied.add(leg.transactionId() + ":" + leg.direction())).isTrue();
    BigDecimal amount = new BigDecimal(leg.money().amount());
    bankBalances.merge(
        leg.accountReference(),
        leg.direction().equals("DEBIT") ? amount.negate() : amount,
        BigDecimal::add);
    return PaymentCallOutcome.completed("ack");
  }

  private AtmCallOutcome dispense(AtmDispenseRequestPayload request) {
    assertNoTransaction();
    if (!atmDispenses) {
      return AtmCallOutcome.rejected("ATM_HARDWARE_FAULT", "jammed");
    }
    String amount = request.money().amount();
    AtmDispenseResponsePayload answer =
        new AtmDispenseResponsePayload(
            "DISPENSE_STATUS_CONFIRMED",
            ATM,
            request.transactionId(),
            "USD",
            amount,
            amount,
            "0",
            "DISPENSED",
            null,
            "SYNTHETIC");
    dispensed.put(request.transactionId(), answer);
    return AtmCallOutcome.completed(answer);
  }

  private static void assertNoTransaction() {
    assertThat(TransactionSynchronizationManager.isActualTransactionActive()).isFalse();
  }

  private Transfer run(Operation operation, String amount) {
    return operation == Operation.PAYMENT
        ? pay(CARDHOLDER, MERCHANT, amount)
        : withdrawals
            .executeWithdrawal(
                "sandbox",
                key(),
                new AtmWithdrawalRequest(CARDHOLDER, ATM, new MoneyDto(amount, "USD"), "HOLDS"))
            .transfer();
  }

  private Transfer pay(AccountRefDto from, AccountRefDto to, String amount) {
    return transfers
        .executeTransfer(
            "sandbox",
            key(),
            new CreateTransferRequest(from, to, new MoneyDto(amount, "USD"), "HOLDS"))
        .transfer();
  }

  private String authorize(AccountRefDto from, String amount) {
    AccountRefDto to = from.equals(MERCHANT) ? CARDHOLDER : MERCHANT;
    return authorizations
        .authorize(
            key(),
            new AuthorizeRequest("sandbox", from, to, new MoneyDto(amount, "USD"), "PT2H", null))
        .authorization()
        .authorizationId();
  }

  private void assertHoldRefused(AccountRefDto from, String amount) {
    assertThatThrownBy(() -> authorize(from, amount))
        .isInstanceOfSatisfying(
            AuthorizationException.class,
            ex -> assertThat(ex.code()).isEqualTo("INSUFFICIENT_AVAILABLE_BALANCE"));
  }

  private void assertBalance(String settled, String reserved) {
    AccountBalanceView balance = balance(CARDHOLDER);
    assertThat(balance.settledBalance()).isEqualByComparingTo(settled);
    assertThat(balance.reservedBalance()).isEqualByComparingTo(reserved);
    assertThat(ledger.auditRunBalances(runId()).discrepancies()).isEmpty();
  }

  /** One debit in the journal for the one the bank applied, and both end at the same balance. */
  private void assertDebitedOnce(Transfer transfer) {
    assertThat(applied).contains(transfer.getId() + ":DEBIT");
    assertThat(ledger.listEntriesForTransaction(runId(), transfer.getId()))
        .filteredOn(
            entry ->
                entry.idempotencyKey().equals(transfer.getId() + ":debit")
                    || entry.idempotencyKey().equals(transfer.getId() + ":settle"))
        .hasSize(1);
    assertThat(balance(CARDHOLDER).settledBalance())
        .isEqualByComparingTo(bankBalances.get("ACC-1"));
  }

  private AccountBalanceView balance(AccountRefDto account) {
    return ledger
        .findAccountBalance(
            runId(), AccountRef.of(account.institutionId(), account.accountReference()), "USD")
        .orElseThrow();
  }

  private String runId() {
    return lifecycle.status().activeRunId();
  }

  private static String key() {
    return "hold-admission-" + UUID.randomUUID();
  }
}
