package io.github.mhnuk2007.finsim.samples.bank;

import static org.assertj.core.api.Assertions.assertThat;
import static org.assertj.core.api.Assertions.assertThatThrownBy;

import io.github.mhnuk2007.finsim.samples.bank.BankService.LedgerUsage;
import io.github.mhnuk2007.finsim.samples.bank.BankService.Outcome;
import io.github.mhnuk2007.finsim.samples.bank.Contract.Direction;
import io.github.mhnuk2007.finsim.samples.bank.Contract.ErrorBody;
import io.github.mhnuk2007.finsim.samples.bank.Contract.LegStatus;
import io.github.mhnuk2007.finsim.samples.bank.Contract.MoneyDto;
import io.github.mhnuk2007.finsim.samples.bank.Contract.PaymentLegRequest;
import java.math.BigDecimal;
import java.util.ArrayList;
import java.util.List;
import java.util.Map;
import java.util.Set;
import java.util.concurrent.CountDownLatch;
import java.util.concurrent.Executors;
import java.util.concurrent.Future;
import org.junit.jupiter.api.Test;
import org.junit.jupiter.params.ParameterizedTest;
import org.junit.jupiter.params.provider.CsvSource;
import org.junit.jupiter.params.provider.ValueSource;

/** The bounded ledger: what it refuses, and the refunds that it always has room for. */
class BankCapacityTest {

  private static final String ADJUSTMENT_KEY = "finsim:adjustment:tx-d:reversal";

  private static BankService bank(int maxLedgerEntries) {
    return new BankService(
        new BankProperties(
            "bank-a",
            List.of("USD", "EUR"),
            Map.of("ACC-1", new BigDecimal("1000.00"), "ACC-2", new BigDecimal("250.00")),
            Set.of(),
            maxLedgerEntries));
  }

  private static PaymentLegRequest leg(
      String tx, Direction d, String account, String amount, String currency, String reversalOf) {
    return new PaymentLegRequest(
        tx, d, account, new MoneyDto(amount, currency), "TEST", reversalOf, "SYNTHETIC");
  }

  private static PaymentLegRequest debit(String tx, String amount) {
    return leg(tx, Direction.DEBIT, "ACC-1", amount, "USD", null);
  }

  private static PaymentLegRequest credit(String tx, String amount) {
    return leg(tx, Direction.CREDIT, "ACC-1", amount, "USD", null);
  }

  private static PaymentLegRequest reversal(String debit, String amount) {
    return leg(debit + "-rev", Direction.CREDIT, "ACC-1", amount, "USD", debit);
  }

  private static void assertApplied(Outcome outcome) {
    assertThat(outcome.status()).as("%s", outcome.body()).isEqualTo(201);
  }

  private static void assertRefused(Outcome outcome, String code) {
    assertThat(outcome.status()).as("%s", outcome.body()).isEqualTo(422);
    assertThat(((ErrorBody) outcome.body()).code()).isEqualTo(code);
  }

  private static void assertFull(Outcome outcome) {
    assertRefused(outcome, "MS03");
    assertThat(((ErrorBody) outcome.body()).message()).contains("ledger of this bank is full");
  }

  private static void assertBalance(BankService bank, String expected) {
    assertThat(bank.balanceOf("ACC-1")).isEqualByComparingTo(expected);
  }

  private static void assertUsage(BankService bank, int keys, int reserved, boolean closed) {
    LedgerUsage usage = bank.ledgerUsage();
    assertThat(usage.storedKeys()).as("stored keys").isEqualTo(keys);
    assertThat(usage.reservedForRefunds()).as("reserved places").isEqualTo(reserved);
    assertThat(usage.closed()).as("closed").isEqualTo(closed);
  }

  @Test
  void aDebitTakesThePlaceOfItsRefundTooAndEverythingElseTakesOne() {
    BankService bank = bank(6);
    assertThat(bank.ledgerUsage()).isEqualTo(new LedgerUsage(0, 0, 6, null, false));

    assertApplied(bank.applyLeg("key-debit-1", debit("tx-1", "100.00")));
    assertUsage(bank, 1, 1, false);
    assertThat(bank.ledgerUsage().oldestEntryAt()).isNotNull();
    var oldest = bank.ledgerUsage().oldestEntryAt();

    assertRefused(bank.applyLeg("key-debit-2", debit("tx-2", "5000.00")), "AM04");
    assertApplied(bank.applyLeg("key-credit-3", credit("tx-3", "1.00")));
    assertUsage(bank, 3, 1, false);

    assertApplied(bank.applyLeg("tx-1-rev", reversal("tx-1", "100.00")));
    assertUsage(bank, 4, 0, false);
    assertThat(bank.ledgerUsage().oldestEntryAt()).isEqualTo(oldest);
  }

  @Test
  void theFirstRefusalClosesTheLedgerForEveryUnknownKey() {
    BankService bank = bank(2);
    PaymentLegRequest first = credit("tx-1", "10.00");
    assertApplied(bank.applyLeg("key-first", first));

    // One place is left. A debit needs two, and a credit with its key must not slip in later.
    assertFull(bank.applyLeg("key-shared", debit("tx-2", "10.00")));
    assertFull(bank.applyLeg("key-shared", credit("tx-2", "10.00")));
    assertFull(bank.applyLeg("key-shared", debit("tx-2", "10.00")));
    assertFull(bank.applyLeg("key-other", credit("tx-3", "0.01")));

    assertBalance(bank, "1010.00");
    assertUsage(bank, 1, 0, true);
    assertThat(bank.status("tx-2", Direction.DEBIT)).isEmpty();
    assertThat(bank.status("tx-2", Direction.CREDIT)).isEmpty();

    // Known keys keep their answers.
    Outcome replay = bank.applyLeg("key-first", first);
    assertThat(replay.status()).isEqualTo(200);
    assertThat(bank.applyLeg("key-first", credit("tx-1", "11.00")).status()).isEqualTo(409);
    assertThat(bank.applyLeg("key-bad", credit("", "1.00")).status()).isEqualTo(400);
  }

  @Test
  void aRefundMayUseTheKeyOfARefusedPaymentWhichThenConflicts() {
    BankService bank = bank(2);
    assertApplied(bank.applyLeg("tx-1-debit", debit("tx-1", "100.00")));
    PaymentLegRequest payment = credit("tx-2", "10.00");
    PaymentLegRequest refund = reversal("tx-1", "100.00");
    assertFull(bank.applyLeg("key-shared", payment));

    assertApplied(bank.applyLeg("key-shared", refund));
    assertThat(bank.applyLeg("key-shared", payment).status()).isEqualTo(409);
    assertThat(bank.applyLeg("key-shared", refund).status()).isEqualTo(200);

    // The refused payment is still not applied, under this key or another one.
    assertFull(bank.applyLeg("key-other", payment));
    assertThat(bank.status("tx-2", Direction.CREDIT)).isEmpty();
    assertBalance(bank, "1000.00");
    assertUsage(bank, 2, 0, true);
  }

  @Test
  void aRejectionNeedsAPlaceAndIsRepeatedInAClosedLedger() {
    BankService bank = bank(2);
    PaymentLegRequest tooMuch = debit("tx-1", "5000.00");
    assertApplied(bank.applyLeg("key-credit", credit("tx-0", "1.00")));
    // A rejected debit has no refund, so the one place that is left is enough.
    assertRefused(bank.applyLeg("key-too-much", tooMuch), "AM04");
    assertUsage(bank, 2, 0, false);
    assertFull(bank.applyLeg("key-too-much-2", debit("tx-2", "5000.00")));

    assertRefused(bank.applyLeg("key-too-much", tooMuch), "AM04");
    assertThat(bank.status("tx-1", Direction.DEBIT)).isPresent();
    assertThat(bank.status("tx-2", Direction.DEBIT)).isEmpty();
    assertUsage(bank, 2, 0, true);
  }

  @ParameterizedTest
  @ValueSource(booleans = {true, false})
  void aFullAndClosedLedgerStillRefundsEachOfItsDebitsOnce(boolean reversals) {
    BankService bank = bank(6);
    for (String tx : List.of("tx-1", "tx-2", "tx-3")) {
      assertApplied(bank.applyLeg(tx + "-debit", debit(tx, "100.00")));
    }
    assertFull(bank.applyLeg("tx-4-debit", debit("tx-4", "100.00")));
    assertUsage(bank, 3, 3, true);

    for (String tx : List.of("tx-1", "tx-2", "tx-3")) {
      String key = reversals ? tx + "-rev" : "finsim:adjustment:" + tx + ":reversal";
      PaymentLegRequest refund =
          reversals ? reversal(tx, "100.00") : credit(tx + "-adj", "40.00000000");
      assertApplied(bank.applyLeg(key, refund));
      assertThat(bank.applyLeg(key, refund).status()).isEqualTo(200);
      assertFull(
          bank.applyLeg(
              "key-again-" + tx,
              leg(tx + "-again", Direction.CREDIT, "ACC-1", "100.00", "USD", tx)));
    }

    assertBalance(bank, reversals ? "1000.00" : "820.00");
    assertUsage(bank, 6, 0, true);
    assertFull(bank.applyLeg("tx-4-debit", debit("tx-4", "100.00")));
    assertFull(bank.applyLeg("tx-4-rev", reversal("tx-4", "100.00")));
  }

  /**
   * Each line looks like a refund of the debit tx-d, 100.00 USD from ACC-1, but is none. It must
   * neither move money nor use up a key, an ID or the place of the real refund.
   */
  @ParameterizedTest
  @CsvSource(
      nullValues = "-",
      value = {
        // key, transaction ID, direction, account, amount, currency, reversalOf
        ADJUSTMENT_KEY + ",tx-d-adj,CREDIT,ACC-2,40.00,USD,-,MS03",
        ADJUSTMENT_KEY + ",tx-d-adj,CREDIT,ACC-1,40.00,EUR,-,MS03",
        ADJUSTMENT_KEY + ",tx-d-adj,CREDIT,ACC-1,100.00000001,USD,-,MS03",
        ADJUSTMENT_KEY + ",tx-d-adj,CREDIT,ACC-1,0.00,USD,-,AM02",
        ADJUSTMENT_KEY + ",tx-d-adj,CREDIT,NOPE,40.00,USD,-,AC01",
        ADJUSTMENT_KEY + ",tx-d-adj,CREDIT,ACC-1,40.00,GBP,-,AM03",
        ADJUSTMENT_KEY + ",tx-d-adj,CREDIT,ACC-1,40.00,USD,tx-d,MS03",
        ADJUSTMENT_KEY + ",tx-d-adj,CREDIT,ACC-1,100.00,USD,tx-d,MS03",
        ADJUSTMENT_KEY + ",tx-d-rev,CREDIT,ACC-1,100.00,USD,tx-d,MS03",
        ADJUSTMENT_KEY + ",tx-other,CREDIT,ACC-1,100.00,USD,tx-d,MS03",
        "key-other,tx-d-adj,CREDIT,ACC-1,100.00,USD,tx-d,MS03",
        "tx-d-rev,tx-d-adj,CREDIT,ACC-1,100.00,USD,tx-d,MS03",
        // The adjustment key of a debit that this bank does not know, on a reversal of tx-d.
        "finsim:adjustment:tx-x:reversal,tx-other,CREDIT,ACC-1,100.00,USD,tx-d,MS03",
        ADJUSTMENT_KEY + ",tx-other,CREDIT,ACC-1,40.00,USD,-,MS03",
        ADJUSTMENT_KEY + ",tx-other,DEBIT,ACC-1,40.00,USD,-,MS03",
        "key-other,tx-d-adj,CREDIT,ACC-1,40.00,USD,-,MS03",
        "key-other,tx-d-rev,CREDIT,ACC-1,100.00,USD,-,MS03",
        "key-other,tx-d-rev,CREDIT,ACC-1,99.99,USD,tx-d,MS03",
        "key-other,tx-d-rev,CREDIT,ACC-2,100.00,USD,tx-d,MS03",
        "key-other,tx-d-rev,CREDIT,ACC-1,100.00,EUR,tx-d,MS03",
        "key-other,tx-d-rev,CREDIT,ACC-1,100.00,USD,tx-e,MS03",
        "tx-d-rev,tx-other,CREDIT,ACC-1,100.00,USD,-,MS03",
        "tx-d-rev,tx-other,DEBIT,ACC-1,100.00,USD,-,MS03",
        "tx-d-rev,tx-d-rev,CREDIT,ACC-1,100.00,USD,tx-e,MS03",
        "key-other,tx-e,CREDIT,ACC-1,100.00,USD,tx-d,DUPL",
      })
  void aLegThatOnlyLooksLikeARefundLeavesTheRealOneItsNames(
      String key,
      String tx,
      Direction direction,
      String account,
      String amount,
      String currency,
      String reversalOf,
      String code) {
    for (boolean closed : new boolean[] {false, true}) {
      for (boolean compensation : new boolean[] {false, true}) {
        // tx-e is a second open debit, and a credit with its ID came in first.
        BankService bank = bank(5);
        assertApplied(bank.applyLeg("tx-d-debit", debit("tx-d", "100.00")));
        assertApplied(bank.applyLeg("tx-e-credit", credit("tx-e", "1.00")));
        assertApplied(bank.applyLeg("tx-e-debit", debit("tx-e", "100.00")));
        if (closed) {
          assertFull(bank.applyLeg("key-too-many", credit("tx-f", "1.00")));
        }
        PaymentLegRequest looksLikeIt = leg(tx, direction, account, amount, currency, reversalOf);

        assertRefused(bank.applyLeg(key, looksLikeIt), code);
        assertRefused(bank.applyLeg(key, looksLikeIt), code);
        assertUsage(bank, 3, 2, closed);
        assertBalance(bank, "801.00");

        String refundKey = compensation ? ADJUSTMENT_KEY : "tx-d-rev";
        PaymentLegRequest refund =
            compensation ? credit("tx-d-adj", "40.00") : reversal("tx-d", "100.00");
        Outcome refunded = bank.applyLeg(refundKey, refund);
        assertApplied(refunded);
        assertThat(bank.applyLeg(refundKey, refund)).isEqualTo(new Outcome(200, refunded.body()));
        assertBalance(bank, compensation ? "841.00" : "901.00");
        assertUsage(bank, 4, 1, closed);
        // The refused leg stays refused, and the other debit keeps its place.
        assertThat(bank.applyLeg(key, looksLikeIt).status()).isIn(409, 422);
        assertApplied(bank.applyLeg("tx-e-rev", reversal("tx-e", "100.00")));
        assertThat(bank.balanceOf("ACC-2")).isEqualByComparingTo("250.00");
      }
    }
  }

  @ParameterizedTest
  @CsvSource(
      nullValues = "-",
      value = {
        // key, transaction ID, amount, reversalOf: each after a refund of tx-d
        "key-second,tx-second,100.00,tx-d",
        "key-second,tx-second,40.00,tx-d",
        "key-second,tx-d-adj,40.00,-",
        "tx-d-rev,tx-second,40.00,-",
        ADJUSTMENT_KEY + ",tx-second,40.00,-",
      })
  void aDebitIsRefundedOnce(String key, String tx, String amount, String reversalOf) {
    for (boolean compensation : new boolean[] {false, true}) {
      BankService bank = bank(10);
      assertApplied(bank.applyLeg("tx-d-debit", debit("tx-d", "100.00")));
      // A reversal may have any key and ID, so the names of the sent leg are still free.
      assertApplied(
          compensation && !key.equals(ADJUSTMENT_KEY) && !tx.equals("tx-d-adj")
              ? bank.applyLeg(ADJUSTMENT_KEY, credit("tx-d-adj", "40.00"))
              : bank.applyLeg(
                  "key-refund",
                  leg("tx-refund", Direction.CREDIT, "ACC-1", "100.00", "USD", "tx-d")));
      BigDecimal refunded = bank.balanceOf("ACC-1");

      PaymentLegRequest second = leg(tx, Direction.CREDIT, "ACC-1", amount, "USD", reversalOf);
      assertRefused(bank.applyLeg(key, second), "DUPL");
      assertRefused(bank.applyLeg(key, second), "DUPL");
      assertThat(bank.balanceOf("ACC-1")).isEqualByComparingTo(refunded);
      assertUsage(bank, 3, 0, false);
    }
  }

  @ParameterizedTest
  @CsvSource(
      nullValues = "-",
      value = {
        // key, transaction ID, reversalOf, answer before the debit tx-d is known
        ADJUSTMENT_KEY + ",tx-d-adj,-,MS03",
        ADJUSTMENT_KEY + ",tx-other,-,MS03",
        "tx-d-rev,tx-d-rev,tx-d,MS03",
        "key-other,tx-d-rev,tx-d,MS03",
        "key-other,tx-d-adj,-,-",
        "key-other,tx-d-rev,-,-",
        "tx-d-rev,tx-other,-,-",
      })
  void aRefundBeforeItsDebitNeverTakesEffectAndTheDebitMovesNoMoney(
      String key, String tx, String reversalOf, String code) {
    BankService bank = bank(10);
    PaymentLegRequest early = leg(tx, Direction.CREDIT, "ACC-1", "40.00", "USD", reversalOf);
    Outcome outcome = bank.applyLeg(key, early);
    if (code == null) {
      assertApplied(outcome); // An ID or a key that ends like one of FinSim's proves nothing.
    } else {
      assertRefused(outcome, code);
    }
    BigDecimal before = bank.balanceOf("ACC-1");

    // The debit could not be refunded under these names any more.
    PaymentLegRequest late = debit("tx-d", "100.00");
    assertRefused(bank.applyLeg("tx-d-debit", late), "DUPL");
    assertRefused(bank.applyLeg("tx-d-debit", late), "DUPL");
    assertThat(bank.status("tx-d", Direction.DEBIT))
        .get()
        .extracting(Contract.PaymentLegResult::status)
        .isEqualTo(LegStatus.REJECTED);
    bank.applyLeg(key, early);
    assertThat(bank.balanceOf("ACC-1")).isEqualByComparingTo(before);
    assertUsage(bank, 2, 0, false);
  }

  @Test
  void aDebitThatUsesAKeyOfItsOwnRefundMovesNoMoney() {
    BankService bank = bank(10);

    assertRefused(bank.applyLeg("tx-d-rev", debit("tx-d", "100.00")), "DUPL");
    assertRefused(bank.applyLeg("finsim:adjustment:tx-e:reversal", debit("tx-e", "1.00")), "MS03");

    assertBalance(bank, "1000.00");
    assertUsage(bank, 2, 0, false);
  }

  @Test
  void manyThreadsAtTheLastPlacesNeverPassTheLimitOrLoseARefund() throws Exception {
    int limit = 101;
    int threads = 16;
    BankService bank = bank(limit);
    List<Future<Integer>> results = new ArrayList<>();
    CountDownLatch start = new CountDownLatch(1);
    try (var pool = Executors.newFixedThreadPool(threads)) {
      for (int i = 0; i < 400; i++) {
        String tx = "tx-" + i;
        boolean isDebit = i % 3 != 0;
        results.add(
            pool.submit(
                () -> {
                  start.await();
                  Outcome outcome =
                      isDebit
                          ? bank.applyLeg(tx + "-debit", debit(tx, "1.00"))
                          : bank.applyLeg(tx + "-credit", credit(tx, "1.00"));
                  LedgerUsage usage = bank.ledgerUsage();
                  assertThat(usage.storedKeys() + usage.reservedForRefunds())
                      .isLessThanOrEqualTo(limit);
                  if (outcome.status() == 201 && isDebit) {
                    assertApplied(bank.applyLeg(tx + "-rev", reversal(tx, "1.00")));
                    return 0;
                  }
                  return outcome.status() == 201 ? 1 : 0;
                }));
      }
      start.countDown();
      int credits = 0;
      for (Future<Integer> result : results) {
        credits += result.get();
      }
      assertBalance(bank, new BigDecimal("1000.00").add(BigDecimal.valueOf(credits)).toString());
    }
    LedgerUsage usage = bank.ledgerUsage();
    assertThat(usage.closed()).isTrue();
    assertThat(usage.reservedForRefunds()).isZero();
    assertThat(usage.storedKeys()).isBetween(limit - 1, limit);
  }

  @Test
  void eachFieldHasALimitThatFinSimsOwnRequestsFit() {
    BankService bank =
        new BankService(
            new BankProperties(
                "bank-a",
                List.of("USD"),
                Map.of("A".repeat(64), new BigDecimal("99999999999999.99999999")),
                Set.of(),
                10));
    // FinSim's longest transfer ID has 64 characters, that of an ATM withdrawal 60.
    for (boolean atm : new boolean[] {false, true}) {
      String id = (atm ? "w" : "t").repeat(atm ? 60 : 64);
      MoneyDto most = new MoneyDto("99999999999999.99999999", "USD");
      String reference = "R".repeat(140);
      String account = "A".repeat(64);
      assertApplied(
          bank.applyLeg(
              id + "-debit",
              new PaymentLegRequest(
                  id, Direction.DEBIT, account, most, reference, null, "SYNTHETIC")));
      assertApplied(
          bank.applyLeg(
              atm ? "finsim:adjustment:" + id + ":reversal" : id + "-rev",
              new PaymentLegRequest(
                  id + (atm ? "-adj" : "-rev"),
                  Direction.CREDIT,
                  account,
                  most,
                  reference,
                  atm ? null : id,
                  "SYNTHETIC")));
    }

    for (PaymentLegRequest tooLong :
        List.of(
            leg("tx-1", Direction.CREDIT, "A".repeat(65), "1.00", "USD", null),
            leg("tx-1", Direction.CREDIT, "ACC-1", "1.00", "USD", "D".repeat(129)),
            leg("tx-1", Direction.CREDIT, "ACC-1", "100000000000000", "USD", null),
            leg("tx-1", Direction.CREDIT, "ACC-1", "000000000000001.00", "USD", null),
            leg("tx-1", Direction.CREDIT, "ACC-1", "1.000000000", "USD", null))) {
      Outcome outcome = bank.applyLeg("key-too-long", tooLong);
      assertThat(outcome.status()).isEqualTo(400);
      assertThat(((ErrorBody) outcome.body()).code()).isEqualTo("INVALID_REQUEST");
    }
    assertUsage(bank, 4, 0, false);
  }

  @Test
  void theLimitHasRoomForADebitAndItsRefund() {
    assertThatThrownBy(() -> bank(1))
        .isInstanceOf(IllegalArgumentException.class)
        .hasMessageContaining("bank.max-ledger-entries");
  }
}
