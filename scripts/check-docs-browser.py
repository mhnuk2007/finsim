"""Exercise the exported documentation locally.

The Cockpit destination is stubbed. With --cockpit web/dist the script follows the link from Quickstart into that
build instead, and runs nothing else.
"""

import argparse
import json
import os
import re
from functools import partial
from http.server import SimpleHTTPRequestHandler, ThreadingHTTPServer
from pathlib import Path
from threading import Thread
from urllib.parse import parse_qs, urlsplit

from playwright.sync_api import TimeoutError as PlaywrightTimeoutError, expect, sync_playwright

ROOT = Path(__file__).resolve().parents[1]
OUT = ROOT / "site/out"
WIDTHS = (320, 360, 390, 683, 768, 1024, 1363, 1366)
SAMPLES = json.loads((ROOT / "site/src/lib/payment-example.json").read_text(encoding="utf-8"))


class Handler(SimpleHTTPRequestHandler):
    """Serve the site, and below /cockpit/ the Cockpit, as the production proxy does."""

    def __init__(self, *args, cockpit=None, **kwargs):
        self.cockpit = cockpit
        super().__init__(*args, directory=str(OUT), **kwargs)

    def translate_path(self, path):
        in_cockpit = self.cockpit and path.startswith("/cockpit/")
        self.directory = str(self.cockpit if in_cockpit else OUT)
        return super().translate_path(path.removeprefix("/cockpit") if in_cockpit else path)

    def log_message(self, *args):
        pass


def check_width(page):
    try:
        # Until its fonts have arrived, a page can be too wide for a moment.
        page.wait_for_function(
            "() => document.documentElement.scrollWidth <= document.documentElement.clientWidth", timeout=2000
        )
    except PlaywrightTimeoutError:
        wide = page.evaluate(
            """() => {
              const width = document.documentElement.clientWidth;
              const contained = (el) => {
                for (let box = el.parentElement; box !== document.body; box = box.parentElement) {
                  if (getComputedStyle(box).overflowX !== 'visible') return true;
                }
                return false;
              };
              const right = (el) => {
                const box = el.getBoundingClientRect();
                return Math.max(box.right, getComputedStyle(el).overflowX === 'visible' ? box.left + el.scrollWidth : 0);
              };
              return [...document.body.querySelectorAll('*')]
                .filter((el) => right(el) > width + 1 && !contained(el))
                .map((el) => el.outerHTML.slice(0, 160));
            }"""
        )
        raise AssertionError("Page scrolls horizontally, too wide:\n" + "\n".join(wide[-3:])) from None


def exported_paths():
    paths = sorted(file.relative_to(OUT).as_posix().removesuffix("index.html") for file in OUT.rglob("index.html"))
    if len(paths) < 10:
        raise AssertionError(f"Only {paths} to check")
    return paths


def check_overflow(page, origin):
    for path in exported_paths():
        page.goto(f"{origin}/{path}")
        for width in WIDTHS:
            page.set_viewport_size({"width": width, "height": 850})
            check_width(page)



def check_recorder_bounds(page, width):
    bounds = page.evaluate(
        """() => {
          const tablist = document.querySelector('[role="tablist"][aria-label="ADR 0001 steps"]');
          const pre = tablist.closest('section').querySelector('pre'); const panel = tablist.nextElementSibling;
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
                raise AssertionError(f"step {index+1}: {error}") from error


TAB_LISTS = {
    "Hero simulation mode": ("ArrowRight", "ArrowLeft"),
    "ADR 0001 steps": ("ArrowDown", "ArrowUp"),
    "Reference bank language": ("ArrowRight", "ArrowLeft"),
    "Cockpit preview view": ("ArrowRight", "ArrowLeft"),
}


def check_tab(page, tabs, index, width, context):
    tab = tabs.nth(index)
    expect(tab).to_be_focused()
    states = tabs.evaluate_all("all => all.map(tab => [tab.ariaSelected, tab.tabIndex])")
    if states != [["true", 0] if at == index else ["false", -1] for at in range(len(states))]:
        raise AssertionError(f"{context}: tab {index + 1} is not the only one selected and in the tab order: {states}")
    if tab.evaluate("el => getComputedStyle(el).outlineStyle") == "none":
        raise AssertionError(f"{context}: no visible focus on tab {index + 1}")
    expect(tab).to_be_in_viewport(ratio=0.99)
    box = tab.bounding_box()
    # The outline is 2px wide and 2px away.
    if box["x"] < 4 or box["x"] + box["width"] > width - 4:
        raise AssertionError(f"{context}: tab {index + 1} is clipped: {box}")
    panel = page.locator("#" + tab.get_attribute("aria-controls"))
    expect(panel).to_have_role("tabpanel")
    expect(panel).to_have_attribute("aria-labelledby", tab.get_attribute("id"))
    return panel


def check_tab_keys(page, origin):
    # 683px is a 1366px window at 200% zoom; the last two enlarge the text alone.
    for width, text_size in ((320, 100), (683, 100), (1366, 100), (390, 200), (1366, 200)):
        page.set_viewport_size({"width": width, "height": 850})
        page.goto(origin)
        page.evaluate("(size) => document.documentElement.style.fontSize = size + '%'", text_size)
        for name, (forward, back) in TAB_LISTS.items():
            context = f"{name}, {width}px at {text_size}% text"
            tabs = page.get_by_role("tablist", name=name).get_by_role("tab")
            last = tabs.count() - 1
            tabs.first.click()
            page.keyboard.press("End")
            check_tab(page, tabs, last, width, context)
            for index in range(last + 1):
                page.keyboard.press(forward)
                check_tab(page, tabs, index, width, context)
            page.keyboard.press("Home")
            check_tab(page, tabs, 0, width, context)
            page.keyboard.press(back)
            panel = check_tab(page, tabs, last, width, context)
            page.keyboard.press("Tab")
            expect(panel).to_be_focused()
            page.keyboard.press("Shift+Tab")
            check_tab(page, tabs, last, width, context)


def check_denied_clipboard(page, origin):
    page.goto(origin)
    page.evaluate(
        "() => { navigator.clipboard.writeText = () => Promise.reject(new DOMException('', 'NotAllowedError')); }"
    )
    example = page.locator("section").filter(has=page.get_by_role("tablist", name="ADR 0001 steps"))
    button = example.get_by_role("button", name="Copy code")
    status = example.get_by_role("status")
    expect(status).to_be_empty()
    button.press("Enter")
    expect(status).to_have_text("Clipboard unavailable. Select and copy the code above.")
    expect(status).to_be_visible()
    expect(button).to_have_text("Copy")
    example.locator("pre").evaluate("el => getSelection().selectAllChildren(el)")
    if json.loads(page.evaluate("getSelection().toString()")) != SAMPLES["debit"]:
        raise AssertionError("The example cannot be selected")


def open_demo(page, origin):
    page.goto(origin + "/quickstart/")
    check_width(page)
    button = page.get_by_role("link", name="Open Demo Mode")
    href = button.get_attribute("href")
    url = urlsplit(href)
    if url.path != "/cockpit/" or url.netloc:
        raise AssertionError("Build with NEXT_PUBLIC_COCKPIT_URL=/cockpit/ for this check")
    button.press("Enter")
    page.wait_for_url(origin + "/cockpit/**")
    query = parse_qs(urlsplit(page.url).query)
    if query != {"mode": ["demo"], "tab": ["workbench"], "network": ["sandbox"]}:
        raise AssertionError(f"Unexpected Demo navigation from Quickstart {query}")


def check_demo(page, origin):
    page.set_viewport_size({"width": 360, "height": 850})
    page.route(origin + "/cockpit/**", lambda route: route.fulfill(body="Local Cockpit stub"))
    open_demo(page, origin)
    expect(page.get_by_text("Local Cockpit stub")).to_be_visible()


def check_handoff(page, origin):
    problems = []
    page.on("pageerror", lambda error: problems.append(str(error)))
    page.on("response", lambda response: response.status < 400 or problems.append(f"{response.status} {response.url}"))
    for width in (390, 1366):
        page.set_viewport_size({"width": width, "height": 850})
        open_demo(page, origin)
        # Only Demo Mode has this button, and only the sandbox has these two banks.
        expect(page.get_by_title("Reset Demo balances, faults, and transfers")).to_be_visible()
        for bank in ("bank-a", "bank-b"):
            expect(page.locator(f'.react-flow__node[data-id="bank:{bank}"]')).to_be_visible()
        expect(page.get_by_role("button", name="Send Transfer")).to_be_visible()
        check_width(page)
        # Demo Mode answers in the browser, so any call to /api/ is a 404 of the static server.
        if problems:
            raise AssertionError(f"The Cockpit reports {problems}")


def check_lesson(page, origin):
    page.goto(origin + "/")
    with page.expect_popup() as opened:
        page.get_by_role("link", name="Try a lost reply").press("Enter")
    preview = opened.value.get_by_role("region", name=re.compile("Preview: Lost Ack"))
    expect(preview).to_contain_text("Sends USD 50.00 from bank-a:ACC-1 to bank-b:ACC-2")
    if "tx" in parse_qs(urlsplit(opened.value.url).query):
        raise AssertionError("The link of the homepage sent a payment")
    opened.value.close()


def check_roadmap(page, origin):
    page.goto(origin + "/roadmap/#availability")
    page.set_viewport_size({"width": 360, "height": 850})
    check_width(page)
    region = page.get_by_role("region", name="Availability by interface table")
    expect(region).to_be_visible()
    headers = region.locator("thead th").all_inner_texts()
    if headers != ["Feature", "Demo", "Live API", "CLI", "Cockpit", "Next step"]:
        raise AssertionError(f"Roadmap availability headers changed: {headers}")
    scopes = region.locator("thead th").evaluate_all("els => els.map(el => el.scope)")
    if scopes != ["col"] * len(headers):
        raise AssertionError(f"Roadmap headers must use scope=col: {scopes}")
    if "Demo, Live API, CLI and Cockpit" not in region.locator("caption").inner_text():
        raise AssertionError("Roadmap table caption missing")
    rows = region.locator("tbody tr")
    if rows.count() < 10:
        raise AssertionError(f"Roadmap availability rows missing: {rows.count()}")
    for i in range(rows.count()):
        cells = rows.nth(i).locator("td")
        if cells.count() != 5:
            raise AssertionError(f"Roadmap row {i} must have 5 cells")
        link = cells.nth(4).locator("a")
        if link.count() != 1 or not link.get_attribute("href"):
            raise AssertionError(f"Roadmap row {i} next step must be a link")
    overflow = region.evaluate("el => getComputedStyle(el).overflowX")
    if overflow not in ("auto", "scroll"):
        raise AssertionError(f"Roadmap table must scroll internally on mobile: {overflow}")


def check_inside(locator, width, height, label, top=0):
    box = locator.bounding_box()
    if not box or box["x"] < 0 or box["y"] < top or box["x"] + box["width"] > width or box["y"] + box["height"] > height:
        raise AssertionError(f"{label} outside viewport {width}x{height} (top {top}): {box}")


def check_header_breakpoints(page, origin):
    page.goto(origin + "/quickstart/")
    desktop_nav = page.get_by_role("navigation", name="Primary navigation")
    menu = page.get_by_role("button", name="Toggle navigation menu")
    theme = page.get_by_role("button", name="Toggle color theme")
    brand = page.get_by_role("link", name="FinSim", exact=True).first
    for width, size in ((768, 100), (1023, 100), (1024, 100), (1023, 200), (1024, 200), (1024, 100)):
        page.set_viewport_size({"width": width, "height": 850})
        page.evaluate("(size) => document.documentElement.style.fontSize = size + '%'", size)
        page.evaluate("() => document.fonts.ready")
        check_width(page)
        brand.focus()
        check_inside(brand, width, 68, "Brand")
        if width < 1024 or size == 200:
            expect(desktop_nav).to_be_hidden()
            expect(menu).to_be_visible()
            for control in (theme, menu):
                page.keyboard.press("Tab")
                expect(control).to_be_focused()
                check_inside(control, width, 68, "Compact header control")
            page.keyboard.press("Enter")
            mobile = page.get_by_role("navigation", name="Mobile navigation")
            expect(mobile).to_be_visible()
            for link in mobile.get_by_role("link").all():
                page.keyboard.press("Tab")
                expect(link).to_be_focused()
                check_inside(link, width, 850, "Focused mobile link", top=68)
            menu.click()
            expect(mobile).to_be_hidden()
        else:
            expect(desktop_nav).to_be_visible()
            expect(menu).to_be_hidden()
            links = desktop_nav.get_by_role("link").all()
            if not links:
                raise AssertionError("Desktop navigation has no links")
            for link in links:
                page.keyboard.press("Tab")
                expect(link).to_be_focused()
                check_inside(link, width, 68, "Desktop navigation link")
            page.keyboard.press("Tab")
            expect(theme).to_be_focused()
        check_inside(theme, width, 68, "Theme button")


def check_header_menu(page, origin):
    menu = page.get_by_role("button", name="Toggle navigation menu")
    theme = page.get_by_role("button", name="Toggle color theme")
    brand = page.get_by_role("link", name="FinSim", exact=True).first
    desktop_nav = page.get_by_role("navigation", name="Primary navigation")
    # Include 320 CSS px reflow and a separate enlarged-text scenario.
    for width, height, text_size in (
        (320, 400, 100),
        (390, 480, 100),
        (844, 390, 100),
        (667, 375, 100),
        (320, 400, 200),
    ):
        page.set_viewport_size({"width": width, "height": height})
        page.goto(origin + "/quickstart/")
        page.evaluate("(size) => document.documentElement.style.fontSize = size + '%'", text_size)
        context = f"{width}x{height} at {text_size}% text"
        check_width(page)
        expect(desktop_nav).to_be_hidden()
        for control, name in ((brand, "Brand"), (theme, "Theme button"), (menu, "Menu button")):
            expect(control).to_be_visible()
            check_inside(control, width, 68, f"{name} at {context}")
        theme.focus()
        page.keyboard.press("Tab")
        expect(menu).to_be_focused()
        page.keyboard.press("Enter")
        expect(menu).to_have_attribute("aria-expanded", "true")
        panel = page.locator("header").first.locator("xpath=following-sibling::div[1]")
        expect(panel).to_be_visible()
        scroll = panel.evaluate(
            "el => ({overflowY: getComputedStyle(el).overflowY, "
            "scrollable: el.scrollHeight > el.clientHeight})"
        )
        if scroll["overflowY"] not in ("auto", "scroll") or not scroll["scrollable"]:
            raise AssertionError(f"Mobile menu must scroll internally at {context}: {scroll}")
        panel_box = panel.bounding_box()
        if not panel_box or panel_box["y"] + panel_box["height"] > height + 1:
            raise AssertionError(f"Mobile menu extends past viewport at {context}: {panel_box}")
        mobile_nav = panel.get_by_role("navigation", name="Mobile navigation")
        expect(mobile_nav).to_be_visible()
        links = mobile_nav.get_by_role("link").all()
        if not links:
            raise AssertionError("Mobile navigation has no links")
        expect(menu).to_be_focused()
        for link in links:
            page.keyboard.press("Tab")
            expect(link).to_be_focused()
            check_inside(link, width, height, f"Focused mobile navigation link at {context}", top=68)
        check_width(page)


def low_contrast(page, state):
    """Put every control into one state, then read the colours of the page."""
    cdp = page.context.new_cdp_session(page)
    cdp.send("DOM.enable")
    cdp.send("CSS.enable")
    root = cdp.send("DOM.getDocument")["root"]["nodeId"]
    controls = cdp.send("DOM.querySelectorAll", {"nodeId": root, "selector": "a[href], button:enabled"})["nodeIds"]
    if len(controls) < 5:
        raise AssertionError(f"Only {len(controls)} controls to scan")
    for node in controls:
        cdp.send("CSS.forcePseudoState", {"nodeId": node, "forcedPseudoClasses": state})
    found = page.evaluate(
        """async () => {
          const { violations } = await axe.run(document, { runOnly: ["color-contrast", "link-in-text-block"] });
          return violations.flatMap(({ id, nodes }) => nodes.map(({ any, html }) =>
            `${id} ${JSON.stringify(any.map(({ data }) => data))} ${html.slice(0, 260)}`));
        }"""
    )
    cdp.detach()
    return found


def check_contrast(browser, origin):
    paths = exported_paths()
    problems = []
    for theme in ("light", "dark"):
        page = browser.new_page(color_scheme=theme, reduced_motion="reduce")
        for path in [*paths, "mobile menu"]:
            menu = path == "mobile menu"
            page.set_viewport_size({"width": 390 if menu else 1366, "height": 850})
            page.goto(f"{origin}/{'' if menu else path}")
            expect(page.locator("html.dark")).to_have_count(int(theme == "dark"))
            if menu:
                page.get_by_role("button", name="Toggle navigation menu").click()
            page.add_script_tag(path=ROOT / "site/node_modules/axe-core/axe.min.js")
            for state in ([], ["hover"], ["focus", "focus-visible"], ["hover", "active"]):
                problems += [f"{theme} /{path} {state} {line}" for line in low_contrast(page, state)]
        page.close()
    if problems:
        raise AssertionError("Hard to read:\n" + "\n".join(problems))
    print(f"Passed the contrast of {len(paths)} pages in both themes")


def run_checks(browser, origin, theme, checks):
    """Run the checks on one page. A failure names the page, theme, width and check, and leaves an image."""
    page = browser.new_page(
        color_scheme=theme, reduced_motion="reduce",
        permissions=["clipboard-read", "clipboard-write"],
    )
    page.set_default_timeout(7000)
    try:
        for name, check in checks.items():
            try:
                check(page, origin)
            except Exception as error:
                page.screenshot(path="docs-failure.png", full_page=True)
                place = f"{urlsplit(page.url).path}, {theme}, {page.viewport_size['width']}px, {name}"
                raise AssertionError(f"{place}: {error}") from error
        print(f"Passed in the {theme} theme: {', '.join(checks)}")
    finally:
        page.close()


def run(origin, cockpit):
    with sync_playwright() as pw:
        browser = pw.chromium.launch(executable_path=os.getenv("CHROMIUM_PATH"))
        for theme in ("light", "dark"):
            run_checks(browser, origin, theme, {
                "Cockpit handoff": check_handoff,
                "homepage lesson": check_lesson,
            } if cockpit else {
                "recorder and clipboard": partial(check_recorder, theme=theme),
                "homepage tabs": check_tab_keys,
                "denied clipboard": check_denied_clipboard,
                "Demo navigation": check_demo,
                "roadmap": check_roadmap,
                "header breakpoints": check_header_breakpoints,
                "header menu": check_header_menu,
                "overflow": check_overflow,
            })
        if not cockpit:
            check_contrast(browser, origin)
        browser.close()


if __name__ == "__main__":
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--cockpit", type=Path, help="web/dist, built with VITE_BASE_PATH=/cockpit/")
    cockpit = parser.parse_args().cockpit
    if cockpit and '="/cockpit/assets/' not in (cockpit / "index.html").read_text(encoding="utf-8"):
        parser.error(f"build {cockpit} with VITE_BASE_PATH=/cockpit/")
    handler = partial(Handler, cockpit=cockpit)
    with ThreadingHTTPServer(("127.0.0.1", 0), handler) as server:
        Thread(target=server.serve_forever, daemon=True).start()
        try:
            run(f"http://127.0.0.1:{server.server_port}", cockpit)
        finally:
            server.shutdown()
