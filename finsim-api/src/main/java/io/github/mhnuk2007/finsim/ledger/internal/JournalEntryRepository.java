package io.github.mhnuk2007.finsim.ledger.internal;

import java.util.List;
import java.util.Optional;
import org.springframework.data.jpa.repository.JpaRepository;
import org.springframework.stereotype.Repository;

@Repository
public interface JournalEntryRepository extends JpaRepository<JournalEntryEntity, String> {

  Optional<JournalEntryEntity> findBySimulationRunIdAndIdempotencyKey(
      String simulationRunId, String idempotencyKey);

  List<JournalEntryEntity> findBySimulationRunIdAndTransactionIdOrderByCreatedAtAsc(
      String simulationRunId, String transactionId);

  List<JournalEntryEntity> findBySimulationRunIdOrderByCreatedAtAsc(String simulationRunId);
}
