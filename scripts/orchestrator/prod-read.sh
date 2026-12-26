#!/usr/bin/env bash
# prod-read.sh "<SELECT ...>": one read-only production query against the owner-scoped claude_ro
# views, printed as TSV. Needs CLAUDE_DB_QUERY_SECRET in the environment; never prints it.
# Every view but error_event_counts is row-scoped to the owner: a zero means none of the owner's. See docs/session-start-reads.md.
set -euo pipefail
: "${CLAUDE_DB_QUERY_SECRET:?set CLAUDE_DB_QUERY_SECRET (the owner issues it)}"
URL="${PROD_URL:-https://trainingai-production.up.railway.app}/api/admin/db-query"
python3 -I -c 'import json,sys; print(json.dumps({"sql": sys.argv[1]}))' "$1" |
  curl -sS -X POST "$URL" -H "Authorization: Bearer $CLAUDE_DB_QUERY_SECRET" \
    -H "Content-Type: application/json" --data-binary @- |
  python3 -I -c '
import json, sys
d = json.load(sys.stdin)
if "rows" not in d:
    print(d); sys.exit(1)
f = d.get("fields") or (list(d["rows"][0].keys()) if d["rows"] else [])
print("\t".join(f))
for r in d["rows"]:
    print("\t".join(str(r.get(k)) for k in f))
if d.get("truncated"):
    print("...TRUNCATED")
'
