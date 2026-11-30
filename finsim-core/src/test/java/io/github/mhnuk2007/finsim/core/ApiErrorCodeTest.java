package io.github.mhnuk2007.finsim.core;

import static org.assertj.core.api.Assertions.assertThat;

import java.util.Arrays;
import java.util.Set;
import java.util.stream.Collectors;
import org.junit.jupiter.api.DisplayName;
import org.junit.jupiter.api.Test;

class ApiErrorCodeTest {

  @Test
  @DisplayName("Issue #192: every ApiErrorCode's code equals its constant name")
  void codeEqualsConstantName() {
    for (ApiErrorCode apiCode : ApiErrorCode.values()) {
      assertThat(apiCode.code()).isEqualTo(apiCode.name());
    }
  }

  @Test
  @DisplayName("Issue #192: find() resolves every code and rejects unknown ones")
  void findResolvesEveryCode() {
    for (ApiErrorCode apiCode : ApiErrorCode.values()) {
      assertThat(ApiErrorCode.find(apiCode.code())).contains(apiCode);
    }
    assertThat(ApiErrorCode.find("BAD_REQUEST")).isEmpty();
    assertThat(ApiErrorCode.find(null)).isEmpty();
  }

  @Test
  @DisplayName("Issue #192: no API error code collides with a domain ReasonCode")
  void apiErrorCodesNeverCollideWithReasonCodes() {
    // Transfer.reject() refuses FINSIM-emitted reason codes that match an ApiErrorCode, so a
    // collision with a ReasonCode FinSim emits (for example ROUTING_ERROR) would break rejections.
    Set<String> reasonCodes =
        Arrays.stream(ReasonCode.values()).map(Enum::name).collect(Collectors.toSet());
    for (ApiErrorCode apiCode : ApiErrorCode.values()) {
      assertThat(reasonCodes)
          .as("ApiErrorCode %s must not equal a ReasonCode", apiCode.code())
          .doesNotContain(apiCode.code());
    }
  }
}
