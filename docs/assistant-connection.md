# Connecting your own AI assistant

Your assistant (Claude Desktop, or anything that speaks MCP) can read your training history through
one address, with a key you make. It can only read. It cannot change, add or delete anything.

**Before you connect:** whatever the assistant reads is sent to the company that runs that
assistant, under its terms, not this app's.

## The key

A key looks like `tai_ro_` followed by 43 characters. It is shown once, when it is made; the app
keeps only a fingerprint of it. Anyone holding it can read what it covers, so treat it like a
password.

- You choose what each key covers: Body, Training, Cardio, Sleep and recovery, Food, Injuries.
- You can have five at a time, give one an end date, and revoke any of them.
- Every key of your account ends when your password is changed, when a Google or Apple sign-in takes
  over a password account, or when the account is switched off. Signing out in a browser does not end
  them.

There is no screen for keys yet (that is the last part of #5019). Until then they are made with
`POST /api/assistant-keys` from a signed-in browser session.

## Claude Desktop

Claude Desktop sends a fixed key through a small bridge program,
[`mcp-remote`](https://www.npmjs.com/package/mcp-remote), which needs Node.js. The bridge is made by
someone else and sees your key. In Claude Desktop open **Settings → Developer → Edit config** and add:

```json
{
  "mcpServers": {
    "trainingai": {
      "command": "npx",
      "args": ["-y", "mcp-remote", "https://YOUR-APP-ADDRESS/api/mcp", "--header", "Authorization:${TRAININGAI_AUTH}"],
      "env": { "TRAININGAI_AUTH": "Bearer tai_ro_YOUR_KEY" }
    }
  }
}
```

Restart Claude Desktop, then ask it something such as "how has my squat moved this year?".

## Over plain HTTP

Each request is complete on its own; there is no session to open first.

```bash
curl https://YOUR-APP-ADDRESS/api/mcp \
  -H 'Authorization: Bearer tai_ro_YOUR_KEY' \
  -H 'Content-Type: application/json' \
  -H 'Accept: application/json, text/event-stream' \
  -d '{"jsonrpc":"2.0","id":1,"method":"tools/call","params":{"name":"workouts","arguments":{"limit":5}}}'
```

Send `"method":"tools/list"` for the tools this key has and the arguments each takes.

## What it can read

| Area | Tools |
|---|---|
| Every key | `profile`: age, sex, height, units, and the goals of the areas the key has |
| Body | `body_history`: weight, body composition, tape, DEXA, blood panels, measured metabolic rate |
| Training | `training_summary`, `workouts`, `lift_history`, `programs` |
| Cardio | `cardio_history`: activities, daily steps, fitness tests |
| Sleep and recovery | `sleep_and_recovery`: nights, HRV, resting heart rate, scores, body battery, mood log and check-ins |
| Food | `nutrition_totals`: daily, weekly and monthly totals, one day's foods, water, targets, supplements |
| Injuries | `injuries` |

Long ranges are answered a page at a time, and the answer says how to ask for the next. A figure that
is missing is `null` with a reason, never 0.

It never returns your name or email address, sign-in details, keys, routes or places recorded with an
activity, photos, Coach chats, or anything belonging to another person. Notes you typed are returned
as written, apart from email addresses, so a place or a name typed into a note goes with it.

## When it does not connect

- **401** is the answer for every bad key: wrong, revoked, ended, expired, or the account switched
  off. It does not say which.
- **429**: too many requests; wait a minute. A key may make 60 a minute.
