# verbatim

A self-hosted transcript hub: every meeting, verbatim, kept at home.
Collects meeting transcripts from tools like Yogurt and Zoom through adapters. Early design: see docs/design.md.

## Run it

Needs Node 22+ and a Postgres 14+ database.

Settings come from the environment, or from a JSON file named by `VERBATIM_CONFIG`
(keys `databaseUrl`, `transcriptsDir`, `machineName`, `port`, `scanIntervalSeconds`, `displayTimezone`, `cookieSecure`, `sessionDays`). The environment wins.

The folder import is optional. The usual way meetings arrive is verbatim-sync; leave `TRANSCRIPTS_DIR` unset and `serve` runs without a folder scan.

| Variable | Meaning | Default |
| --- | --- | --- |
| `DATABASE_URL` | Postgres connection string | required |
| `TRANSCRIPTS_DIR` | Folder of exported transcripts, scanned recursively | optional; unset turns the folder scan off (`scan` then exits with an error) |
| `MACHINE_NAME` | Machine label for files placed directly in the top of `TRANSCRIPTS_DIR` | required only when `TRANSCRIPTS_DIR` is set |
| `PORT` | Web server port | 3000 |
| `SCAN_INTERVAL_SECONDS` | Seconds between folder scans | 60 |
| `DISPLAY_TIMEZONE` | Time zone for dates and times on the web page, e.g. `Europe/Rome` | UTC |
| `COOKIE_SECURE` | `true` or `false`. Login cookies carry the Secure flag, so browsers send them only over https. Set `false` only for plain http on a network you trust | true |
| `SESSION_DAYS` | How many days a login lasts (1 to 365) | 30 |

#### Folder layout

Organise the transcripts folder as `TRANSCRIPTS_DIR/<machine>/<user>/<files>`. The first folder is the machine and the second is the user; files can sit at any depth below the user folder. A file directly inside a machine folder has that machine and no user, and the page shows it as "unsorted". A file at the top of `TRANSCRIPTS_DIR` uses `MACHINE_NAME` and also shows as "unsorted". Folder names are used as they are, and folders that start with a dot are skipped. If a file moves to another user folder on the same machine, its meeting stays the same and only the user changes. The meeting list and page show "machine · user".

```
npm install
npm run build
node dist/main.js migrate   # create or update the tables
node dist/main.js scan      # one scan, prints counts as JSON
node dist/main.js serve     # migrate, then web server plus a scan every interval
node dist/main.js list-users                 # one line per account: name, role, created, lock
node dist/main.js reset-password <username>  # reads the new password from stdin, clears the lockout
```

### Accounts

Every page and `/api/search` need a login; only `/healthz` is open. The first account to register becomes the admin.
After that registration is closed. The admin (page `/admin`) creates a one-time invite link, valid for 7 days, or opens
registration for 24 hours and closes it again. Passwords are at least 10 characters. Five wrong passwords in a row lock
the account for 15 minutes.

There is no email: if someone forgets a password, run `reset-password` on the server. It asks for the new password
without echo on a terminal, or reads one line when piped (`printf '%s\n' "$PW" | node dist/main.js reset-password ana`).
It also ends that user's open sessions. If you serve the page over plain http, set `COOKIE_SECURE=false`, or the browser will not keep the login.

The web page lists meetings and searches them; `/api/search?q=` returns JSON and `/healthz` reports the count.

`npm run demo` starts the page on an in-memory database loaded with the synthetic test fixtures (`PORT` sets the port); add `?theme=dark` to force a theme there.
