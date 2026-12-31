import type { SimulationSnapshot, SimulationStatus, TransferResponse } from "@/api/types";

const START = "2026-01-01T00:00:00Z";
const BANKS = ["bank-a", "bank-b"].map((id) => ({
  id,
  name: id,
  type: "BANK",
  baseUrl: `http://${id}:9001`,
  capabilities: ["ACCOUNT_DEBIT", "ACCOUNT_CREDIT", "STATUS_QUERY"],
  status: "ACTIVE",
  provenance: "SYNTHETIC",
}));
const SANDBOX = { name: "Sandbox", currencies: ["USD"] };

interface Answer {
  status: number;
  json: unknown;
}

const refuse = (status: number, code: string, message: string): Answer => ({ status, json: { code, message } });

/**
 * The parts of a finsim-api that the Cockpit reads, for several clients at once. Each payment ends UNKNOWN,
 * so that Resolve is offered. The browser tests use it too: it imports types only.
 */
export class FakeSimulation {
  status: SimulationStatus = {
    activeRunId: "run-1",
    lifecycleStatus: "ACTIVE",
    bootId: "boot-1",
    draining: false,
  };
  statusIsDown = false;
  controlEnabled = true;
  clockIsDown = false;
  /** Whether a restore breaks off after its commit, which only a reset ends. */
  restoreFails = false;
  /** The requests that changed something, such as `POST /api/v1/transfers/tx-1/resolve`. */
  readonly changes: string[] = [];
  readonly snapshots: SimulationSnapshot[] = [];
  private readonly transfers = new Map<string, TransferResponse>();
  private readonly held: { matches: RegExp; release: () => void; wait: Promise<void> }[] = [];

  /** What another client does with `reset` and `restore`: the payments stay, in their own run. */
  startRun(runId: string) {
    this.status = { ...this.status, activeRunId: runId };
  }

  pay(transactionId: string): TransferResponse {
    const transfer: TransferResponse = {
      transactionId,
      networkId: "sandbox",
      simulationRunId: this.status.activeRunId,
      createdAt: START,
      updatedAt: START,
      state: "UNKNOWN",
      currentStage: "credit_destination",
      reasonCode: null,
      emittedBy: null,
      pendingAction: "RETRY_CREDIT",
      needsManualReview: false,
      from: { institutionId: "bank-a", accountReference: "ACC-1" },
      to: { institutionId: "bank-b", accountReference: "ACC-2" },
      money: { amount: "50.00", currency: "USD" },
      reference: "RUN",
      stageHistory: [],
      provenance: "SYNTHETIC",
    };
    this.transfers.set(transactionId, transfer);
    return transfer;
  }

  /** Holds the answers to matching requests, made up when they arrive, until the returned function is called. */
  hold(matches: RegExp): () => void {
    let release = () => {};
    const wait = new Promise<void>((resolve) => {
      release = resolve;
    });
    const entry = { matches, release, wait };
    this.held.push(entry);
    return () => {
      this.held.splice(this.held.indexOf(entry), 1);
      release();
    };
  }

  async answer(method: string, url: string, body?: string | null): Promise<Answer> {
    const { pathname, searchParams } = new URL(url, "http://localhost");
    const request = `${method} ${pathname}`;
    if (method !== "GET") this.changes.push(request);
    const wait = this.held.find(({ matches }) => matches.test(request))?.wait;
    const isControl = method === "POST" && /^\/api\/v1\/(clock|simulations)\//.test(pathname);
    const answer =
      isControl && !this.controlEnabled
        ? refuse(403, "SIMULATION_CONTROL_DISABLED", "Simulation control is disabled")
        : this.answerNow(request, searchParams, body);
    await wait;
    return answer;
  }

  /** What `reset` and `restore` answer. Both also end a failed restore. */
  private transition(): Answer {
    this.startRun(`run-${Number(this.status.activeRunId.split("-")[1]) + 1}`);
    this.status = { ...this.status, lifecycleStatus: "ACTIVE" };
    const { activeRunId: simulationRunId, lifecycleStatus } = this.status;
    return { status: 200, json: { simulationRunId, lifecycleStatus, virtualNow: START, durationMs: 1 } };
  }

  private capture(name: string): Answer {
    const { activeRunId: sourceRunId, bootId } = this.status;
    const isUnsettled = [...this.transfers.values()].some(
      (transfer) => transfer.simulationRunId === sourceRunId && transfer.state === "UNKNOWN",
    );
    if (isUnsettled) return refuse(409, "RECONCILIATION_REQUIRED", "Resolve 1 unsettled transfer(s)");
    const snapshotId = `snap-${this.snapshots.length + 1}`;
    const snapshot = { snapshotId, name, sourceRunId, bootId: bootId ?? "", virtualTimestamp: START };
    this.snapshots.push(snapshot);
    return { status: 201, json: snapshot };
  }

  private restore(snapshotId: string): Answer {
    const snapshot = this.snapshots.find((each) => each.snapshotId === snapshotId);
    if (!snapshot) return refuse(404, "SNAPSHOT_NOT_FOUND", `No snapshot ${snapshotId}`);
    if (snapshot.bootId !== this.status.bootId) {
      return refuse(422, "SNAPSHOT_INCOMPATIBLE", "The snapshot is of an earlier boot");
    }
    if (this.restoreFails) {
      this.status = { ...this.status, lifecycleStatus: "FAILED_RESTORE" };
      return refuse(500, "SIMULATION_RESTORE_FAILED", "The restore broke off");
    }
    return this.transition();
  }

  private answerNow(request: string, query: URLSearchParams, body?: string | null): Answer {
    const ok = (json: unknown): Answer => ({ status: 200, json });
    const [, snapshotId] = /^POST \/api\/v1\/simulations\/snapshots\/([^/]+)\/restore$/.exec(request) ?? [];
    if (snapshotId) return this.restore(snapshotId);
    const [, transactionId, action] = /^\w+ \/api\/v1\/transfers\/([^/]+)\/?(\w*)$/.exec(request) ?? [];
    if (transactionId) {
      const transfer = this.transfers.get(transactionId);
      if (!transfer) return { status: 404, json: { code: "NOT_FOUND", message: `No transfer ${transactionId}` } };
      if (action === "trace") return ok({ transactionId, events: [] });
      if (action !== "resolve") return ok(transfer);
      if (this.status.lifecycleStatus !== "ACTIVE") {
        return { status: 500, json: { code: "SIMULATION_RESTORE_FAILED", message: "No active run" } };
      }
      const resolved: TransferResponse = { ...transfer, state: "COMPLETED", pendingAction: "NONE" };
      this.transfers.set(transactionId, resolved);
      return ok(resolved);
    }
    switch (request) {
      case "GET /actuator/health":
        return ok({ status: "UP" });
      case "GET /api/v1/simulations/status":
        return this.statusIsDown ? { status: 503, json: {} } : ok(this.status);
      case "POST /api/v1/simulations/reset":
        return this.transition();
      case "POST /api/v1/simulations/snapshots":
        return this.capture((JSON.parse(body ?? "{}") as { name: string }).name);
      case "GET /api/v1/networks":
        return ok([{ ...SANDBOX, id: "sandbox", memberIds: BANKS.map(({ id }) => id), provenance: "SYNTHETIC" }]);
      case "GET /api/v1/networks/sandbox/directory":
        return ok({ ...SANDBOX, networkId: "sandbox", participants: BANKS });
      case "GET /api/v1/institutions":
        return ok(BANKS);
      case "GET /api/v1/faults":
        return ok([]);
      case "POST /api/v1/faults":
        return { status: 409, json: { code: "SIMULATION_BUSY", message: "The simulation is busy" } };
      case "GET /api/v1/clock":
        if (this.clockIsDown) return { status: 503, json: {} };
        return ok({ virtualNow: START, baseline: START, pendingEvents: 0, controlEnabled: this.controlEnabled });
      case "POST /api/v1/clock/advance":
        return ok({ previousVirtualTime: START, virtualNow: "2026-01-01T01:00:00Z", drainedEvents: 0 });
      case "GET /api/v1/transfers": {
        const items = [...this.transfers.values()].filter(
          ({ simulationRunId }) => simulationRunId === this.status.activeRunId,
        );
        const offset = Number(query.get("offset") ?? 0);
        const limit = Number(query.get("limit") ?? 25);
        return ok({ items: items.slice(offset, offset + limit), total: items.length, limit, offset });
      }
      case "POST /api/v1/networks/sandbox/transfers":
        return { status: 201, json: this.pay(`tx-new-${this.transfers.size + 1}`) };
      default:
        return { status: 404, json: { code: "NOT_FOUND", message: request } };
    }
  }
}
