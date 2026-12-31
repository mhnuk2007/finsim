package io.github.mhnuk2007.finsim.faults.internal;

import java.time.Instant;
import java.util.List;
import org.springframework.data.jpa.repository.JpaRepository;
import org.springframework.data.jpa.repository.Modifying;
import org.springframework.data.jpa.repository.Query;
import org.springframework.data.repository.query.Param;
import org.springframework.stereotype.Repository;

@Repository
public interface FaultRuleRepository extends JpaRepository<FaultRuleEntity, String> {

  @Query(value = "select nextval('fault_rule_registration_seq')", nativeQuery = true)
  long nextRegistrationOrder();

  @Query("select f from FaultRuleEntity f order by f.registrationOrder, f.id")
  List<FaultRuleEntity> findInRegistrationOrder();

  /** Leaves out the rules whose count is used up, which every outbound call would load again. */
  @Query(
      "select f from FaultRuleEntity f where upper(f.targetInstitution) = upper(:target) "
          + "and (f.remainingCount is null or f.remainingCount > 0) order by f.registrationOrder, f.id")
  List<FaultRuleEntity> findActiveByTargetInstitutionIgnoreCase(
      @Param("target") String targetInstitution);

  @Modifying(flushAutomatically = true, clearAutomatically = true)
  @Query(
      "UPDATE FaultRuleEntity f "
          + "SET f.remainingCount = f.remainingCount - 1, f.version = f.version + 1, f.updatedAt = :now "
          + "WHERE f.id = :id AND f.remainingCount IS NOT NULL AND f.remainingCount > 0")
  int decrementRemainingCountIfPositive(@Param("id") String id, @Param("now") Instant now);

  @Modifying(flushAutomatically = true, clearAutomatically = true)
  @Query(
      "UPDATE FaultRuleEntity f "
          + "SET f.remainingCount = f.remainingCount + 1, f.version = f.version + 1, f.updatedAt = :now "
          + "WHERE f.id = :id AND f.createdAt = :createdAt AND f.remainingCount IS NOT NULL")
  int incrementRemainingCount(
      @Param("id") String id, @Param("createdAt") Instant createdAt, @Param("now") Instant now);
}
