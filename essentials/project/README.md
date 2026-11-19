# OpenProject

Tasks and issues for the workspace's teams. Work is kept in spaces; a space has a key, is open to the workspace or private to its members, and has its own stages in five fixed categories. Tasks have a key such as `DESK-12`, one assignee, a priority, labels, a due date, one level of subtasks, comments with mentions and files. People see the board of a space, its list with filters and their own open tasks across all spaces; subscribers are told about assignments, comments, mentions and closed tasks. Every action is open to each person's assistant and to connected agents.

OpenProject is an official Openbase.one app that workspaces install from the App
Store, marked experimental there. `design.json` holds its collections,
actions, rules and scenarios; the design behind it is in
[`docs/project.md`](../../docs/project.md).

Each space opens on its board (the `Board` component, [ADR 0007](../../docs/adr/0007-board-component.md)); the list views sit beside it.
