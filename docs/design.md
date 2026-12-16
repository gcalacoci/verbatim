# verbatim: design sketch (draft for the owner)

A companion server that gathers the meetings of several Yogurt installs into one store and copies them back out. Relies only on the folder export and MCP. Yogurt source read: v0.3.120, shallow clone (commit 85c5874).

## 1. Goal and non-goals
- Goal: one searchable store of every meeting from every machine, and each machine can see the others' meetings in its own Yogurt.
- Goal: agents query that store through an MCP server of the hub's own; summary and attendee edits flow back to every machine.
- Non-goal: no change to Yogurt itself, no database access to its app folder, no upstream feature request.
- Non-goal: no audio, no cloud, no user accounts. LAN only, trusted network.
- Non-goal: no notes LLM in the hub; Yogurt writes summaries, the hub stores them.

## 2. Architecture
```
Yogurt A --export--> SMB folder A --\                      /--> pusher --> relay A --> Yogurt A (MCP)
Yogurt B --export--> SMB folder B ---> ingester -> store --+--> pusher --> relay B --> Yogurt B (MCP)
                                                           \--> search --> hub MCP (agents) + web view
```
- Ingester: watches each export folder (poll every 30 s, plus file events where they work on SMB). Parses front matter and body, and upserts. Ignores temp files. Never deletes, because Yogurt never deletes.
- Master store: Postgres on the homelab (own database, own role).
- Pusher: one worker per machine. Calls `import_meetings` (batches of at most 50, under 2 MB) through that machine's mcp-proxy URL. Retries when the app is not running.
- Search: Postgres full-text first. Add pgvector later only if wanted.
- Hub MCP: read tools (search, get meeting, list recent, by attendee), no write tools in v1.
- Web view: optional, read-only, one list page plus one meeting page. Not in the prototype.

## 3. Data model: two options, no decision
Common to both: every row carries `origin_machine` and `origin_id` (the `yogurt-id`), unique together. Deleting never happens.

Option (a): mirror Yogurt's shape.
- Tables: `meeting` (id, started_at, ended_at, title, event_title, summary_md, my_notes_md, content_hash), `segment` (meeting_id, idx, start_ms, speaker, text), `attendee` (meeting_id, name, email), `origin` (meeting_id, machine, yogurt_id, exported_file, seen_at, pushed_to jsonb).
- Identity and dedupe: `meeting.id` is the hub's own uuid. `origin(machine, yogurt_id)` is unique. A second origin row may point at the same meeting when a hub copy was exported back (see section 4).
- For: segment-level queries, speaker stats, per-line links. Easy to index per speaker.
- Against: more tables, more migration work when Yogurt's format shifts. Transcript re-parse rewrites many rows on every edit.

Option (b): one row per meeting, JSONB transcript.
- Table: `meeting` (id, origin_machine, origin_id, started_at, ended_at, title, attendees jsonb, summary_md, my_notes_md, transcript jsonb, fts tsvector generated, content_hash). Optional second table `push_state(meeting_id, machine, pushed_hash)`.
- Identity and dedupe: `unique(origin_machine, origin_id)`, plus a soft key `(started_at rounded to the minute, normalised title)` used only to catch the loop.
- For: one upsert per file, trivial to export, schema survives format churn because the raw parse is kept.
- Against: per-speaker or per-line queries go through JSONB paths; one tsvector covers whole meetings, not lines.

## 4. Sync rules
The share-back draft below (copies marked by a "Hub copies" folder, hub-origin notes line) is superseded by "Slice 3: verbatim-sync" at the end of this file.
Origin key
- Hub-side key is `<machine>:<yogurt-id>`. The same string goes into `source_id` on push, so Yogurt itself refuses to import a meeting twice.
- A machine is never pushed its own meetings. The pusher skips `origin_machine == target`.

Recognising our own copies (the loop)
- Checked in code: an imported meeting is exported with a new `yogurt-id` and no front matter field for source (`meetingProperties`, app/src/shared/frontMatter.ts:18-38 writes only yogurt-id, date, end, event-title, attendees, attendee-emails, folders).
- Two imported fields do survive into the file. `my_notes` is written as a `## My notes` section (app/src/shared/exportNotes.ts:158-168), and `folder` becomes an entry in front matter `folders` (autoExport.ts:236-237).
- Plan: push every copy with `folder: "Hub copies"` (create_folder true) and a first line in `my_notes`: `hub-origin: <machine>:<yogurt-id>`. The ingester marks any file with that folder or that line as a copy, links it to the origin and stores no second meeting.
- Weakness: my_notes is user text and can be edited away; the folder can be moved. Fallback key: start time to the minute plus normalised title. Owner may prefer folder only (cleaner notes) and accept the fallback more often.

Last-writer rules
- Transcript: first seen wins, immutable after the first ingest (Yogurt does not edit transcripts after the fact, except speaker renames: treat as a new content_hash and overwrite from the origin machine only).
- Summary and my_notes: only the origin machine's export counts. A copy's edits are read, but win only when the copy file is newer than the last push and the content differs from what we pushed (compare `content_hash`). Then store the edit as a revision and push it to the others.
- Attendees and title: origin machine wins; later edit on a copy is applied only if the origin has not changed since the last sync.
- Never pushed back: the copy's own export to its origin, anything read from `## My notes` that carries a hub marker, and deletions.
- Edits flow back by `rewrite_summary`/`set_summary`, `set_attendees`, `rename_meeting`, each guarded by the stored `pushed_hash`.

Dictionary
- Hub holds one custom-word list. `set_custom_words` replaces the whole list on the target, so the pusher always sends the full list, never a diff. Warning: heardAs survives only for words that stay in the list, so the hub must keep heardAs per word and send it with each.

## 5. Stack: two options
- TypeScript (Hono + drizzle): same stack as Yogurt's share server, so upstream readers recognise it. A TS MCP SDK client and server are first class. One language for ingester, pusher and the hub MCP.
- Python: matches the owner's other tools, good text handling, easy fixtures.
- Pick: TypeScript. Reason: the MCP SDK is most mature there, drizzle gives typed migrations for either data option, and the project is meant to be read by the Yogurt maintainers. A Python port of the parser stays cheap, because the contract tests (section 7) are language-neutral.

## 6. Prototype: smallest end-to-end test (workstation-a + workstation-b)
Setup, done by the owner once
1. workstation-a: Yogurt Settings > Backup export folder = SMB share `hub-in/workstation-a`. workstation-b: same with `hub-in/workstation-b`.
2. workstation-b: Yogurt AppImage running, Settings > AI apps on, "Let AI apps make changes" on; relay exposed via the existing mcp-proxy pattern (a second URL on workstation-b or its own proxy).
3. Hub: empty Postgres database, one config file listing machines, folders and relay URLs.

Steps and pass checks
1. On workstation-a create or import one short synthetic meeting (3 lines, title "Hub test 1"). Wait up to 60 s. Pass: file appears in `hub-in/workstation-a`.
2. Run the ingester once. Pass: one meeting row, one origin row, 3 transcript lines, hash stored.
3. Run the pusher once for workstation-b. Pass: workstation-b's Yogurt lists "Hub test 1" in folder "Hub copies", transcript has 3 lines; the call returns an id.
4. Re-run the pusher. Pass: no second meeting on workstation-b (source_id idempotence).
5. Wait for workstation-b's export of the copy (4 s to 60 s). Run the ingester. Pass: row count still 1, the copy is linked as a second origin, nothing is pushed back to workstation-a.
6. On workstation-b edit the copy's summary. Wait for export, ingest, push to workstation-a. Pass: workstation-a's own meeting shows the new summary and nothing returns to workstation-b.
7. Stop the workstation-b app, run the pusher. Pass: job stays queued with a clear error, no data lost. Start the app, run again, it completes.

## 7. Test strategy
- Contract tests on the export format. Synthetic fixtures only (invented people, "example.test" emails), covering: full front matter, no `end`, no event-title, quoted titles, `folders` with several names, a summary present or absent, `## My notes`, long transcripts, and an older `start` key. A parser version tag fails the build when a fixture stops parsing.
- Fixtures are generated from a documented template, not copied from real meetings. CI check: grep fixtures for real-looking emails and fail.
- Fake MCP server: a tiny process speaking the same tool names. It records calls, enforces the 50 meeting, 20k line and 2 MB limits, source_id idempotence, and a switch that simulates "changes not allowed" and "app not running". Pusher tests assert on the recorded calls, including full-list `set_custom_words`.
- Loop test: feed the ingester a copy exported with a new id and assert no new meeting row.
- One manual smoke run (section 6) before each release, since Yogurt ships about twice a day.

## 8. Risks
- Format churn: front matter is shared with the Obsidian plugin, which helps, but keys and headings (`## My notes`, `## Transcript`) are translated with `t()`, so headings may be localised. Parse by structure and tolerate unknown keys. Pin the tested Yogurt version in the README.
- Allow-changes switch: with it off every push fails. Detect and report it, do not retry hard.
- The loop: depends on the marker surviving. See section 4 for the fallback key. Worst case is a duplicate row, never data loss.
- App must be running: queue pushes, retry with backoff. Auto-export needs the app too, so a closed app on both sides delays, not breaks.
- Duplicate cross-machine copies if two machines record the same call: soft key flags them, merge is a manual choice.
- workstation-b memory (11 GB, about 4.5 GB free): no notes LLM is needed for sync, since import with a given summary does not use it (importMeeting.ts:140 only checks `notesReady` when `write_summary` is set). But README says Yogurt "downloads the notes models selected for your computer" after speech setup, and `setup.ts` starts a background notes download; I found no setting to skip it. So the 4.9 GB file download and a model load on first use are likely. Not verified at runtime. Prototype check: watch RAM and disk on workstation-b during step 3, and never set `write_summary` there.
- Meeting data in the hub is personal data. The hub binds to the LAN only and has no auth in v1; the owner should confirm that is acceptable.

## 9. Open questions for the owner
1. Data model: option (a) or (b)? And should the hub keep old summary revisions?
2. Marker: folder only, or folder plus a `hub-origin` line in my_notes? The line is robust but visible in the notes.
3. Should edits on a copy flow back to the origin machine (section 4 says yes if newer), or should the origin always win?
4. Does the hub run on the homelab (Postgres side) or on workstation-a? It must reach both SMB folders and both relays.
5. Which repo name and licence for the public project (MIT to match Yogurt)?

## Adapters (owner, 15/12)
verbatim is not tied to Yogurt. Each source tool gets an adapter that turns its Markdown export into one common meeting shape, and back into its import calls where the tool has them.
First adapter: Yogurt (folder export in, MCP import out). Second: Zoom transcript export (in only).

## Impromptu calls (owner, 15/12)
Calls with no calendar event (a Meet link opened on the spot) must be stored like any other. Yogurt's export then carries only yogurt-id and folders. The adapter fills the rest: date and start time from the file name, end from the last turn's offset, title from the file name, attendees from the speaker labels.

## Round trip (owner, 15/12)
Ingest and sync must work in both directions: `render(parse(md)) == md`, byte for byte, for every file.
- The meeting JSON keeps everything the Markdown holds: front matter key order and quoting, summary sections as written, blank lines and paragraph breaks inside a turn, the timestamp style (`m:ss` or `h:mm:ss`), the final newline. Anything the parser does not understand goes to a pass-through field, never dropped.
- Ingest runs parse then render; a hash mismatch stores the raw file, marks the meeting "not round-trippable" and shows it, never a silent loss.
- Sync check: Yogurt's import takes lines, and the target machine re-exports its own Markdown. That export, minus its new yogurt-id and folders, must render equal to the origin. A mismatch stops the sync for that meeting.
- `end_ms` is not in the Markdown: it is the next turn's start (last turn: file end). `m:ss` resolves to the second, which survives the trip because Yogurt writes the same form back.
- Tests: synthetic fixtures (multi-paragraph turns, hour-long calls, missing header fields, unusual characters). A local, never-committed check parses and renders every real exported file and compares hashes only.

Correction to "Impromptu calls": on an impromptu call the speaker labels are only "You" and "Them", so attendees cannot come from them. The attendee list stays empty until Yogurt links a calendar event or the owner names attendees in Yogurt.

## Generic sources (owner, 15/12)
verbatim is source-neutral. Yogurt is only the first adapter; Zoom was an example, as are Granola or a local whisper transcript. The first implementation ships the Yogurt adapter only.
- Columns are neutral: `source_machine`, `source_id` (the tool's own id; for tools without one, a hash of the file path), `format` (an open adapter name such as `yogurt-md`, not an enum).
- Adapter contract: `detect(file)`, `parse(source_text)` to the common fields (started_at, title, attendees, transcript lines), and optional `export(meeting)` for tools that accept imports. Tools without import are read-only sources.
- No source-specific column, table or branch outside the adapter.

## Data model: decided (owner, 15/12)
Replaces options (a)/(b) in section 3.
- `meeting`: `id` uuid; `source_machine`, `source_id` (unique together); `source_text` (the file as it arrived, the truth, never changed); `format` (open adapter name); `source_path`; `content_hash` (sha256 of source_text).
  Derived, written only by ingest and only from source_text: `transcript` JSONB `[{speaker, start_ms, end_ms, text}]` with the tool's own speaker labels; `parser_version`; `round_trip_ok`; `started_at`, `ended_at`, `title`, `attendees` JSONB, `summary_md`, `my_notes_md`.
  `speakers` JSONB: label to name. "You"/"Me" fill in from the machine owner in config; others from calendar attendees when exactly two people, else set by hand on the page; unknown labels stay as they are.
  `fts` generated tsvector (title, summary, notes, transcript text, speaker names), GIN index. `first_seen_at`, `updated_at`.
- `meeting_version`: `meeting_id`, `content_hash`, `seen_at`, `size_bytes`; a row only when the hash changes. No text copies.
- `push_state` (slice 3): `meeting_id`, `target_machine`, `pushed_hash`, `pushed_at`, `target_id`.
- Writes only on a hash change. Parser change: bump parser_version, re-derive all rows from source_text. No per-line table; a chunk table later only for a real use, derived from source_text.
- Limit: a "Them" label can be several people; only a diarizing source can split it. No person table until needed (owner decides).

## Stack, host, licence: decided (owner, 15/12)
- Language: TypeScript (Hono + drizzle), as section 5's pick.
- Host: a new small container on the homelab, next to the shared transcripts folder and Postgres, always on. Name and sizing from the homelab owner's options, picked by the owner.
- Licence: MIT (LICENSE, copyright "the verbatim contributors").

## Database connection: configurable (owner, 15/12)
- The code never names a database host. It reads one `DATABASE_URL` (a standard Postgres connection string) from the environment or a config file, so any Postgres 14+ works: a shared server, a local one, or a container.
- The first install uses a new database on an existing shared Postgres, so its backups cover verbatim too.

## Build notes (slice 1, round 1)
- Search: a generated column cannot read inside the transcript JSON, so ingest fills a `search_text` column and `fts` is generated from it plus title, summary and notes (`simple` text-search config, language-neutral).
- A file with no source id gets one from a hash of its path; `speakers` starts empty until names are set.

## Login: decided (owner, 15/12)
- Registration as in most self-hosted apps: the first account becomes admin; then registration is closed by default and the admin invites with a one-time link or opens it for a while.
- Passwords hashed with scrypt (built into Node), short lockout after repeated failures; sessions in a secure cookie, stored in Postgres; cross-site request protection on forms.
- No email: the admin resets a password from the command line. Every page and the search API sit behind the login; only the health check stays open.
- A sign-in through an outside identity provider can be added later as a second method, linked by email, without changing the users table.

## Who sees which meetings: decided (owner, 15/12)
- For now every logged-in user sees every meeting. Personas, per-tool handles and meeting owners come later, one change at a time.
- Note for later: Yogurt has no account or user id. The microphone side is always "You", other speakers are the names the call window showed, and only calendar meetings carry attendee emails. The export folder is the only owner signal that works for every file.

## Build notes (login)
- Where the design left room: sessions last 30 days (`SESSION_DAYS`, fixed, not extended by use); five failed logins in a row lock an account for 15 minutes and the count restarts after the lock; an invite is valid 7 days; the open-registration window is 24 hours; the minimum password length is 10.
- Passwords: scrypt (N=16384, r=8, p=1) with a random 16-byte salt, stored as one string that names its own parameters. A login for an unknown name still runs a hash, so the time does not give the name away.
- Sessions and invites: the cookie and the invite link carry a random 32-byte token; the database keeps only its sha256. The session cookie is `verbatim_session` (HttpOnly, SameSite=Lax, Secure unless `COOKIE_SECURE=false`).
- Cross-site protection: every POST must carry a form token, and a POST whose Origin header names another site is refused. Logged-in forms use a token derived from the session token; login and register use a random cookie that must match the hidden field.
- Users keep a nullable `email` column, unused for now, for a later outside sign-in.
- `reset-password` also deletes that user's sessions. `/admin` stays on the same page after creating an invite, because the link is shown only once.
- Demo mode (`npm run demo`) skips the login, since its database is in memory.

## Build notes (slice 2)
- Owner decision 15/12: the transcripts folder is `transcripts/<machine>/<user>/<files...>`, any depth below the user. A file directly under a machine folder has that machine and no user; a file at the top uses `MACHINE_NAME` and no user. Folder names are used as-is (trimmed); dot-folders are skipped. This replaces the earlier `MACHINE_FOLDERS` setting. A more robust source model is parked; machine and user will later be tied to personas.
- `meeting.source_user` is nullable and is updated on re-ingest when it changes, so a file moved to another user folder on the same machine keeps its meeting. Meetings stay unique on (machine, Yogurt id), so the same id on two machines gives two meetings.
- The meeting list and the meeting page show "machine · user" at the end of the small grey line, or "unsorted" when the user is null. Search is unchanged.

## Slice 3: verbatim-sync (owner, 15/12)
Plan approved 15/12. It replaces the share-back draft in section 4.

What it is
- verbatim-sync runs on each machine.
- A core: hub URL, token, a memory of sent fingerprints, a run-once command and a 5-minute timer.
- Connectors plug into the core.

Two layers, kept apart
- Format: how a text is parsed, for example `yogurt-md`. It lives in src/adapters.
- Connector: where meetings come from.
- First connector: `yogurt-mcp`.
- A generic folder connector (Whisper recordings, unsupported apps that export) is parked for its own planning. Likely the next connector.

Identity comes from the token
- Each source row is tool + machine + person, created on the admin page.
- The token is shown once, stored as a hash, and can be revoked.
- The folder path no longer decides anything.
- The shared transcripts folder retires once the connector works.
- Decided (owner, 16/12): the hub's shared-folder import is retired on the live hub; TRANSCRIPTS_DIR is optional.

Yogurt MCP facts (read from Yogurt's source, 15/12)
- Read tools need the app's "AI apps" setting on.
- Correction (step 1 check): `export_meeting` does not return the auto-export file. It has no front matter, no yogurt-id, no folders and no own-notes section. How the connector stores a meeting is open (owner decides).
- Decided (owner, 16/12): the Yogurt connector stores Yogurt's own record as the original: the MCP's meeting and transcript replies, kept as they arrived in `source_text`, read by a new format adapter. Not the export file, and never text we rebuild.
- Decided (owner, 16/12): when one meeting arrives first as an exported file and later as Yogurt's record, the newer original replaces the older one. `meeting_version` keeps only the old hash, no text copy.
- `list_meetings` has no changed-since. Each run sends new ids and re-checks the last 14 days by fingerprint.
- Imported meetings are listed with `imported:true` and are skipped. This is the loop guard.
- `import_meetings` dedupes on `source_id`, max 50 meetings per call.
- The MCP is reachable only on the machine itself (local socket, no accounts).

Steps
1. Check unknowns: does import need the "make changes" setting; does the MCP helper run with no window.
   Result: import needs both "AI apps" and "Let AI apps make changes". Clients may talk to the local socket directly (one JSON-RPC message per line, no auth beyond file permissions). Yogurt must already run in a logged-in desktop session; the sync never launches it (the helper's hidden launch likely needs a display).
2. Hub sources table, admin create and revoke, existing meetings linked to sources.
3. Hub receive endpoint: token to source; format, tool id, text; same ingest. Test first, synthetic.
4. Sync core.
5. Yogurt connector, tests against a fake MCP server.
6. Live test on one workstation.
7. A second workstation.
8. The way back (slice 3b): "what's new for you" endpoint, `import_meetings`, `push_state`.
