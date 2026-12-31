package io.github.mhnuk2007.finsim;

import com.jayway.jsonpath.JsonPath;
import java.net.http.HttpResponse;
import java.util.ArrayList;
import java.util.List;
import java.util.Locale;
import java.util.Map;
import java.util.Set;
import java.util.TreeMap;
import java.util.TreeSet;
import java.util.regex.Matcher;
import java.util.regex.Pattern;
import org.springframework.web.servlet.mvc.method.annotation.RequestMappingHandlerMapping;
import org.yaml.snakeyaml.Yaml;

/**
 * Compares the control that each {@code /api/} route has in the running application with the one
 * that the documents give it. The application is asked by a request, so that a guard counts only
 * where it answers.
 */
final class SecurityControls {

  static final String SECURITY = "SECURITY.md";
  static final String CONTRACT = "contract/finsim-v1.openapi.yaml";
  static final String CATALOGUE = "docs/api-catalogue.md";

  /** The control of a route that anyone can call. */
  static final String OPEN = "none";

  static final String ADMIN = "ADMIN_DISABLED";
  static final String SIMULATION = "SIMULATION_CONTROL_DISABLED";

  private static final Pattern ROUTE = Pattern.compile("`([A-Z]+) (/api/[^`?]+)[^`]*`");
  private static final Pattern TOGGLE = Pattern.compile("`(finsim\\.[a-z.-]+)`");
  private static final Pattern REFUSED_BY = Pattern.compile("(finsim\\.[a-z.-]+)=false");
  private static final Pattern CODE = Pattern.compile(ADMIN + "|" + SIMULATION);

  private SecurityControls() {}

  /** An operation. The names of path variables are left out, since they do not matter to it. */
  record Route(String method, String path) implements Comparable<Route> {
    Route {
      path = path.replaceAll("\\{[^}]*}", "{}");
    }

    boolean isRead() {
      return method.equals("GET");
    }

    @Override
    public int compareTo(Route other) {
      return toString().compareTo(other.toString());
    }

    @Override
    public String toString() {
      return method + " " + path;
    }
  }

  /** The toggle that closed a route and the code of the refusal. */
  record Control(String toggle, String code) {
    static final Control NONE = new Control(OPEN, OPEN);
  }

  @FunctionalInterface
  interface Sender {
    HttpResponse<String> send(String method, String path, String body) throws Exception;
  }

  /** Sends every mapped route a request that names nothing which exists, and reads its control. */
  static Map<Route, Control> observe(RequestMappingHandlerMapping mapping, Sender sender)
      throws Exception {
    Map<Route, Control> controls = new TreeMap<>();
    for (var info : mapping.getHandlerMethods().keySet()) {
      for (String path : info.getPatternValues()) {
        if (!path.startsWith("/api/")) {
          continue;
        }
        var methods = info.getMethodsCondition().getMethods();
        if (methods.isEmpty()) {
          controls.put(new Route("ANY", path), Control.NONE);
        }
        for (var method : methods) {
          boolean hasBody = Set.of("POST", "PUT", "PATCH").contains(method.name());
          HttpResponse<String> response =
              sender.send(
                  method.name(), path.replaceAll("\\{[^}]*}", "no-such-id"), hasBody ? "{}" : null);
          controls.put(new Route(method.name(), path), controlOf(response));
        }
      }
    }
    return controls;
  }

  private static Control controlOf(HttpResponse<String> response) {
    if (response.statusCode() != 403) {
      return Control.NONE;
    }
    Matcher toggle = REFUSED_BY.matcher(response.body());
    return new Control(
        toggle.find() ? toggle.group(1) : "an unknown toggle",
        JsonPath.read(response.body(), "$.code"));
  }

  static Map<Route, String> toggles(Map<Route, Control> controls) {
    Map<Route, String> toggles = new TreeMap<>();
    controls.forEach((route, control) -> toggles.put(route, control.toggle()));
    return toggles;
  }

  static Map<Route, String> codes(Map<Route, Control> controls) {
    Map<Route, String> codes = new TreeMap<>();
    controls.forEach((route, control) -> codes.put(route, control.code()));
    return codes;
  }

  /** The writes of a control map. SECURITY.md speaks of reads as a whole: none is guarded. */
  static Map<Route, String> withoutOpenReads(Map<Route, String> controls) {
    Map<Route, String> rest = new TreeMap<>(controls);
    rest.entrySet().removeIf(entry -> entry.getKey().isRead() && entry.getValue().equals(OPEN));
    return rest;
  }

  /**
   * The routes of SECURITY.md: those of the control table with their toggle where the named column
   * says {@code false}, and the ones listed as still open.
   */
  static Map<Route, String> inSecurityPolicy(String markdown, String defaultsColumn) {
    Map<Route, String> controls = new TreeMap<>();
    int column = -1;
    boolean isOpenList = false;
    for (String line : markdown.lines().toList()) {
      if (line.startsWith("#")) {
        isOpenList = line.toLowerCase(Locale.ROOT).endsWith("what is still open");
      }
      List<String> cells = List.of(line.split("\\|"));
      List<String> names = cells.stream().map(cell -> cell.replace("`", "").strip()).toList();
      Matcher toggle = TOGGLE.matcher(line);
      if (line.startsWith("|") && names.contains(defaultsColumn)) {
        column = names.indexOf(defaultsColumn);
      } else if (line.startsWith("|") && column > 0 && toggle.find()) {
        String control = names.get(column).equals("false") ? toggle.group(1) : OPEN;
        routesIn(line).forEach(route -> controls.put(route, control));
      } else if (isOpenList) {
        routesIn(line).forEach(route -> controls.put(route, OPEN));
      }
    }
    return controls;
  }

  private static List<Route> routesIn(String text) {
    return ROUTE
        .matcher(text)
        .results()
        .map(match -> new Route(match.group(1), match.group(2)))
        .toList();
  }

  /** The codes of the documented 403 answers. Only an admin route may name the bearer token. */
  @SuppressWarnings("unchecked")
  static Map<Route, String> inContract(String yaml) {
    Map<String, Object> contract = new Yaml().load(yaml);
    Map<Route, String> controls = new TreeMap<>();
    ((Map<String, Map<String, Object>>) contract.get("paths"))
        .forEach(
            (path, operations) ->
                operations.forEach(
                    (method, value) -> {
                      if (path.startsWith("/api/") && value instanceof Map<?, ?> operation) {
                        controls.put(
                            new Route(method.toUpperCase(Locale.ROOT), path),
                            contractControl(contract, (Map<String, Object>) operation));
                      }
                    }));
    return controls;
  }

  @SuppressWarnings("unchecked")
  private static String contractControl(
      Map<String, Object> contract, Map<String, Object> operation) {
    Object refusal = ((Map<String, Object>) operation.get("responses")).get("403");
    if (refusal instanceof Map<?, ?> response && response.get("$ref") instanceof String ref) {
      refusal = contract;
      for (String key : ref.substring(2).split("/")) {
        refusal = ((Map<String, Object>) refusal).get(key);
      }
    }
    String code = refusal == null ? OPEN : codeIn(refusal.toString());
    Object security = operation.get("security");
    // An empty requirement beside the token: the route is open while its toggle is on.
    List<Map<String, List<String>>> optionalToken =
        List.of(Map.of(), Map.of("adminBearer", List.of()));
    boolean isAsExpected = code.equals(ADMIN) ? optionalToken.equals(security) : security == null;
    return isAsExpected ? code : code + " with security " + security;
  }

  /** The codes that the implemented routes of the catalogue name beside their status 403. */
  static Map<Route, String> inCatalogue(String markdown) {
    Map<Route, String> controls = new TreeMap<>();
    for (String line : markdown.lines().toList()) {
      if (line.startsWith("| `") && line.contains("| `[Implemented]` |")) {
        String[] cells = line.split("(?<!\\\\)\\|");
        boolean isRefused = cells[3].contains("`403`");
        String code = codeIn(line);
        String control = isRefused || code.equals(OPEN) ? code : code + " without a status 403";
        routesIn(cells[1])
            .forEach(
                route ->
                    controls.put(
                        route,
                        isRefused && code.equals(OPEN) ? "a 403 without its code" : control));
      }
    }
    return controls;
  }

  private static String codeIn(String text) {
    Set<String> codes = new TreeSet<>();
    CODE.matcher(text).results().forEach(match -> codes.add(match.group()));
    return codes.isEmpty() ? OPEN : String.join(" and ", codes);
  }

  /** One line for each route whose control in the document is not the one it has. */
  static List<String> drift(
      String source, Map<Route, String> documented, Map<Route, String> implemented) {
    List<String> drift = new ArrayList<>();
    Set<Route> routes = new TreeSet<>(implemented.keySet());
    routes.addAll(documented.keySet());
    for (Route route : routes) {
      String expected = implemented.get(route);
      String found = documented.get(route);
      if (expected == null) {
        drift.add(
            "%s: %s gives it the control %s, but the application maps no such route. Correct %s."
                .formatted(route, source, found, source));
      } else if (found == null) {
        drift.add(
            "%s: expected control %s, but %s does not list the route. Correct %s."
                .formatted(route, expected, source, source));
      } else if (!expected.equals(found)) {
        drift.add(
            "%s: expected control %s, but %s says %s. Correct %s, or the guard if it is wrong."
                .formatted(route, expected, source, found, source));
      }
    }
    return drift;
  }
}
