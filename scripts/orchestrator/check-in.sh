#!/bin/bash
# check-in.sh [<since, ISO time>]      default: 24 hours ago
# What changed and what broke: main, issues, phone results (#2354, #5326), red checks on scheduled runs,
# server faults, failed AI calls and in-app reports. Reads only.
# The production part needs CLAUDE_DB_QUERY_SECRET in the environment and is skipped without it.
set -uo pipefail
R=repos/nekodas-neko/TrainingAi_Open
HERE=$(cd "$(dirname "$0")" && pwd)
SINCE=${1:-$(date -u -d '24 hours ago' +%Y-%m-%dT%H:%M:%SZ 2>/dev/null || date -u -v-24H +%Y-%m-%dT%H:%M:%SZ)}
echo "== since $SINCE"
gh api "$R/commits/main" --jq '"main \(.sha[0:9]) \(.commit.message | split("\n")[0])"'
curl -fsS -m 20 https://trainingai-production.up.railway.app/api/version || echo 'production did not answer'
echo; echo '== issues and pull requests that changed'
gh api "$R/issues?state=all&since=$SINCE&per_page=100" --jq '.[] | "\(.number) \(.state) \(.title)"'
for n in 2354 5326; do
  echo "== new comments on #$n"
  gh api "$R/issues/$n/comments?per_page=100&since=$SINCE" --jq '.[] | "\(.created_at) \(.body[0:1500])"'
done
echo '== last scheduled runs'
for w in ci.yml db-backup.yml; do
  gh api "$R/actions/workflows/$w/runs?event=schedule&per_page=2" --jq '.workflow_runs[] | "\(.name) \(.created_at) \(.conclusion)"'
done
[ -n "${CLAUDE_DB_QUERY_SECRET:-}" ] || { echo '== production reads skipped: no CLAUDE_DB_QUERY_SECRET'; exit 0; }
read_db() { bash "$HERE/prod-read.sh" "$1"; sleep 2; }
T="'$SINCE'::timestamptz"
echo '== server faults (every account, counts only)'
read_db "SELECT whose, source, method, path, sum(faults) AS faults, max(hour) AS latest_hour FROM claude_ro.error_event_counts WHERE hour >= date_trunc('hour', $T) GROUP BY 1,2,3,4 ORDER BY faults DESC LIMIT 30"
echo '== AI calls'
read_db "SELECT ok, outcome, count(*) FROM claude_ro.ai_call_log WHERE created_at > $T GROUP BY 1,2"
echo '== in-app reports'
read_db "SELECT id, type, title, created_at, screenshot_bytes FROM claude_ro.feedback_submissions WHERE created_at > $T ORDER BY created_at DESC LIMIT 25"
