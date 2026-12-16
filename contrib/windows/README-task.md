# Run verbatim-sync every 5 minutes on Windows

Yogurt must be running for the yogurt-mcp connector to find its pipe. The task runs as the logged-in user, only while that user is logged on, so it can read the user's own profile.

1. Build once: `npm run build`, so that `dist\sync\cli.js` exists.
2. Put the sync config at `%APPDATA%\verbatim-sync\config.json`.
3. Open Task Scheduler and choose Create Task (not Basic Task).
4. General: name it `verbatim-sync`, pick "Run only when user is logged on", leave "Run with highest privileges" off.
5. Triggers: New, "On a schedule", Daily, then "Repeat task every 5 minutes" for a duration of "Indefinitely".
6. Actions: New, "Start a program". Program: the full path to `node.exe`. Arguments: `<path>\dist\sync\cli.js run --once`. Start in: `<path>`.
7. Settings: tick "Do not start a new instance" for "If the task is already running".

One-line equivalent, run in a normal (not elevated) Command Prompt:

```
schtasks /Create /TN verbatim-sync /SC MINUTE /MO 5 /IT /TR "\"C:\Program Files\nodejs\node.exe\" \"<path>\dist\sync\cli.js\" run --once"
```

`/IT` makes it run only when the user is logged on. State is kept in `%LOCALAPPDATA%\verbatim-sync\state.json`.
