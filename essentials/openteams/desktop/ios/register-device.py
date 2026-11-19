#!/usr/bin/env python3
"""Registers an iPhone with the Apple developer team through the App Store Connect API.

Xcode signs the archive for development before it signs it for the App Store, and a development
profile needs at least one device on the team. A device that is already registered is fine.

Usage: register-device.py UDID [NAME]
Env: OPENTEAMS_ASC_KEY_PATH, OPENTEAMS_ASC_KEY_ID, OPENTEAMS_ASC_ISSUER
"""

import os
import sys

from asc import Client, HTTPError


def main() -> int:
    if len(sys.argv) < 2 or not sys.argv[1].strip():
        print(__doc__, file=sys.stderr)
        return 2
    udid = sys.argv[1].strip()
    name = (sys.argv[2] if len(sys.argv) > 2 and sys.argv[2].strip() else "iPhone").strip()
    client = Client(os.environ["OPENTEAMS_ASC_KEY_PATH"], os.environ["OPENTEAMS_ASC_KEY_ID"], os.environ["OPENTEAMS_ASC_ISSUER"])
    body = {"data": {"type": "devices", "attributes": {"name": name, "platform": "IOS", "udid": udid}}}
    try:
        client.post("/v1/devices", body)
        print(f"registered device {name}")
        return 0
    except HTTPError as e:
        detail = e.read().decode(errors="replace")
        if e.code == 409 and "already exists" in detail:
            print("device is already registered")
            return 0
        print(f"App Store Connect refused the device ({e.code}): {detail}", file=sys.stderr)
        return 1


if __name__ == "__main__":
    sys.exit(main())
