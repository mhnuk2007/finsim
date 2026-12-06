package io.github.mhnuk2007.finsim.simulation.web;

import static org.assertj.core.api.Assertions.assertThat;
import static org.springframework.test.web.servlet.request.MockMvcRequestBuilders.get;
import static org.springframework.test.web.servlet.request.MockMvcRequestBuilders.post;
import static org.springframework.test.web.servlet.result.MockMvcResultMatchers.jsonPath;
import static org.springframework.test.web.servlet.result.MockMvcResultMatchers.status;

import io.github.mhnuk2007.finsim.sim.VirtualClock;
import io.github.mhnuk2007.finsim.simulation.SimulationControlGuard;
import io.github.mhnuk2007.finsim.simulation.SimulationProperties;
import io.github.mhnuk2007.finsim.simulation.VirtualClockService;
import java.time.Duration;
import java.time.Instant;
import java.util.Map;
import java.util.concurrent.atomic.AtomicInteger;
import org.junit.jupiter.api.DisplayName;
import org.junit.jupiter.api.Test;
import org.springframework.core.io.ClassPathResource;
import org.springframework.http.MediaType;
import org.springframework.test.web.servlet.MockMvc;
import org.springframework.test.web.servlet.setup.MockMvcBuilders;
import org.yaml.snakeyaml.Yaml;

class VirtualClockControllerTests {

  private static MockMvc mockMvcFor(VirtualClock clock, boolean controlEnabled) {
    SimulationProperties props = new SimulationProperties(controlEnabled, clock.baseline());
    SimulationControlGuard guard = new SimulationControlGuard(props);
    VirtualClockService service = new VirtualClockService(clock, guard);
    return MockMvcBuilders.standaloneSetup(new VirtualClockController(service))
        .setControllerAdvice(new SimulationExceptionHandler())
        .build();
  }

  @Test
  @DisplayName(
      "Issue #173 (MockMvc): GET /api/v1/clock and POST /api/v1/clock/advance work when enabled")
  void getAndAdvanceClockWhenControlEnabled() throws Exception {
    VirtualClock clock = VirtualClock.at(Instant.parse("2026-01-01T00:00:00Z"));
    AtomicInteger fired = new AtomicInteger();
    clock.scheduleAfter(Duration.ofHours(6), 0, "evt-1", fired::incrementAndGet);
    MockMvc mvc = mockMvcFor(clock, true);

    mvc.perform(get("/api/v1/clock"))
        .andExpect(status().isOk())
        .andExpect(jsonPath("$.virtualNow").value("2026-01-01T00:00:00Z"))
        .andExpect(jsonPath("$.baseline").value("2026-01-01T00:00:00Z"))
        .andExpect(jsonPath("$.pendingEvents").value(1))
        .andExpect(jsonPath("$.controlEnabled").value(true));

    mvc.perform(
            post("/api/v1/clock/advance")
                .contentType(MediaType.APPLICATION_JSON)
                .content("{\"advanceBy\":\"PT24H\"}"))
        .andExpect(status().isOk())
        .andExpect(jsonPath("$.previousVirtualTime").value("2026-01-01T00:00:00Z"))
        .andExpect(jsonPath("$.virtualNow").value("2026-01-02T00:00:00Z"))
        .andExpect(jsonPath("$.drainedEvents").value(1));
    assertThat(fired.get()).isEqualTo(1);

    // Rejects conflicting XOR, zero/negative duration, and backward timestamp with 400
    // INVALID_REQUEST
    for (String invalid :
        new String[] {
          "{}",
          "{\"advanceBy\":\"PT1H\",\"advanceTo\":\"2026-01-03T00:00:00Z\"}",
          "{\"advanceBy\":\"PT0S\"}",
          "{\"advanceBy\":\"-PT1H\"}",
          "{\"advanceTo\":\"2026-01-01T00:00:00Z\"}",
          "{bad-json"
        }) {
      mvc.perform(
              post("/api/v1/clock/advance")
                  .contentType(MediaType.APPLICATION_JSON)
                  .content(invalid))
          .andExpect(status().isBadRequest())
          .andExpect(jsonPath("$.code").value("INVALID_REQUEST"));
    }
  }

  @Test
  @DisplayName(
      "Issue #173 (MockMvc): control-enabled=false blocks /advance with 403 SIMULATION_CONTROL_DISABLED")
  void controlDisabledBlocksAdvanceAndAllowsGetClock() throws Exception {
    VirtualClock clock = VirtualClock.at(Instant.parse("2026-01-01T00:00:00Z"));
    MockMvc mvc = mockMvcFor(clock, false);

    mvc.perform(get("/api/v1/clock"))
        .andExpect(status().isOk())
        .andExpect(jsonPath("$.controlEnabled").value(false));

    mvc.perform(
            post("/api/v1/clock/advance")
                .contentType(MediaType.APPLICATION_JSON)
                .content("{\"advanceBy\":\"PT1H\"}"))
        .andExpect(status().isForbidden())
        .andExpect(jsonPath("$.code").value("SIMULATION_CONTROL_DISABLED"));
  }

  @Test
  @DisplayName(
      "Issue #173: application.yml enables simulation control and application-prod.yml disables it")
  @SuppressWarnings("unchecked")
  void configDefaultsMatchAdr0003() throws Exception {
    try (var devIs = new ClassPathResource("application.yml").getInputStream();
        var prodIs = new ClassPathResource("application-prod.yml").getInputStream()) {
      Yaml yaml = new Yaml();
      Map<String, Object> dev = yaml.load(devIs);
      Map<String, Object> prod = yaml.load(prodIs);
      Map<String, Object> devSim =
          (Map<String, Object>) ((Map<String, Object>) dev.get("finsim")).get("simulation");
      Map<String, Object> prodSim =
          (Map<String, Object>) ((Map<String, Object>) prod.get("finsim")).get("simulation");

      assertThat(String.valueOf(devSim.get("control-enabled")))
          .isEqualTo("${FINSIM_SIMULATION_CONTROL_ENABLED:true}");
      assertThat(String.valueOf(prodSim.get("control-enabled")))
          .isEqualTo("${FINSIM_SIMULATION_CONTROL_ENABLED:false}");
    }
  }
}
