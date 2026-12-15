package io.github.mhnuk2007.finsim.simulation.web;

import io.github.mhnuk2007.finsim.core.ApiErrorCode;
import io.github.mhnuk2007.finsim.sim.SimulationLifecycleExceptions.SimulationBusyException;
import io.github.mhnuk2007.finsim.sim.SimulationLifecycleExceptions.SimulationRestoreFailedException;
import io.github.mhnuk2007.finsim.simulation.SimulationDtos.SimulationErrorResponse;
import io.github.mhnuk2007.finsim.simulation.SimulationExceptions.InvalidSimulationRequestException;
import io.github.mhnuk2007.finsim.simulation.SimulationExceptions.SimulationControlDisabledException;
import org.springframework.http.HttpStatus;
import org.springframework.http.ResponseEntity;
import org.springframework.http.converter.HttpMessageNotReadableException;
import org.springframework.web.bind.annotation.ExceptionHandler;
import org.springframework.web.bind.annotation.RestControllerAdvice;

@RestControllerAdvice(basePackageClasses = VirtualClockController.class)
public class SimulationExceptionHandler {

  @ExceptionHandler(SimulationControlDisabledException.class)
  public ResponseEntity<SimulationErrorResponse> handleControlDisabled(
      SimulationControlDisabledException ex) {
    return ResponseEntity.status(HttpStatus.FORBIDDEN)
        .body(new SimulationErrorResponse(ex.code(), ex.getMessage()));
  }

  @ExceptionHandler({InvalidSimulationRequestException.class, IllegalArgumentException.class})
  public ResponseEntity<SimulationErrorResponse> handleBadRequest(Exception ex) {
    return ResponseEntity.status(HttpStatus.BAD_REQUEST)
        .body(new SimulationErrorResponse(ApiErrorCode.INVALID_REQUEST.code(), ex.getMessage()));
  }

  @ExceptionHandler(SimulationBusyException.class)
  public ResponseEntity<SimulationErrorResponse> handleSimulationBusy(SimulationBusyException ex) {
    return ResponseEntity.status(HttpStatus.CONFLICT)
        .body(new SimulationErrorResponse("SIMULATION_BUSY", ex.getMessage()));
  }

  @ExceptionHandler(SimulationRestoreFailedException.class)
  public ResponseEntity<SimulationErrorResponse> handleRestoreFailed(
      SimulationRestoreFailedException ex) {
    return ResponseEntity.status(HttpStatus.INTERNAL_SERVER_ERROR)
        .body(new SimulationErrorResponse("SIMULATION_RESTORE_FAILED", ex.getMessage()));
  }

  @ExceptionHandler(HttpMessageNotReadableException.class)
  public ResponseEntity<SimulationErrorResponse> handleUnreadableJson(
      HttpMessageNotReadableException ex) {
    return ResponseEntity.status(HttpStatus.BAD_REQUEST)
        .body(
            new SimulationErrorResponse(
                ApiErrorCode.INVALID_REQUEST.code(),
                "Malformed or unreadable JSON request payload."));
  }
}
