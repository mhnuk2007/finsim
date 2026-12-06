package io.github.mhnuk2007.finsim.simulation.internal;

import io.github.mhnuk2007.finsim.sim.VirtualClock;
import io.github.mhnuk2007.finsim.simulation.SimulationProperties;
import org.springframework.boot.autoconfigure.condition.ConditionalOnMissingBean;
import org.springframework.boot.context.properties.EnableConfigurationProperties;
import org.springframework.context.annotation.Bean;
import org.springframework.context.annotation.Configuration;

/**
 * Spring configuration for the {@code finsim.simulation} module. Keeps {@link VirtualClock}
 * distinct from {@code TransferConfiguration}'s wall-clock {@link java.time.Clock} bean under the
 * Two Clocks Rule.
 */
@Configuration(proxyBeanMethods = false)
@EnableConfigurationProperties(SimulationProperties.class)
public class SimulationConfiguration {

  @Bean
  @ConditionalOnMissingBean
  public VirtualClock virtualClock(SimulationProperties properties) {
    return VirtualClock.at(properties.effectiveBaseline());
  }
}
