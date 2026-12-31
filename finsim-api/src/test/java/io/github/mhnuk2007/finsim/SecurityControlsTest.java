package io.github.mhnuk2007.finsim;

import static io.github.mhnuk2007.finsim.SecurityControls.ADMIN;
import static io.github.mhnuk2007.finsim.SecurityControls.CATALOGUE;
import static io.github.mhnuk2007.finsim.SecurityControls.CONTRACT;
import static io.github.mhnuk2007.finsim.SecurityControls.OPEN;
import static io.github.mhnuk2007.finsim.SecurityControls.SECURITY;
import static io.github.mhnuk2007.finsim.SecurityControls.SIMULATION;
import static org.assertj.core.api.Assertions.assertThat;

import io.github.mhnuk2007.finsim.SecurityControls.Control;
import io.github.mhnuk2007.finsim.SecurityControls.Route;
import java.util.List;
import java.util.Map;
import org.junit.jupiter.api.DisplayName;
import org.junit.jupiter.api.Test;

/** Issue #567: the drift check finds each kind of drift in made-up documents. */
class SecurityControlsTest {

  private static final String ADMIN_TOGGLE = "finsim.platform.admin-enabled";
  private static final String SIMULATION_TOGGLE = "finsim.simulation.control-enabled";

  private static final Map<Route, Control> APPLICATION =
      Map.of(
          new Route("GET", "/api/v1/things"),
          Control.NONE,
          new Route("POST", "/api/v1/things"),
          Control.NONE,
          new Route("DELETE", "/api/v1/things/{id}"),
          new Control(ADMIN_TOGGLE, ADMIN),
          new Route("POST", "/api/v1/reset"),
          new Control(SIMULATION_TOGGLE, SIMULATION));

  private static final String POLICY =
      """
      | Toggle (env var) | Local default | `prod` default | Routes |
      | --- | --- | --- | --- |
      | `finsim.platform.admin-enabled` (`X`) | `true` | `false` | `DELETE /api/v1/things/{thingId}` |
      | `finsim.simulation.control-enabled` (`Y`) | `true` | `false` | `POST /api/v1/reset` |

      ### What is still open

      - Things: `POST /api/v1/things`.

      ## Reporting
      """;

  private static final String OPENAPI =
      """
      paths:
        /finsim/v1/payments:
          post: { responses: { "200": { description: Not a platform route } } }
        /api/v1/things:
          get: { responses: { "200": { description: Things } } }
          post: { responses: { "201": { description: Created } } }
        /api/v1/things/{id}:
          delete:
            security: [{}, { adminBearer: [] }]
            responses: { "403": { $ref: "#/components/responses/AdminDisabled" } }
        /api/v1/reset:
          post: { responses: { "403": { description: Off (`SIMULATION_CONTROL_DISABLED`) } } }
      components:
        responses:
          AdminDisabled: { description: ADMIN_DISABLED }
      """;

  private static final String ROUTES =
      """
      | Method & Path | Status | HTTP Statuses | Purpose & Notes |
      |---|---|---|---|
      | `GET /api/v1/things?kind=a\\|b` | `[Implemented]` | `200` | List. |
      | `POST /api/v1/things` | `[Implemented]` | `201` | Create. |
      | `DELETE /api/v1/things/{id}` | `[Implemented]` | `204`, `403` | `403 ADMIN_DISABLED`. |
      | `POST /api/v1/reset` | `[Implemented]` | `403` | `403 SIMULATION_CONTROL_DISABLED`. |
      | `GET /api/v1/ledger` | `[Proposed]` | `200` | Later. |
      """;

  private static List<String> policyDrift(String policy) {
    return SecurityControls.drift(
        SECURITY,
        SecurityControls.inSecurityPolicy(policy, "prod default"),
        SecurityControls.withoutOpenReads(SecurityControls.toggles(APPLICATION)));
  }

  private static List<String> contractDrift(String contract) {
    return SecurityControls.drift(
        CONTRACT, SecurityControls.inContract(contract), SecurityControls.codes(APPLICATION));
  }

  private static List<String> catalogueDrift(String catalogue) {
    return SecurityControls.drift(
        CATALOGUE, SecurityControls.inCatalogue(catalogue), SecurityControls.codes(APPLICATION));
  }

  @Test
  @DisplayName("Documents that agree with the application have no drift")
  void agreement() {
    assertThat(policyDrift(POLICY)).isEmpty();
    assertThat(contractDrift(OPENAPI)).isEmpty();
    assertThat(catalogueDrift(ROUTES)).isEmpty();
    assertThat(SecurityControls.inSecurityPolicy(POLICY, "Local default"))
        .hasSize(3)
        .allSatisfy((route, control) -> assertThat(control).isEqualTo(OPEN));
  }

  @Test
  @DisplayName("A route that a document does not list is named with its control")
  void missingRoute() {
    assertThat(policyDrift(POLICY.replace("`POST /api/v1/things`", "all of them")))
        .containsExactly(
            "POST /api/v1/things: expected control none, but SECURITY.md does not list the route."
                + " Correct SECURITY.md.");
    assertThat(contractDrift(OPENAPI.replace("  /api/v1/reset:", "  /other/reset:")))
        .containsExactly(
            "POST /api/v1/reset: expected control SIMULATION_CONTROL_DISABLED, but"
                + " contract/finsim-v1.openapi.yaml does not list the route."
                + " Correct contract/finsim-v1.openapi.yaml.");
    assertThat(catalogueDrift(ROUTES.replace("`POST /api/v1/reset` | `[Implemented]`", "|")))
        .singleElement()
        .asString()
        .startsWith("POST /api/v1/reset: expected control SIMULATION_CONTROL_DISABLED");
  }

  @Test
  @DisplayName("A mapping that the application no longer has is named as stale")
  void staleMapping() {
    assertThat(
            policyDrift(
                POLICY.replace(
                    "`POST /api/v1/reset`", "`POST /api/v1/reset`, `PUT /api/v1/reset`")))
        .containsExactly(
            "PUT /api/v1/reset: SECURITY.md gives it the control"
                + " finsim.simulation.control-enabled, but the application maps no such route."
                + " Correct SECURITY.md.");
    assertThat(contractDrift(OPENAPI.replace("    get:", "    put:")))
        .anySatisfy(line -> assertThat(line).startsWith("PUT /api/v1/things: contract/"));
    assertThat(catalogueDrift(ROUTES.replace("[Proposed]", "[Implemented]")))
        .singleElement()
        .asString()
        .startsWith("GET /api/v1/ledger: docs/api-catalogue.md gives it the control none");
  }

  @Test
  @DisplayName("A wrong control is named beside the expected one")
  void wrongControl() {
    assertThat(policyDrift(POLICY.replace(SIMULATION_TOGGLE, ADMIN_TOGGLE)))
        .containsExactly(
            "POST /api/v1/reset: expected control finsim.simulation.control-enabled, but"
                + " SECURITY.md says finsim.platform.admin-enabled. Correct SECURITY.md, or the"
                + " guard if it is wrong.");
    assertThat(policyDrift(POLICY.replace("(`Y`) | `true` | `false`", "(`Y`) | `true` | `true`")))
        .singleElement()
        .asString()
        .contains("but SECURITY.md says none");
    assertThat(contractDrift(OPENAPI.replace("[{}, { adminBearer: [] }]", "[{ adminBearer: [] }]")))
        .singleElement()
        .asString()
        .startsWith("DELETE /api/v1/things/{}: expected control ADMIN_DISABLED, but contract/")
        .contains("says ADMIN_DISABLED with security [{adminBearer=[]}]");
    assertThat(catalogueDrift(ROUTES.replace("`403 SIMULATION_CONTROL_DISABLED`", "Guarded")))
        .singleElement()
        .asString()
        .contains("docs/api-catalogue.md says a 403 without its code");
    assertThat(catalogueDrift(ROUTES.replace("`204`, `403`", "`204`")))
        .singleElement()
        .asString()
        .contains("docs/api-catalogue.md says ADMIN_DISABLED without a status 403");
  }

  @Test
  @DisplayName("A guarded read is drift, since SECURITY.md says that no read is guarded")
  void guardedRead() {
    Route read = new Route("GET", "/api/v1/things");
    assertThat(
            SecurityControls.drift(
                SECURITY, Map.of(), SecurityControls.withoutOpenReads(Map.of(read, ADMIN_TOGGLE))))
        .singleElement()
        .asString()
        .startsWith("GET /api/v1/things: expected control finsim.platform.admin-enabled");
  }
}
