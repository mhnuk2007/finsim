"""Compare the API catalogue, tutorial fixtures and exported site with their sources."""

import json
import re
from html.parser import HTMLParser
from pathlib import Path
from urllib.parse import parse_qs, urljoin, urlsplit

import yaml
from jsonschema import Draft202012Validator

ROOT = Path(__file__).resolve().parents[1]
OUT = ROOT / "site/out"


def read(path):
    return (ROOT / path).read_text(encoding="utf-8")


def check_catalogue(spec, catalogue):
    operations = {
        (method.upper(), path): set(map(str, op["responses"]))
        for path, item in spec["paths"].items()
        for method, op in item.items()
        if isinstance(op, dict) and "responses" in op
    }
    rows = re.findall(
        r"`([A-Z]+) (/[^`?]+)(?:\?[^`]+)?` \| `\[Implemented\]` \| ([^|]+)",
        catalogue,
    )
    for method, path, codes in rows:
        key = (method, path)
        if key not in operations:
            raise ValueError(f"Unexpected or duplicate implemented operation {key}")
        expected = operations.pop(key)
        actual = set(re.findall(r"`(\d{3})`", codes))
        if actual != expected:
            raise ValueError(f"{key} documents {actual}, OpenAPI declares {expected}")
    if operations:
        raise ValueError(f"Missing catalogue operations {list(operations)}")
    print(f"Checked {len(rows)} implemented operations and their response codes")


def check_examples(spec, catalogue):
    samples = json.loads(read("site/src/lib/payment-example.json"))
    for field, name in (("fault", "FaultRule"), ("debit", "PaymentLegRequest"),
                        ("credit", "PaymentLegRequest")):
        # Forbid typos in our examples without changing the public schema.
        schema = dict(spec["components"]["schemas"][name], additionalProperties=False)
        schema["components"] = spec["components"]
        Draft202012Validator(schema).validate(samples[field])
    debit, credit, fault = (samples[k] for k in ("debit", "credit", "fault"))
    scenario = yaml.safe_load(read("docs/scenarios/lost-credit-timeout-and-recovery.yaml"))
    transfer = scenario["steps"][0]
    if scenario["network"] != "sandbox" or [s["expectedState"] for s in scenario["steps"]] != [
        "UNKNOWN", "COMPLETED"
    ]:
        raise ValueError("The tutorial requires sandbox recovery from UNKNOWN to COMPLETED")
    for leg, side, bank, direction in (
        (debit, "from", "bank-a", "DEBIT"), (credit, "to", fault["target"], "CREDIT")
    ):
        if leg["direction"] != direction or f"{bank}:{leg['accountReference']}" != transfer[side]:
            raise ValueError(f"Tutorial {side} leg does not match the scenario transfer")
    if transfer["amountMinor"] != 5000 or transfer["currency"] != "USD":
        raise ValueError("The tutorial scenario must remain USD 50.00")
    rule = scenario["faultRules"][0]
    if any(rule[k] != fault[k] for k in fault):
        raise ValueError("Scenario fault rule does not match the shared tutorial example")
    if "sandbox" not in catalogue or "bank-b" not in catalogue:
        raise ValueError("The tutorial catalogue lost its sandbox or fault-target description")
    if any(str(v) not in catalogue for v in fault.values()):
        raise ValueError("The tutorial catalogue no longer shows the shared fault example")
    print("Checked tutorial examples, scenario, and catalogue values")


class Page(HTMLParser):
    def __init__(self, path):
        super().__init__()
        self.ids = set()
        self.links = []
        self.text = []
        self.feed(read(path))

    def handle_starttag(self, tag, attrs):
        values = dict(attrs)
        if values.get("id"):
            self.ids.add(values["id"])
        if tag == "a" and values.get("href"):
            self.links.append(values["href"])

    def handle_data(self, data):
        self.text.append(data)


def check_fault_guide(spec):
    # Validate against the contract schema and the rendered page, not exact prose,
    # so rewording the guide does not break this check.
    properties = spec["components"]["schemas"]["FaultRule"]["properties"]
    stages = set(properties["stage"]["enum"])
    expected_stages = {
        "DEBIT", "DEBIT_SOURCE", "CREDIT", "CREDIT_DESTINATION", "RESOLVE_CREDIT",
        "REVERSAL", "RESOLVE_REVERSAL", "ATM_DISPENSE", "QUERY_DISPENSE",
        "COMPENSATE_UNFULFILLED",
    }
    if stages != expected_stages:
        raise ValueError(f"FaultRule stage enum {sorted(stages)} != {sorted(expected_stages)}")
    behaviors = set(properties["behavior"]["enum"])
    if behaviors != {"BEFORE_PROCESSING", "RESPONSE_LOST_AFTER_PROCESSING"}:
        raise ValueError(f"FaultRule behavior enum changed: {sorted(behaviors)}")
    if "delayMs" not in properties:
        raise ValueError("FaultRule schema no longer declares delayMs")
    exported = OUT / "docs/fault-injection/index.html"
    if not exported.exists():
        raise ValueError("Build the site before checking the rendered fault guide")
    text = " ".join(" ".join(Page(exported).text).split())
    required = stages | behaviors | {
        "delayMs", "FAULT_INJECTED", "UNKNOWN", "COMPLETED", "1 credit",
    }
    missing = sorted(token for token in required if token not in text)
    if missing:
        raise ValueError(f"Rendered fault guide is missing {missing}")
    trace = [text.index(token) for token in ("FAULT_INJECTED", "UNKNOWN", "COMPLETED")]
    if trace != sorted(trace):
        raise ValueError("Rendered fault guide resolution trace is out of order")
    sections = [text.index(token) for token in ("HTTP via Bash", "expect 201", "Cockpit / Demo")]
    if sections != sorted(sections):
        raise ValueError("Cockpit / Demo must follow the HTTP/CLI cleanup guidance")
    print("Checked fault guide against the FaultRule schema and rendered output")


def check_export(spec):
    if not OUT.is_dir():
        raise ValueError("Build the site before checking its export")
    pages = {
        "/" + f.relative_to(OUT).as_posix().removesuffix("index.html"): Page(f)
        for f in OUT.rglob("index.html")
    }
    required = {
        "/", "/quickstart/", "/docs/", "/docs/api/", "/docs/unknown-reconciliation/",
        "/docs/fault-injection/", "/demo/", "/playground/",
    }
    if missing := required - pages.keys():
        raise ValueError(f"Missing exported pages {sorted(missing)}")
    checked = 0
    for route, page in pages.items():
        for href in page.links:
            target = urlsplit(urljoin(route, href))
            if target.scheme or target.netloc:
                continue
            path = target.path if target.path.endswith("/") else target.path + "/"
            if path not in pages:
                # Static assets and files such as /llms.txt are not HTML pages.
                if not (OUT / target.path.lstrip("/")).is_file():
                    raise ValueError(f"{route} links to missing {href}")
                continue
            if target.fragment and target.fragment not in pages[path].ids:
                raise ValueError(f"{route} links to missing anchor {href}")
            checked += 1
    llms = read("site/out/llms.txt")
    for route in required:
        if route not in llms:
            raise ValueError(f"llms.txt does not list {route}")
    print(f"Checked {len(pages)} exported pages and {checked} internal links")


def main():
    contract = yaml.safe_load(read("contract/finsim-v1.openapi.yaml"))
    catalogue = read("docs/api-catalog.md")
    check_catalogue(contract, catalogue)
    check_examples(contract, catalogue)
    check_fault_guide(contract)
    check_export(contract)
    print("Documentation checks passed")


if __name__ == "__main__":
    main()
