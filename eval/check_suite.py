"""Run check_* methods as isolated nested cases under one discovered test."""
import unittest


def run_checks(case_class):
    names = sorted(name for name in dir(case_class) if name.startswith("check_"))
    if not names:
        raise AssertionError(f"No check_* methods found on {case_class.__name__}")
    suite = unittest.TestSuite(case_class(name) for name in names)
    result = unittest.TestResult()
    suite.run(result)
    problems = result.failures + result.errors
    if problems:
        detail = "\n\n".join(f"{case}\n{traceback}" for case, traceback in problems)
        raise AssertionError(f"{len(problems)} of {len(names)} checks failed:\n{detail}")
    if result.testsRun != len(names):
        raise AssertionError(f"Expected {len(names)} checks but ran {result.testsRun}")
