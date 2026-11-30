package io.github.mhnuk2007.finsim;

import static org.assertj.core.api.Assertions.assertThat;

import com.jayway.jsonpath.JsonPath;
import java.net.URI;
import java.net.http.HttpClient;
import java.net.http.HttpRequest;
import java.net.http.HttpRequest.BodyPublishers;
import java.net.http.HttpResponse;
import java.net.http.HttpResponse.BodyHandlers;
import org.junit.jupiter.api.DisplayName;
import org.junit.jupiter.params.ParameterizedTest;
import org.junit.jupiter.params.provider.CsvSource;
import org.junit.jupiter.params.provider.ValueSource;
import org.springframework.beans.factory.annotation.Value;
import org.springframework.boot.test.context.SpringBootTest;
import org.springframework.context.annotation.Import;

@SpringBootTest(webEnvironment = SpringBootTest.WebEnvironment.RANDOM_PORT)
@Import(TestcontainersConfiguration.class)
class PlatformErrorHandlingTests {

  @Value("${local.server.port}")
  int port;

  private final HttpClient http = HttpClient.newHttpClient();

  private HttpResponse<String> send(String method, String path, String contentType, String body)
      throws Exception {
    HttpRequest.Builder builder =
        HttpRequest.newBuilder(URI.create("http://localhost:" + port + path))
            .method(method, body == null ? BodyPublishers.noBody() : BodyPublishers.ofString(body));
    if (contentType != null) {
      builder.header("Content-Type", contentType);
    }
    return http.send(builder.build(), BodyHandlers.ofString());
  }

  private static void assertErrorShape(HttpResponse<String> res, String expectedCode) {
    assertThat(res.headers().firstValue("Content-Type").orElse("")).contains("application/json");
    assertThat(JsonPath.<String>read(res.body(), "$.code")).isEqualTo(expectedCode);
    assertThat(JsonPath.<String>read(res.body(), "$.message")).isNotBlank();
  }

  @ParameterizedTest
  @CsvSource({
    "PATCH,/api/v1/faults",
    "PUT,/api/v1/transfers/tx-1",
    "DELETE,/api/v1/networks/sandbox/transfers",
    "PUT,/api/v1/institutions"
  })
  @DisplayName("Issue #192: unsupported HTTP method returns 405 in the Error shape with Allow")
  void unsupportedMethodReturns405InErrorShape(String method, String path) throws Exception {
    HttpResponse<String> res = send(method, path, null, null);

    assertThat(res.statusCode()).isEqualTo(405);
    assertErrorShape(res, "INVALID_REQUEST");
    assertThat(res.headers().firstValue("Allow")).isPresent();
  }

  @ParameterizedTest
  @ValueSource(strings = {"/api/v1/networks/sandbox/transfers", "/api/v1/faults"})
  @DisplayName("Issue #192: unsupported Content-Type returns 415 in the Error shape")
  void unsupportedContentTypeReturns415InErrorShape(String path) throws Exception {
    HttpResponse<String> res = send("POST", path, "text/plain", "not json");

    assertThat(res.statusCode()).isEqualTo(415);
    assertErrorShape(res, "INVALID_REQUEST");
  }
}
