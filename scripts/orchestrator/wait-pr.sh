#!/usr/bin/env bash
# Wait for builder PRs to finish CI.
#   wait-pr.sh <pr>:<old-head-sha> ...   exits when that PR's head has moved off <old-head-sha>
#                                        (use "none" to accept the current head) and every check is done
#   NEWABOVE=<n> wait-pr.sh              also exits when any open, non-draft PR numbered above <n>
#                                        has finished its checks (SEEN="<n> <n>" skips some)
#   ROUNDS=<minutes>                     how long to poll (default 90)
# Prints "READY ..." or "NEW PR READY ...", then one "NOT GREEN: <check> <conclusion>" line per failure.
R=repos/nekodas-neko/TrainingAi_Open
checks_done() { # $1 sha -> prints "total pending"
  gh api "$R/commits/$1/check-runs?per_page=100" \
    --jq '"\(.check_runs | length) \([.check_runs[] | select(.status!="completed")] | length)"'
}
not_green() {
  gh api "$R/commits/$1/check-runs?per_page=100" \
    --jq '.check_runs[] | select(.conclusion!="success" and .conclusion!="skipped") | "NOT GREEN: \(.name) \(.conclusion)"'
}
for _ in $(seq 1 "${ROUNDS:-90}"); do
  for spec in "$@"; do
    pr=${spec%%:*}; old=${spec##*:}
    sha=$(gh api "$R/pulls/$pr" --jq '.head.sha' 2>/dev/null)
    if [ -n "$sha" ] && [ "$sha" != "$old" ]; then
      read -r tot pend <<<"$(checks_done "$sha")"
      if [ "${tot:-0}" -ge 10 ] && [ "$pend" = "0" ]; then echo "READY pr=$pr head=$sha total=$tot"; not_green "$sha"; exit 0; fi
    fi
  done
  if [ -n "$NEWABOVE" ]; then
    for n in $(gh api "$R/pulls?state=open&per_page=30" --jq ".[] | select(.number > $NEWABOVE and .draft==false) | .number"); do
      echo " $SEEN " | grep -q " $n " && continue
      sha=$(gh api "$R/pulls/$n" --jq '.head.sha')
      read -r tot pend <<<"$(checks_done "$sha")"
      if [ "${tot:-0}" -ge 10 ] && [ "$pend" = "0" ]; then
        echo "NEW PR READY pr=$n head=$sha total=$tot :: $(gh api "$R/pulls/$n" --jq .title)"; not_green "$sha"; exit 0
      fi
    done
  fi
  sleep 60
done
echo TIMEOUT
