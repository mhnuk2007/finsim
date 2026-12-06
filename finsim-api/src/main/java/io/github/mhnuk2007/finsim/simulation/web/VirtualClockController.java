package io.github.mhnuk2007.finsim.simulation.web;

import io.github.mhnuk2007.finsim.simulation.SimulationDtos.AdvanceClockRequest;
import io.github.mhnuk2007.finsim.simulation.SimulationDtos.AdvanceClockResponse;
import io.github.mhnuk2007.finsim.simulation.SimulationDtos.VirtualClockState;
import io.github.mhnuk2007.finsim.simulation.VirtualClockService;
import io.swagger.v3.oas.annotations.Operation;
import io.swagger.v3.oas.annotations.tags.Tag;
import org.springframework.http.ResponseEntity;
import org.springframework.web.bind.annotation.GetMapping;
import org.springframework.web.bind.annotation.PostMapping;
import org.springframework.web.bind.annotation.RequestBody;
import org.springframework.web.bind.annotation.RestController;

@RestController
@Tag(
    name = "Simulation Control",
    description = "Virtual clock inspection and deterministic time travel (ADR 0003)")
public class VirtualClockController {

  private final VirtualClockService clockService;

  public VirtualClockController(VirtualClockService clockService) {
    this.clockService = clockService;
  }

  @GetMapping("/api/v1/clock")
  @Operation(
      summary = "Inspect current virtual clock state",
      description =
          "Returns current virtualNow timestamp, baseline, pending scheduled event count, and whether mutating simulation controls are enabled.")
  public ResponseEntity<VirtualClockState> getClock() {
    return ResponseEntity.ok(clockService.currentState());
  }

  @PostMapping("/api/v1/clock/advance")
  @Operation(
      summary = "Advance simulated virtual time",
      description =
          "Advances the shared VirtualClock by ISO-8601 duration (advanceBy) or to timestamp (advanceTo), draining due scheduled callbacks. Rejected with 403 SIMULATION_CONTROL_DISABLED when finsim.simulation.control-enabled=false.")
  public ResponseEntity<AdvanceClockResponse> advanceClock(
      @RequestBody(required = false) AdvanceClockRequest request) {
    return ResponseEntity.ok(clockService.advance(request));
  }
}
