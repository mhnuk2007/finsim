"""Exercise the exported documentation locally. The Cockpit destination is stubbed."""

import json
import os
from functools import partial
from http.server import SimpleHTTPRequestHandler, ThreadingHTTPServer
from pathlib import Path
from threading import Thread
from urllib.parse import parse_qs, urlsplit

from playwright.sync_api import expect, sync_playwright

ROOT = Path(__file__).resolve().parents[1]
WIDTHS = (320, 360, 390, 683, 768, 1024, 1363, 1366)
SAMPLES = json.loads((ROOT / "site/src/lib/payment-example.json").read_text(encoding="utf-8"))


class Handler(SimpleHTTPRequestHandler):
    def log_message(self, *args):
        pass


def check_width(page):
    if page.evaluate("document.documentElement.scrollWidth > window.innerWidth"):
        raise AssertionError("Page scrolls horizontally")



def check_recorder_bounds(page, width):
    bounds = page.evaluate(
        """() => {
          const tablist = document.querySelector('[role="tablist"][aria-label="ADR 0001 steps"]');
          const pre0 = tablist.closest('section').querySelector('pre'); const panel = pre0.parentElement;
          const pre = pre0;
          const rect = (el) => { const r = el.getBoundingClientRect(); return [r.left, r.right]; };
          return { tablist: rect(tablist), panel: rect(panel), pre: rect(pre),
                   overflowX: getComputedStyle(pre).overflowX,
                   scrollWidth: pre.scrollWidth, clientWidth: pre.clientWidth };
        }"""
    )
    for name in ("tablist", "panel", "pre"):
        left, right = bounds[name]
        if left < -1 or right > width + 1:
            raise AssertionError(f"Recorder {name} outside viewport {bounds}")
    if bounds["overflowX"] not in ("auto", "scroll"):
        raise AssertionError(f"Recorder example does not scroll internally {bounds}")
    if bounds["scrollWidth"] < bounds["clientWidth"]:
        raise AssertionError(f"Recorder example is clipped {bounds}")

def check_recorder(page, origin, theme):
    page.goto(origin)
    expect(page.locator("html.dark")).to_have_count(int(theme == "dark"))
    steps = page.get_by_role("tablist", name="ADR 0001 steps")
    tabs = steps.get_by_role("tab")
    expect(tabs).to_have_count(5)
    recorder = page.locator("section").filter(has=steps)
    for width in WIDTHS:
        page.set_viewport_size({"width": width, "height": 850})
        # Revisit the first request after the long lost-reply example.
        for index in (0, 2, 0, 1, 3, 4):
            try:
                tab = tabs.nth(index)
                tab.scroll_into_view_if_needed()
                tab.focus()
                expect(tab).to_be_focused()
                tab.press("Enter")
                expect(tab).to_have_attribute("aria-selected", "true")
                check_width(page)
                check_recorder_bounds(page, width)
                if index >= 2:
                    continue
                button = recorder.get_by_role("button", name="Copy code")
                button.evaluate("el => el.scrollIntoView({block: 'center', behavior: 'instant'})")
                button.focus()
                expect(button).to_be_focused()
                expect(button).to_be_in_viewport()
                box = button.bounding_box()
                if not box or box["x"] < 0 or box["x"] + box["width"] > width:
                    raise AssertionError(f"Copy button outside viewport {box}")
                button.press("Enter")
                expect(button).to_have_text("Copied")
                data = json.loads(page.evaluate("navigator.clipboard.readText()"))
                if data != SAMPLES[("debit", "credit")[index]]:
                    raise AssertionError("Copied JSON differs from the validated request")
            except Exception as error:
                raise AssertionError(f"Homepage, {theme}, {width}px, step {index+1}") from error


def check_demo(page, origin):
    page.goto(origin + "/quickstart/")
    page.set_viewport_size({"width": 360, "height": 850})
    check_width(page)
    button = page.get_by_role("link", name="Open Demo Mode")
    href = button.get_attribute("href")
    url = urlsplit(href)
    if url.path != "/cockpit/" or url.netloc:
        raise AssertionError("Build with NEXT_PUBLIC_COCKPIT_URL=/cockpit/ for this check")
    page.route(origin + "/cockpit/**", lambda route: route.fulfill(body="Local Cockpit stub"))
    button.press("Enter")
    expect(page.get_by_text("Local Cockpit stub")).to_be_visible()
    query = parse_qs(urlsplit(page.url).query)
    if query != {"mode": ["demo"], "tab": ["workbench"], "network": ["sandbox"]}:
        raise AssertionError(f"Unexpected Demo navigation from Quickstart {query}")


def run(origin):
    with sync_playwright() as pw:
        browser = pw.chromium.launch(executable_path=os.getenv("CHROMIUM_PATH"))
        for theme in ("light", "dark"):
            page = browser.new_page(
                color_scheme=theme, reduced_motion="reduce",
                permissions=["clipboard-read", "clipboard-write"],
            )
            page.set_default_timeout(7000)
            try:
                check_recorder(page, origin, theme)
                check_demo(page, origin)
                print(f"Passed {theme} recorder, clipboard and Demo navigation checks")
            except Exception:
                page.screenshot(path="docs-failure.png", full_page=True)
                raise
            finally:
                page.close()
        browser.close()


if __name__ == "__main__":
    handler = partial(Handler, directory=str(ROOT / "site/out"))
    with ThreadingHTTPServer(("127.0.0.1", 0), handler) as server:
        Thread(target=server.serve_forever, daemon=True).start()
        try:
            run(f"http://127.0.0.1:{server.server_port}")
        finally:
            server.shutdown()
