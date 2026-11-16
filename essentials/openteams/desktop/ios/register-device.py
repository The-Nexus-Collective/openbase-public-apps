#!/usr/bin/env python3
"""Registers an iPhone with the Apple developer team through the App Store Connect API.

Xcode signs the archive for development before it signs it for the App Store, and a development
profile needs at least one device on the team. A device that is already registered is fine.

Usage: register-device.py UDID [NAME]
Env: OPENTEAMS_ASC_KEY_PATH, OPENTEAMS_ASC_KEY_ID, OPENTEAMS_ASC_ISSUER
"""

import base64
import json
import os
import subprocess
import sys
import tempfile
import time
import urllib.error
import urllib.request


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


def main() -> int:
    if len(sys.argv) < 2 or not sys.argv[1].strip():
        print(__doc__, file=sys.stderr)
        return 2
    udid = sys.argv[1].strip()
    name = (sys.argv[2] if len(sys.argv) > 2 and sys.argv[2].strip() else "iPhone").strip()
    jwt = token(os.environ["OPENTEAMS_ASC_KEY_PATH"], os.environ["OPENTEAMS_ASC_KEY_ID"], os.environ["OPENTEAMS_ASC_ISSUER"])
    body = {"data": {"type": "devices", "attributes": {"name": name, "platform": "IOS", "udid": udid}}}
    request = urllib.request.Request(
        "https://api.appstoreconnect.apple.com/v1/devices",
        data=json.dumps(body).encode(),
        headers={"Authorization": f"Bearer {jwt}", "Content-Type": "application/json"},
        method="POST",
    )
    try:
        with urllib.request.urlopen(request) as response:
            print(f"registered device {name} ({response.status})")
            return 0
    except urllib.error.HTTPError as e:
        detail = e.read().decode(errors="replace")
        if e.code == 409 and "already exists" in detail:
            print("device is already registered")
            return 0
        print(f"App Store Connect refused the device ({e.code}): {detail}", file=sys.stderr)
        return 1


if __name__ == "__main__":
    sys.exit(main())
