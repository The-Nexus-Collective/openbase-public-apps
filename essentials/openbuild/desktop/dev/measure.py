#!/usr/bin/env python3
"""Start time and memory of an OpenBuild program on Linux, the same way for every version.

  measure.py start  <picture-dir> <runs> -- <program> [args]    a profile that is signed in; the program is ended after each run
  sudo measure.py memory <pid> <mark>                           of a program started with OPENBUILD_MEASURE=<mark>; Chromium
                                                                hides its processes from everyone but root

Start: the screen is filmed at 30 pictures a second from the moment the program is started. Reported are the first picture
that shows a window, and the first from which the start page no longer changes (the caret's blinking left out).
Memory: the proportional set size (PSS) of the program and every process it started, so pages several of them share count once.
Needs an X display with nothing else on it, ffmpeg and Pillow.
"""
import os, signal, subprocess, sys, time
from pathlib import Path

FPS = 30
SECONDS = 25
SMALL = (480, 300)
BAR = 8  # the desktop's own bar with its clock, in lines of the small picture


def family(root, mark):
    """The program and all it started, with what left the family but still carries the mark in its environment."""
    wanted = f"OPENBUILD_MEASURE={mark}".encode()
    found, children = [root], {}
    for entry in Path("/proc").iterdir():
        if not entry.name.isdigit():
            continue
        try:
            parent = int((entry / "stat").read_text().rsplit(")", 1)[1].split()[1])
            children.setdefault(parent, []).append(int(entry.name))
            if wanted in (entry / "environ").read_bytes().split(b"\0"):
                found += [int(entry.name)] if int(entry.name) != root else []
        except OSError:
            continue
    for pid in found:
        found += [child for child in children.get(pid, []) if child not in found]
    return found


def memory(root, mark):
    rows = []
    for pid in family(root, mark):
        try:
            lines = Path(f"/proc/{pid}/smaps_rollup").read_text().splitlines()
            name = Path(f"/proc/{pid}/cmdline").read_bytes().replace(b"\0", b" ").decode().split(" --")[0].strip().rsplit("/", 1)[-1]
        except (FileNotFoundError, ProcessLookupError):
            continue
        rows.append((next(int(line.split()[1]) for line in lines if line.startswith("Pss:")) / 1024, name))
    return sorted(rows, reverse=True)


def end(root, mark):
    for sent in (signal.SIGTERM, signal.SIGKILL):
        for pid in family(root, mark):
            try:
                os.kill(pid, sent)
            except (ProcessLookupError, PermissionError):
                pass
        time.sleep(3)


def differs(a, b):
    """Whether more than a caret changed between two pictures."""
    from PIL import ImageChops
    box = ImageChops.difference(a, b).point(lambda v: 255 if v > 24 else 0).getbbox()
    return bool(box) and (box[2] - box[0] > 4 or box[3] - box[1] > 14)


def start(folder, number, command):
    from PIL import Image
    mark = f"start-{os.getpid()}-{number}"
    folder.mkdir(parents=True, exist_ok=True)
    camera = subprocess.Popen(["ffmpeg", "-loglevel", "error", "-f", "x11grab", "-draw_mouse", "0", "-framerate", str(FPS), "-i", os.environ["DISPLAY"],
                               "-vf", f"scale={SMALL[0]}:{SMALL[1]}", "-pix_fmt", "gray", "-f", "rawvideo", "-"], stdout=subprocess.PIPE)
    pictures, program, began = [], None, time.time()
    while program is None or time.time() - began < SECONDS:
        raw = camera.stdout.read(SMALL[0] * SMALL[1])
        pictures.append((time.time(), Image.frombytes("L", SMALL, raw).crop((0, BAR, *SMALL))))
        if program is None and len(pictures) == FPS:
            began = time.time()
            program = subprocess.Popen(command, env={**os.environ, "OPENBUILD_MEASURE": mark}, stdout=subprocess.DEVNULL, stderr=subprocess.DEVNULL, start_new_session=True)
    camera.kill()
    pictures = [(at - began, picture) for at, picture in pictures]
    empty = [picture for at, picture in pictures if at < 0][-1]
    window = next(at for at, picture in pictures if at >= 0 and differs(picture, empty))
    last = pictures[-1][1]
    settled = next(after[0] for before, after in reversed(list(zip(pictures, pictures[1:]))) if differs(before[1], last))
    for name, wanted in (("window", window), ("usable", settled), ("end", pictures[-1][0])):
        next(picture for at, picture in pictures if at >= wanted).save(folder / f"{number + 1}-{name}.png")
    end(program.pid, mark)
    program.wait()
    return window, settled


def main():
    what, *rest = sys.argv[1:]
    if what == "memory":
        rows = memory(int(rest[0]), rest[1])
        for size, name in rows:
            print(f"{size:8.0f} MB  {name}")
        print(f"{sum(size for size, _ in rows):8.0f} MB  together, {len(rows)} processes")
        return
    folder, runs = Path(rest[0]), int(rest[1])
    command = rest[rest.index("--") + 1:]
    for number in range(runs):
        window, settled = start(folder, number, command)
        print(f"run {number + 1}: window after {window:.2f} s, usable after {settled:.2f} s", flush=True)


if __name__ == "__main__":
    main()
