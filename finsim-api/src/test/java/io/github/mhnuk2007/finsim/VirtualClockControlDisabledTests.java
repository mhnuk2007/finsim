package io.github.mhnuk2007.finsim;

import static org.assertj.core.api.Assertions.assertThat;
import static org.assertj.core.api.Assertions.assertThatThrownBy;

import com.jayway.jsonpath.JsonPath;
import io.github.mhnuk2007.finsim.simulation.SimulationControlGuard;
import io.github.mhnuk2007.finsim.simulation.SimulationExceptions.SimulationControlDisabledException;
import java.net.URI;
import java.net.http.HttpClient;
import java.net.http.HttpRequest;
import java.net.http.HttpRequest.BodyPublishers;
import java.net.http.HttpResponse;
import java.net.http.HttpResponse.BodyHandlers;
import java.util.Map;
import org.junit.jupiter.api.DisplayName;
import org.junit.jupiter.api.Test;
import org.springframework.beans.factory.annotation.Autowired;
import org.springframework.beans.factory.annotation.Value;
import org.springframework.boot.test.context.SpringBootTest;
import org.springframework.context.annotation.Import;
import org.springframework.core.io.ClassPathResource;
import org.yaml.snakeyaml.Yaml;

@SpringBootTest(
    webEnvironment = SpringBootTest.WebEnvironment.RANDOM_PORT,
    properties = "finsim.simulation.control-enabled=false")
@Import(TestcontainersConfiguration.class)
class VirtualClockControlDisabledTests {

  @Value("${local.server.port}")
  int port;

  @Autowired SimulationControlGuard controlGuard;

  private final HttpClient http = HttpClient.newHttpClient();

  @Test
  @DisplayName(
      "Issue #173: prod guard allows read-only GET /api/v1/clock with controlEnabled=false and blocks /advance with 403 SIMULATION_CONTROL_DISABLED")
  void blocksAdvanceWhenControlDisabledAndPermitsReadOnlyClock() throws Exception {
    HttpResponse<String> getRes =
        http.send(
            HttpRequest.newBuilder(URI.create("http://localhost:" + port + "/api/v1/clock"))
                .GET()
                .build(),
            BodyHandlers.ofString());
    assertThat(getRes.statusCode()).isEqualTo(200);
    assertThat(JsonPath.<Boolean>read(getRes.body(), "$.controlEnabled")).isFalse();

    HttpResponse<String> postRes =
        http.send(
            HttpRequest.newBuilder(URI.create("http://localhost:" + port + "/api/v1/clock/advance"))
                .header("Content-Type", "application/json")
                .POST(BodyPublishers.ofString("{\"advanceBy\":\"PT1H\"}"))
                .build(),
            BodyHandlers.ofString());
    assertThat(postRes.statusCode()).isEqualTo(403);
    assertThat(JsonPath.<String>read(postRes.body(), "$.code"))
        .isEqualTo("SIMULATION_CONTROL_DISABLED");

    assertThat(controlGuard.isControlEnabled()).isFalse();
    assertThatThrownBy(() -> controlGuard.requireControlEnabled("POST /api/v1/simulations/reset"))
        .isInstanceOf(SimulationControlDisabledException.class)
        .hasMessageContaining("simulations/reset");

    HttpResponse<String> statusRes =
        http.send(
            HttpRequest.newBuilder(
                    URI.create("http://localhost:" + port + "/api/v1/simulations/status"))
                .GET()
                .build(),
            BodyHandlers.ofString());
    assertThat(statusRes.statusCode()).isEqualTo(200);
    assertThat(JsonPath.<Boolean>read(statusRes.body(), "$.controlEnabled")).isFalse();

    for (HttpRequest blocked :
        new HttpRequest[] {
          HttpRequest.newBuilder(
                  URI.create("http://localhost:" + port + "/api/v1/simulations/snapshots"))
              .header("Content-Type", "application/json")
              .POST(BodyPublishers.ofString("{\"name\":\"blocked\"}"))
              .build(),
          HttpRequest.newBuilder(
                  URI.create(
                      "http://localhost:" + port + "/api/v1/simulations/snapshots/snap-1/restore"))
              .POST(BodyPublishers.noBody())
              .build(),
          HttpRequest.newBuilder(
                  URI.create("http://localhost:" + port + "/api/v1/simulations/reset"))
              .POST(BodyPublishers.noBody())
              .build()
        }) {
      HttpResponse<String> res = http.send(blocked, BodyHandlers.ofString());
      assertThat(res.statusCode()).isEqualTo(403);
      assertThat(JsonPath.<String>read(res.body(), "$.code"))
          .isEqualTo("SIMULATION_CONTROL_DISABLED");
    }
  }

  @Test
  @DisplayName(
      "Issue #173: application-prod.yml defaults finsim.simulation.control-enabled to false")
  @SuppressWarnings("unchecked")
  void applicationProdYmlDefaultsControlEnabledToFalse() throws Exception {
    try (var is = new ClassPathResource("application-prod.yml").getInputStream()) {
      Map<String, Object> yaml = new Yaml().load(is);
      Map<String, Object> finsim = (Map<String, Object>) yaml.get("finsim");
      Map<String, Object> simulation = (Map<String, Object>) finsim.get("simulation");
      assertThat(String.valueOf(simulation.get("control-enabled")))
          .isEqualTo("${FINSIM_SIMULATION_CONTROL_ENABLED:false}");
    }
  }
}
