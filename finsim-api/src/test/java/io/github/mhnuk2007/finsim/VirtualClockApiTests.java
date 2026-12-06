package io.github.mhnuk2007.finsim;

import static org.assertj.core.api.Assertions.assertThat;

import com.jayway.jsonpath.JsonPath;
import io.github.mhnuk2007.finsim.sim.VirtualClock;
import java.net.URI;
import java.net.http.HttpClient;
import java.net.http.HttpRequest;
import java.net.http.HttpRequest.BodyPublishers;
import java.net.http.HttpResponse;
import java.net.http.HttpResponse.BodyHandlers;
import java.time.Clock;
import java.time.Duration;
import java.time.Instant;
import java.util.ArrayList;
import java.util.List;
import java.util.concurrent.Callable;
import java.util.concurrent.ExecutorService;
import java.util.concurrent.Executors;
import java.util.concurrent.Future;
import java.util.concurrent.atomic.AtomicInteger;
import org.junit.jupiter.api.BeforeEach;
import org.junit.jupiter.api.DisplayName;
import org.junit.jupiter.api.Test;
import org.springframework.beans.factory.annotation.Autowired;
import org.springframework.beans.factory.annotation.Value;
import org.springframework.boot.test.context.SpringBootTest;
import org.springframework.context.annotation.Import;

@SpringBootTest(webEnvironment = SpringBootTest.WebEnvironment.RANDOM_PORT)
@Import(TestcontainersConfiguration.class)
class VirtualClockApiTests {

  @Value("${local.server.port}")
  int port;

  @Autowired VirtualClock virtualClock;
  @Autowired Clock wallClock;

  private final HttpClient http = HttpClient.newHttpClient();

  @BeforeEach
  void resetVirtualClock() {
    virtualClock.reset(Instant.parse("2026-01-01T00:00:00Z"));
  }

  private HttpResponse<String> getClock() throws Exception {
    return http.send(
        HttpRequest.newBuilder(URI.create("http://localhost:" + port + "/api/v1/clock"))
            .GET()
            .build(),
        BodyHandlers.ofString());
  }

  private HttpResponse<String> postAdvance(String jsonBody) throws Exception {
    HttpRequest.Builder builder =
        HttpRequest.newBuilder(URI.create("http://localhost:" + port + "/api/v1/clock/advance"))
            .header("Content-Type", "application/json");
    if (jsonBody != null) {
      builder.POST(BodyPublishers.ofString(jsonBody));
    } else {
      builder.POST(BodyPublishers.noBody());
    }
    return http.send(builder.build(), BodyHandlers.ofString());
  }

  @Test
  @DisplayName(
      "Issue #173: GET /api/v1/clock and POST /api/v1/clock/advance control virtual time independently from wall Clock")
  void inspectAndAdvanceVirtualClockAndPreserveTwoClocksIsolation() throws Exception {
    Instant wallBefore = wallClock.instant();
    AtomicInteger fired = new AtomicInteger();
    virtualClock.scheduleAfter(Duration.ofHours(12), 0, "half-day-task", fired::incrementAndGet);
    virtualClock.scheduleAfter(Duration.ofDays(2), 0, "two-day-task", fired::incrementAndGet);

    HttpResponse<String> initial = getClock();
    assertThat(initial.statusCode()).isEqualTo(200);
    assertThat(JsonPath.<String>read(initial.body(), "$.virtualNow"))
        .isEqualTo("2026-01-01T00:00:00Z");
    assertThat(JsonPath.<String>read(initial.body(), "$.baseline"))
        .isEqualTo("2026-01-01T00:00:00Z");
    assertThat(JsonPath.<Integer>read(initial.body(), "$.pendingEvents")).isEqualTo(2);
    assertThat(JsonPath.<Boolean>read(initial.body(), "$.controlEnabled")).isTrue();

    // advanceBy PT24H fires the 12h event and leaves the 48h event pending
    HttpResponse<String> adv1 = postAdvance("{\"advanceBy\":\"PT24H\"}");
    assertThat(adv1.statusCode()).isEqualTo(200);
    assertThat(JsonPath.<String>read(adv1.body(), "$.previousVirtualTime"))
        .isEqualTo("2026-01-01T00:00:00Z");
    assertThat(JsonPath.<String>read(adv1.body(), "$.virtualNow"))
        .isEqualTo("2026-01-02T00:00:00Z");
    assertThat(JsonPath.<Integer>read(adv1.body(), "$.drainedEvents")).isEqualTo(1);
    assertThat(fired.get()).isEqualTo(1);

    // advanceTo moves forward and drains the 48h event
    HttpResponse<String> adv2 = postAdvance("{\"advanceTo\":\"2026-01-04T00:00:00Z\"}");
    assertThat(adv2.statusCode()).isEqualTo(200);
    assertThat(JsonPath.<String>read(adv2.body(), "$.previousVirtualTime"))
        .isEqualTo("2026-01-02T00:00:00Z");
    assertThat(JsonPath.<String>read(adv2.body(), "$.virtualNow"))
        .isEqualTo("2026-01-04T00:00:00Z");
    assertThat(JsonPath.<Integer>read(adv2.body(), "$.drainedEvents")).isEqualTo(1);
    assertThat(fired.get()).isEqualTo(2);

    // Equal advanceTo == virtualNow is non-backward and drains 0
    HttpResponse<String> sameInstant = postAdvance("{\"advanceTo\":\"2026-01-04T00:00:00Z\"}");
    assertThat(sameInstant.statusCode()).isEqualTo(200);
    assertThat(JsonPath.<Integer>read(sameInstant.body(), "$.drainedEvents")).isZero();

    // Two Clocks Rule: wall-clock bean did NOT jump into Jan 2026 virtual baseline
    Instant wallAfter = wallClock.instant();
    assertThat(Duration.between(wallBefore, wallAfter).abs()).isLessThan(Duration.ofMinutes(1));
  }

  @Test
  @DisplayName(
      "Issue #173: /advance rejects missing, conflicting XOR, zero/negative, malformed, and backward inputs with 400 INVALID_REQUEST")
  void rejectsInvalidAndBackwardAdvanceRequests() throws Exception {
    for (String badPayload :
        List.of(
            "{}",
            "{\"advanceBy\":\"PT1H\",\"advanceTo\":\"2026-01-02T00:00:00Z\"}",
            "{\"advanceBy\":\"PT0S\"}",
            "{\"advanceBy\":\"-PT5M\"}",
            "{\"advanceBy\":\"not-a-duration\"}",
            "{\"advanceTo\":\"not-a-timestamp\"}",
            "{\"advanceTo\":\"2025-12-31T23:59:59Z\"}",
            "{malformed-json")) {
      HttpResponse<String> res = postAdvance(badPayload);
      assertThat(res.statusCode()).as("Payload '%s' must return 400", badPayload).isEqualTo(400);
      assertThat(JsonPath.<String>read(res.body(), "$.code")).isEqualTo("INVALID_REQUEST");
    }

    HttpResponse<String> emptyBody = postAdvance(null);
    assertThat(emptyBody.statusCode()).isEqualTo(400);
    assertThat(JsonPath.<String>read(emptyBody.body(), "$.code")).isEqualTo("INVALID_REQUEST");
  }

  @Test
  @DisplayName(
      "Issue #173: concurrent /advance calls serialize cleanly without double-draining or torn timestamps")
  void concurrentAdvanceCallsSerializeCleanly() throws Exception {
    int threads = 8;
    AtomicInteger drainedTotal = new AtomicInteger();
    for (int i = 1; i <= threads; i++) {
      virtualClock.schedule(
          Instant.parse("2026-01-01T00:00:00Z").plus(Duration.ofHours(i)),
          0,
          "evt-" + i,
          drainedTotal::incrementAndGet);
    }

    ExecutorService pool = Executors.newFixedThreadPool(threads);
    try {
      List<Callable<HttpResponse<String>>> tasks = new ArrayList<>();
      for (int i = 0; i < threads; i++) {
        tasks.add(() -> postAdvance("{\"advanceBy\":\"PT1H\"}"));
      }
      List<Future<HttpResponse<String>>> futures = pool.invokeAll(tasks);

      int sumReportedDrained = 0;
      for (Future<HttpResponse<String>> f : futures) {
        HttpResponse<String> res = f.get();
        assertThat(res.statusCode()).isEqualTo(200);
        sumReportedDrained += JsonPath.<Integer>read(res.body(), "$.drainedEvents");
      }

      assertThat(sumReportedDrained).isEqualTo(threads);
      assertThat(drainedTotal.get()).isEqualTo(threads);
      assertThat(virtualClock.now())
          .isEqualTo(Instant.parse("2026-01-01T00:00:00Z").plus(Duration.ofHours(threads)));
      assertThat(virtualClock.pendingEventCount()).isZero();
    } finally {
      pool.shutdownNow();
    }
  }
}
