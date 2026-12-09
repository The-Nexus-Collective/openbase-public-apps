#!/usr/bin/env python3
"""Gives an uploaded build to every external TestFlight group of the app and submits it for
Apple's beta review, so external testers get each update the moment Apple lets it through.

It first waits until App Store Connect has processed the build. A build that is already in a
group or already submitted is fine.

Usage: release-external.py BUNDLE_ID BUILD_NUMBER
Env: OPENTEAMS_ASC_KEY_PATH, OPENTEAMS_ASC_KEY_ID, OPENTEAMS_ASC_ISSUER
"""

import os
import sys
import time
import urllib.parse

from asc import Client, HTTPError

WAIT_SECONDS = 45 * 60


def find_build(client: Client, app: str, number: str) -> dict | None:
    query = urllib.parse.urlencode({"filter[app]": app, "filter[version]": number, "fields[builds]": "processingState"})
    builds = client.get(f"/v1/builds?{query}")["data"]
    return builds[0] if builds else None


def wait_until_processed(client: Client, app: str, number: str, deadline: float) -> str | None:
    state = "not yet in App Store Connect"
    while time.monotonic() < deadline:
        build = find_build(client, app, number)
        if build:
            state = build["attributes"]["processingState"]
            if state == "VALID":
                return build["id"]
            if state in ("FAILED", "INVALID"):
                print(f"App Store Connect did not accept build {number}: {state}", file=sys.stderr)
                return None
        print(f"build {number}: {state}, waiting")
        time.sleep(30)
    print(f"build {number} was still {state} after {WAIT_SECONDS // 60} minutes", file=sys.stderr)
    return None


def add_to_group(client: Client, group: dict, build: str, number: str, deadline: float) -> None:
    # App Store Connect lists a build as VALID minutes before a group can see it; until then
    # adding it answers 404. How long that takes varies, so it waits as long as processing may.
    while True:
        try:
            client.post(f"/v1/betaGroups/{group['id']}/relationships/builds", {"data": [{"type": "builds", "id": build}]})
            print(f"build {number} is in the group {group['attributes']['name']}")
            return
        except HTTPError as e:
            if e.code != 404 or time.monotonic() >= deadline:
                print(f"App Store Connect refused build {number} for {group['attributes']['name']} ({e.code}): {e.read().decode(errors='replace')}", file=sys.stderr)
                raise
            print(f"build {number} is not ready for {group['attributes']['name']} yet, waiting")
            time.sleep(30)


def main() -> int:
    if len(sys.argv) != 3:
        print(__doc__, file=sys.stderr)
        return 2
    bundle, number = sys.argv[1], sys.argv[2]
    client = Client(os.environ["OPENTEAMS_ASC_KEY_PATH"], os.environ["OPENTEAMS_ASC_KEY_ID"], os.environ["OPENTEAMS_ASC_ISSUER"])

    apps = client.get("/v1/apps?" + urllib.parse.urlencode({"filter[bundleId]": bundle}))["data"]
    if not apps:
        print(f"no app with bundle {bundle} in App Store Connect", file=sys.stderr)
        return 1
    app = apps[0]["id"]

    groups = [
        g for g in client.get(f"/v1/apps/{app}/betaGroups?fields[betaGroups]=name,isInternalGroup&limit=200")["data"]
        if not g["attributes"]["isInternalGroup"]
    ]
    if not groups:
        print("the app has no external TestFlight group; nothing to release")
        return 0

    deadline = time.monotonic() + WAIT_SECONDS
    build = wait_until_processed(client, app, number, deadline)
    if not build:
        return 1

    for group in groups:
        add_to_group(client, group, build, number, deadline)

    submitted = client.get(f"/v1/builds/{build}/betaAppReviewSubmission")["data"]
    if submitted:
        print(f"build {number} was already submitted for beta review ({submitted['attributes']['betaReviewState']})")
        return 0
    try:
        client.post("/v1/betaAppReviewSubmissions", {
            "data": {"type": "betaAppReviewSubmissions", "relationships": {"build": {"data": {"type": "builds", "id": build}}}}
        })
    except HTTPError as e:
        print(f"App Store Connect refused the beta review submission ({e.code}): {e.read().decode(errors='replace')}", file=sys.stderr)
        return 1
    print(f"build {number} is submitted for beta review")
    return 0


if __name__ == "__main__":
    sys.exit(main())
