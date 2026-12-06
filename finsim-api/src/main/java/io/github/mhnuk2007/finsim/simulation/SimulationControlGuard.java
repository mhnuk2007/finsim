package io.github.mhnuk2007.finsim.simulation;

import io.github.mhnuk2007.finsim.simulation.SimulationExceptions.SimulationControlDisabledException;
import org.springframework.stereotype.Component;

/**
 * Shared guard enforcing {@code finsim.simulation.control-enabled} across mutating
 * simulation-control endpoints ({@code POST /api/v1/clock/advance} and future {@code
 * /api/v1/simulations/*}).
 */
@Component
public class SimulationControlGuard {

  private final SimulationProperties properties;

  public SimulationControlGuard(SimulationProperties properties) {
    this.properties = properties;
  }

  public boolean isControlEnabled() {
    return properties.controlEnabled();
  }

  public void requireControlEnabled(String endpointDescription) {
    if (!properties.controlEnabled()) {
      String target =
          endpointDescription != null && !endpointDescription.isBlank()
              ? endpointDescription
              : "simulation control mutation";
      throw new SimulationControlDisabledException(
          "Simulation control is disabled in this environment (finsim.simulation.control-enabled=false); '"
              + target
              + "' is blocked.");
    }
  }

  public void requireControlEnabled() {
    requireControlEnabled(null);
  }
}
