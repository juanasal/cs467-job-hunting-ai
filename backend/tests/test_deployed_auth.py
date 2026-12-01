"""Opt-in end-to-end authentication check against the hosted frontend proxy.

Run from the repository root after deploying the frontend and backend. Use a
dedicated test account that already exists in the hosted database:

    $env:DEPLOYED_FRONTEND_URL = "https://cs467-job-hunting-ai.vercel.app/"
    $env:DEPLOYED_AUTH_EMAIL = "hosted-smoke@example.com"
    $env:DEPLOYED_AUTH_PASSWORD = "..."
    python -m pytest backend/tests/test_deployed_auth.py -q

The test sends requests through the public frontend URL, so it exercises the
Vercel rewrite, HTTPS cookies, trusted Origin checks, CSRF, and session
revocation in the deployed environment. It does not create or modify users.
"""

import http.cookiejar
import json
import os
from urllib.error import HTTPError, URLError
from urllib.parse import urlparse
from urllib.request import HTTPCookieProcessor, Request, build_opener

import pytest


def _config():
    base_url = os.getenv("DEPLOYED_FRONTEND_URL", "").strip().rstrip("/")
    email = os.getenv("DEPLOYED_AUTH_EMAIL", "").strip()
    password = os.getenv("DEPLOYED_AUTH_PASSWORD", "")
    if not base_url or not email or not password:
        pytest.skip(
            "Set DEPLOYED_FRONTEND_URL, DEPLOYED_AUTH_EMAIL, and "
            "DEPLOYED_AUTH_PASSWORD to run hosted authentication checks."
        )
    parsed = urlparse(base_url)
    if parsed.scheme != "https" or not parsed.netloc:
        pytest.fail("DEPLOYED_FRONTEND_URL must be an HTTPS URL.")
    if parsed.path or parsed.query or parsed.fragment:
        pytest.fail("DEPLOYED_FRONTEND_URL must be an origin without a path.")
    return base_url, email, password


def _request(opener, base_url, path, *, method="GET", body=None, headers=None):
    request_headers = {"Accept": "application/json"}
    if body is not None:
        request_headers["Content-Type"] = "application/json"
    if headers:
        request_headers.update(headers)
    request = Request(
        f"{base_url}{path}",
        data=json.dumps(body).encode("utf-8") if body is not None else None,
        headers=request_headers,
        method=method,
    )
    try:
        with opener.open(request, timeout=30) as response:
            return response.status, response.headers, response.read()
    except HTTPError as response:
        return response.code, response.headers, response.read()
    except (URLError, TimeoutError) as exc:
        pytest.fail(
            f"Hosted authentication request failed ({type(exc).__name__})."
        )


def _json_body(raw):
    try:
        return json.loads(raw.decode("utf-8"))
    except (UnicodeDecodeError, json.JSONDecodeError):
        pytest.fail("Hosted authentication endpoint returned invalid JSON.")


def test_hosted_login_protected_session_and_csrf_logout():
    base_url, email, password = _config()
    cookies = http.cookiejar.CookieJar()
    opener = build_opener(HTTPCookieProcessor(cookies))

    status, _, raw = _request(
        opener,
        base_url,
        "/api/auth/login",
        method="POST",
        body={"email": email, "password": password},
    )
    assert status == 200, "Hosted login did not succeed."
    assert _json_body(raw).get("user", {}).get("email", "").lower() == email.lower()

    session = next((cookie for cookie in cookies if cookie.name == "__Host-session"), None)
    csrf = next((cookie for cookie in cookies if cookie.name == "csrf_token"), None)
    assert session is not None, "Production __Host-session cookie was not set."
    assert session.secure, "Session cookie is missing Secure."
    assert any(
        attribute.lower() == "httponly" for attribute in session._rest
    ), "Session cookie is not HttpOnly."
    assert session.path == "/" and not session.domain_specified
    assert session.get_nonstandard_attr("SameSite", "").lower() == "lax"
    assert csrf is not None and csrf.secure, "Secure CSRF cookie was not set."

    status, _, raw = _request(opener, base_url, "/api/auth/me")
    assert status == 200, "Session cookie did not authenticate the protected route."
    assert _json_body(raw).get("user", {}).get("email", "").lower() == email.lower()

    origin = urlparse(base_url)
    trusted_origin = f"{origin.scheme}://{origin.netloc}"
    status, _, raw = _request(
        opener,
        base_url,
        "/api/auth/logout",
        method="POST",
        headers={
            "Origin": trusted_origin,
            "X-CSRF-Token": csrf.value,
        },
    )
    assert status == 200 and _json_body(raw).get("message") == "Logged out successfully."

    # Replaying the original cookie proves server-side revocation, even if the
    # browser-facing response also cleared the cookie from its jar.
    status, _, _ = _request(
        opener,
        base_url,
        "/api/auth/me",
        headers={"Cookie": f"__Host-session={session.value}"},
    )
    assert status == 401, "The revoked session still accessed a protected route."
