package io.github.mhnuk2007.finsim.core;

import static org.assertj.core.api.Assertions.assertThat;
import static org.assertj.core.api.Assertions.assertThatThrownBy;

import java.math.BigDecimal;
import java.time.Instant;
import java.util.ArrayList;
import java.util.List;
import java.util.UUID;
import net.jqwik.api.Arbitraries;
import net.jqwik.api.Arbitrary;
import net.jqwik.api.ForAll;
import net.jqwik.api.Property;
import net.jqwik.api.Provide;
import org.junit.jupiter.api.DisplayName;
import org.junit.jupiter.api.Test;

class JournalInvariantsTest {

  private static final AccountRef ACCOUNT_A = AccountRef.of("bank-a", "ACC-1");
  private static final AccountRef ACCOUNT_B = AccountRef.of("bank-b", "ACC-2");
  private static final Instant T0 = Instant.parse("2026-01-01T00:00:00Z");

  @Test
  @DisplayName("Balanced multi-currency journal entry satisfies per-currency zero-sum invariant")
  void balancedMultiCurrencyJournalPasses() {
    List<JournalPosting> postings =
        List.of(
            JournalPosting.debit(ACCOUNT_A, Money.of("50.00000000", "USD"), 1),
            JournalPosting.credit(ACCOUNT_B, Money.of("50.00000000", "USD"), 2),
            JournalPosting.debit(ACCOUNT_A, Money.of("50.00000001", "EUR"), 3),
            JournalPosting.credit(ACCOUNT_B, Money.of("50.00000001", "EUR"), 4));

    JournalEntry entry =
        new JournalEntry(
            UUID.randomUUID().toString(),
            "run-1",
            "tx-1",
            "idem-1",
            JournalEntryType.STANDARD,
            null,
            42L,
            T0,
            "Multi-currency balanced transfer",
            Provenance.SYNTHETIC,
            postings);

    assertThat(entry.postings()).hasSize(4);
    assertThat(LedgerInvariants.computeSettledBalance(postings, ACCOUNT_A, "USD"))
        .isEqualByComparingTo("-50.00000000");
    assertThat(LedgerInvariants.computeSettledBalance(postings, ACCOUNT_B, "EUR"))
        .isEqualByComparingTo("50.00000001");
  }

  @Test
  @DisplayName("$100 debit vs $99 credit throws UnbalancedJournalException")
  void unbalancedJournalThrows() {
    List<JournalPosting> postings =
        List.of(
            JournalPosting.debit(ACCOUNT_A, Money.of("100.00", "USD"), 1),
            JournalPosting.credit(ACCOUNT_B, Money.of("99.00", "USD"), 2));

    assertThatThrownBy(
            () ->
                new JournalEntry(
                    UUID.randomUUID().toString(),
                    "run-1",
                    "tx-bad",
                    "idem-bad",
                    JournalEntryType.STANDARD,
                    null,
                    null,
                    T0,
                    "Unbalanced",
                    Provenance.SYNTHETIC,
                    postings))
        .isInstanceOf(UnbalancedJournalException.class)
        .hasMessageContaining("USD");
  }

  @Test
  @DisplayName(
      "Cross-currency $50 USD debit vs 50 EUR credit is rejected independently per currency")
  void crossCurrencyMismatchThrows() {
    List<JournalPosting> postings =
        List.of(
            JournalPosting.debit(ACCOUNT_A, Money.of("50.00", "USD"), 1),
            JournalPosting.credit(ACCOUNT_B, Money.of("50.00", "EUR"), 2));

    assertThatThrownBy(() -> LedgerInvariants.assertBalanced(postings))
        .isInstanceOf(UnbalancedJournalException.class);
  }

  @Test
  @DisplayName("Reversal produces offsetting entry whose combined net balance equals zero")
  void reversalOffsetsOriginalEntryToZero() {
    JournalEntry original =
        new JournalEntry(
            "entry-1",
            "run-1",
            "tx-1",
            "idem-1",
            JournalEntryType.STANDARD,
            null,
            1L,
            T0,
            "Original debit/credit",
            Provenance.SYNTHETIC,
            List.of(
                JournalPosting.debit(ACCOUNT_A, Money.of("125.12345678", "USD"), 1),
                JournalPosting.credit(ACCOUNT_B, Money.of("125.12345678", "USD"), 2)));

    JournalEntry reversal =
        original.reverse("idem-rev-1", JournalEntryType.REVERSAL, T0.plusSeconds(5), "Reversal");

    assertThat(reversal.reversesEntryId()).isEqualTo("entry-1");
    List<JournalPosting> combined = new ArrayList<>();
    combined.addAll(original.postings());
    combined.addAll(reversal.postings());
    assertThat(LedgerInvariants.computeSettledBalance(combined, ACCOUNT_A, "USD"))
        .isEqualByComparingTo(BigDecimal.ZERO);
    assertThat(LedgerInvariants.computeSettledBalance(combined, ACCOUNT_B, "USD"))
        .isEqualByComparingTo(BigDecimal.ZERO);
  }

  @Test
  @DisplayName("AccountBalance preserves available + reserved == settled invariant")
  void accountBalanceConservationHolds() {
    AccountBalance balance =
        new AccountBalance(
            "acc-1",
            "run-1",
            ACCOUNT_A,
            "USD",
            new BigDecimal("200.00000000"),
            new BigDecimal("45.25000000"),
            Provenance.SYNTHETIC);

    assertThat(balance.availableBalance()).isEqualByComparingTo("154.75000000");
    balance.assertConservation();
  }

  @Property
  void randomBalancedTransfersCancelUnderReversalAndPreserveZeroSum(
      @ForAll("positiveEightDecimalAmounts") List<BigDecimal> amounts,
      @ForAll("currencies") List<String> currencies) {
    int count = Math.min(amounts.size(), currencies.size());
    if (count == 0) {
      return;
    }
    List<JournalPosting> postings = new ArrayList<>(count * 2);
    int seq = 1;
    for (int i = 0; i < count; i++) {
      Money m = new Money(amounts.get(i), currencies.get(i));
      postings.add(JournalPosting.debit(ACCOUNT_A, m, seq++));
      postings.add(JournalPosting.credit(ACCOUNT_B, m, seq++));
    }

    JournalEntry entry =
        new JournalEntry(
            UUID.randomUUID().toString(),
            "prop-run",
            "tx-prop",
            UUID.randomUUID().toString(),
            JournalEntryType.STANDARD,
            null,
            99L,
            T0,
            "Property test",
            Provenance.SYNTHETIC,
            postings);
    JournalEntry reversal =
        entry.reverse(
            UUID.randomUUID().toString(),
            JournalEntryType.ADJUSTMENT,
            T0.plusSeconds(1),
            "Offsetting adjustment");

    List<JournalPosting> combined = new ArrayList<>();
    combined.addAll(entry.postings());
    combined.addAll(reversal.postings());
    for (String ccy : List.of("USD", "EUR", "GBP")) {
      BigDecimal balA = LedgerInvariants.computeSettledBalance(combined, ACCOUNT_A, ccy);
      BigDecimal balB = LedgerInvariants.computeSettledBalance(combined, ACCOUNT_B, ccy);
      assertThat(balA).isEqualByComparingTo(BigDecimal.ZERO);
      assertThat(balB).isEqualByComparingTo(BigDecimal.ZERO);
    }
  }

  @Provide
  Arbitrary<List<BigDecimal>> positiveEightDecimalAmounts() {
    return Arbitraries.bigDecimals()
        .between(new BigDecimal("0.00000001"), new BigDecimal("100000.00000000"))
        .ofScale(8)
        .list()
        .ofMinSize(1)
        .ofMaxSize(20);
  }

  @Provide
  Arbitrary<List<String>> currencies() {
    return Arbitraries.of("USD", "EUR", "GBP").list().ofMinSize(1).ofMaxSize(20);
  }
}
