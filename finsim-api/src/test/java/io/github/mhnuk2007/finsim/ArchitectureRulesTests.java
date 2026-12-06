package io.github.mhnuk2007.finsim;

import static com.tngtech.archunit.lang.syntax.ArchRuleDefinition.classes;

import com.tngtech.archunit.base.DescribedPredicate;
import com.tngtech.archunit.core.domain.JavaClass;
import com.tngtech.archunit.core.domain.JavaCodeUnit;
import com.tngtech.archunit.core.domain.JavaField;
import com.tngtech.archunit.core.importer.ImportOption;
import com.tngtech.archunit.junit.AnalyzeClasses;
import com.tngtech.archunit.junit.ArchTest;
import com.tngtech.archunit.lang.ArchCondition;
import com.tngtech.archunit.lang.ArchRule;
import com.tngtech.archunit.lang.ConditionEvents;
import com.tngtech.archunit.lang.SimpleConditionEvent;
import java.util.Set;

/** Extra rules on top of Spring Modulith's checks. */
@AnalyzeClasses(
    packages = "io.github.mhnuk2007.finsim",
    importOptions = ImportOption.DoNotIncludeTests.class)
class ArchitectureRulesTests {

  private static final Set<String> FLOATING_POINT_TYPES =
      Set.of("float", "double", Float.class.getName(), Double.class.getName());

  /**
   * Locked rule: no module reads another module's repositories. Keeping repositories in an {@code
   * internal} package lets Spring Modulith enforce that other modules cannot reach them.
   */
  @ArchTest
  static final ArchRule repositoriesLiveInInternalPackages =
      classes()
          .that()
          .haveSimpleNameEndingWith("Repository")
          .should()
          .resideInAPackage("..internal..")
          .allowEmptyShould(true);

  private static final Set<String> CORE_LEDGER_TYPES =
      Set.of(
          "AccountBalance",
          "JournalEntry",
          "JournalEntryType",
          "JournalPosting",
          "LedgerInvariants",
          "PostingDirection",
          "UnbalancedJournalException");

  /**
   * Issue #28 / CONTRIBUTING.md: money math in the double-entry ledger must use exact fixed-point
   * {@code BigDecimal} only — never {@code float} or {@code double}.
   */
  @ArchTest
  static final ArchRule noFloatingPointInLedger =
      classes()
          .that(
              new DescribedPredicate<>("reside in ledger module or core ledger types") {
                @Override
                public boolean test(JavaClass javaClass) {
                  return javaClass.getPackageName().contains(".ledger")
                      || (javaClass.getPackageName().equals("io.github.mhnuk2007.finsim.core")
                          && CORE_LEDGER_TYPES.contains(javaClass.getSimpleName()));
                }
              })
          .should(
              new ArchCondition<>("not declare or use float/double types") {
                @Override
                public void check(JavaClass javaClass, ConditionEvents events) {
                  for (JavaField field : javaClass.getFields()) {
                    if (isFloatingPoint(field.getRawType())) {
                      events.add(
                          SimpleConditionEvent.violated(
                              field, "Field uses floating-point type: " + field.getFullName()));
                    }
                  }
                  for (JavaCodeUnit unit : javaClass.getCodeUnits()) {
                    if (isFloatingPoint(unit.getRawReturnType())) {
                      events.add(
                          SimpleConditionEvent.violated(
                              unit, "Method returns floating-point type: " + unit.getFullName()));
                    }
                    for (JavaClass paramType : unit.getRawParameterTypes()) {
                      if (isFloatingPoint(paramType)) {
                        events.add(
                            SimpleConditionEvent.violated(
                                unit,
                                "Method parameter uses floating-point type: "
                                    + unit.getFullName()));
                      }
                    }
                    unit.getMethodCallsFromSelf().stream()
                        .filter(
                            call ->
                                FLOATING_POINT_TYPES.contains(call.getTargetOwner().getName())
                                    || isFloatingPoint(call.getTarget().getRawReturnType()))
                        .forEach(
                            call ->
                                events.add(
                                    SimpleConditionEvent.violated(
                                        unit,
                                        "Code calls floating-point API: "
                                            + call.getDescription())));
                  }
                }
              })
          .allowEmptyShould(true);

  private static boolean isFloatingPoint(JavaClass type) {
    return type != null
        && (FLOATING_POINT_TYPES.contains(type.getName())
            || DescribedPredicate.alwaysFalse().test(type));
  }
}
