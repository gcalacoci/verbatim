# verbatim

A self-hosted transcript hub: every meeting, verbatim, kept at home.
Collects meeting transcripts from tools like Yogurt and Zoom through adapters. Early design: see docs/design.md.

## Run it

Needs Node 22+ and a Postgres 14+ database.

Settings come from the environment, or from a JSON file named by `VERBATIM_CONFIG`
(keys `databaseUrl`, `transcriptsDir`, `machineName`, `port`, `scanIntervalSeconds`). The environment wins.

| Variable | Meaning | Default |
| --- | --- | --- |
| `DATABASE_URL` | Postgres connection string | required |
| `TRANSCRIPTS_DIR` | Folder of exported transcripts, scanned recursively | required for `scan` and `serve` |
| `MACHINE_NAME` | Label stored with every meeting from this folder | required for `scan` and `serve` |
| `PORT` | Web server port | 3000 |
| `SCAN_INTERVAL_SECONDS` | Seconds between folder scans | 60 |

```
npm install
npm run build
node dist/main.js migrate   # create or update the tables
node dist/main.js scan      # one scan, prints counts as JSON
node dist/main.js serve     # migrate, then web server plus a scan every interval
```

The web page lists meetings and searches them; `/api/search?q=` returns JSON and `/healthz` reports the count.
