package io.github.mhnuk2007.finsim.simulation.internal;

import org.springframework.data.jpa.repository.JpaRepository;
import org.springframework.stereotype.Repository;

@Repository
public interface SimulationStateRepository extends JpaRepository<SimulationStateEntity, Integer> {}
