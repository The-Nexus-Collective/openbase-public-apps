# OpenBuild

OpenCode's desktop app as an OpenBase.one program (ADR 0081). A person
describes what they need, and a coding agent on their own computer builds it
as apps, websites or both, tests and shows it. The person then publishes it
here. Apps are built here or with a builder key (ADR 0099).

The app on the web (`src/`) only says what OpenBuild is and where to get it.
The program lives in [`desktop/`](desktop/README.md): OpenCode's Rust desktop
at the tag `openbase.app.ts` names, OpenBuild's screens as one plugin, the
bridge to the platform and the packages for macOS and Windows. Its README says
how to run, test and build it, what was measured and what is missing.

Admins may always build. Admins choose which members may build, in the same setting as hosted
building: nobody, everyone, or named groups and people.

It speaks English, German, Polish and Norwegian, in the language each person
chose in OpenBase.one. OpenBuild's own screens are complete in all four; a
few of OpenCode's strings stay English where OpenCode has no translation yet.

The workflow "OpenBuild tests" runs the program's tests on Linux for ready
pull requests that touch it. The web app's Vitest suite runs separately.

Experimental.
