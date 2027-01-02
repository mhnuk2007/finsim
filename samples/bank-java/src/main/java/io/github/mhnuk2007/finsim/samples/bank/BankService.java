package io.github.mhnuk2007.finsim.samples.bank;

import io.github.mhnuk2007.finsim.samples.bank.Contract.Direction;
import io.github.mhnuk2007.finsim.samples.bank.Contract.ErrorBody;
import io.github.mhnuk2007.finsim.samples.bank.Contract.LegStatus;
import io.github.mhnuk2007.finsim.samples.bank.Contract.PaymentLegRequest;
import io.github.mhnuk2007.finsim.samples.bank.Contract.PaymentLegResult;
import java.math.BigDecimal;
import java.time.Instant;
import java.util.HashMap;
import java.util.HashSet;
import java.util.LinkedHashMap;
import java.util.LinkedHashSet;
import java.util.Map;
import java.util.Optional;
import java.util.Set;
import java.util.TreeMap;
import java.util.UUID;
import java.util.regex.Matcher;
import java.util.regex.Pattern;
import org.springframework.stereotype.Service;

/**
 * The bank's in-memory ledger and the contract rules.
 *
 * <p>What this sample demonstrates for institution authors:
 *
 * <ul>
 *   <li>Idempotency: same key and same body returns the original result (200); same key and a
 *       different body returns 409; a missing key returns 400.
 *   <li>Business rejections return 422 with an ISO 20022-style reason code and are remembered, so
 *       the leg can be queried later as REJECTED.
 *   <li>Every applied leg can be queried by transactionId, which is how FinSim resolves UNKNOWN
 *       transfers. A leg that never arrived is "not found".
 *   <li>The ledger has an ID, sent with every reply. This one lives in memory, so each start is a
 *       new ledger with a new ID, and FinSim does not take "not found" from it for "never
 *       received".
 *   <li>A reversal is a CREDIT with its own transactionId and {@code reversalOf} set. A debit can
 *       be refunded once, by a reversal or by the compensation of an ATM withdrawal.
 *   <li>The ledger is bounded and forgets nothing. A debit also takes the place of its refund. The
 *       first payment without room closes the ledger: only known keys and those refunds are served
 *       from then on, until the bank is restarted.
 * </ul>
 */
@Service
public class BankService {

  /** HTTP status plus response body. */
  public record Outcome(int status, Object body) {}

  private record LegRecord(
      String transactionId,
      Direction direction,
      String accountReference,
      String currency,
      BigDecimal amount,
      LegStatus status,
      String reasonCode,
      String participantReference) {

    PaymentLegResult toResult() {
      return new PaymentLegResult(
          transactionId, direction, status, reasonCode, participantReference, "SYNTHETIC");
    }
  }

  private record Stored(PaymentLegRequest request, Outcome outcome) {}

  /** How full the ledger is. Not part of the contract. */
  public record LedgerUsage(
      int storedKeys, int reservedForRefunds, int limit, Instant oldestEntryAt, boolean closed) {}

  /** Why a leg is not applied. {@code recordLeg} is false if another leg has its ID. */
  private record Rejection(String code, String message, boolean recordLeg) {
    Outcome toOutcome() {
      return new Outcome(422, new ErrorBody(code, message));
    }
  }

  private static final Rejection LEDGER_FULL =
      new Rejection(
          "MS03",
          "The ledger of this bank is full. It takes no new payment until the bank is restarted.",
          false);

  private static final Pattern CURRENCY = Pattern.compile("[A-Z]{3}");
  // Fits NUMERIC(22, 8), the type FinSim stores amounts in.
  private static final Pattern AMOUNT = Pattern.compile("^\\d{1,14}(\\.\\d{1,8})?$");
  private static final Pattern ADJUSTMENT_KEY = Pattern.compile("finsim:adjustment:(.*):reversal");

  private final BankProperties props;
  private final Map<String, BigDecimal> balances = new TreeMap<>();
  private final Map<String, Stored> byIdempotencyKey = new HashMap<>();
  private final Map<String, LegRecord> legs = new HashMap<>();
  private final Set<String> refundedDebits = new HashSet<>();
  private final String storeId = UUID.randomUUID().toString();
  private long sequence = 0;
  private int refundableDebits = 0;
  private boolean closed = false;
  private Instant oldestEntryAt;

  public BankService(BankProperties props) {
    this.props = props;
    this.balances.putAll(props.accounts());
  }

  /** Applies one leg. Safe to call repeatedly with the same key. */
  public synchronized Outcome applyLeg(String idempotencyKey, PaymentLegRequest request) {
    if (idempotencyKey == null || idempotencyKey.length() < 8 || idempotencyKey.length() > 128) {
      return badRequest(
          "MISSING_IDEMPOTENCY_KEY",
          "The Idempotency-Key header is required (8 to 128 characters).");
    }
    String problem = validate(request);
    if (problem != null) {
      return badRequest("INVALID_REQUEST", problem);
    }

    Stored previous = byIdempotencyKey.get(idempotencyKey);
    if (previous != null) {
      if (!previous.request().equals(request)) {
        return new Outcome(
            409,
            new ErrorBody(
                "IDEMPOTENCY_CONFLICT", "This Idempotency-Key was used with a different request."));
      }
      int status = previous.outcome().status() == 201 ? 200 : previous.outcome().status();
      return new Outcome(status, previous.outcome().body());
    }

    Set<String> named = debitsNamed(idempotencyKey, request);
    Rejection rejection = check(idempotencyKey, request, named);
    if (named.stream().anyMatch(this::isRefundable)) {
      // Nothing is stored, so that the real refund finds its key, its ID and its place unused.
      if (rejection != null) {
        return rejection.toOutcome();
      }
    } else if (!admit(rejection == null && request.direction() == Direction.DEBIT ? 2 : 1)) {
      return LEDGER_FULL.toOutcome();
    }

    Outcome outcome = rejection == null ? apply(request, named) : reject(request, rejection);
    byIdempotencyKey.put(idempotencyKey, new Stored(request, outcome));
    if (oldestEntryAt == null) {
      oldestEntryAt = Instant.now();
    }
    return outcome;
  }

  /** Status of a leg, or empty if this bank never received it. */
  public synchronized Optional<PaymentLegResult> status(String transactionId, Direction direction) {
    return Optional.ofNullable(legs.get(legKey(transactionId, direction))).map(LegRecord::toResult);
  }

  public synchronized BigDecimal balanceOf(String account) {
    return balances.get(account);
  }

  /** Demo helper: current balances as plain strings. Not part of the contract. */
  public synchronized Map<String, String> balances() {
    Map<String, String> view = new LinkedHashMap<>();
    balances.forEach((account, amount) -> view.put(account, amount.toPlainString()));
    return view;
  }

  /** Demo helper: how full the ledger is. Not part of the contract. */
  public synchronized LedgerUsage ledgerUsage() {
    return new LedgerUsage(
        byIdempotencyKey.size(), refundableDebits, props.maxLedgerEntries(), oldestEntryAt, closed);
  }

  public String storeId() {
    return storeId;
  }

  public BankProperties properties() {
    return props;
  }

  // ---------------------------------------------------------------------------------------------

  /**
   * Whether the ledger has room. A debit that moves money needs a second place for its refund. The
   * first refusal closes the ledger, so that no later payment with the same key is taken. Only the
   * refund of a completed debit may use a refused key, which then belongs to that refund.
   */
  private boolean admit(int places) {
    closed |= byIdempotencyKey.size() + refundableDebits + places > props.maxLedgerEntries();
    return !closed;
  }

  /** The debits whose refund a leg is, or looks like, by one of the names FinSim gives a refund. */
  private static Set<String> debitsNamed(String idempotencyKey, PaymentLegRequest r) {
    Set<String> ids = new LinkedHashSet<>();
    if (r.reversalOf() != null) {
      ids.add(r.reversalOf());
    }
    Matcher adjustment = ADJUSTMENT_KEY.matcher(idempotencyKey);
    if (adjustment.matches()) {
      ids.add(adjustment.group(1));
    }
    if (idempotencyKey.endsWith("-rev")) {
      ids.add(withoutSuffix(idempotencyKey));
    }
    String id = r.transactionId();
    if (r.direction() == Direction.CREDIT && (id.endsWith("-rev") || id.endsWith("-adj"))) {
      ids.add(withoutSuffix(id));
    }
    return ids;
  }

  /** The name without {@code -rev} or {@code -adj}: both have four characters. */
  private static String withoutSuffix(String name) {
    return name.substring(0, name.length() - "-rev".length());
  }

  private boolean isRefundable(String debitId) {
    LegRecord debit = legs.get(legKey(debitId, Direction.DEBIT));
    return debit != null
        && debit.status() == LegStatus.COMPLETED
        && !refundedDebits.contains(debitId);
  }

  /** A reversal (ADR 0001), or the compensation of an ATM withdrawal (ADR 0002). */
  private boolean isRefundOf(String debitId, String idempotencyKey, PaymentLegRequest r) {
    LegRecord debit = legs.get(legKey(debitId, Direction.DEBIT));
    if (r.direction() != Direction.CREDIT
        || !debit.accountReference().equals(r.accountReference())
        || !debit.currency().equals(r.money().currency())) {
      return false;
    }
    int difference = new BigDecimal(r.money().amount()).compareTo(debit.amount());
    String adjustmentId = debitId + "-adj";
    if (r.transactionId().equals(adjustmentId)
        || ADJUSTMENT_KEY.matcher(idempotencyKey).matches()) {
      // One name of a compensation is enough to ask for all of it, so no reversal can use it up.
      return r.reversalOf() == null
          && r.transactionId().equals(adjustmentId)
          && idempotencyKey.equals(adjustmentKey(debitId))
          && difference <= 0;
    }
    return debitId.equals(r.reversalOf()) && difference == 0;
  }

  /** Looks only: what keeps a new leg from being applied, or null. */
  private Rejection check(String idempotencyKey, PaymentLegRequest r, Set<String> named) {
    BigDecimal amount = new BigDecimal(r.money().amount());
    String account = r.accountReference();

    if (legs.containsKey(legKey(r.transactionId(), r.direction()))) {
      return new Rejection(
          "DUPL", "A leg with this transactionId and direction already exists.", false);
    }
    if (!props.currencies().contains(r.money().currency())) {
      return new Rejection("AM03", "Currency not supported by this institution.", true);
    }
    if (amount.signum() <= 0) {
      return new Rejection("AM02", "Amount must be greater than zero.", true);
    }
    if (!balances.containsKey(account)) {
      return new Rejection("AC01", "Account does not exist.", true);
    }
    if (props.closedAccounts().contains(account)) {
      return new Rejection("AC04", "Account is closed.", true);
    }

    for (String debitId : named) {
      if (isRefundable(debitId) && !isRefundOf(debitId, idempotencyKey, r)) {
        return new Rejection("MS03", "This leg does not match the debit it would refund.", true);
      }
    }
    if (named.stream().anyMatch(refundedDebits::contains)) {
      return new Rejection("DUPL", "That debit has already been refunded.", true);
    }
    if (named.stream().noneMatch(this::isRefundable)
        && (r.reversalOf() != null || ADJUSTMENT_KEY.matcher(idempotencyKey).matches())) {
      return new Rejection("MS03", "There is no completed debit to refund.", true);
    }

    if (r.direction() == Direction.DEBIT) {
      if (balances.get(account).compareTo(amount) < 0) {
        return new Rejection("AM04", "Insufficient funds.", true);
      }
      if (refundNameIsTaken(r.transactionId(), idempotencyKey)) {
        return new Rejection("DUPL", "A name of this debit's refund is already in use.", true);
      }
    }
    return null;
  }

  /** Such a debit could not be refunded, so it must not move money. */
  private boolean refundNameIsTaken(String debitId, String idempotencyKey) {
    Set<String> keys = Set.of(debitId + "-rev", adjustmentKey(debitId));
    return keys.contains(idempotencyKey)
        || keys.stream().anyMatch(byIdempotencyKey::containsKey)
        || legs.containsKey(legKey(debitId + "-rev", Direction.CREDIT))
        || legs.containsKey(legKey(debitId + "-adj", Direction.CREDIT));
  }

  private static String adjustmentKey(String debitId) {
    return "finsim:adjustment:" + debitId + ":reversal";
  }

  /** Moves the money of a leg that passed every check. */
  private Outcome apply(PaymentLegRequest r, Set<String> named) {
    BigDecimal amount = new BigDecimal(r.money().amount());
    if (r.direction() == Direction.DEBIT) {
      balances.merge(r.accountReference(), amount.negate(), BigDecimal::add);
      refundableDebits++;
    } else {
      balances.merge(r.accountReference(), amount, BigDecimal::add);
      // Only the one debit that this leg refunds: check() refuses a leg that names two.
      named.stream()
          .filter(this::isRefundable)
          .findFirst()
          .ifPresent(
              debitId -> {
                refundedDebits.add(debitId);
                refundableDebits--;
              });
    }
    LegRecord done = record(r, LegStatus.COMPLETED, null);
    return new Outcome(201, done.toResult());
  }

  private Outcome reject(PaymentLegRequest r, Rejection rejection) {
    if (rejection.recordLeg()) {
      record(r, LegStatus.REJECTED, rejection.code());
    }
    return rejection.toOutcome();
  }

  private LegRecord record(PaymentLegRequest r, LegStatus status, String reasonCode) {
    LegRecord leg =
        new LegRecord(
            r.transactionId(),
            r.direction(),
            r.accountReference(),
            r.money().currency(),
            new BigDecimal(r.money().amount()),
            status,
            reasonCode,
            nextReference());
    legs.put(legKey(r.transactionId(), r.direction()), leg);
    return leg;
  }

  private static String validate(PaymentLegRequest r) {
    if (r == null) {
      return "Request body is required.";
    }
    if (isBlank(r.transactionId()) || r.transactionId().length() > 128) {
      return "transactionId is required (up to 128 characters).";
    }
    if (r.direction() == null) {
      return "direction is required (DEBIT or CREDIT).";
    }
    if (isBlank(r.accountReference()) || r.accountReference().length() > 64) {
      return "accountReference is required (up to 64 characters).";
    }
    if (isBlank(r.reference()) || r.reference().length() > 140) {
      return "reference is required (up to 140 characters).";
    }
    if (r.money() == null || isBlank(r.money().amount()) || isBlank(r.money().currency())) {
      return "money.amount and money.currency are required.";
    }
    if (!AMOUNT.matcher(r.money().amount()).matches()) {
      return "money.amount must be a decimal string with at most 14 digits before the point and 8 after it.";
    }
    if (!CURRENCY.matcher(r.money().currency()).matches()) {
      return "money.currency must be three uppercase letters.";
    }
    if (!"SYNTHETIC".equals(r.provenance())) {
      return "provenance must be SYNTHETIC.";
    }
    if (r.reversalOf() != null && r.direction() != Direction.CREDIT) {
      return "reversalOf is only valid on a CREDIT leg.";
    }
    if (r.reversalOf() != null && r.reversalOf().length() > 128) {
      return "reversalOf has up to 128 characters.";
    }
    return null;
  }

  private static boolean isBlank(String s) {
    return s == null || s.isBlank();
  }

  private static Outcome badRequest(String code, String message) {
    return new Outcome(400, new ErrorBody(code, message));
  }

  private static String legKey(String transactionId, Direction direction) {
    return transactionId + "|" + direction;
  }

  private String nextReference() {
    sequence++;
    return "%s-%06d".formatted(props.institutionId(), sequence);
  }
}
