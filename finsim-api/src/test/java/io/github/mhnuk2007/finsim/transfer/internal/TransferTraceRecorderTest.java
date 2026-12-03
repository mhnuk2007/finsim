package io.github.mhnuk2007.finsim.transfer.internal;

import static org.assertj.core.api.Assertions.assertThat;
import static org.mockito.Mockito.mock;
import static org.mockito.Mockito.verify;
import static org.mockito.Mockito.when;

import io.github.mhnuk2007.finsim.core.TransferState;
import io.github.mhnuk2007.finsim.transfer.TransferDtos.TraceEventDto;
import io.github.mhnuk2007.finsim.transfer.TransferDtos.TraceResponse;
import java.time.Instant;
import java.util.List;
import java.util.Map;
import org.junit.jupiter.api.DisplayName;
import org.junit.jupiter.api.Test;
import org.mockito.ArgumentCaptor;

class TransferTraceRecorderTest {

  @Test
  @DisplayName(
      "Issue #209: preserves nullable virtualAt for legacy overloads and persists explicit virtualAt")
  void recordsAndReadsVirtualAtAndTimeAdvanced() {
    TransferTraceEventRepository repository = mock(TransferTraceEventRepository.class);
    TransferTraceRecorder recorder = new TransferTraceRecorder(repository);

    Instant wall = Instant.parse("2026-12-03T10:00:00Z");
    Instant virtual = Instant.parse("2026-01-08T00:00:00Z");

    recorder.recordStage("tx-1", "created", wall);
    recorder.recordTimeAdvanced(
        "tx-1",
        "advance_time",
        "virtual-clock",
        Map.of(
            "previousVirtualTime",
            "2026-01-01T00:00:00Z",
            "virtualNow",
            virtual.toString(),
            "advanceBy",
            "P7D",
            "firedScheduledEvents",
            1),
        Map.of("virtualNow", virtual.toString(), "firedEvents", 1),
        0L,
        wall,
        virtual);
    recorder.recordStateChange(
        "tx-1", "accepted", TransferState.CREATED, TransferState.ACCEPTED, wall, virtual);

    ArgumentCaptor<TransferTraceEventEntity> captor =
        ArgumentCaptor.forClass(TransferTraceEventEntity.class);
    verify(repository, org.mockito.Mockito.times(3)).save(captor.capture());

    List<TransferTraceEventEntity> saved = captor.getAllValues();
    assertThat(saved.get(0).getVirtualAt()).isNull();
    assertThat(saved.get(1).getKind()).isEqualTo("TIME_ADVANCED");
    assertThat(saved.get(1).getTarget()).isEqualTo("virtual-clock");
    assertThat(saved.get(1).getVirtualAt()).isEqualTo(virtual);
    assertThat(saved.get(2).getVirtualAt()).isEqualTo(virtual);

    when(repository.findByTransferIdOrderByIdAsc("tx-1")).thenReturn(saved);
    TraceResponse response = recorder.getTrace("tx-1");
    assertThat(response.events()).hasSize(3);
    TraceEventDto first = response.events().get(0);
    TraceEventDto second = response.events().get(1);
    assertThat(first.virtualAt()).isNull();
    assertThat(second.kind()).isEqualTo("TIME_ADVANCED");
    assertThat(second.virtualAt()).isEqualTo(virtual);
    assertThat(second.response())
        .isEqualTo(Map.of("virtualNow", virtual.toString(), "firedEvents", 1));
  }
}
