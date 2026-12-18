#!/usr/bin/env bash
# Starts the package build.sh wrote in its demo workspace with `--tour` and keeps the pictures
# the app takes of its window, plus pictures of the whole screen, in <screens-dir>:
#
#   desktop/screens.sh <macos-universal|windows-x64|ios-simulator> <out-dir> <screens-dir>
#
# The sample workspace is written in German, so its pictures show the apps in German too.
# For CI (openteams-desktop.yml), on a machine with a desktop session; the iPhone app runs in the
# newest iPhone simulator and also writes what it measured (start, late frames) to tour.txt.
set -euo pipefail

target="${1:?target}" out="${2:?out-dir}"
mkdir -p "${3:?screens-dir}"
shots="$(cd "$3" && pwd)"

if [ "$target" = ios-simulator ]; then
  work="$(mktemp -d)"
  unzip -q "$(ls "$out"/*-ios-simulator.zip)" -d "$work"
  app="$work/OpenTeams.app"
  bundle="$(/usr/libexec/PlistBuddy -c 'Print CFBundleIdentifier' "$app/Info.plist")"
  device="$(xcrun simctl list devices available -j | python3 -c '
import json, sys
runtimes = json.load(sys.stdin)["devices"]
ios = sorted((r for r in runtimes if ".iOS-" in r), key=lambda r: [int(p) for p in r.rsplit("iOS-", 1)[1].split("-")])
phones = [d for d in runtimes[ios[-1]] if d["name"].startswith("iPhone") and "Pro" in d["name"] and "Max" not in d["name"]] or \
         [d for d in runtimes[ios[-1]] if d["name"].startswith("iPhone")]
print(phones[-1]["udid"])')"
  xcrun simctl boot "$device" 2>/dev/null || true
  xcrun simctl bootstatus "$device" -b
  xcrun simctl status_bar "$device" override --time 9:41 --batteryState charged --batteryLevel 100 --cellularBars 4 || true
  xcrun simctl install "$device" "$app"
  SIMCTL_CHILD_OPENTEAMS_TOUR="$shots" xcrun simctl launch --terminate-running-process "$device" "$bundle" --demo -AppleLanguages "(de)" -AppleLocale de_DE
  for i in $(seq -w 1 40); do
    sleep 2
    xcrun simctl io "$device" screenshot "$shots/screen-$i.png" >/dev/null 2>&1 || true
    grep -q "tour done" "$shots/tour.txt" 2>/dev/null && break
  done
  ls -l "$shots"
  cat "$shots/tour.txt" 2>/dev/null || echo "the tour wrote nothing"
  grep -q "tour done" "$shots/tour.txt" 2>/dev/null || { xcrun simctl spawn "$device" log show --last 3m --predicate 'process == "OpenTeams"' | tail -80 || true; }
  xcrun simctl shutdown "$device" || true
  exit 0
fi

# screen NAME: the whole screen as the system shows it, popovers and materials included.
case "$target" in
  macos-universal)
    screen() { screencapture -x "$shots/screen-$1.png" || true; }
    mount="$(mktemp -d)"
    hdiutil attach "$(ls "$out"/*.dmg)" -mountpoint "$mount" -nobrowse -quiet
    app="$(ls -d "$mount"/*.app)"
    exe="$app/Contents/MacOS/$(basename "$app" .app)"
    ;;
  windows-x64)
    screen() {
      powershell -NoProfile -Command "Add-Type -AssemblyName System.Windows.Forms,System.Drawing;
        \$b = [System.Windows.Forms.Screen]::PrimaryScreen.Bounds;
        \$i = New-Object System.Drawing.Bitmap \$b.Width, \$b.Height;
        [System.Drawing.Graphics]::FromImage(\$i).CopyFromScreen(\$b.Location, [System.Drawing.Point]::Empty, \$b.Size);
        \$i.Save('$(cygpath -w "$shots")\\screen-$1.png')" || true
    }
    package="$(ls "$out"/*)"
    case "$package" in
      *.msi)
        msiexec //i "$(cygpath -w "$package")" //qn ALLUSERS=1
        exe="$(cygpath -u "$PROGRAMFILES")/Openbase/Teams/teams.exe"
        ;;
      *.zip)
        unzip -q "$package" -d "$RUNNER_TEMP/openteams"
        exe="$RUNNER_TEMP/openteams/teams.exe"
        ;;
    esac
    ;;
  *)
    echo "unknown target $target" >&2
    exit 2
    ;;
esac

ls -l "$exe"
# The runner's own console stays in front otherwise.
[ "$target" = windows-x64 ] && { powershell -NoProfile -Command "(New-Object -ComObject Shell.Application).MinimizeAll()" || true; }
# Animation effects on, as on people's computers (the runner's session may have them off): Teams
# once crashed at the start only with them on.
if [ "$target" = windows-x64 ]; then
  powershell -NoProfile -Command "
    \$dll = '[DllImport(' + [char]34 + 'user32.dll' + [char]34 + ')] public static extern bool SystemParametersInfo';
    Add-Type -Namespace Win32 -Name Spi -MemberDefinition (\$dll + '(uint a, uint u, ref bool v, uint f); ' + \$dll + '(uint a, uint u, System.IntPtr v, uint f);');
    \$on = \$false; [void][Win32.Spi]::SystemParametersInfo(0x1042, 0, [ref]\$on, 0);
    [void][Win32.Spi]::SystemParametersInfo(0x1043, 0, [System.IntPtr]1, 3);
    Write-Output ('animation effects were ' + \$on + ', now on')" || echo "could not turn animation effects on"
fi
windows_path() { if command -v cygpath >/dev/null; then cygpath -w "$1"; else echo "$1"; fi; }
if [ "$target" = macos-universal ]; then
  OPENTEAMS_TOUR="$shots" "$exe" --demo -AppleLanguages "(de)" >"$shots/tour.log" 2>&1 &
else
  OPENTEAMS_LANGUAGE=de "$exe" --demo --tour "$(windows_path "$shots")" >"$shots/tour.log" 2>&1 &
fi
pid=$!
for i in $(seq -w 1 40); do
  sleep 2.5
  kill -0 "$pid" 2>/dev/null || break
  screen "$i"
done
if kill -0 "$pid" 2>/dev/null; then
  kill "$pid" 2>/dev/null || true
else
  wait "$pid" && echo "the app quit by itself" || echo "the app quit with $?"
fi
ls -l "$shots"
cat "$shots/tour.txt" 2>/dev/null || echo "the tour wrote nothing"
if [ "$target" = windows-x64 ]; then
  # The window follows the system theme, which only the start sets; dark gets its own run.
  mkdir -p "$shots/dark"
  OPENTEAMS_LANGUAGE=de OPENTEAMS_THEME=dark timeout 110 "$exe" --demo --tour "$(windows_path "$shots/dark")" >/dev/null 2>&1 || true
  ls "$shots/dark"
  cat "$LOCALAPPDATA/OpenTeams/crash.log" 2>/dev/null || true
  powershell -NoProfile -Command "Get-WinEvent -FilterHashtable @{LogName='Application'; StartTime=(Get-Date).AddMinutes(-10)} -ErrorAction SilentlyContinue |
    Where-Object { \$_.ProviderName -in '.NET Runtime','Application Error','Windows Error Reporting','SideBySide' } |
    Format-List TimeCreated,ProviderName,Message" || true
fi
