#!/usr/bin/env python3
"""
End-to-end verification suite for WaitGrade against local Cloudflare Workers (`wrangler dev`).
Checks HTTP status/headers/ETag, Edge SVG badges, zero console errors, 390px mobile overflow,
multi-tier URL state, Print Studio @page PDF & SVG export, and Web Worker BYO GTFS + Custom Simulator.
"""

from __future__ import annotations

import json
import os
import re
import signal
import subprocess
import sys
import tempfile
import time
import urllib.error
import urllib.request
from pathlib import Path

from playwright.sync_api import sync_playwright

REPO_ROOT = Path(__file__).resolve().parents[2]
PORT = int(os.environ.get("WAITGRADE_E2E_PORT", "8788"))
BASE_URL = os.environ.get("WAITGRADE_BASE_URL", f"http://127.0.0.1:{PORT}")
AUTO_SPAWN = os.environ.get("WAITGRADE_AUTO_SPAWN", "1") == "1"
CALTRAIN_ZIP = Path(
    os.environ.get(
        "WAITGRADE_CALTRAIN_ZIP",
        "/home/antigravity/.gemini/jetski/brain/v1/default/jetski_remote_agents_3p_devbox/386cb2e8-de10-443e-b1a3-c62e606e57f4/scratch/feeds/caltrain.zip",
    )
)


def fetch(url: str, headers: dict[str, str] | None = None) -> tuple[int, dict[str, str], bytes]:
    req = urllib.request.Request(url, headers=headers or {})
    try:
        with urllib.request.urlopen(req, timeout=15) as resp:
            hdrs = {k.lower(): v for k, v in resp.headers.items()}
            return resp.status, hdrs, resp.read()
    except urllib.error.HTTPError as err:
        hdrs = {k.lower(): v for k, v in err.headers.items()} if err.headers else {}
        return err.code, hdrs, err.read()


def wait_for_server(base_url: str, timeout_s: float = 35.0) -> None:
    deadline = time.time() + timeout_s
    while time.time() < deadline:
        try:
            code, _, body = fetch(f"{base_url}/api/v1/health")
            if code == 200 and b"ok" in body:
                return
        except Exception:
            pass
        time.sleep(0.5)
    raise RuntimeError(f"Timed out waiting for local wrangler server at {base_url}")


def run_http_smoke(base_url: str) -> None:
    html_routes = [
        "/",
        "/about",
        "/spec",
        "/design",
        "/explore",
        "/studio",
        "/calculator",
        "/station/millbrae",
        "/station/redwood-city",
        "/station/powell-street",
        "/station/newark",
        "/station/grand-central",
        "/station/chicago-union",
        "/station/clark-lake",
        "/trip/sf-embarcadero/daly-city",
        "/trip/redwood-city/mountain-view",
        "/trip/powell-street/macarthur",
        "/trip/times-sq-42-st/14-st-union-sq",
        "/trip/clark-lake/ohare",
        "/trip/chicago-union/naperville",
        "/trip/tokyo/shin-osaka",
        "/line/caltrain/mainline",
    ]
    for route in html_routes:
        code, hdrs, body = fetch(f"{base_url}{route}")
        assert code == 200, f"Expected 200 for {route}, got {code}"
        assert "text/html" in hdrs.get("content-type", ""), f"Expected HTML for {route}, got {hdrs}"
        assert len(body) > 1000, f"Unexpectedly small HTML response for {route}: {len(body)}B"

    # Health endpoint (no-store + CORS + spec header)
    h_code, h_hdrs, h_body = fetch(f"{base_url}/api/v1/health")
    assert h_code == 200, f"Expected 200 for /api/v1/health, got {h_code}"
    assert "application/json" in h_hdrs.get("content-type", ""), "Bad content-type on health"
    assert h_hdrs.get("access-control-allow-origin") == "*", "Missing CORS header on health"
    assert h_hdrs.get("x-waitgrade-spec") == "0.1", "Missing spec header on health"
    assert h_hdrs.get("cache-control") == "no-store", f"Expected no-store on health, got {h_hdrs.get('cache-control')}"
    assert json.loads(h_body.decode("utf-8")).get("ok") is True

    # Cached snapshot API routes + headers + ETag 304 check
    api_routes = [
        "/api/v1/stations",
        "/api/v1/station/millbrae?service=bart",
        "/api/v1/station/newark",
        "/api/v1/trip/tokyo/shin-osaka?service=kodama",
        "/api/v1/trip/redwood-city/mountain-view",
        "/api/v1/trip/mountain-view/san-jose-diridon",
        "/api/v1/trip/times-sq-42-st/14-st-union-sq",
        "/api/v1/trip/clark-lake/ohare",
        "/api/v1/od/bart/EMBR/DALY",
        "/api/v1/od/bart/POWL/MCAR",
    ]
    for route in api_routes:
        code, hdrs, body = fetch(f"{base_url}{route}")
        assert code == 200, f"Expected 200 for {route}, got {code}"
        assert "application/json" in hdrs.get("content-type", ""), f"Bad content-type on {route}"
        assert hdrs.get("access-control-allow-origin") == "*", f"Missing CORS header on {route}"
        assert hdrs.get("x-waitgrade-spec") == "0.1", f"Missing spec header on {route}"
        etag = hdrs.get("etag")
        assert etag, f"Missing ETag header on {route}"
        code304, _, _ = fetch(f"{base_url}{route}", headers={"If-None-Match": etag})
        assert code304 == 304, f"Expected 304 on If-None-Match for {route}, got {code304}"
        data = json.loads(body.decode("utf-8"))
        if route == "/api/v1/stations":
            assert len(data["stations"]) >= 1500, f"Expected >= 1500 indexed stations, got {len(data['stations'])}"
        if "service=kodama" in route:
            tier = data.get("selectedTier") or data.get("tier")
            assert tier["summary"]["weekdayGrade"] == "C", f"Unexpected Kodama grade: {data}"
            assert abs(tier["summary"]["weekdayHEff"] - 41.6) <= 0.15

    # Edge SVG badge routes
    svg_routes = [
        "/badge/custom.svg?wd=C&we=D&surface=dark",
        "/badge/custom.svg?wd=A&we=A&condense=1",
        "/badge/custom.svg?wd=-&we=F",
        "/badge/station/millbrae.svg",
        "/badge/station/newark.svg",
        "/badge/trip/sf-embarcadero/daly-city.svg",
        "/badge/trip/powell-street/macarthur.svg",
        "/badge/trip/times-sq-42-st/14-st-union-sq.svg",
        "/badge/trip/clark-lake/ohare.svg",
        "/badge/trip/tokyo/shin-osaka.svg?service=kodama",
        "/badge/od/bart/EMBR/DALY.svg",
        "/badge/od/caltrain/redwood_city/mountain_view.svg",
    ]
    for route in svg_routes:
        code, hdrs, body = fetch(f"{base_url}{route}")
        assert code == 200, f"Expected 200 for {route}, got {code}"
        assert "image/svg+xml" in hdrs.get("content-type", ""), f"Bad SVG content-type on {route}"
        text = body.decode("utf-8")
        assert "<svg" in text and text.endswith("</svg>"), f"Invalid SVG payload on {route}"

    print(f"[http-smoke] Verified {len(html_routes)} HTML routes, {len(api_routes)} JSON API routes (ETag 304), and {len(svg_routes)} SVG endpoints.")


def assert_close_dims(page, selector: str, exp_w: float, exp_h: float, label: str, tol: float = 4.0) -> None:
    box = page.locator(selector).bounding_box()
    assert box is not None, f"Missing bounding box for {label}"
    assert abs(box["width"] - exp_w) <= tol, f"{label} width {box['width']} != expected {exp_w}"
    assert abs(box["height"] - exp_h) <= tol, f"{label} height {box['height']} != expected {exp_h}"


def count_pdf_pages(pdf_bytes: bytes) -> int:
    assert pdf_bytes.startswith(b"%PDF-"), "Invalid PDF header"
    # Count page leaf objects cleanly (/Type /Page not followed by s)
    return len(re.findall(rb"/Type\s*/Page(?![a-zA-Z])", pdf_bytes))


def run_browser_e2e(base_url: str) -> None:
    chrome_path = "/usr/bin/google-chrome"
    launch_kwargs = {
        "headless": True,
        "args": ["--no-sandbox", "--disable-dev-shm-usage"],
    }
    if os.path.exists(chrome_path):
        launch_kwargs["executable_path"] = chrome_path

    with sync_playwright() as p:
        browser = p.chromium.launch(**launch_kwargs)
        errors: list[str] = []

        # 1. Mobile 390x844 overflow + interactive checks
        mobile_ctx = browser.new_context(viewport={"width": 390, "height": 844}, accept_downloads=True)
        mobile_page = mobile_ctx.new_page()
        mobile_page.on("pageerror", lambda err: errors.append(f"pageerror: {err}"))
        mobile_page.on("console", lambda msg: errors.append(f"console.{msg.type}: {msg.text}") if msg.type == "error" else None)

        for route in [
            "/",
            "/about",
            "/station/millbrae",
            "/station/sunnyvale",
            "/station/times-sq-42-st",
            "/trip/sf-embarcadero/daly-city",
            "/trip/tokyo/shin-osaka",
            "/studio",
            "/calculator",
        ]:
            mobile_page.goto(f"{base_url}{route}", wait_until="networkidle")
            sw = mobile_page.evaluate("document.documentElement.scrollWidth")
            assert sw <= 392, f"Mobile horizontal overflow on {route}: scrollWidth={sw}"

        # Multi-tier click test on /trip/tokyo/shin-osaka
        mobile_page.goto(f"{base_url}/trip/tokyo/shin-osaka", wait_until="networkidle")
        mobile_page.get_by_role("button", name=re.compile(r"Kodama", re.I)).first.click()
        mobile_page.wait_for_function("window.location.search.includes('service=kodama')")
        body_text = mobile_page.inner_text("body")
        assert "41.6" in body_text, "Expected Kodama 41.6m wait after tier click"

        # Studio tabs overflow check at 390px (including landscape A3 02 and slim strip 03)
        mobile_page.goto(f"{base_url}/studio", wait_until="networkidle")
        for tab_id in ["01B", "02", "03", "04"]:
            mobile_page.locator(f'button[data-tab="{tab_id}"]').click()
            mobile_page.wait_for_timeout(120)
            sw = mobile_page.evaluate("document.documentElement.scrollWidth")
            assert sw <= 392, f"Mobile overflow on Studio tab {tab_id}: scrollWidth={sw}"

        mobile_ctx.close()
        print("[browser-mobile] Passed 390x844 overflow checks (incl. Studio tabs 01A-04) & /trip/tokyo/shin-osaka multi-tier click.")

        # 2. Desktop Print Studio physical sizing, PDF & SVG download
        ctx = browser.new_context(viewport={"width": 1440, "height": 900}, accept_downloads=True)
        page = ctx.new_page()
        page.on("pageerror", lambda err: errors.append(f"pageerror: {err}"))
        page.on("console", lambda msg: errors.append(f"console.{msg.type}: {msg.text}") if msg.type == "error" else None)

        # Interactive / combobox lookup across lazily-loaded 668 stations
        page.goto(f"{base_url}/", wait_until="networkidle")
        orig_box = page.locator("#lookup-origin")
        orig_box.click()
        orig_box.fill("Redwood City")
        page.locator("#lookup-origin-list button[role='option']", has_text="Redwood City").first.click()

        dest_box = page.locator("#lookup-dest")
        dest_box.click()
        dest_box.fill("Mountain View")
        page.locator("#lookup-dest-list button[role='option']", has_text="Mountain View").first.click()

        page.locator("form button[type='submit']").first.click()
        page.wait_for_function(
            "window.location.pathname.startsWith('/trip/redwood-city/mountain-view')",
            timeout=15000,
        )
        page.wait_for_selector("h1", timeout=10000)
        trip_text = page.inner_text("body")
        assert "Redwood City" in trip_text and "Mountain View" in trip_text, "Missing stations on resolved combobox trip page"

        # Interactive /explore region filter pills after lazy index hydration
        page.goto(f"{base_url}/explore", wait_until="networkidle")
        region_group = page.locator('[aria-label="Filter by region"]')
        region_group.get_by_role("button", name="NYC", exact=True).click()
        page.wait_for_function(
            "document.body.innerText.includes('Times Sq–42 St') || document.body.innerText.includes('Grand Central Terminal')",
            timeout=10000,
        )
        region_group.get_by_role("button", name="Chicago", exact=True).click()
        page.wait_for_function(
            "document.body.innerText.includes('Chicago Union Station') || document.body.innerText.includes('Clark/Lake')",
            timeout=10000,
        )
        region_group.get_by_role("button", name="Bay Area", exact=True).click()
        page.wait_for_function(
            "document.body.innerText.includes('Millbrae') || document.body.innerText.includes('SF Embarcadero')",
            timeout=10000,
        )

        page.goto(f"{base_url}/studio", wait_until="networkidle")

        # Download SVG check
        with page.expect_download() as dl_info:
            page.locator("#studio-download-svg").click()
        dl = dl_info.value
        with tempfile.TemporaryDirectory() as tmpdir:
            svg_path = Path(tmpdir) / dl.suggested_filename
            dl.save_as(str(svg_path))
            svg_text = svg_path.read_text(encoding="utf-8")
            assert svg_text.startswith("<svg ") and svg_text.endswith("</svg>"), "Downloaded Studio SVG invalid"
            assert "NEXT TARGET" not in svg_text and "MAINT" not in svg_text

        # Print media emulation + exact physical dims + 1-page PDF check
        page.emulate_media(media="print")
        nav_disp = page.evaluate("getComputedStyle(document.querySelector('.calm-nav')).display")
        assert nav_disp == "none", f"Expected .calm-nav hidden under print media, got {nav_disp}"

        # 01A A4 (793.7 x 1122.5 px) + PDF 1-page check
        assert_close_dims(page, ".print-sheet", 793.7, 1122.5, "A4 Print Sheet")
        pdf_a4 = page.pdf(prefer_css_page_size=True, print_background=True)
        pages_a4 = count_pdf_pages(pdf_a4)
        assert pages_a4 == 1, f"Expected 1-page A4 PDF, got {pages_a4}"

        # Switch back to screen to change paper/tab controls cleanly
        page.emulate_media(media="screen")
        page.get_by_label("Physical paper size").select_option("letter")
        page.emulate_media(media="print")
        assert_close_dims(page, ".print-sheet", 816.0, 1056.0, "US Letter Print Sheet")

        page.emulate_media(media="screen")
        page.locator('button[data-tab="02"]').click()
        page.emulate_media(media="print")
        assert_close_dims(page, ".print-sheet", 1632.0, 1056.0, "Tabloid Print Sheet")

        page.emulate_media(media="screen")
        page.get_by_label("Physical paper size").select_option("a3")
        page.emulate_media(media="print")
        assert_close_dims(page, ".print-sheet", 1587.4, 1122.5, "A3 Landscape Print Sheet")
        pdf_a3 = page.pdf(prefer_css_page_size=True, print_background=True)
        pages_a3 = count_pdf_pages(pdf_a3)
        assert pages_a3 == 1, f"Expected 1-page A3 PDF, got {pages_a3}"
        page.emulate_media(media="screen")

        print("[browser-studio] Passed Print Studio SVG download, @media print hiding, A4/Letter/A3/Tabloid exact dims, and 1-page PDF output.")

        # 3. BYO GTFS Web Worker & Custom What-If Calculator checks
        page.goto(f"{base_url}/calculator", wait_until="networkidle")
        assert CALTRAIN_ZIP.exists(), f"Missing caltrain.zip fixture at {CALTRAIN_ZIP}"

        page.set_input_files("#gtfs-file-input", str(CALTRAIN_ZIP))
        page.wait_for_selector("#calc-gtfs-open-studio", timeout=25000)
        page.wait_for_function("document.body.innerText.includes('effective wait')", timeout=25000)

        # Send uploaded GTFS station hub to Studio
        page.locator("#calc-gtfs-open-studio").click()
        page.wait_for_function("window.location.pathname.startsWith('/studio') && window.location.search.includes('source=custom')", timeout=15000)
        page.wait_for_selector(".print-sheet", timeout=10000)
        assert len(page.locator(".print-sheet").inner_text().strip()) > 30, "Custom studio sheet empty"

        # Test Custom Timetable & +1 Train intervention + #cfg= hash roundtrip
        page.goto(f"{base_url}/calculator", wait_until="networkidle")
        page.get_by_role("tab", name=re.compile(r"Custom Timetable", re.I)).click()
        before_text = page.locator("#calc-custom-wd-heff").inner_text()
        before_val = float(re.search(r"([0-9]+\.[0-9]+)\s*min", before_text).group(1))

        page.locator("#calc-plus-one-train").click()
        page.wait_for_selector("#calc-whatif-banner")
        after_text = page.locator("#calc-custom-wd-heff").inner_text()
        after_val = float(re.search(r"([0-9]+\.[0-9]+)\s*min", after_text).group(1))
        assert after_val < before_val, f"Expected +1 train to reduce wait ({before_val} -> {after_val})"

        # Hash URL persistence check
        page.locator("#calc-copy-hash").click()
        page.wait_for_function("window.location.hash.startsWith('#cfg=')")
        saved_url = page.url
        page.goto(saved_url, wait_until="networkidle")
        reloaded_text = page.locator("#calc-custom-wd-heff").inner_text()
        reloaded_val = float(re.search(r"([0-9]+\.[0-9]+)\s*min", reloaded_text).group(1))
        assert abs(reloaded_val - after_val) < 0.15, f"Hash restore mismatch: {reloaded_val} != {after_val}"

        ctx.close()
        browser.close()

        assert not errors, "Browser errors detected:\n" + "\n".join(errors)
        print("[browser-calculator] Passed Web Worker caltrain.zip upload, Studio handoff, +1 train reduction, and #cfg= hash roundtrip.")


def main() -> int:
    proc: subprocess.Popen[bytes] | None = None
    try:
        if AUTO_SPAWN:
            wrangler_cfg = REPO_ROOT / "dist" / "server" / "wrangler.json"
            if not wrangler_cfg.exists():
                raise RuntimeError("Missing dist/server/wrangler.json — run `npm run build` first.")
            proc = subprocess.Popen(
                [
                    "npx",
                    "wrangler",
                    "dev",
                    "--config",
                    str(wrangler_cfg),
                    "--port",
                    str(PORT),
                    "--ip",
                    "127.0.0.1",
                ],
                cwd=str(REPO_ROOT),
                stdout=subprocess.PIPE,
                stderr=subprocess.STDOUT,
                start_new_session=True,
            )
            wait_for_server(BASE_URL, timeout_s=45.0)

        run_http_smoke(BASE_URL)
        run_browser_e2e(BASE_URL)
        print("ALL E2E & WORKER VERIFICATION CHECKS PASSED.")
        return 0
    finally:
        if proc is not None and proc.poll() is None:
            try:
                os.killpg(os.getpgid(proc.pid), signal.SIGTERM)
                proc.wait(timeout=8)
            except Exception:
                try:
                    os.killpg(os.getpgid(proc.pid), signal.SIGKILL)
                except Exception:
                    pass


if __name__ == "__main__":
    sys.exit(main())
