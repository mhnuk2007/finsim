package io.github.mhnuk2007.finsim.faults.web;

import io.github.mhnuk2007.finsim.core.ApiErrorCode;
import io.github.mhnuk2007.finsim.faults.FaultExceptions.FaultNotFoundException;
import io.github.mhnuk2007.finsim.faults.FaultExceptions.InvalidFaultRuleException;
import io.github.mhnuk2007.finsim.sim.SimulationLifecycleExceptions.SimulationBusyException;
import io.github.mhnuk2007.finsim.sim.SimulationLifecycleExceptions.SimulationRestoreFailedException;
import org.springframework.http.HttpStatus;
import org.springframework.http.ResponseEntity;
import org.springframework.web.bind.annotation.ExceptionHandler;
import org.springframework.web.bind.annotation.RestControllerAdvice;

@RestControllerAdvice(basePackageClasses = FaultController.class)
public class FaultExceptionHandler {

  public record FaultErrorResponse(String code, String message) {}

  @ExceptionHandler({IllegalArgumentException.class, InvalidFaultRuleException.class})
  public ResponseEntity<FaultErrorResponse> handleBadRequest(Exception ex) {
    return ResponseEntity.status(HttpStatus.BAD_REQUEST)
        .body(new FaultErrorResponse(ApiErrorCode.INVALID_REQUEST.code(), ex.getMessage()));
  }

  @ExceptionHandler(FaultNotFoundException.class)
  public ResponseEntity<FaultErrorResponse> handleNotFound(FaultNotFoundException ex) {
    return ResponseEntity.status(HttpStatus.NOT_FOUND)
        .body(new FaultErrorResponse(ApiErrorCode.NOT_FOUND.code(), ex.getMessage()));
  }

  @ExceptionHandler(SimulationBusyException.class)
  public ResponseEntity<FaultErrorResponse> handleSimulationBusy(SimulationBusyException ex) {
    return ResponseEntity.status(HttpStatus.CONFLICT)
        .body(new FaultErrorResponse(ApiErrorCode.SIMULATION_BUSY.code(), ex.getMessage()));
  }

  @ExceptionHandler(SimulationRestoreFailedException.class)
  public ResponseEntity<FaultErrorResponse> handleSimulationRestoreFailed(
      SimulationRestoreFailedException ex) {
    return ResponseEntity.status(HttpStatus.INTERNAL_SERVER_ERROR)
        .body(
            new FaultErrorResponse(ApiErrorCode.SIMULATION_RESTORE_FAILED.code(), ex.getMessage()));
  }

  @ExceptionHandler(org.springframework.http.converter.HttpMessageNotReadableException.class)
  public ResponseEntity<FaultErrorResponse> handleHttpMessageNotReadable(
      org.springframework.http.converter.HttpMessageNotReadableException ex) {
    return ResponseEntity.status(HttpStatus.BAD_REQUEST)
        .body(
            new FaultErrorResponse(
                ApiErrorCode.INVALID_REQUEST.code(),
                "Malformed or unreadable JSON request payload."));
  }
}
