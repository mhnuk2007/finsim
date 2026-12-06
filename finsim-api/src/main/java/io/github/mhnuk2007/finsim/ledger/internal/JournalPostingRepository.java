package io.github.mhnuk2007.finsim.ledger.internal;

import java.math.BigDecimal;
import java.util.Collection;
import java.util.List;
import org.springframework.data.jpa.repository.JpaRepository;
import org.springframework.data.jpa.repository.Query;
import org.springframework.data.repository.query.Param;
import org.springframework.stereotype.Repository;

@Repository
public interface JournalPostingRepository extends JpaRepository<JournalPostingEntity, String> {

  List<JournalPostingEntity> findByJournalEntryIdOrderBySequenceNumAsc(String journalEntryId);

  List<JournalPostingEntity> findByJournalEntryIdInOrderByJournalEntryIdAscSequenceNumAsc(
      Collection<String> journalEntryIds);

  @Query(
      value =
          "SELECT p.account_id AS accountId, "
              + "COALESCE(SUM(CASE WHEN p.direction = 'CREDIT' THEN p.amount ELSE -p.amount END), 0) "
              + "AS computedBalance "
              + "FROM journal_postings p "
              + "WHERE p.simulation_run_id = :runId "
              + "GROUP BY p.account_id",
      nativeQuery = true)
  List<AccountPostingAggregate> aggregateBalancesByRunId(@Param("runId") String runId);

  interface AccountPostingAggregate {
    String getAccountId();

    BigDecimal getComputedBalance();
  }
}
