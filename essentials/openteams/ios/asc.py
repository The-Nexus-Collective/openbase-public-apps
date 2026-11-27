"""Talks to the App Store Connect API with a team API key (ES256 token, signed with openssl)."""

import base64
import json
import subprocess
import sys
import tempfile
import time
import urllib.error
import urllib.request

API = "https://api.appstoreconnect.apple.com"
TIMEOUT_SECONDS = 60
GET_ATTEMPTS = 5


def b64(data: bytes) -> str:
    return base64.urlsafe_b64encode(data).rstrip(b"=").decode()


def der_to_raw(der: bytes) -> bytes:
    # ES256 in a JWT is r || s, 32 bytes each; openssl gives an ASN.1 sequence of two integers.
    assert der[0] == 0x30
    i = 2 if der[1] < 0x80 else 2 + (der[1] & 0x7F)
    out = b""
    for _ in range(2):
        assert der[i] == 0x02
        n = der[i + 1]
        out += der[i + 2 : i + 2 + n].lstrip(b"\x00").rjust(32, b"\x00")
        i += 2 + n
    return out


def token(key_path: str, key_id: str, issuer: str) -> str:
    now = int(time.time())
    header = b64(json.dumps({"alg": "ES256", "kid": key_id, "typ": "JWT"}).encode())
    claims = b64(json.dumps({"iss": issuer, "iat": now, "exp": now + 600, "aud": "appstoreconnect-v1"}).encode())
    signing_input = f"{header}.{claims}".encode()
    with tempfile.NamedTemporaryFile() as f:
        f.write(signing_input)
        f.flush()
        der = subprocess.run(
            ["openssl", "dgst", "-sha256", "-sign", key_path, f.name], check=True, capture_output=True
        ).stdout
    return f"{header}.{claims}.{b64(der_to_raw(der))}"


class Client:
    """A fresh token for every call, so a long wait never outlives the token's ten minutes.

    Every call has a timeout: without one a stalled connection hangs the release step until the
    job is killed. Only reads are retried after a network failure; a write that timed out may have
    landed, so it fails instead of being sent twice.
    """

    def __init__(self, key_path: str, key_id: str, issuer: str):
        self.key = (key_path, key_id, issuer)

    def call(self, method: str, path: str, body: object = None) -> object:
        request = urllib.request.Request(
            API + path,
            data=None if body is None else json.dumps(body).encode(),
            headers={"Authorization": f"Bearer {token(*self.key)}", "Content-Type": "application/json"},
            method=method,
        )
        with urllib.request.urlopen(request, timeout=TIMEOUT_SECONDS) as response:
            data = response.read()
            return json.loads(data) if data else None

    def get(self, path: str) -> dict:
        for attempt in range(1, GET_ATTEMPTS + 1):
            try:
                return self.call("GET", path)  # type: ignore[return-value]
            except urllib.error.HTTPError:
                raise
            except (urllib.error.URLError, TimeoutError, ConnectionError) as e:
                if attempt == GET_ATTEMPTS:
                    raise
                print(f"App Store Connect did not answer ({e}), trying again", file=sys.stderr)
                time.sleep(10)
        raise AssertionError("unreachable")

    def post(self, path: str, body: object) -> object:
        return self.call("POST", path, body)


HTTPError = urllib.error.HTTPError
