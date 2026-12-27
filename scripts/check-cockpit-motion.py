"""Check reduced motion in the real Cockpit. Requires Playwright and web dependencies."""

import os
from pathlib import Path
import subprocess
import time
from urllib.error import URLError
from urllib.request import urlopen

from playwright.sync_api import expect, sync_playwright

ROOT = Path(__file__).resolve().parents[1]
ORIGIN = "http://127.0.0.1:8143"


def check_motion(browser, preference):
    page = browser.new_page(reduced_motion=preference)
    try:
        page.goto(ORIGIN + "/?mode=demo&tab=workbench&network=sandbox")
        page.get_by_role("button", name="Timeout → UNKNOWN ($50)").click()
        expect(page.get_by_text("Outcome uncertain — retries blocked (409 RECONCILIATION_REQUIRED)")).to_be_visible()
        expect(page.get_by_text("DEBIT OK", exact=True)).to_be_visible()
        expect(page.get_by_text("CREDIT TIMEOUT", exact=True)).to_be_visible()
        expect(page.get_by_text("UNKNOWN", exact=True).first).to_be_visible()
        expect(page.get_by_text("Lifecycle", exact=True)).to_be_visible()

        edges = page.locator(".react-flow__edge.animated")
        if preference == "reduce":
            expect(edges).to_have_count(0)
            infinite = page.evaluate("""() => document.getAnimations().filter(
                animation => animation.effect?.getTiming().iterations === Infinity
            ).length""")
            if infinite:
                raise AssertionError(f"Found {infinite} infinite animations with reduced motion")
        else:
            expect(edges.first).to_be_attached()
            page.wait_for_function("""() => document.getAnimations().some(
                animation => animation.effect?.getTiming().iterations === Infinity
            )""")
    finally:
        page.close()


def main():
    process = subprocess.Popen(
        ["node", "node_modules/vite/bin/vite.js", "--host", "127.0.0.1", "--port", "8143", "--strictPort"],
        cwd=ROOT / "web",
    )
    try:
        for _ in range(100):
            if process.poll() is not None:
                raise RuntimeError("Vite exited before it was ready")
            try:
                with urlopen(ORIGIN, timeout=1):
                    break
            except URLError:
                time.sleep(0.2)
        else:
            raise RuntimeError("Vite did not start")
        with sync_playwright() as playwright:
            browser = playwright.chromium.launch(executable_path=os.getenv("CHROMIUM_PATH"))
            try:
                check_motion(browser, "reduce")
                check_motion(browser, "no-preference")
            finally:
                browser.close()
        print("Cockpit motion checks passed")
    finally:
        process.terminate()
        process.wait(timeout=10)


if __name__ == "__main__":
    main()
