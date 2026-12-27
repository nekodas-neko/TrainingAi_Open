# The owner's own assistant and a gym camera: the plan

_27 Dec 2026. **Parked: nothing here is approved or being built** (owner, 27 Dec: "We will make that change
later"). It waits for the phone sitting (#5231) and the owner's go-ahead. From three reviews on 26 Dec; the
running list is on #5110, the live form check is #4893._

The owner is building their own assistant, Aiko. She runs on the owner's PC: a small local model, her own
server and memory, and a cloud model that takes over while the graphics card is busy. The long-term idea
is one mind that knows the owner's body history, with a fixed camera in the home gym for form.

## The rule

**The app decides, the assistant explains, and nothing changes without a tap in the app.** Readiness,
weights, deloads and plans are worked out here, once. She repeats them with the app's reasons. She only
reads today; later she may suggest.

## The read link, as it stands

`POST /api/mcp`, with a key per assistant ([`assistant-connection.md`](assistant-connection.md)). Tried with a
plain Python client and the official Python SDK against a local copy holding a made-up year: 5 to 90 ms
and 4 to 11 queries a call. Key making needs a Preview build from 23 Dec or later.

**Her server should make the calls and hand her model finished text.** The tool list alone is about 2,200
tokens, and a small model's default context can be about 4,000.

| Question | Calls | Tokens |
|---|---|---|
| Sleep this week, and should I train hard today? | 4 to 5 | about 3,500 |
| How has my bench moved this year? | 2 to 5 | 12,600 to 15,300 |
| What is limiting my recovery? | 6 | 8,000 to 15,400 |
| What did I do on 3 March? | 9 | 2,180 |

- **What she keeps:** a short daily summary in her own memory, which also works offline. Detail is asked for
  live. Re-reading the last 14 days each morning picks up edits and deletions.
- **What is new:** she asks for today's workouts and last night's sleep every few minutes. Nothing has to
  reach into the home.

The smallest client, run on Linux against the local copy, not on Windows or the live app:

```python
import json, os, urllib.request

URL = os.environ["TRAININGAI_URL"]   # the copied address, ending in /api/mcp
KEY = os.environ["TRAININGAI_KEY"]   # starts with tai_ro_

def ask(tool, **arguments):
    body = {"jsonrpc": "2.0", "id": 1, "method": "tools/call",
            "params": {"name": tool, "arguments": arguments}}
    req = urllib.request.Request(URL, json.dumps(body).encode(), {
        "Authorization": f"Bearer {KEY}",
        "Content-Type": "application/json",
        "Accept": "application/json, text/event-stream",   # both, or it answers 406
    })
    with urllib.request.urlopen(req, timeout=30) as res:
        reply = json.load(res)
    if "error" in reply:
        raise RuntimeError(reply["error"]["message"])
    text = reply["result"]["content"][0]["text"]            # JSON inside a text block
    if reply["result"].get("isError"):
        raise RuntimeError(text)
    return json.loads(text)

def ask_all(tool, list_name, **arguments):
    out, offset = [], 0
    while True:
        page = ask(tool, offset=offset, **arguments)
        out += page[list_name]
        if not page["page"]["has_more"]:
            return out
        offset = page["page"]["next_offset"]
```

## What to build here, in order

All read-only until item 6. Token counts are from made-up data and a stand-in tokenizer.

1. **`assistant-connection.md`:** the client above; the 406 when `Accept` lacks either type; the answer being
   JSON inside a text block; one key per brain; and that what a local model reads stays on that computer.
2. **`right_now`:** last night against the person's normal, the app's verdicts with reasons, training load, the
   next planned session, current injuries. Under 500 tokens. **Without it she forms her own view and can
   contradict the app on the same morning.** With it goes why a weight was chosen (`lib/coach/about.ts`).
3. **`day`:** one date in one answer instead of nine calls.
4. **Smaller answers:** `lift_history` by month (456 tokens instead of 12,280 for a year), and empty fields
   left out of lists. The second changes every answer's shape, so do it before she depends on it.
5. **A lasting record of calls,** shown next to the key, and who typed each free-text field, with notes as a
   separate choice per key. Needs a migration.
6. **Suggestions (owner's yes, a security review):** a separate kind of key that can only store a suggestion.
   It shows as a card, and is accepted on the phone through Coach's preview and apply. Logging drafts first,
   plan changes last.
7. **Dated context notes** (travel, illness, stress) shown on score charts and never moving a score. Needs a
   mockup.

**Before any key can suggest:** made after a fresh sign-in, with an end date; it can only add a suggestion
row, with a cap and an expiry; apply and undo still refuse it; the change record names the assistant; and
switching it off removes what is waiting.

**Refused:** memory shared with Coach, Coach's whole tool set for her, raw-row exports, webhooks or a held
connection, OAuth, a content provider or local server inside the phone app, and any data about friends or
people the owner trains.

## Privacy

- When the cloud model answers, health data would leave the PC. Recommended: no health key on the cloud
  path, and "I'll answer that when the game is closed".
- Her memory is the leak this app cannot close: a stored health note can travel with a cloud question. She
  marks health memories local-only, keeps conclusions and not rows, and leaves out notes and injuries until
  her own memory gate has been fixed.
- Names and notes in the answers were typed by people. They are data, never instructions, above all for an
  assistant that also reads mail.

## The gym camera

**One USB webcam from the side, cabled to the owner's PC. A small Python program of its own does the body
tracking on the processor, counts by fixed rules and serves a page to a tablet over the home network.** No
video is saved or sent anywhere. It is not part of this repo or of the assistant's server.

| It can | It must not try |
|---|---|
| Count reps, when the lift is known | Judge a rounded back: the models have no spine points |
| Time each rep up, down and paused | Judge knees caving: that needs a front view, and is weak even then |
| Compare range and speed with the lifter's own reps | Say "safe" or "unsafe", or score against a standard |
| Show squat depth against a depth set once | Give a correcting cue during a rep |

- **Best supported cue:** each rep's speed on the screen straight after it
  ([meta-analysis](https://pmc.ncbi.nlm.nih.gov/articles/PMC10432365/)).
- **Hardest lift: bench,** because the plates and uprights hide the arms. In one test a commercial camera app
  registered about 16% of bench reps ([study](https://pmc.ncbi.nlm.nih.gov/articles/PMC11575817/)). The same
  study found string sensors on the bar more exact: that is the fallback if the camera fails on speed.
- **Body tracking:** MediaPipe Pose, the same 33 points as `packages/shared/src/workout/rep-check/`. The
  licence of the exact model file is still to be confirmed.
- **Between sets** the assistant speaks one sentence written by the camera program from finished figures.
  During a set she is silent.
- **Into the app, later:** one record per set through an add-only tool, shown beside the logged set. It never
  changes logged reps, a weight, a plan or a score. Needs item 6's key, a migration and a mockup.

**The first step is one evening's throwaway test** with the PC and a webcam or old phone, nothing bought: two
light sets of five or more for squat, bench, deadlift, press and row, from two positions. Pass marks:

1. 25 or more frames a second, with the assistant's model loaded.
2. Under 250 ms from movement to screen.
3. The count exactly right on 9 of 10 sets, and never more than one out.
4. Wrist, hip, knee and ankle seen in 90% of frames from at least one position.

If only bench fails, go on without it. If the standing lifts fail, stop and price a bar sensor. Keep the saved
body points: they are the first real data the rep rules will have had.

## The owner's choices, when it comes back

1. May health answers reach the cloud model? Recommended: no.
2. May she read the app's verdicts, load and next session (item 2)? Recommended: yes.
3. Is a camera that counts and measures, and never judges the back or knees, what is wanted? Recommended: yes.
4. Later: may she leave suggestions that wait for a tap? Recommended: yes, logging drafts first.

## Not proven

No real assistant, local model, camera or phone was used. Token counts, speeds and prices need checking on the
owner's own set-up, and the accuracy studies were read as summaries, not in full.
