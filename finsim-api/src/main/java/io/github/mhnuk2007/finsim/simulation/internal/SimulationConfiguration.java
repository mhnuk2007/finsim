package io.github.mhnuk2007.finsim.simulation.internal;

import io.github.mhnuk2007.finsim.faults.FaultService;
import io.github.mhnuk2007.finsim.sim.FaultEvaluatorSnapshotParticipant;
import io.github.mhnuk2007.finsim.sim.SimulationCoordinator;
import io.github.mhnuk2007.finsim.sim.SnapshotParticipant;
import io.github.mhnuk2007.finsim.sim.VirtualClock;
import io.github.mhnuk2007.finsim.sim.VirtualClockSnapshotParticipant;
import io.github.mhnuk2007.finsim.simulation.SimulationProperties;
import java.time.Clock;
import java.util.List;
import java.util.UUID;
import org.springframework.boot.autoconfigure.condition.ConditionalOnMissingBean;
import org.springframework.boot.context.properties.EnableConfigurationProperties;
import org.springframework.context.annotation.Bean;
import org.springframework.context.annotation.Configuration;

@Configuration(proxyBeanMethods = false)
@EnableConfigurationProperties(SimulationProperties.class)
public class SimulationConfiguration {

  public record SimulationBootIdentity(String bootId) {}

  @Bean
  @ConditionalOnMissingBean
  public SimulationBootIdentity simulationBootIdentity() {
    return new SimulationBootIdentity(UUID.randomUUID().toString());
  }

  @Bean
  @ConditionalOnMissingBean
  public VirtualClock virtualClock(SimulationProperties properties) {
    return VirtualClock.at(properties.effectiveBaseline());
  }

  @Bean
  @ConditionalOnMissingBean
  public VirtualClockSnapshotParticipant virtualClockSnapshotParticipant(
      VirtualClock virtualClock, SimulationBootIdentity bootIdentity) {
    return new VirtualClockSnapshotParticipant(virtualClock, bootIdentity.bootId());
  }

  @Bean
  @ConditionalOnMissingBean
  public FaultEvaluatorSnapshotParticipant faultEvaluatorSnapshotParticipant(
      FaultService faultService) {
    return new FaultEvaluatorSnapshotParticipant(faultService.evaluator());
  }

  @Bean
  @ConditionalOnMissingBean
  public SimulationCoordinator simulationCoordinator(
      SimulationProperties properties,
      SimulationBootIdentity bootIdentity,
      List<SnapshotParticipant<?>> participants,
      Clock wallClock) {
    return new SimulationCoordinator(
        bootIdentity.bootId(),
        properties.effectiveQuiesceTimeout(),
        participants,
        SimulationCoordinator.DEFAULT_RUN_ID,
        wallClock);
  }
}
