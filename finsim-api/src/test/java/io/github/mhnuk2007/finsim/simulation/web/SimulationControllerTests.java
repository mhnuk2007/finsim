package io.github.mhnuk2007.finsim.simulation.web;

import static org.mockito.ArgumentMatchers.any;
import static org.mockito.Mockito.mock;
import static org.mockito.Mockito.when;
import static org.springframework.test.web.servlet.request.MockMvcRequestBuilders.get;
import static org.springframework.test.web.servlet.request.MockMvcRequestBuilders.post;
import static org.springframework.test.web.servlet.result.MockMvcResultMatchers.jsonPath;
import static org.springframework.test.web.servlet.result.MockMvcResultMatchers.status;

import io.github.mhnuk2007.finsim.sim.SimulationLifecycleExceptions.SimulationBusyException;
import io.github.mhnuk2007.finsim.sim.SimulationLifecycleExceptions.SimulationRestoreFailedException;
import io.github.mhnuk2007.finsim.sim.SimulationLifecycleExceptions.SnapshotIncompatibleException;
import io.github.mhnuk2007.finsim.sim.SimulationLifecycleExceptions.SnapshotIntegrityException;
import io.github.mhnuk2007.finsim.sim.SimulationLifecycleExceptions.SnapshotNotFoundException;
import io.github.mhnuk2007.finsim.sim.SimulationLifecycleState;
import io.github.mhnuk2007.finsim.simulation.SimulationDtos.SimulationSnapshotSummary;
import io.github.mhnuk2007.finsim.simulation.SimulationDtos.SimulationStatusResponse;
import io.github.mhnuk2007.finsim.simulation.SimulationDtos.SimulationTransitionResponse;
import io.github.mhnuk2007.finsim.simulation.SimulationExceptions.InvalidSimulationRequestException;
import io.github.mhnuk2007.finsim.simulation.SimulationExceptions.SimulationControlDisabledException;
import io.github.mhnuk2007.finsim.simulation.SimulationLifecycleService;
import java.time.Instant;
import org.junit.jupiter.api.DisplayName;
import org.junit.jupiter.api.Test;
import org.springframework.http.MediaType;
import org.springframework.test.web.servlet.MockMvc;
import org.springframework.test.web.servlet.setup.MockMvcBuilders;

class SimulationControllerTests {

  private static final Instant T0 = Instant.parse("2026-01-01T00:00:00Z");

  private static MockMvc mockMvcFor(SimulationLifecycleService lifecycleService) {
    return MockMvcBuilders.standaloneSetup(new SimulationController(lifecycleService))
        .setControllerAdvice(new SimulationExceptionHandler())
        .build();
  }

  @Test
  @DisplayName(
      "Issue #32 PR3 (MockMvc): snapshot capture, restore, reset, status, and 400 validation map cleanly")
  void happyPathsAndBadRequest() throws Exception {
    SimulationLifecycleService service = mock(SimulationLifecycleService.class);
    MockMvc mvc = mockMvcFor(service);

    when(service.status())
        .thenReturn(
            new SimulationStatusResponse(
                "run-1", SimulationLifecycleState.ACTIVE, "boot-1", T0, 0, false, true));
    when(service.captureSnapshot("baseline", "desc"))
        .thenReturn(
            new SimulationSnapshotSummary(
                "snap-1", "baseline", "desc", "run-1", "boot-1", T0, T0, "a".repeat(64)));
    when(service.captureSnapshot(null, null))
        .thenThrow(new InvalidSimulationRequestException("Snapshot 'name' is required."));
    when(service.captureSnapshot("", null))
        .thenThrow(new InvalidSimulationRequestException("Snapshot 'name' is required."));
    when(service.restoreSnapshot("snap-1"))
        .thenReturn(
            new SimulationTransitionResponse(
                "run-2", "snap-1", SimulationLifecycleState.ACTIVE, T0, 4L));
    when(service.resetToBaseline())
        .thenReturn(
            new SimulationTransitionResponse(
                "run-3", null, SimulationLifecycleState.ACTIVE, T0, 3L));

    mvc.perform(get("/api/v1/simulations/status"))
        .andExpect(status().isOk())
        .andExpect(jsonPath("$.activeRunId").value("run-1"))
        .andExpect(jsonPath("$.lifecycleStatus").value("ACTIVE"))
        .andExpect(jsonPath("$.controlEnabled").value(true));

    mvc.perform(
            post("/api/v1/simulations/snapshots")
                .contentType(MediaType.APPLICATION_JSON)
                .content("{\"name\":\"baseline\",\"description\":\"desc\"}"))
        .andExpect(status().isCreated())
        .andExpect(jsonPath("$.snapshotId").value("snap-1"))
        .andExpect(jsonPath("$.name").value("baseline"))
        .andExpect(jsonPath("$.sourceRunId").value("run-1"));

    for (String badBody : new String[] {"{}", "{\"name\":\"\"}", "{bad-json"}) {
      mvc.perform(
              post("/api/v1/simulations/snapshots")
                  .contentType(MediaType.APPLICATION_JSON)
                  .content(badBody))
          .andExpect(status().isBadRequest())
          .andExpect(jsonPath("$.code").value("INVALID_REQUEST"));
    }

    mvc.perform(post("/api/v1/simulations/snapshots/snap-1/restore"))
        .andExpect(status().isOk())
        .andExpect(jsonPath("$.simulationRunId").value("run-2"))
        .andExpect(jsonPath("$.snapshotId").value("snap-1"))
        .andExpect(jsonPath("$.lifecycleStatus").value("ACTIVE"));

    mvc.perform(post("/api/v1/simulations/reset"))
        .andExpect(status().isOk())
        .andExpect(jsonPath("$.simulationRunId").value("run-3"))
        .andExpect(jsonPath("$.lifecycleStatus").value("ACTIVE"));
  }

  @Test
  @DisplayName(
      "Issue #32 PR3 (MockMvc): ADR 0005 error codes map to exact HTTP statuses (403/404/409/422/500)")
  void errorCodesMapToExactHttpStatuses() throws Exception {
    SimulationLifecycleService service = mock(SimulationLifecycleService.class);
    MockMvc mvc = mockMvcFor(service);

    when(service.restoreSnapshot("missing")).thenThrow(new SnapshotNotFoundException("missing"));
    when(service.restoreSnapshot("foreign-boot"))
        .thenThrow(new SnapshotIncompatibleException("Different bootId"));
    when(service.restoreSnapshot("tampered"))
        .thenThrow(new SnapshotIntegrityException("Checksum failed"));
    when(service.restoreSnapshot("busy")).thenThrow(new SimulationBusyException("Drain active"));
    when(service.restoreSnapshot("failed"))
        .thenThrow(new SimulationRestoreFailedException("Post-commit failure"));
    when(service.resetToBaseline())
        .thenThrow(new SimulationControlDisabledException("Control disabled"));
    when(service.captureSnapshot(any(), any()))
        .thenThrow(new SimulationControlDisabledException("Control disabled"));

    mvc.perform(post("/api/v1/simulations/snapshots/missing/restore"))
        .andExpect(status().isNotFound())
        .andExpect(jsonPath("$.code").value("SNAPSHOT_NOT_FOUND"));

    mvc.perform(post("/api/v1/simulations/snapshots/foreign-boot/restore"))
        .andExpect(status().is(422))
        .andExpect(jsonPath("$.code").value("SNAPSHOT_INCOMPATIBLE"));

    mvc.perform(post("/api/v1/simulations/snapshots/tampered/restore"))
        .andExpect(status().is(422))
        .andExpect(jsonPath("$.code").value("SNAPSHOT_INTEGRITY_FAILED"));

    mvc.perform(post("/api/v1/simulations/snapshots/busy/restore"))
        .andExpect(status().isConflict())
        .andExpect(jsonPath("$.code").value("SIMULATION_BUSY"));

    mvc.perform(post("/api/v1/simulations/snapshots/failed/restore"))
        .andExpect(status().isInternalServerError())
        .andExpect(jsonPath("$.code").value("SIMULATION_RESTORE_FAILED"));

    mvc.perform(post("/api/v1/simulations/reset"))
        .andExpect(status().isForbidden())
        .andExpect(jsonPath("$.code").value("SIMULATION_CONTROL_DISABLED"));

    mvc.perform(
            post("/api/v1/simulations/snapshots")
                .contentType(MediaType.APPLICATION_JSON)
                .content("{\"name\":\"s1\"}"))
        .andExpect(status().isForbidden())
        .andExpect(jsonPath("$.code").value("SIMULATION_CONTROL_DISABLED"));
  }
}
