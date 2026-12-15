package io.github.mhnuk2007.finsim.simulation.internal;

import io.github.mhnuk2007.finsim.simulation.SimulationLifecycleService;
import org.springframework.boot.ApplicationArguments;
import org.springframework.boot.ApplicationRunner;
import org.springframework.core.Ordered;
import org.springframework.stereotype.Component;

/** Initializes the baseline simulation run under PostgreSQL advisory locking at startup. */
@Component
public class SimulationStartupInitializer implements ApplicationRunner, Ordered {

  private final SimulationLifecycleService lifecycleService;

  public SimulationStartupInitializer(SimulationLifecycleService lifecycleService) {
    this.lifecycleService = lifecycleService;
  }

  @Override
  public void run(ApplicationArguments args) {
    lifecycleService.initializeOnStartup();
  }

  @Override
  public int getOrder() {
    // Run after RegistrySeedRunner and Flyway so registry config is seeded before baseline run.
    return Ordered.LOWEST_PRECEDENCE;
  }
}
