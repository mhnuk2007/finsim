import { useMutation, useQueries, useQuery, useQueryClient } from "@tanstack/react-query";
import { Ban, CreditCard, FastForward, Lock } from "lucide-react";
import { type FormEvent, type ReactNode, useEffect, useRef, useState } from "react";
import { getStoredOperatorToken } from "@/api/client";
import { useFinSimApi } from "@/api/FinSimApiContext";
import { formatMutationError, isOperatorGuardError } from "@/api/readOnlyGuard";
import type {
  AuthorizationResponse,
  AuthorizeRequest,
  CaptureAuthorizationRequest,
  ConnectionMode,
  NetworkDirectory,
  TransferResponse,
} from "@/api/types";
import { formatElapsed, formatVirtualTimestampCompact } from "@/components/clock/virtualClockUtils";
import {
  MutationAlert,
  mutationError,
  type MutationError,
} from "@/components/shared/MutationAlert";
import { AuthorizationBadge } from "@/components/shared/StateBadge";
import { useToast } from "@/components/shared/Toast";
import {
  type CardSession,
  type CardStep,
  isOpen,
  unsettledCapture,
  withObserved,
} from "@/features/cards/cardSession";
import { keepControlDenial } from "@/lib/clockControl";
import { getEligiblePaymentParticipants, resolveSelectedId } from "@/lib/directoryTargets";
import { mutationNetworkMode } from "@/lib/mutationNetworkMode";
import { cn, formatMoney, generateIdempotencyKey } from "@/lib/utils";
import { getDemoLedger, getDemoSession } from "@/mocks/demoEngine";

const LIFETIMES = [
  { ttl: "PT15M", label: "15 minutes" },
  { ttl: "PT2H", label: "2 hours" },
  { ttl: "PT24H", label: "24 hours" },
  { ttl: "PT168H", label: "7 days" },
];

type Change =
  | { kind: "AUTHORIZED"; body: AuthorizeRequest }
  | { kind: "CAPTURE"; id: string; body: CaptureAuthorizationRequest; amount: string }
  | { kind: "VOIDED"; id: string };

const panelClass =
  "rounded-xl border border-slate-200 bg-white p-4 dark:border-slate-800 dark:bg-slate-900";
const inputClass =
  "w-full rounded-lg border border-slate-200 bg-slate-50 px-2.5 py-1.5 font-mono text-xs disabled:opacity-60 dark:border-slate-700 dark:bg-slate-950";
const buttonClass =
  "inline-flex items-center justify-center gap-1.5 rounded-lg border border-slate-300 bg-white px-3 py-2 text-xs font-semibold text-slate-700 transition hover:bg-slate-50 disabled:opacity-50 dark:border-slate-700 dark:bg-slate-800 dark:text-slate-200 dark:hover:bg-slate-700";
const primaryClass =
  "inline-flex items-center justify-center gap-1.5 rounded-lg border border-transparent bg-signal-600 px-3 py-2 text-xs font-semibold text-white transition hover:bg-signal-700 disabled:opacity-50 dark:bg-signal-500 dark:text-slate-950 dark:hover:bg-signal-400";
const headingClass = "text-sm font-semibold text-slate-900 dark:text-slate-100";
const mutedClass = "text-slate-600 dark:text-slate-400";

interface CardsViewProps {
  mode: ConnectionMode;
  networkId: string;
  session: CardSession;
  onSessionChange: (change: (session: CardSession) => CardSession) => void;
  /** Whether the mode, the server and the network are still those of the render that gave it. */
  isCurrentScope: () => boolean;
  /** Shows a capture with its trace, where an UNKNOWN one is resolved. */
  onOpenTransfer: (transfer: TransferResponse) => void;
  onOpenLiveAuth?: () => void;
}

/** Card authorizations (ADR 0004): FinSim holds the money, and each capture is a payment of its own. */
export function CardsView({
  mode: propMode,
  networkId,
  session,
  onSessionChange,
  isCurrentScope,
  onOpenTransfer,
  onOpenLiveAuth,
}: CardsViewProps) {
  const { api, mode, apiBaseUrl } = useFinSimApi(propMode);
  const queryClient = useQueryClient();
  const { showToast } = useToast();
  const isMounted = useRef(true);
  useEffect(() => {
    isMounted.current = true;
    return () => {
      isMounted.current = false;
    };
  }, []);
  const [errorState, setErrorState] = useState<MutationError | null>(null);

  const directoryQuery = useQuery({
    queryKey: ["directory", mode, apiBaseUrl, networkId],
    queryFn: () => api.getNetworkDirectory(networkId),
  });
  const clockKey = ["clock", mode, apiBaseUrl];
  const clockQuery = useQuery({
    queryKey: clockKey,
    queryFn: () => api.getClock(),
  });
  const clock = clockQuery.data;

  // The next Demo session uses the same IDs again.
  const holdKey = (id: string) => [
    "card",
    mode,
    apiBaseUrl,
    mode === "demo" ? getDemoSession() : "",
    id,
  ];
  const holdQueries = useQueries({
    queries: session.holds.map(({ id }) => ({
      queryKey: holdKey(id),
      queryFn: () => api.getAuthorization(id),
      // Another client can move the clock of the server.
      refetchInterval: mode === "live" ? 15_000 : (false as const),
    })),
  });
  const shownIndex = session.holds.findIndex(({ id }) => id === session.shownId);
  const hold = session.holds[shownIndex];
  const holdQuery = holdQueries[shownIndex];
  const authorization = holdQuery?.data;

  const unsettledId = hold && unsettledCapture(hold.steps);
  const captureQuery = useQuery({
    queryKey: [...holdKey(hold?.id ?? ""), "capture", unsettledId],
    queryFn: async () => {
      const [{ transactionId, state }, virtualAt] = await Promise.all([
        api.getTransfer(unsettledId!),
        api.getTrace(unsettledId!).then(
          ({ events }) => events[events.length - 1]?.virtualAt,
          () => undefined,
        ),
      ]);
      return { transactionId, state, virtualAt };
    },
    enabled: unsettledId !== undefined,
    refetchInterval: mode === "live" ? 15_000 : false,
  });
  const capture = captureQuery.data;

  const readLedger = (of: AuthorizationResponse) =>
    mode === "demo" ? getDemoLedger(of.from.institutionId, of.from.accountReference) : undefined;

  const fail = (error: unknown, fallback: string) => {
    const isAuthGuard = isOperatorGuardError(error);
    const message = formatMutationError(error, fallback, Boolean(getStoredOperatorToken()));
    setErrorState(mutationError(message, isAuthGuard));
    showToast(message, isAuthGuard ? "warning" : "error", { announced: !isMounted.current });
  };

  const changeMutation = useMutation({
    networkMode: mutationNetworkMode(mode),
    onMutate: () => ({ onSessionChange, isCurrentScope }),
    mutationFn: async ({ change, key }: { change: Change; key: string }) => {
      const answer =
        change.kind === "AUTHORIZED"
          ? await api.authorize(key, change.body)
          : change.kind === "CAPTURE"
            ? await api.captureAuthorization(change.id, key, change.body)
            : await api.voidAuthorization(change.id, key);
      // The change is made. Without the clock only its time is missing.
      const virtualAt = await api.getClock().then(
        ({ virtualNow }) => virtualNow,
        () => undefined,
      );
      return { answer, virtualAt };
    },
    onSuccess: ({ answer, virtualAt }, { change }, context) => {
      if (!context?.isCurrentScope()) return;
      const { authorizationId: id } = answer;
      const step: CardStep = {
        kind: change.kind,
        virtualAt,
        ledger: readLedger(answer),
        amount:
          change.kind === "AUTHORIZED"
            ? answer.authorizedAmount
            : change.kind === "CAPTURE"
              ? change.amount
              : answer.voidedAmount,
        transferId: answer.captureTransferId,
        outcome: answer.captureTransferState,
      };
      context.onSessionChange(({ holds }) => ({
        holds: holds.some((known) => known.id === id)
          ? holds.map((known) =>
              known.id === id ? { ...known, steps: [...known.steps, step] } : known,
            )
          : [...holds, { id, steps: [step] }],
        shownId: id,
        failed: null,
      }));
      queryClient.setQueryData(holdKey(id), answer);
      setErrorState(null);
      queryClient.invalidateQueries({ queryKey: ["card"] });
      queryClient.invalidateQueries({ queryKey: ["clock", mode, apiBaseUrl] });
      queryClient.invalidateQueries({ queryKey: ["transfers"] });
      queryClient.invalidateQueries({ queryKey: ["faults", mode, apiBaseUrl] });
      const isDone = step.outcome === undefined || step.outcome === "COMPLETED";
      showToast(
        `${id}: ${describeStep(step, answer.currency)}`,
        isDone ? "success" : step.outcome === "UNKNOWN" ? "warning" : "error",
      );
    },
    onError: (error, { change, key }, context) => {
      if (!context?.isCurrentScope()) return;
      context.onSessionChange((current) => ({
        ...current,
        failed: { request: JSON.stringify(change), key },
      }));
      queryClient.invalidateQueries({ queryKey: ["card"] });
      fail(error, "The hold was not changed");
    },
  });
  const send = (change: Change) => {
    const { failed } = session;
    const isRepeat = failed?.request === JSON.stringify(change);
    changeMutation.mutate({ change, key: isRepeat ? failed.key : generateIdempotencyKey("card") });
  };

  const clockMutation = useMutation({
    networkMode: mutationNetworkMode(mode),
    onMutate: () => ({ isCurrentScope, clockKey }),
    mutationFn: (advanceTo: string) => api.advanceClock({ advanceTo }),
    onSuccess: ({ virtualNow }, _advanceTo, context) => {
      queryClient.invalidateQueries();
      if (!context?.isCurrentScope()) return;
      setErrorState(null);
      showToast(`Virtual clock advanced to ${formatVirtualTimestampCompact(virtualNow)}`, "info");
    },
    onError: async (error, _advanceTo, context) => {
      const isControlDenial =
        context !== undefined && (await keepControlDenial(queryClient, context.clockKey, error));
      if (!context?.isCurrentScope()) return;
      if (isControlDenial) {
        // The note beside the button says the rest, for as long as it is true.
        showToast("The virtual clock was not advanced", "warning");
        return;
      }
      queryClient.invalidateQueries({ queryKey: context.clockKey });
      fail(error, "The virtual clock was not advanced");
    },
  });
  const isBusy = changeMutation.isPending || clockMutation.isPending;

  useEffect(() => {
    // While a request runs, its own answer says what it changed.
    if (!authorization || isBusy) return;
    onSessionChange((current) => {
      const known = current.holds.find(({ id }) => id === authorization.authorizationId);
      const steps =
        known && withObserved(known.steps, authorization, capture, () => readLedger(authorization));
      if (!known || steps === known.steps) return current;
      return {
        ...current,
        holds: current.holds.map((each) =>
          each === known ? { ...known, steps: steps ?? known.steps } : each,
        ),
      };
    });
  }, [authorization, capture, isBusy]);

  const openTrace = async (transferId: string) => {
    try {
      const transfer = await api.getTransfer(transferId);
      if (isMounted.current) onOpenTransfer(transfer);
    } catch (error) {
      if (isMounted.current) fail(error, `Could not load transfer ${transferId}`);
    }
  };

  return (
    <div className="grid gap-4 lg:grid-cols-3">
      <div className="space-y-3">
        <AuthorizeForm
          networkId={networkId}
          directory={directoryQuery.data}
          problem={
            directoryQuery.isError
              ? "Could not load the network directory, so no hold can be made."
              : undefined
          }
          busy={isBusy}
          onAuthorize={(body) => send({ kind: "AUTHORIZED", body })}
        />
        {session.holds.length > 1 && (
          <div className={cn(panelClass, "space-y-2")}>
            <h2 className={headingClass}>Holds of this tab</h2>
            <ul className="space-y-1">
              {session.holds.map(({ id }, index) => {
                const state = holdQueries[index]?.data?.state;
                return (
                  <li key={id}>
                    <button
                      type="button"
                      aria-pressed={id === session.shownId}
                      onClick={() => {
                        setErrorState(null);
                        onSessionChange((current) => ({ ...current, shownId: id }));
                      }}
                      className={cn(
                        "flex w-full flex-wrap items-center justify-between gap-2 rounded-lg px-2 py-1.5 text-left transition",
                        id === session.shownId
                          ? "bg-signal-500/10"
                          : "hover:bg-slate-50 dark:hover:bg-slate-800/50",
                      )}
                    >
                      <span className="break-all font-mono text-xs font-semibold">{id}</span>
                      {state && <AuthorizationBadge state={state} />}
                    </button>
                  </li>
                );
              })}
            </ul>
          </div>
        )}
      </div>

      <div className="min-w-0 space-y-3 lg:col-span-2">
        {errorState && (
          <MutationAlert
            key={errorState.id}
            message={errorState.message}
            isAuthGuard={errorState.isAuthGuard}
            mode={mode}
            onOpenLiveAuth={onOpenLiveAuth}
          />
        )}
        {!hold ? (
          <div className={cn(panelClass, "py-10 text-center text-xs", mutedClass)}>
            No hold yet. Authorize one to capture, void or expire it here.
          </div>
        ) : !authorization ? (
          <div role="status" className={cn(panelClass, "py-10 text-center text-xs", mutedClass)}>
            {holdQuery?.isError
              ? `${hold.id} could not be read: ${holdQuery.error.message}`
              : `Loading ${hold.id}…`}
          </div>
        ) : (
          <>
            {holdQuery?.isError && (
              <p role="status" className="text-xs text-amber-800 dark:text-amber-300">
                {hold.id} could not be read again, so what is shown may be out of date:{" "}
                {holdQuery.error.message}
              </p>
            )}
            <HoldPanel
              key={hold.id}
              authorization={authorization}
              unsettledId={unsettledId}
              virtualNow={clock?.virtualNow}
              isClockLocked={mode === "live" && clock?.controlEnabled === false}
              balances={
                mode === "demo" ? (
                  <Amounts
                    label={`Cardholder ${authorization.from.institutionId}:${authorization.from.accountReference}`}
                    currency={authorization.currency}
                    rows={ledgerRows(readLedger(authorization))}
                  />
                ) : (
                  <p className={mutedClass}>
                    The Live API has no endpoint for balances yet, so the cardholder's ledger and
                    available balance are shown in Demo Mode only.
                  </p>
                )
              }
              busy={isBusy}
              onCapture={(amount, finalCapture) =>
                send({
                  kind: "CAPTURE",
                  id: hold.id,
                  body: { ...(amount && { amount }), finalCapture },
                  amount: amount || authorization.remainingHold,
                })
              }
              onVoid={() => send({ kind: "VOIDED", id: hold.id })}
              onExpire={() => clockMutation.mutate(authorization.expiresAt)}
              onResolve={() => unsettledId && void openTrace(unsettledId)}
            />
            <Timeline
              steps={hold.steps}
              currency={authorization.currency}
              hasBalances={mode === "demo"}
              onOpenTrace={openTrace}
            />
          </>
        )}
      </div>
    </div>
  );
}

function Field({ id, label, children }: { id: string; label: string; children: ReactNode }) {
  return (
    <label htmlFor={id} className="block space-y-1 text-xs">
      <span className={mutedClass}>{label}</span>
      {children}
    </label>
  );
}

function AuthorizeForm({
  networkId,
  directory,
  problem,
  busy,
  onAuthorize,
}: {
  networkId: string;
  directory: NetworkDirectory | undefined;
  problem?: string;
  busy: boolean;
  onAuthorize: (body: AuthorizeRequest) => void;
}) {
  const [issuer, setIssuer] = useState("");
  const [cardholder, setCardholder] = useState("ACC-1");
  const [acquirer, setAcquirer] = useState("");
  const [merchant, setMerchant] = useState("ACC-2");
  const [amount, setAmount] = useState("100.00");
  const [currency, setCurrency] = useState("");
  const [ttl, setTtl] = useState("PT2H");

  const { debit, credit } = getEligiblePaymentParticipants(directory);
  // The issuer also gives the money back when a capture fails halfway.
  const issuers = debit.filter((bank) => credit.includes(bank));
  const currencies = (directory?.currencies ?? []).map((id) => ({ id }));
  const from = resolveSelectedId(issuer, issuers);
  const to = resolveSelectedId(acquirer, credit, from);
  const chosenCurrency = resolveSelectedId(currency, currencies);
  const isReady = Boolean(from && to && chosenCurrency);

  const submit = (event: FormEvent) => {
    event.preventDefault();
    if (!isReady || busy) return;
    onAuthorize({
      networkId,
      from: { institutionId: from, accountReference: cardholder },
      to: { institutionId: to, accountReference: merchant },
      money: { amount, currency: chosenCurrency },
      ttl,
    });
  };
  const options = (items: { id: string }[]) =>
    items.map(({ id }) => (
      <option key={id} value={id}>
        {id}
      </option>
    ));

  return (
    <form onSubmit={submit} className={cn(panelClass, "space-y-3")}>
      <h2 className={headingClass}>Authorize a card payment</h2>
      <p className={cn("text-xs", mutedClass)}>
        FinSim holds the money in its ledger. No bank is asked before a capture.
      </p>
      <div className="grid grid-cols-2 gap-2">
        <Field id="card-issuer" label="Issuer">
          <select id="card-issuer" value={from} disabled={!from} onChange={(e) => setIssuer(e.target.value)} className={inputClass}>
            {options(issuers)}
          </select>
        </Field>
        <Field id="card-cardholder" label="Cardholder account">
          <input id="card-cardholder" value={cardholder} onChange={(e) => setCardholder(e.target.value)} className={inputClass} />
        </Field>
        <Field id="card-acquirer" label="Acquirer">
          <select id="card-acquirer" value={to} disabled={!to} onChange={(e) => setAcquirer(e.target.value)} className={inputClass}>
            {options(credit)}
          </select>
        </Field>
        <Field id="card-merchant" label="Merchant account">
          <input id="card-merchant" value={merchant} onChange={(e) => setMerchant(e.target.value)} className={inputClass} />
        </Field>
        <Field id="card-amount" label="Amount to hold">
          <input id="card-amount" inputMode="decimal" value={amount} onChange={(e) => setAmount(e.target.value)} className={inputClass} />
        </Field>
        <Field id="card-currency" label="Currency">
          <select id="card-currency" value={chosenCurrency} disabled={!chosenCurrency} onChange={(e) => setCurrency(e.target.value)} className={inputClass}>
            {options(currencies)}
          </select>
        </Field>
      </div>
      <Field id="card-ttl" label="Expires after, on the virtual clock">
        <select id="card-ttl" value={ttl} onChange={(e) => setTtl(e.target.value)} className={inputClass}>
          {LIFETIMES.map((lifetime) => (
            <option key={lifetime.ttl} value={lifetime.ttl}>
              {lifetime.label}
            </option>
          ))}
        </select>
      </Field>
      {problem ? (
        <p className="text-xs text-rose-700 dark:text-rose-400">{problem}</p>
      ) : (
        directory &&
        !isReady && (
          <p className="text-xs text-amber-800 dark:text-amber-300">
            {networkId} needs an active issuer with ACCOUNT_DEBIT and ACCOUNT_CREDIT, and an active
            acquirer with ACCOUNT_CREDIT.
          </p>
        )
      )}
      <button type="submit" disabled={busy || !isReady} className={cn(primaryClass, "w-full")}>
        <CreditCard className="h-3.5 w-3.5" />
        Authorize
      </button>
    </form>
  );
}

function ledgerRows(view: CardStep["ledger"]): [string, string][] {
  if (!view) return [];
  return [
    ["Ledger balance", view.ledger],
    ["Held", view.held],
    ["Available", view.available],
  ];
}

function Amounts({
  label,
  currency,
  rows,
}: {
  label: string;
  currency: string;
  rows: [string, string][];
}) {
  return (
    <div role="group" aria-label={label} className="space-y-1.5">
      <h3 className="break-all font-semibold">{label}</h3>
      <dl className="flex flex-wrap gap-x-6 gap-y-2">
        {rows.map(([name, amount]) => (
          <div key={name}>
            <dt className={mutedClass}>{name}</dt>
            <dd className="font-mono font-semibold tabular-nums">{formatMoney(amount, currency)}</dd>
          </div>
        ))}
      </dl>
    </div>
  );
}

function HoldPanel({
  authorization,
  unsettledId,
  virtualNow,
  isClockLocked,
  balances,
  busy,
  onCapture,
  onVoid,
  onExpire,
  onResolve,
}: {
  authorization: AuthorizationResponse;
  unsettledId: string | undefined;
  virtualNow: string | undefined;
  isClockLocked: boolean;
  balances: ReactNode;
  busy: boolean;
  /** An empty amount stands for all that is held. */
  onCapture: (amount: string, finalCapture: boolean) => void;
  onVoid: () => void;
  onExpire: () => void;
  onResolve: () => void;
}) {
  const [amount, setAmount] = useState("40.00");
  const { authorizationId, currency, state, expiresAt } = authorization;
  const untilExpiry = virtualNow ? Date.parse(expiresAt) - Date.parse(virtualNow) : undefined;
  const isDue = untilExpiry !== undefined && untilExpiry <= 0;
  const canChange = isOpen(state) && !unsettledId && !busy;
  const share = (part: string) =>
    `${(Number(part) / Number(authorization.authorizedAmount)) * 100}%`;

  return (
    <section
      aria-label={`Hold ${authorizationId}`}
      className={cn(panelClass, "space-y-4 text-xs text-slate-700 dark:text-slate-300")}
    >
      <div className="flex flex-wrap items-center justify-between gap-2">
        <h2 className={cn(headingClass, "break-all font-mono")}>{authorizationId}</h2>
        <AuthorizationBadge state={state} />
      </div>
      <p>{describeState(authorization)}</p>

      <div
        aria-hidden="true"
        className="flex h-2 overflow-hidden rounded-full bg-slate-200 dark:bg-slate-800"
      >
        <span className="bg-emerald-500" style={{ width: share(authorization.capturedAmount) }} />
        <span className="bg-amber-500" style={{ width: share(authorization.remainingHold) }} />
      </div>
      <Amounts
        label="This hold"
        currency={currency}
        rows={[
          ["Authorized", authorization.authorizedAmount],
          ["Captured", authorization.capturedAmount],
          ["Released", authorization.voidedAmount],
          ["Remaining hold", authorization.remainingHold],
        ]}
      />
      {balances}
      <p>
        {state === "EXPIRED" ? "Expired" : "Expires"} at{" "}
        <span className="font-mono">{formatVirtualTimestampCompact(expiresAt)}</span> on the virtual
        clock
        {isOpen(state) && untilExpiry !== undefined && untilExpiry > 0 && (
          <> (in {formatElapsed(untilExpiry) ?? "less than a second"})</>
        )}
        .
      </p>

      {unsettledId && (
        <div
          role="status"
          className="space-y-2 rounded-lg border border-amber-500/40 bg-amber-500/10 p-3 text-amber-800 dark:text-amber-200"
        >
          <p>
            Capture <span className="break-all font-mono">{unsettledId}</span> is UNKNOWN. Capture
            and void are blocked until it is resolved
            {isDue ? ", and so is the expiry, which is due." : ". The hold can't expire before that."}
          </p>
          <button
            type="button"
            onClick={onResolve}
            className="rounded-lg border border-amber-500/40 px-2.5 py-1.5 font-semibold transition motion-reduce:transition-none hover:bg-amber-500/20"
          >
            Open the capture to resolve it
          </button>
        </div>
      )}

      <div className="flex flex-wrap items-end gap-2">
        <div className="w-40">
          <Field id="card-capture-amount" label={`Amount to capture, ${currency}`}>
            <input
              id="card-capture-amount"
              inputMode="decimal"
              value={amount}
              disabled={!canChange}
              onChange={(e) => setAmount(e.target.value)}
              className={inputClass}
            />
          </Field>
        </div>
        <button
          type="button"
          disabled={!canChange || !amount.trim()}
          onClick={() => onCapture(amount.trim(), false)}
          className={primaryClass}
        >
          Capture part
        </button>
        <button
          type="button"
          disabled={!canChange || !amount.trim()}
          onClick={() => onCapture(amount.trim(), true)}
          title="Captures the amount and releases the rest"
          className={buttonClass}
        >
          Final capture
        </button>
        <button
          type="button"
          disabled={!canChange}
          onClick={() => onCapture("", true)}
          className={buttonClass}
        >
          Capture all
        </button>
        <button type="button" disabled={!canChange} onClick={onVoid} className={buttonClass}>
          <Ban className="h-3.5 w-3.5" />
          Void
        </button>
        <button
          type="button"
          disabled={!isOpen(state) || busy || isClockLocked || untilExpiry === undefined || isDue}
          onClick={onExpire}
          className={buttonClass}
        >
          <FastForward className="h-3.5 w-3.5" />
          Advance clock to expiry
        </button>
      </div>
      {isClockLocked && isOpen(state) && (
        <p className="flex items-center gap-1.5 text-amber-800 dark:text-amber-300">
          <Lock className="h-3.5 w-3.5 shrink-0" />
          This server doesn't let clients move its virtual clock.
        </p>
      )}
    </section>
  );
}

function describeState({ state, capturedAmount, voidedAmount }: AuthorizationResponse): string {
  const isZero = (amount: string) => Number(amount) === 0;
  switch (state) {
    case "AUTHORIZED":
      return "The money is held, and none of it has moved.";
    case "PARTIALLY_CAPTURED":
      return "A part is captured. The rest stays held until it is captured, voided or expired.";
    case "CAPTURED":
      return isZero(voidedAmount)
        ? "All of the money is captured."
        : "Captured. The final capture released the rest.";
    default:
      return `The ${isZero(capturedAmount) ? "money" : "rest"} was released${
        state === "EXPIRED" ? " when the hold expired" : ""
      }.${isZero(capturedAmount) ? "" : " What was captured before stays with the merchant."}`;
  }
}

function describeStep({ kind, amount, outcome, resolved }: CardStep, currency: string): string {
  const money = amount === undefined ? "" : ` ${formatMoney(amount, currency)}`;
  switch (kind) {
    case "AUTHORIZED":
      return `Authorized${money}`;
    case "CAPTURE":
      return `Capture${money && ` of${money}`}: ${resolved ? "resolved, " : ""}${outcome}`;
    case "VOIDED":
      return `Voided, released${money}`;
    case "EXPIRED":
      return `Expired, released${money}`;
  }
}

function Timeline({
  steps,
  currency,
  hasBalances,
  onOpenTrace,
}: {
  steps: CardStep[];
  currency: string;
  hasBalances: boolean;
  onOpenTrace: (transferId: string) => void;
}) {
  return (
    <section
      aria-label="Timeline"
      className={cn(panelClass, "space-y-2 text-xs text-slate-700 dark:text-slate-300")}
    >
      <h2 className={headingClass}>Timeline</h2>
      <p className={mutedClass}>
        A capture is a payment with a trace of its own. Holds, voids and expiries reach no bank, so
        they have none.
      </p>
      {/* A keyboard has to reach a table that scrolls. */}
      <div role="region" aria-label="Steps of the hold" tabIndex={0} className="overflow-x-auto">
        <table className="w-full tabular-nums">
          <thead>
            <tr className={cn("text-left", mutedClass)}>
              <th scope="col" className="pr-3 font-medium">Virtual time</th>
              <th scope="col" className="pr-3 font-medium">Step</th>
              {hasBalances && (
                <>
                  <th scope="col" className="pl-3 text-right font-medium">Ledger</th>
                  <th scope="col" className="pl-3 text-right font-medium">Held</th>
                  <th scope="col" className="pl-3 text-right font-medium">Available</th>
                </>
              )}
            </tr>
          </thead>
          <tbody>
            {steps.map((step, index) => (
              <tr key={index} className="border-t border-slate-100 dark:border-slate-800">
                <td className="py-1.5 pr-3 font-mono sm:whitespace-nowrap">
                  {step.virtualAt ? formatVirtualTimestampCompact(step.virtualAt) : "–"}
                </td>
                <td className="py-1.5 pr-3">
                  {describeStep(step, currency)}
                  {step.transferId && (
                    <button
                      type="button"
                      onClick={() => onOpenTrace(step.transferId!)}
                      className="block break-all text-left font-mono text-signal-700 underline underline-offset-2 dark:text-signal-300"
                    >
                      Trace of {step.transferId}
                    </button>
                  )}
                </td>
                {hasBalances &&
                  (step.ledger
                    ? [step.ledger.ledger, step.ledger.held, step.ledger.available]
                    : ["", "", ""]
                  ).map((amount, column) => (
                    <td key={column} className="whitespace-nowrap py-1.5 pl-3 text-right font-mono">
                      {amount ? formatMoney(amount, "").trim() : "–"}
                    </td>
                  ))}
              </tr>
            ))}
          </tbody>
        </table>
      </div>
    </section>
  );
}
