"""Check reduced motion in the built Cockpit. Requires Playwright and web/dist."""

import argparse
import json
import os
from pathlib import Path
import subprocess
import time
from urllib.error import URLError
from urllib.request import urlopen

from playwright.sync_api import expect, sync_playwright

ROOT = Path(__file__).resolve().parents[1]
WEB_DIR = ROOT / "web"
DIST_INDEX = WEB_DIR / "dist" / "index.html"
ORIGIN = "http://127.0.0.1:8143"


def collect_diagnostics(page, preference):
    return page.evaluate(
        """(preference) => {
            const edges = Array.from(document.querySelectorAll('.react-flow__edge'));
            const animated = edges.filter(edge => edge.classList.contains('animated'));
            const animations = document.getAnimations().map(animation => ({
                name: animation.animationName ?? null,
                playState: animation.playState,
                iterations: animation.effect?.getTiming().iterations ?? null,
            }));
            return {
                preference,
                matchMediaReduced: window.matchMedia('(prefers-reduced-motion: reduce)').matches,
                nodeCount: document.querySelectorAll('.react-flow__node').length,
                edgeCount: edges.length,
                animatedEdgeCount: animated.length,
                edgeClasses: edges.map(edge => edge.getAttribute('class')),
                infiniteAnimationCount: animations.filter(a => a.iterations === Infinity).length,
                animations,
            };
        }""",
        preference,
    )


def wait_for_server(process, timeout_s=20.0):
    deadline = time.monotonic() + timeout_s
    while time.monotonic() < deadline:
        if process.poll() is not None:
            raise RuntimeError(f"Vite preview exited early with code {process.returncode}")
        try:
            with urlopen(ORIGIN, timeout=1):
                return
        except URLError:
            time.sleep(0.1)
    raise RuntimeError("Vite preview did not become ready before timeout")


def stop_server(process):
    if process.poll() is not None:
        return
    process.terminate()
    try:
        process.wait(timeout=10)
    except subprocess.TimeoutExpired:
        process.kill()
        process.wait(timeout=5)


def check_motion(browser, preference, iteration=1):
    expected_reduced = preference == "reduce"
    context = browser.new_context(reduced_motion=preference)
    page = context.new_page()
    try:
        page.goto(ORIGIN + "/?mode=demo&tab=workbench&network=sandbox", wait_until="domcontentloaded")
        actual_reduced = page.evaluate(
            "() => window.matchMedia('(prefers-reduced-motion: reduce)').matches"
        )
        if actual_reduced != expected_reduced:
            raise AssertionError(
                f"Expected matchMedia prefers-reduced-motion: reduce == {expected_reduced}, "
                f"got {actual_reduced}"
            )

        page.get_by_role("button", name="Timeout → UNKNOWN ($50)").click()
        expect(
            page.get_by_text("Outcome uncertain — retries blocked (409 RECONCILIATION_REQUIRED)")
        ).to_be_visible()
        expect(page.get_by_text("DEBIT OK", exact=True)).to_be_visible()
        expect(page.get_by_text("CREDIT TIMEOUT", exact=True)).to_be_visible()
        expect(page.get_by_text("UNKNOWN", exact=True).first).to_be_visible()
        expect(page.get_by_text("Lifecycle", exact=True)).to_be_visible()

        # Wait for React Flow to finish measuring handles and rendering SVG edges before
        # asserting animation state.
        page.wait_for_function(
            "() => document.querySelectorAll('.react-flow__node').length >= 3 "
            "&& document.querySelectorAll('.react-flow__edge').length >= 2"
        )

        edges = page.locator(".react-flow__edge.animated")
        if expected_reduced:
            expect(edges).to_have_count(0)
            infinite = page.evaluate(
                """() => document.getAnimations().filter(
                    animation => animation.effect?.getTiming().iterations === Infinity
                ).length"""
            )
            if infinite:
                raise AssertionError(f"Found {infinite} infinite animations with reduced motion")
        else:
            expect(edges.first).to_be_attached()
            page.wait_for_function(
                """() => document.getAnimations().some(
                    animation => animation.effect?.getTiming().iterations === Infinity
                )"""
            )
    except Exception:
        shot = ROOT / f"cockpit-motion-failure-{preference}-{iteration}.png"
        try:
            page.screenshot(path=str(shot), full_page=True)
        except Exception as shot_err:
            print(f"Warning: could not capture screenshot {shot.name}: {shot_err}")
        try:
            diag = collect_diagnostics(page, preference)
            print(f"Motion check diagnostics ({preference}, run {iteration}):")
            print(json.dumps(diag, indent=2))
        except Exception as diag_err:
            print(f"Warning: could not collect diagnostics: {diag_err}")
        raise
    finally:
        context.close()


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument(
        "--repeat",
        type=int,
        default=1,
        help="Number of consecutive runs per motion preference (default: 1).",
    )
    args = parser.parse_args()
    if args.repeat < 1:
        raise ValueError("--repeat must be >= 1")
    if not DIST_INDEX.exists():
        raise FileNotFoundError(
            f"Missing built bundle {DIST_INDEX}. Run `npm --prefix web run build` first."
        )

    process = subprocess.Popen(
        [
            "node",
            "node_modules/vite/bin/vite.js",
            "preview",
            "--host",
            "127.0.0.1",
            "--port",
            "8143",
            "--strictPort",
        ],
        cwd=WEB_DIR,
    )
    try:
        wait_for_server(process)
        with sync_playwright() as playwright:
            browser = playwright.chromium.launch(executable_path=os.getenv("CHROMIUM_PATH"))
            try:
                for i in range(1, args.repeat + 1):
                    check_motion(browser, "reduce", iteration=i)
                    check_motion(browser, "no-preference", iteration=i)
            finally:
                browser.close()
        print(f"Cockpit motion checks passed ({args.repeat} run(s) per motion mode)")
    finally:
        stop_server(process)


if __name__ == "__main__":
    main()
