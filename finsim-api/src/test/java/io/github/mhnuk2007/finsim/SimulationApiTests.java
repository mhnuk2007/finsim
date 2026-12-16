package io.github.mhnuk2007.finsim;

import static org.assertj.core.api.Assertions.assertThat;
import static org.mockito.ArgumentMatchers.any;
import static org.mockito.ArgumentMatchers.anyString;
import static org.mockito.Mockito.when;

import com.jayway.jsonpath.JsonPath;
import io.github.mhnuk2007.finsim.core.AccountRef;
import io.github.mhnuk2007.finsim.ledger.LedgerDtos.AccountBalanceView;
import io.github.mhnuk2007.finsim.ledger.LedgerService;
import io.github.mhnuk2007.finsim.simulation.SimulationLifecycleService;
import io.github.mhnuk2007.finsim.transfer.internal.ParticipantClient;
import io.github.mhnuk2007.finsim.transfer.internal.ParticipantClient.PaymentCallOutcome;
import java.net.URI;
import java.net.http.HttpClient;
import java.net.http.HttpRequest;
import java.net.http.HttpRequest.BodyPublishers;
import java.net.http.HttpResponse;
import java.net.http.HttpResponse.BodyHandlers;
import java.nio.charset.StandardCharsets;
import java.security.MessageDigest;
import java.time.Instant;
import java.util.HexFormat;
import java.util.UUID;
import org.junit.jupiter.api.BeforeEach;
import org.junit.jupiter.api.DisplayName;
import org.junit.jupiter.api.Test;
import org.springframework.beans.factory.annotation.Autowired;
import org.springframework.beans.factory.annotation.Value;
import org.springframework.boot.test.context.SpringBootTest;
import org.springframework.context.annotation.Import;
import org.springframework.jdbc.core.JdbcTemplate;
import org.springframework.test.context.bean.override.mockito.MockitoBean;

@SpringBootTest(webEnvironment = SpringBootTest.WebEnvironment.RANDOM_PORT)
@Import(TestcontainersConfiguration.class)
class SimulationApiTests {

  @Value("${local.server.port}")
  int port;

  @Autowired SimulationLifecycleService lifecycleService;
  @Autowired LedgerService ledgerService;
  @Autowired JdbcTemplate jdbcTemplate;
  @MockitoBean ParticipantClient participantClient;

  private final HttpClient http = HttpClient.newHttpClient();

  @BeforeEach
  void resetToCleanBaseline() {
    lifecycleService.resetToBaseline();
    when(participantClient.applyLeg(anyString(), anyString(), any()))
        .thenAnswer(
            inv -> {
              String legKey = inv.getArgument(1, String.class);
              return PaymentCallOutcome.completed(legKey != null ? legKey : "leg-tx");
            });
  }

  private HttpResponse<String> get(String path) throws Exception {
    return http.send(
        HttpRequest.newBuilder(URI.create("http://localhost:" + port + path)).GET().build(),
        BodyHandlers.ofString());
  }

  private HttpResponse<String> post(String path, String idempotencyKey, String jsonBody)
      throws Exception {
    HttpRequest.Builder builder =
        HttpRequest.newBuilder(URI.create("http://localhost:" + port + path));
    if (jsonBody != null) {
      builder.header("Content-Type", "application/json").POST(BodyPublishers.ofString(jsonBody));
    } else {
      builder.POST(BodyPublishers.noBody());
    }
    if (idempotencyKey != null) {
      builder.header("Idempotency-Key", idempotencyKey);
    }
    return http.send(builder.build(), BodyHandlers.ofString());
  }

  @Test
  @DisplayName(
      "Issue #32 PR3: /api/v1/simulations/* HTTP snapshot, restore, reset, and status workflow")
  void httpLifecycleSnapshotRestoreAndReset() throws Exception {
    HttpResponse<String> initialStatus = get("/api/v1/simulations/status");
    assertThat(initialStatus.statusCode()).isEqualTo(200);
    String run1 = JsonPath.read(initialStatus.body(), "$.activeRunId");
    assertThat(JsonPath.<String>read(initialStatus.body(), "$.lifecycleStatus"))
        .isEqualTo("ACTIVE");
    assertThat(JsonPath.<Boolean>read(initialStatus.body(), "$.controlEnabled")).isTrue();

    // Advance virtual clock, add seeded fault rule, execute a transfer, and capture snapshot
    assertThat(post("/api/v1/clock/advance", null, "{\"advanceBy\":\"PT2H\"}").statusCode())
        .isEqualTo(200);
    assertThat(
            post(
                    "/api/v1/faults",
                    null,
                    "{\"target\":\"bank-b\",\"type\":\"DELAY\",\"delayMs\":1,\"probability\":0.5,\"seed\":12345}")
                .statusCode())
        .isEqualTo(201);
    HttpResponse<String> tx1 =
        post(
            "/api/v1/networks/sandbox/transfers",
            "idem-sim-http-1",
            "{\"from\":{\"institutionId\":\"bank-a\",\"accountReference\":\"ACC-1\"},"
                + "\"to\":{\"institutionId\":\"bank-b\",\"accountReference\":\"ACC-2\"},"
                + "\"money\":{\"amount\":\"75.00\",\"currency\":\"USD\"},\"reference\":\"snap-http\"}");
    assertThat(tx1.statusCode()).isEqualTo(201);

    HttpResponse<String> snapRes =
        post(
            "/api/v1/simulations/snapshots",
            null,
            "{\"name\":\"after-75-usd\",\"description\":\"HTTP API snapshot\"}");
    assertThat(snapRes.statusCode()).isEqualTo(201);
    String snapshotId = JsonPath.read(snapRes.body(), "$.snapshotId");
    assertThat(snapshotId).startsWith("snap-");
    assertThat(JsonPath.<String>read(snapRes.body(), "$.sourceRunId")).isEqualTo(run1);
    assertThat(JsonPath.<String>read(snapRes.body(), "$.virtualTimestamp"))
        .isEqualTo("1970-01-01T02:00:00Z");

    // Mutate state after snapshot: advance clock, delete faults, reuse key target
    assertThat(post("/api/v1/clock/advance", null, "{\"advanceBy\":\"PT5H\"}").statusCode())
        .isEqualTo(200);
    assertThat(
            http.send(
                    HttpRequest.newBuilder(
                            URI.create("http://localhost:" + port + "/api/v1/faults"))
                        .DELETE()
                        .build(),
                    BodyHandlers.ofString())
                .statusCode())
        .isEqualTo(204);
    assertThat(
            post(
                    "/api/v1/networks/sandbox/transfers",
                    "idem-sim-http-post",
                    "{\"from\":{\"institutionId\":\"bank-a\",\"accountReference\":\"ACC-1\"},"
                        + "\"to\":{\"institutionId\":\"bank-b\",\"accountReference\":\"ACC-2\"},"
                        + "\"money\":{\"amount\":\"10.00\",\"currency\":\"USD\"},\"reference\":\"post\"}")
                .statusCode())
        .isEqualTo(201);

    // Restore snapshot -> 200 OK with new runId, clock back at 02:00, and faults restored
    HttpResponse<String> restoreRes =
        post("/api/v1/simulations/snapshots/" + snapshotId + "/restore", null, null);
    assertThat(restoreRes.statusCode()).isEqualTo(200);
    String restoredRunId = JsonPath.read(restoreRes.body(), "$.simulationRunId");
    assertThat(restoredRunId).isNotEqualTo(run1);
    assertThat(JsonPath.<String>read(restoreRes.body(), "$.snapshotId")).isEqualTo(snapshotId);
    assertThat(JsonPath.<String>read(restoreRes.body(), "$.lifecycleStatus")).isEqualTo("ACTIVE");
    assertThat(JsonPath.<String>read(restoreRes.body(), "$.virtualNow"))
        .isEqualTo("1970-01-01T02:00:00Z");

    AccountBalanceView accARestored =
        ledgerService
            .findAccountBalance(restoredRunId, AccountRef.of("bank-a", "ACC-1"), "USD")
            .orElseThrow();
    assertThat(accARestored.settledBalance()).isEqualByComparingTo("925.00000000");
    assertThat(get("/api/v1/faults").body()).contains("bank-b");

    // Reusing idem-sim-http-post in the restored run executes cleanly (201) without 409 conflict
    assertThat(
            post(
                    "/api/v1/networks/sandbox/transfers",
                    "idem-sim-http-post",
                    "{\"from\":{\"institutionId\":\"bank-a\",\"accountReference\":\"ACC-1\"},"
                        + "\"to\":{\"institutionId\":\"bank-b\",\"accountReference\":\"ACC-2\"},"
                        + "\"money\":{\"amount\":\"10.00\",\"currency\":\"USD\"},\"reference\":\"post\"}")
                .statusCode())
        .isEqualTo(201);

    // Reset -> 200 OK, virtual clock at baseline EPOCH, faults cleared, baseline balances opened
    HttpResponse<String> resetRes = post("/api/v1/simulations/reset", null, null);
    assertThat(resetRes.statusCode()).isEqualTo(200);
    String resetRunId = JsonPath.read(resetRes.body(), "$.simulationRunId");
    assertThat(resetRunId).isNotEqualTo(restoredRunId);
    assertThat(JsonPath.<String>read(resetRes.body(), "$.virtualNow"))
        .isEqualTo(Instant.EPOCH.toString());
    assertThat(get("/api/v1/faults").body()).isEqualTo("[]");
    AccountBalanceView accAReset =
        ledgerService
            .findAccountBalance(resetRunId, AccountRef.of("bank-a", "ACC-1"), "USD")
            .orElseThrow();
    assertThat(accAReset.settledBalance()).isEqualByComparingTo("1000.00000000");
  }

  @Test
  @DisplayName(
      "Issue #32 PR3: /api/v1/simulations/* error responses (400/404/422) match ADR 0005 contract")
  void httpErrorResponsesMatchAdr0005() throws Exception {
    HttpResponse<String> emptyName =
        post("/api/v1/simulations/snapshots", null, "{\"name\":\" \"}");
    assertThat(emptyName.statusCode()).isEqualTo(400);
    assertThat(JsonPath.<String>read(emptyName.body(), "$.code")).isEqualTo("INVALID_REQUEST");

    HttpResponse<String> notFound =
        post("/api/v1/simulations/snapshots/snap-missing-id/restore", null, null);
    assertThat(notFound.statusCode()).isEqualTo(404);
    assertThat(JsonPath.<String>read(notFound.body(), "$.code")).isEqualTo("SNAPSHOT_NOT_FOUND");

    // Capture a snapshot, tamper payload -> 422 SNAPSHOT_INTEGRITY_FAILED
    HttpResponse<String> created =
        post("/api/v1/simulations/snapshots", null, "{\"name\":\"to-tamper\"}");
    assertThat(created.statusCode()).isEqualTo(201);
    String snapId = JsonPath.read(created.body(), "$.snapshotId");
    jdbcTemplate.update(
        "UPDATE simulation_snapshots SET payload_json = payload_json || ' ' WHERE snapshot_id = ?",
        snapId);

    HttpResponse<String> tampered =
        post("/api/v1/simulations/snapshots/" + snapId + "/restore", null, null);
    assertThat(tampered.statusCode()).isEqualTo(422);
    assertThat(JsonPath.<String>read(tampered.body(), "$.code"))
        .isEqualTo("SNAPSHOT_INTEGRITY_FAILED");

    // Foreign bootId snapshot with valid SHA-256 -> 422 SNAPSHOT_INCOMPATIBLE
    String foreignBootId = "boot-foreign-http";
    String foreignPayload =
        "{\"accounts\":[],\"bootId\":\""
            + foreignBootId
            + "\",\"faultPrngStates\":{},\"faultRules\":[],\"pendingEvents\":[],"
            + "\"schemaVersion\":1,\"virtualBaseline\":\"1970-01-01T00:00:00Z\","
            + "\"virtualNextSequence\":0,\"virtualNow\":\"1970-01-01T00:00:00Z\"}";
    String checksum =
        HexFormat.of()
            .formatHex(
                MessageDigest.getInstance("SHA-256")
                    .digest(foreignPayload.getBytes(StandardCharsets.UTF_8)));
    String foreignSnapId = "snap-http-foreign-" + UUID.randomUUID().toString().substring(0, 8);
    jdbcTemplate.update(
        "INSERT INTO simulation_snapshots (snapshot_id, name, description, source_run_id, boot_id, virtual_timestamp, payload_json, checksum_sha256, created_at) "
            + "VALUES (?, 'foreign-http', null, 'run-old', ?, '1970-01-01T00:00:00Z', ?, ?, CURRENT_TIMESTAMP)",
        foreignSnapId,
        foreignBootId,
        foreignPayload,
        checksum);

    HttpResponse<String> incompatible =
        post("/api/v1/simulations/snapshots/" + foreignSnapId + "/restore", null, null);
    assertThat(incompatible.statusCode()).isEqualTo(422);
    assertThat(JsonPath.<String>read(incompatible.body(), "$.code"))
        .isEqualTo("SNAPSHOT_INCOMPATIBLE");
  }
}
