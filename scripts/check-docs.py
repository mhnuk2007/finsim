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
            raise ValueError(f"Wrong participant or direction for {side}")
        if leg["money"] != {"amount": transfer["amount"], "currency": transfer["currency"]}:
            raise ValueError(f"{side} amount or currency differs from scenario")
    if any(debit[k] != credit[k] for k in ("transactionId", "reference")):
        raise ValueError("The two legs must describe the same payment")
    rule = dict(scenario["faultRules"][0])
    del rule["id"]
    snippet = catalogue.split("### 2.4 Fault Injection", 1)[1].split("```json")[1].split("```")[0]
    if fault != rule or json.loads(snippet) != rule:
        raise ValueError("Fault example differs from the offline scenario")
    print("Validated debit, credit and fault examples against OpenAPI and the scenario")


class Page(HTMLParser):
    def __init__(self, path):
        super().__init__()
        self.ids = set()
        self.links = []
        self.feed(read(path))

    def handle_starttag(self, tag, attrs):
        attrs = dict(attrs)
        if "id" in attrs:
            self.ids.add(attrs["id"])
        if tag == "a" and attrs.get("href"):
            self.links.append(attrs["href"])


def check_fault_guide():
    guide = read("site/src/app/docs/fault-injection/page.tsx")
    for claim in ("DEBIT, DEBIT_SOURCE, CREDIT, CREDIT_DESTINATION, RESOLVE_CREDIT, REVERSAL or RESOLVE_REVERSAL", "Leave stage out to match any stage", "applies only to TIMEOUT", "probability is the chance from 0 to 1", "seed makes a probabilistic rule reproducible", "Cockpit / Demo", "Workflow Stage to CREDIT", "Delivery Behavior to RESPONSE_LOST_AFTER_PROCESSING", "Expect UNKNOWN even though bank-b has already credited"):
        if claim not in guide:
            raise ValueError(f"Fault guide is missing: {claim}")
    print("Checked fault guide stage, behavior and Cockpit example")


def check_export():
    pages = {"/" + str(f.relative_to(OUT))[:-len("index.html")]: Page(f)
             for f in OUT.rglob("index.html")}
    if "/quickstart/" not in pages:
        raise ValueError("Build the site before running the documentation check")
    for source, page in pages.items():
        for href in page.links:
            url = urlsplit(urljoin(source, href))
            if url.netloc or url.scheme or url.path.startswith("/cockpit/"):
                continue
            if (OUT / url.path.lstrip("/")).is_file():
                continue
            target = url.path.rstrip("/") + "/"
            if target not in pages or (url.fragment and url.fragment not in pages[target].ids):
                raise ValueError(f"Broken link on {source} to {href}")
    for source in ("/quickstart/", "/"):
        links = [urlsplit(href) for href in pages[source].links]
        demos = [parse_qs(url.query) for url in links
                 if url.path == "/cockpit/" or "mode=" in url.query]
        if not demos and source == "/" and any(url.path.rstrip("/") == "/quickstart" for url in links):
            continue  # A local build may route the homepage to Quickstart.
        if not demos or any(q.get("mode") != ["demo"] or q.get("network") != ["sandbox"]
                            or q.get("tab") != ["workbench"] or "tx" in q or "transactionId" in q
                            for q in demos):
            raise ValueError(f"Invalid Demo link on {source}")
    print(f"Checked internal links and Demo navigation across {len(pages)} exported pages")


if __name__ == "__main__":
    contract = yaml.safe_load(read("contract/finsim-v1.openapi.yaml"))
    catalogue = read("docs/api-catalogue.md")
    check_catalogue(contract, catalogue)
    check_examples(contract, catalogue)
    check_fault_guide()
    check_export()
