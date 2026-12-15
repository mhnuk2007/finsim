package io.github.mhnuk2007.finsim.simulation.internal;

import jakarta.persistence.Column;
import jakarta.persistence.Entity;
import jakarta.persistence.Id;
import jakarta.persistence.Table;
import java.time.Instant;
import java.util.Objects;

/** Persisted named simulation snapshot record with integrity checksum and lineage metadata. */
@Entity
@Table(name = "simulation_snapshots")
public class SimulationSnapshotEntity {

  @Id
  @Column(name = "snapshot_id", length = 64)
  private String snapshotId;

  @Column(name = "name", nullable = false, length = 128)
  private String name;

  @Column(name = "description")
  private String description;

  @Column(name = "source_run_id", nullable = false, length = 64)
  private String sourceRunId;

  @Column(name = "boot_id", nullable = false, length = 64)
  private String bootId;

  @Column(name = "virtual_timestamp", nullable = false)
  private Instant virtualTimestamp;

  @Column(name = "payload_json", nullable = false)
  private String payloadJson;

  @Column(name = "checksum_sha256", nullable = false, length = 64)
  private String checksumSha256;

  @Column(name = "created_at", nullable = false, updatable = false)
  private Instant createdAt;

  protected SimulationSnapshotEntity() {}

  public SimulationSnapshotEntity(
      String snapshotId,
      String name,
      String description,
      String sourceRunId,
      String bootId,
      Instant virtualTimestamp,
      String payloadJson,
      String checksumSha256,
      Instant createdAt) {
    this.snapshotId = Objects.requireNonNull(snapshotId, "snapshotId");
    this.name = Objects.requireNonNull(name, "name");
    this.description = description;
    this.sourceRunId = Objects.requireNonNull(sourceRunId, "sourceRunId");
    this.bootId = Objects.requireNonNull(bootId, "bootId");
    this.virtualTimestamp = Objects.requireNonNull(virtualTimestamp, "virtualTimestamp");
    this.payloadJson = Objects.requireNonNull(payloadJson, "payloadJson");
    this.checksumSha256 = Objects.requireNonNull(checksumSha256, "checksumSha256");
    this.createdAt = Objects.requireNonNull(createdAt, "createdAt");
  }

  public String getSnapshotId() {
    return snapshotId;
  }

  public String getName() {
    return name;
  }

  public String getDescription() {
    return description;
  }

  public String getSourceRunId() {
    return sourceRunId;
  }

  public String getBootId() {
    return bootId;
  }

  public Instant getVirtualTimestamp() {
    return virtualTimestamp;
  }

  public String getPayloadJson() {
    return payloadJson;
  }

  public String getChecksumSha256() {
    return checksumSha256;
  }

  public Instant getCreatedAt() {
    return createdAt;
  }
}
