package io.github.mhnuk2007.finsim.transfer.web;

import io.github.mhnuk2007.finsim.core.ApiErrorCode;
import io.github.mhnuk2007.finsim.transfer.TransferDtos.ErrorResponse;
import java.util.Set;
import org.springframework.http.HttpMethod;
import org.springframework.http.HttpStatus;
import org.springframework.http.ResponseEntity;
import org.springframework.web.HttpMediaTypeNotSupportedException;
import org.springframework.web.HttpRequestMethodNotSupportedException;
import org.springframework.web.bind.MissingRequestHeaderException;
import org.springframework.web.bind.annotation.ExceptionHandler;
import org.springframework.web.bind.annotation.RestControllerAdvice;

/**
 * Contract-shaped {@code { code, message }} errors for framework-level failures on platform
 * controllers.
 *
 * <p>Deliberately unscoped (no {@code basePackageClasses}): Spring raises 405 and 415 before a
 * controller method is selected, and a package-scoped advice does not apply when there is no
 * handler. It only declares exception types the scoped advices do not handle, so there is no
 * ordering ambiguity between them. Note that it also applies to non-platform routes such as
 * actuator and springdoc.
 */
@RestControllerAdvice
public class PlatformErrorHandler {

  @ExceptionHandler(HttpRequestMethodNotSupportedException.class)
  public ResponseEntity<ErrorResponse> handleMethodNotSupported(
      HttpRequestMethodNotSupportedException ex) {
    ResponseEntity.BodyBuilder response = ResponseEntity.status(HttpStatus.METHOD_NOT_ALLOWED);
    Set<HttpMethod> supported = ex.getSupportedHttpMethods();
    if (supported != null && !supported.isEmpty()) {
      response.allow(supported.toArray(HttpMethod[]::new));
    }
    return response.body(
        new ErrorResponse(
            ApiErrorCode.INVALID_REQUEST.code(),
            "HTTP method '%s' is not supported for this endpoint.".formatted(ex.getMethod())));
  }

  @ExceptionHandler(HttpMediaTypeNotSupportedException.class)
  public ResponseEntity<ErrorResponse> handleMediaTypeNotSupported(
      HttpMediaTypeNotSupportedException ex) {
    return ResponseEntity.status(HttpStatus.UNSUPPORTED_MEDIA_TYPE)
        .body(
            new ErrorResponse(
                ApiErrorCode.INVALID_REQUEST.code(),
                "Unsupported or missing Content-Type. This endpoint accepts application/json."));
  }

  @ExceptionHandler(MissingRequestHeaderException.class)
  public ResponseEntity<ErrorResponse> handleMissingHeader(MissingRequestHeaderException ex) {
    ApiErrorCode code =
        "Idempotency-Key".equalsIgnoreCase(ex.getHeaderName())
            ? ApiErrorCode.MISSING_IDEMPOTENCY_KEY
            : ApiErrorCode.INVALID_REQUEST;
    return ResponseEntity.status(HttpStatus.BAD_REQUEST)
        .body(
            new ErrorResponse(
                code.code(),
                "Missing required request header '%s'.".formatted(ex.getHeaderName())));
  }
}
