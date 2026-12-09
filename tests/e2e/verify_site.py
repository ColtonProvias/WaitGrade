#!/usr/bin/env python3
"""End-to-end verification suite for WaitGrade against local Workers.

Checks HTTP status, headers, ETag revalidation, Edge SVG badges, zero console
errors, 390px mobile overflow, multi-tier URL state, Print Studio @page PDF
and SVG export, and Web Worker BYO GTFS plus Custom Simulator workflows.
"""

from __future__ import annotations

import collections.abc
import http.client
import json
import os
import pathlib
import re
import signal
import subprocess
import sys
import tempfile
import time
import urllib.error
import urllib.request

from playwright import sync_api

_REPO_ROOT = pathlib.Path(__file__).resolve().parents[2]
_PORT = int(os.environ.get("WAITGRADE_E2E_PORT", "8788"))
_BASE_URL = os.environ.get("WAITGRADE_BASE_URL", f"http://127.0.0.1:{_PORT}")
_AUTO_SPAWN = os.environ.get("WAITGRADE_AUTO_SPAWN", "1") == "1"
_DEFAULT_CALTRAIN_ZIP = (
    "/home/antigravity/.gemini/jetski/brain/v1/default/"
    "jetski_remote_agents_3p_devbox/"
    "386cb2e8-de10-443e-b1a3-c62e606e57f4/scratch/feeds/caltrain.zip"
)
_CALTRAIN_ZIP = pathlib.Path(
    os.environ.get("WAITGRADE_CALTRAIN_ZIP", _DEFAULT_CALTRAIN_ZIP)
)


def fetch(
    url: str,
    headers: dict[str, str] | None = None,
) -> tuple[int, dict[str, str], bytes]:
    """Fetches a URL and returns its status, lowercase headers, and body.

    Args:
        url: Target URL to request.
        headers: Optional HTTP request headers.

    Returns:
        Tuple of HTTP status code, lowercase header map, and response bytes.
    """
    req = urllib.request.Request(url, headers=headers or {})
    try:
        with urllib.request.urlopen(req, timeout=15) as resp:
            hdrs = {k.lower(): v for k, v in resp.headers.items()}
            return resp.status, hdrs, resp.read()
    except urllib.error.HTTPError as err:
        hdrs = (
            {k.lower(): v for k, v in err.headers.items()}
            if err.headers
            else {}
        )
        return err.code, hdrs, err.read()


def wait_for_server(base_url: str, timeout_s: float = 35.0) -> None:
    """Polls the local server health endpoint until it responds or times out.

    Args:
        base_url: Base origin of the running local server.
        timeout_s: Maximum seconds to wait before raising a RuntimeError.

    Raises:
        RuntimeError: If the health check does not return HTTP 200 in time.
    """
    deadline = time.time() + timeout_s
    while time.time() < deadline:
        try:
            code, _, body = fetch(f"{base_url}/api/v1/health")
            if code == 200 and b"ok" in body:
                return
        except (
            urllib.error.URLError,
            http.client.HTTPException,
            TimeoutError,
            OSError,
        ):
            pass
        time.sleep(0.5)
    raise RuntimeError(
        f"Timed out waiting for local wrangler server at {base_url}"
    )


def run_http_smoke(base_url: str) -> None:
    """Runs HTTP status, header, ETag, JSON, and SVG endpoint checks.

    Args:
        base_url: Base origin of the running WaitGrade server.
    """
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
        content_type = hdrs.get("content-type", "")
        assert "text/html" in content_type, (
            f"Expected HTML for {route}, got {hdrs}"
        )
        assert len(body) > 1000, (
            f"Unexpectedly small HTML response for {route}: {len(body)}B"
        )

    # Health endpoint (no-store + CORS + spec header)
    h_code, h_hdrs, h_body = fetch(f"{base_url}/api/v1/health")
    assert h_code == 200, f"Expected 200 for /api/v1/health, got {h_code}"
    assert "application/json" in h_hdrs.get("content-type", ""), (
        "Bad content-type on health"
    )
    assert h_hdrs.get("access-control-allow-origin") == "*", (
        "Missing CORS header on health"
    )
    assert h_hdrs.get("x-waitgrade-spec") == "0.1", (
        "Missing spec header on health"
    )
    assert h_hdrs.get("cache-control") == "no-store", (
        f"Expected no-store on health, got {h_hdrs.get('cache-control')}"
    )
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
        assert "application/json" in hdrs.get("content-type", ""), (
            f"Bad content-type on {route}"
        )
        assert hdrs.get("access-control-allow-origin") == "*", (
            f"Missing CORS header on {route}"
        )
        assert hdrs.get("x-waitgrade-spec") == "0.1", (
            f"Missing spec header on {route}"
        )
        etag = hdrs.get("etag")
        assert etag, f"Missing ETag header on {route}"
        code304, _, _ = fetch(
            f"{base_url}{route}", headers={"If-None-Match": etag}
        )
        assert code304 == 304, (
            f"Expected 304 on If-None-Match for {route}, got {code304}"
        )
        data = json.loads(body.decode("utf-8"))
        if route == "/api/v1/stations":
            station_count = len(data["stations"])
            assert station_count >= 1500, (
                f"Expected >= 1500 indexed stations, got {station_count}"
            )
        if "service=kodama" in route:
            tier = data.get("selectedTier") or data.get("tier")
            assert tier["summary"]["weekdayGrade"] == "C", (
                f"Unexpected Kodama grade: {data}"
            )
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
        assert "image/svg+xml" in hdrs.get("content-type", ""), (
            f"Bad SVG content-type on {route}"
        )
        text = body.decode("utf-8")
        assert "<svg" in text and text.endswith("</svg>"), (
            f"Invalid SVG payload on {route}"
        )

    print(
        f"[http-smoke] Verified {len(html_routes)} HTML routes, "
        f"{len(api_routes)} JSON API routes (ETag 304), and "
        f"{len(svg_routes)} SVG endpoints."
    )


def assert_close_dims(
    page: sync_api.Page,
    selector: str,
    exp_w: float,
    exp_h: float,
    label: str,
    tol: float = 4.0,
) -> None:
    """Asserts that an element's rendered bounding box matches expected pixels.

    Args:
        page: Active Playwright page.
        selector: CSS selector targeting the element.
        exp_w: Expected rendered width in pixels.
        exp_h: Expected rendered height in pixels.
        label: Human-readable element label for assertion failure messages.
        tol: Allowed absolute difference in pixels.
    """
    box = page.locator(selector).bounding_box()
    assert box is not None, f"Missing bounding box for {label}"
    assert abs(box["width"] - exp_w) <= tol, (
        f"{label} width {box['width']} != expected {exp_w}"
    )
    assert abs(box["height"] - exp_h) <= tol, (
        f"{label} height {box['height']} != expected {exp_h}"
    )


def count_pdf_pages(pdf_bytes: bytes) -> int:
    """Counts leaf page objects in a generated PDF payload.

    Args:
        pdf_bytes: Raw PDF binary payload.

    Returns:
        Number of `/Type /Page` entries in the PDF bytes.
    """
    assert pdf_bytes.startswith(b"%PDF-"), "Invalid PDF header"
    # Count page leaf objects cleanly (/Type /Page not followed by s).
    return len(re.findall(rb"/Type\s*/Page(?![a-zA-Z])", pdf_bytes))


def _make_page_error_handler(
    errors: list[str],
) -> collections.abc.Callable[[sync_api.Error], None]:
    """Creates a listener that records uncaught Playwright page errors.

    Args:
        errors: Mutable list receiving formatted error descriptions.

    Returns:
        Callback suitable for `page.on("pageerror", ...)`.
    """

    def handle_page_error(err: sync_api.Error) -> None:
        errors.append(f"pageerror: {err}")

    return handle_page_error


def _make_console_error_handler(
    errors: list[str],
) -> collections.abc.Callable[[sync_api.ConsoleMessage], None]:
    """Creates a listener that records browser console error messages.

    Args:
        errors: Mutable list receiving formatted console error descriptions.

    Returns:
        Callback suitable for `page.on("console", ...)`.
    """

    def handle_console(msg: sync_api.ConsoleMessage) -> None:
        if msg.type == "error":
            errors.append(f"console.{msg.type}: {msg.text}")

    return handle_console


def _extract_wait_minutes(text: str) -> float:
    """Parses the floating-point effective wait in minutes from UI text.

    Args:
        text: Visible element text containing `<value> min`.

    Returns:
        Parsed effective wait time in minutes.

    Raises:
        AssertionError: If no `<value> min` pattern is found in `text`.
    """
    match = re.search(r"([0-9]+\.[0-9]+)\s*min", text)
    assert match is not None, f"Missing wait-minute reading in {text!r}"
    return float(match.group(1))


def run_browser_e2e(base_url: str) -> None:
    """Runs mobile layout, Studio, combobox, and calculator browser checks.

    Args:
        base_url: Base origin of the running WaitGrade server.
    """
    chrome_path = "/usr/bin/google-chrome"
    executable_path = chrome_path if os.path.exists(chrome_path) else None

    with sync_api.sync_playwright() as p:
        browser = p.chromium.launch(
            headless=True,
            args=["--no-sandbox", "--disable-dev-shm-usage"],
            executable_path=executable_path,
        )
        errors: list[str] = []

        # 1. Mobile 390x844 overflow + interactive checks
        mobile_ctx = browser.new_context(
            viewport={"width": 390, "height": 844},
            accept_downloads=True,
        )
        mobile_page = mobile_ctx.new_page()
        mobile_page.on("pageerror", _make_page_error_handler(errors))
        mobile_page.on("console", _make_console_error_handler(errors))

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
            assert sw <= 392, (
                f"Mobile horizontal overflow on {route}: scrollWidth={sw}"
            )

        # Multi-tier click test on /trip/tokyo/shin-osaka
        mobile_page.goto(
            f"{base_url}/trip/tokyo/shin-osaka", wait_until="networkidle"
        )
        mobile_page.get_by_role(
            "button", name=re.compile(r"Kodama", re.I)
        ).first.click()
        mobile_page.wait_for_function(
            "window.location.search.includes('service=kodama')"
        )
        body_text = mobile_page.inner_text("body")
        assert "41.6" in body_text, (
            "Expected Kodama 41.6m wait after tier click"
        )

        # Studio tabs overflow check at 390px (including landscape A3 & strip)
        mobile_page.goto(f"{base_url}/studio", wait_until="networkidle")
        for tab_id in ["01B", "02", "03", "04"]:
            mobile_page.locator(f'button[data-tab="{tab_id}"]').click()
            mobile_page.wait_for_timeout(120)
            sw = mobile_page.evaluate("document.documentElement.scrollWidth")
            assert sw <= 392, (
                f"Mobile overflow on Studio tab {tab_id}: scrollWidth={sw}"
            )

        mobile_ctx.close()
        print(
            "[browser-mobile] Passed 390x844 overflow checks "
            "(incl. Studio tabs 01A-04) & /trip/tokyo/shin-osaka "
            "multi-tier click."
        )

        # 2. Desktop Print Studio physical sizing, PDF & SVG download
        ctx = browser.new_context(
            viewport={"width": 1440, "height": 900},
            accept_downloads=True,
        )
        page = ctx.new_page()
        page.on("pageerror", _make_page_error_handler(errors))
        page.on("console", _make_console_error_handler(errors))

        # Interactive / combobox lookup across lazily-loaded stations
        page.goto(f"{base_url}/", wait_until="networkidle")
        orig_box = page.locator("#lookup-origin")
        orig_box.click()
        orig_box.fill("Redwood City")
        page.locator(
            "#lookup-origin-list button[role='option']",
            has_text="Redwood City",
        ).first.click()

        dest_box = page.locator("#lookup-dest")
        dest_box.click()
        dest_box.fill("Mountain View")
        page.locator(
            "#lookup-dest-list button[role='option']",
            has_text="Mountain View",
        ).first.click()

        page.locator("form button[type='submit']").first.click()
        page.wait_for_function(
            "window.location.pathname.startsWith("
            "'/trip/redwood-city/mountain-view')",
            timeout=15000,
        )
        page.wait_for_selector("h1", timeout=10000)
        trip_text = page.inner_text("body")
        assert "Redwood City" in trip_text and "Mountain View" in trip_text, (
            "Missing stations on resolved combobox trip page"
        )

        # Interactive /explore region filter pills after lazy index hydration
        page.goto(f"{base_url}/explore", wait_until="networkidle")
        region_group = page.locator('[aria-label="Filter by region"]')
        region_group.get_by_role("button", name="NYC", exact=True).click()
        page.wait_for_function(
            "document.body.innerText.includes('Times Sq\\u201342 St') || "
            "document.body.innerText.includes('Grand Central Terminal')",
            timeout=10000,
        )
        region_group.get_by_role("button", name="Chicago", exact=True).click()
        page.wait_for_function(
            "document.body.innerText.includes('Chicago Union Station') || "
            "document.body.innerText.includes('Clark/Lake')",
            timeout=10000,
        )
        region_group.get_by_role("button", name="Bay Area", exact=True).click()
        page.wait_for_function(
            "document.body.innerText.includes('Millbrae') || "
            "document.body.innerText.includes('SF Embarcadero')",
            timeout=10000,
        )

        page.goto(f"{base_url}/studio", wait_until="networkidle")

        # Download SVG check
        with page.expect_download() as dl_info:
            page.locator("#studio-download-svg").click()
        dl = dl_info.value
        with tempfile.TemporaryDirectory() as tmpdir:
            svg_path = pathlib.Path(tmpdir) / dl.suggested_filename
            dl.save_as(str(svg_path))
            svg_text = svg_path.read_text(encoding="utf-8")
            assert svg_text.startswith("<svg ") and svg_text.endswith(
                "</svg>"
            ), "Downloaded Studio SVG invalid"
            assert "NEXT TARGET" not in svg_text and "MAINT" not in svg_text

        # Print media emulation + exact physical dims + 1-page PDF check
        page.emulate_media(media="print")
        nav_disp = page.evaluate(
            "getComputedStyle(document.querySelector('.calm-nav')).display"
        )
        assert nav_disp == "none", (
            f"Expected .calm-nav hidden under print media, got {nav_disp}"
        )

        # 01A A4 (793.7 x 1122.5 px) + PDF 1-page check
        assert_close_dims(page, ".print-sheet", 793.7, 1122.5, "A4 Print Sheet")
        pdf_a4 = page.pdf(prefer_css_page_size=True, print_background=True)
        pages_a4 = count_pdf_pages(pdf_a4)
        assert pages_a4 == 1, f"Expected 1-page A4 PDF, got {pages_a4}"

        # Switch back to screen to change paper/tab controls cleanly
        page.emulate_media(media="screen")
        page.get_by_label("Physical paper size").select_option("letter")
        page.emulate_media(media="print")
        assert_close_dims(
            page, ".print-sheet", 816.0, 1056.0, "US Letter Print Sheet"
        )

        page.emulate_media(media="screen")
        page.locator('button[data-tab="02"]').click()
        page.emulate_media(media="print")
        assert_close_dims(
            page, ".print-sheet", 1632.0, 1056.0, "Tabloid Print Sheet"
        )

        page.emulate_media(media="screen")
        page.get_by_label("Physical paper size").select_option("a3")
        page.emulate_media(media="print")
        assert_close_dims(
            page, ".print-sheet", 1587.4, 1122.5, "A3 Landscape Print Sheet"
        )
        pdf_a3 = page.pdf(prefer_css_page_size=True, print_background=True)
        pages_a3 = count_pdf_pages(pdf_a3)
        assert pages_a3 == 1, f"Expected 1-page A3 PDF, got {pages_a3}"
        page.emulate_media(media="screen")

        print(
            "[browser-studio] Passed Print Studio SVG download, @media print "
            "hiding, A4/Letter/A3/Tabloid exact dims, and 1-page PDF output."
        )

        # 3. BYO GTFS Web Worker & Custom What-If Calculator checks
        page.goto(f"{base_url}/calculator", wait_until="networkidle")
        assert _CALTRAIN_ZIP.exists(), (
            f"Missing caltrain.zip fixture at {_CALTRAIN_ZIP}"
        )

        page.set_input_files("#gtfs-file-input", str(_CALTRAIN_ZIP))
        page.wait_for_selector("#calc-gtfs-open-studio", timeout=25000)
        page.wait_for_function(
            "document.body.innerText.includes('effective wait')", timeout=25000
        )

        # Send uploaded GTFS station hub to Studio
        page.locator("#calc-gtfs-open-studio").click()
        page.wait_for_function(
            "window.location.pathname.startsWith('/studio') && "
            "window.location.search.includes('source=custom')",
            timeout=15000,
        )
        page.wait_for_selector(".print-sheet", timeout=10000)
        assert len(page.locator(".print-sheet").inner_text().strip()) > 30, (
            "Custom studio sheet empty"
        )

        # Test Custom Timetable & +1 Train intervention + #cfg= hash roundtrip
        page.goto(f"{base_url}/calculator", wait_until="networkidle")
        page.get_by_role(
            "tab", name=re.compile(r"Custom Timetable", re.I)
        ).click()
        before_text = page.locator("#calc-custom-wd-heff").inner_text()
        before_val = _extract_wait_minutes(before_text)

        page.locator("#calc-plus-one-train").click()
        page.wait_for_selector("#calc-whatif-banner")
        after_text = page.locator("#calc-custom-wd-heff").inner_text()
        after_val = _extract_wait_minutes(after_text)
        assert after_val < before_val, (
            f"Expected +1 train to reduce wait ({before_val} -> {after_val})"
        )

        # Hash URL persistence check
        page.locator("#calc-copy-hash").click()
        page.wait_for_function("window.location.hash.startsWith('#cfg=')")
        saved_url = page.url
        page.goto(saved_url, wait_until="networkidle")
        reloaded_text = page.locator("#calc-custom-wd-heff").inner_text()
        reloaded_val = _extract_wait_minutes(reloaded_text)
        assert abs(reloaded_val - after_val) < 0.15, (
            f"Hash restore mismatch: {reloaded_val} != {after_val}"
        )

        ctx.close()
        browser.close()

        assert not errors, "Browser errors detected:\n" + "\n".join(errors)
        print(
            "[browser-calculator] Passed Web Worker caltrain.zip upload, "
            "Studio handoff, +1 train reduction, and #cfg= hash roundtrip."
        )


def main() -> int:
    """Runs E2E verification and optionally spawns local wrangler dev.

    Returns:
        Exit code 0 when all checks pass.

    Raises:
        RuntimeError: If `AUTO_SPAWN` is enabled but `wrangler.json` is missing.
    """
    proc: subprocess.Popen[bytes] | None = None
    try:
        if _AUTO_SPAWN:
            wrangler_cfg = _REPO_ROOT / "dist" / "server" / "wrangler.json"
            if not wrangler_cfg.exists():
                raise RuntimeError(
                    "Missing dist/server/wrangler.json — run `npm run build` "
                    "first."
                )
            proc = subprocess.Popen(
                [
                    "npx",
                    "wrangler",
                    "dev",
                    "--config",
                    str(wrangler_cfg),
                    "--port",
                    str(_PORT),
                    "--ip",
                    "127.0.0.1",
                ],
                cwd=str(_REPO_ROOT),
                stdout=subprocess.PIPE,
                stderr=subprocess.STDOUT,
                start_new_session=True,
            )
            wait_for_server(_BASE_URL, timeout_s=45.0)

        run_http_smoke(_BASE_URL)
        run_browser_e2e(_BASE_URL)
        print("ALL E2E & WORKER VERIFICATION CHECKS PASSED.")
        return 0
    finally:
        if proc is not None and proc.poll() is None:
            try:
                os.killpg(os.getpgid(proc.pid), signal.SIGTERM)
                proc.wait(timeout=8)
            except (OSError, subprocess.TimeoutExpired):
                try:
                    os.killpg(os.getpgid(proc.pid), signal.SIGKILL)
                except OSError:
                    pass


if __name__ == "__main__":
    sys.exit(main())
