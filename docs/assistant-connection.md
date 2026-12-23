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
- You can have five at a time, give one an end date, and switch any of them off.
- Switching a key off in the app is what ends it. Signing out, on the phone or in a browser, does not.
- Every key of your account also ends when your password is changed, when a Google or Apple sign-in
  takes over a password account, or when the account is switched off.

**To make a key,** open the native Android app (TrainingAi Preview) and go to **More → Data & Sync →
Connect an AI assistant**. The web app has no such screen. The next screen shows the key once, and
the address to give your assistant, each with a copy button.

## Claude Desktop

Claude Desktop sends a fixed key through a small bridge program,
[`mcp-remote`](https://www.npmjs.com/package/mcp-remote), which needs [Node.js](https://nodejs.org) 20.18.1 or newer on that computer. The bridge is made by
someone else and sees your key. In Claude Desktop open **Settings → Developer → Edit config** and add
this. If the file already has an `mcpServers` list, add only the `trainingai` entry to it.

```json
{
  "mcpServers": {
    "trainingai": {
      "command": "npx",
      "args": ["-y", "mcp-remote@0.19.0", "PASTE-THE-COPIED-ADDRESS-HERE", "--header", "Authorization:${TRAININGAI_AUTH}"],
      "env": { "TRAININGAI_AUTH": "Bearer tai_ro_YOUR_KEY" }
    }
  }
}
```

**Copy address** in the app gives the whole address, ending in `/api/mcp`: paste it as it is.

The number after `mcp-remote@` holds you to one version, so a later release of the bridge never
reads your key without you choosing it. 0.19.0 had no known security advisory in `npm audit` when
this page was written (December 2026). The smaller packages the bridge itself uses are not held to a
version. To update: see the newest version on the npm page linked above, check that no security
advisory is listed for it, then change the number and restart Claude Desktop.

Quit Claude Desktop completely (closing its window is not enough) and open it again. `trainingai` is
listed under **Settings → Developer** as running. Then ask it something such as:

- "How has my squat moved this year?"
- "How many sets a week have my legs had over the last three months?"
- "Has my sleep or my resting heart rate changed since the spring?"
- "What have I been eating on average each week, against my targets?"

This works for Claude Desktop on a computer. Claude in a browser and the Claude phone app sign in to a
connection a different way, which this app does not offer.

## Over plain HTTP

Each request is complete on its own; there is no session to open first.

```bash
curl PASTE-THE-COPIED-ADDRESS-HERE \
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

A key without **Body** is not given figures the app works out from your body weight: the volume of
bodyweight lifts (and any total that includes one), calories burned by an activity, and the
walk-test VO2 max.

It never returns your name or email address, sign-in details, keys, routes or places recorded with an
activity, photos, Coach chats, or anything belonging to another person. Notes you typed, and the
names of programs and their sessions, are returned as typed, apart from email addresses, so a place
or a person's name typed into one goes with it. That includes a program a trainer set up for you. A
set scheme that came from a trainer is given without the trainer's name.

## When it does not connect

- **A wrong or ended key, in Claude Desktop,** does not show as "401". The bridge takes the refusal
  to mean it should sign in another way, and fails with a message about JSON (such as
  `Unexpected token '<' … is not valid JSON`) or about registration. Check the key was pasted whole,
  and that it is still switched on in the app; if not, make a new one.
- **Over plain HTTP** every bad key is answered **401**: wrong, switched off, ended, expired, or the
  account switched off. It does not say which.
- **429**: too many requests; wait a minute. A key may make 60 a minute.
