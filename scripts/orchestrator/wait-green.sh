#!/usr/bin/env bash
# wait-green.sh <pr> [<pr> ...]: exits when one PR's current head has every check done and none
# failed, stable for two polls (so a check that is about to start is not missed).
R=repos/nekodas-neko/TrainingAi_Open
declare -A last
for _ in $(seq 1 "${ROUNDS:-100}"); do
  for n in "$@"; do
    H=$(gh api "$R/pulls/$n" --jq .head.sha 2>/dev/null) || continue
    st=$(gh api "$R/commits/$H/check-runs?per_page=100" \
      --jq '[.check_runs[] | (.conclusion // .status)] | group_by(.) | map("\(.[0]):\(length)") | join(",")' 2>/dev/null)
    case "$st" in
      *in_progress*|*queued*|*failure*|*cancelled*|"") last[$n]="" ;;
      *) if [ "${last[$n]}" = "$H" ]; then echo "GREEN pr=$n head=$H $st $(date -u +%H:%MZ)"; exit 0; fi; last[$n]="$H" ;;
    esac
  done
  sleep 60
done
echo "TIMEOUT $(date -u +%H:%MZ)"
