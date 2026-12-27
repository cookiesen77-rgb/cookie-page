# Cookie Harness (`cookieHarness` / `wbHarness`) Tool Mapping

- **Invoke a skill:** there is no `Skill` tool. Read the skill's `SKILL.md` and follow it: call `read_file` when the skill sits inside the workspace (`.agents/skills/<name>/SKILL.md`), or read its `SKILL.md` path via `bash` (`cat <path>`) when it lives in `~/.agents/skills/` outside the workspace root. Reading `SKILL.md` is the native skill-loading mechanism on Cookie Harness.
- **Files and search:** `read_file`, `write_file`, `edit_file`, `list_dir`, `glob` and `grep` enforce a workspace realpath boundary. Because `.artideck` symlinks to `~/.artideck` outside the workspace, inspect and edit Cookie Page artifacts through `adeck` (`adeck get`, `adeck start`, `adeck check`) or `bash`, not `read_file` / `write_file` / `edit_file`.
- **Run a command:** `bash` (`command`, optional `cwd`, `timeout_ms`, `description`); use `bash` (`curl`) when a skill needs to fetch a URL.
- **Ask structured questions:** `ask_user` (`questions`).
- **Dispatch a subagent:** `subagent` (`prompt`, `profile`: `explore`, `plan`, `coder` or `general`) when present in `AVAILABLE TOOLS`; when `subagent` is not mounted, do the work inline in this session and never invent a `Task` or `subagent` call.
- **Todos:** there is no todo tool; track progress in the spec's workspace checklist or `TODO.md`.
- **Turn completion:** call `attempt_completion` only when the current turn's work is finished, never before opening or checking an artifact you still need in this turn.

## Panel and live feedback

When Cookie Code connects to Cookie Page's local MCP server (`http://127.0.0.1:27319/mcp`) and exposes `open_artifact`, call `open_artifact` after `adeck start` or `adeck check` so the artifact opens in Cookie Code's panel. With the `cookie-code` integration installed and `COOKIE_CODE_THREAD_ID` present in `bash`, submitted choices and comments continue this thread automatically; do not poll.
