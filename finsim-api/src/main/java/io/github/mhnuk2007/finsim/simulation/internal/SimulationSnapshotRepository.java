package io.github.mhnuk2007.finsim.simulation.internal;

import java.util.List;
import org.springframework.data.jpa.repository.JpaRepository;
import org.springframework.stereotype.Repository;

@Repository
public interface SimulationSnapshotRepository
    extends JpaRepository<SimulationSnapshotEntity, String> {

  List<SimulationSnapshotEntity> findAllByOrderByCreatedAtDesc();
}
