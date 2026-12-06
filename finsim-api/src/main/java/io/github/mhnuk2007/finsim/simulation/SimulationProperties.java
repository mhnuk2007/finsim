package io.github.mhnuk2007.finsim.simulation;

import java.time.Instant;
import org.springframework.boot.context.properties.ConfigurationProperties;
import org.springframework.boot.context.properties.bind.DefaultValue;

/** Settings under {@code finsim.simulation} controlling virtual clock and mutating controls. */
@ConfigurationProperties(prefix = "finsim.simulation")
public record SimulationProperties(@DefaultValue("true") boolean controlEnabled, Instant baseline) {

  public Instant effectiveBaseline() {
    return baseline != null ? baseline : Instant.EPOCH;
  }
}
