#!/bin/bash
# premerge.sh <pr>
# Run before every merge. Prints the PR's head sha and merge state, and every issue GitHub would close
# from its title, body and commit messages. Exits 1 when the body holds a closing word that is not a
# plain "Closes #N" line: "fixes #N" inside a sentence has closed the wrong issue twice.
set -euo pipefail
R=repos/nekodas-neko/TrainingAi_Open
PR=${1:?usage: premerge.sh <pr>}
WORDS='\b(close[sd]?|fix(e[sd])?|resolve[sd]?):?[[:space:]]+(([A-Za-z0-9_.-]+/[A-Za-z0-9_.-]+)?#|https://github\.com/[^[:space:]]+/(issues|pull)/)[0-9]+'
{
  gh api "$R/pulls/$PR" --jq '.title, (.body // "")'
  gh api "$R/pulls/$PR/commits?per_page=100" --jq '.[].commit.message'
} | { grep -oiE "$WORDS" || true; } | sort | uniq -c
gh api "$R/pulls/$PR" --jq '[.head.sha, .mergeable_state, .mergeable] | @tsv'
bad=$(gh api "$R/pulls/$PR" --jq '.body // ""' | tr -d '\r' | { grep -iE "$WORDS" || true; } | { grep -vE '^Closes #[0-9]+$' || true; })
if [ -n "$bad" ]; then
  echo "STOP: reword the PR body first -> $bad"
  exit 1
fi
