"""Reusable HTTP/1.1 keep-alive connection pool for E2E smoke requests."""

from __future__ import annotations

import http.client
import urllib.parse

_REDIRECT_STATUSES = frozenset({301, 302, 303, 307, 308})
_RECONNECT_ERRORS = (
    http.client.RemoteDisconnected,
    http.client.BadStatusLine,
    http.client.CannotSendRequest,
    http.client.ResponseNotReady,
    ConnectionResetError,
    BrokenPipeError,
)


class KeepAliveHttpClient:
    """Pools persistent `http.client` connections per `(scheme, netloc)`."""

    def __init__(self, timeout: float = 15.0) -> None:
        """Initializes an empty connection pool with a per-request timeout.

        Args:
            timeout: Socket timeout in seconds for each HTTP request.
        """
        self._timeout = timeout
        self._conns: dict[tuple[str, str], http.client.HTTPConnection] = {}

    def _get_conn(self, scheme: str, netloc: str) -> http.client.HTTPConnection:
        key = (scheme, netloc)
        conn = self._conns.get(key)
        if conn is None:
            if scheme == "https":
                conn = http.client.HTTPSConnection(
                    netloc, timeout=self._timeout
                )
            else:
                conn = http.client.HTTPConnection(netloc, timeout=self._timeout)
            self._conns[key] = conn
        return conn

    def _drop_conn(self, scheme: str, netloc: str) -> None:
        conn = self._conns.pop((scheme, netloc), None)
        if conn is not None:
            try:
                conn.close()
            except OSError:
                pass

    def _request_once(
        self,
        url: str,
        headers: dict[str, str] | None = None,
    ) -> tuple[int, dict[str, str], bytes]:
        parsed = urllib.parse.urlsplit(url)
        scheme = (parsed.scheme or "http").lower()
        netloc = parsed.netloc
        path = parsed.path or "/"
        if parsed.query:
            path = f"{path}?{parsed.query}"

        req_headers = dict(headers) if headers else {}
        if not any(k.lower() == "connection" for k in req_headers):
            req_headers["Connection"] = "keep-alive"

        for attempt in range(2):
            conn = self._get_conn(scheme, netloc)
            try:
                conn.request("GET", path, headers=req_headers)
                resp = conn.getresponse()
                body = resp.read()
                hdrs = {k.lower(): v for k, v in resp.getheaders()}
                if (
                    resp.will_close
                    or hdrs.get("connection", "").lower() == "close"
                ):
                    self._drop_conn(scheme, netloc)
                return resp.status, hdrs, body
            except _RECONNECT_ERRORS:
                self._drop_conn(scheme, netloc)
                if attempt == 1:
                    raise
            except (http.client.HTTPException, OSError):
                self._drop_conn(scheme, netloc)
                raise

        raise RuntimeError(f"Unreachable HTTP request loop for {url}")

    def fetch(
        self,
        url: str,
        headers: dict[str, str] | None = None,
        *,
        max_redirects: int = 5,
    ) -> tuple[int, dict[str, str], bytes]:
        """Fetches a URL following redirects and reusing keep-alive sockets.

        Args:
            url: Target URL to request.
            headers: Optional HTTP request headers.
            max_redirects: Maximum redirect hops to follow.

        Returns:
            Tuple of HTTP status code, lowercase header map, and response bytes.
        """
        current_url = url
        for _ in range(max_redirects + 1):
            status, hdrs, body = self._request_once(current_url, headers)
            location = hdrs.get("location")
            if status in _REDIRECT_STATUSES and location:
                current_url = urllib.parse.urljoin(current_url, location)
                continue
            return status, hdrs, body
        raise http.client.HTTPException(f"Too many redirects fetching {url}")

    def fetch_no_redirect(
        self,
        url: str,
        headers: dict[str, str] | None = None,
    ) -> tuple[int, dict[str, str]]:
        """Sends a GET request without following HTTP redirects.

        Args:
            url: Target URL to request.
            headers: Optional HTTP request headers.

        Returns:
            Tuple of HTTP status code and lowercase response header map.
        """
        status, hdrs, _body = self._request_once(url, headers)
        return status, hdrs

    def close(self) -> None:
        """Closes and clears all pooled HTTP connections."""
        for conn in self._conns.values():
            try:
                conn.close()
            except OSError:
                pass
        self._conns.clear()
