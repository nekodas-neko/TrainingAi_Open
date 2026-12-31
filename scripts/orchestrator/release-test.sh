#!/bin/bash
# release-test.sh <full sha>
# The release test without a phone: a clean checkout of exactly that commit, a new local database with
# every migration, then rules, types, lint and both test suites. Takes about 15 minutes on 4 cores.
# Ship only that commit, and merge nothing in between. Needs local Postgres (set PGPORT if not 5433) and its client tools.
# Prints one line per step and exits 1 if any step failed. Logs stay in the folder it prints.
set -uo pipefail
SHA=${1:?usage: release-test.sh <full sha>}
REPO=$(git rev-parse --show-toplevel)
WORK=$(mktemp -d "${TMPDIR:-/tmp}/release-test.XXXXXX")
TREE=$WORK/tree
PORT=${PGPORT:-5433}
DB=reltest_${SHA:0:9}
URL=postgresql://postgres:postgres@localhost:$PORT/$DB
export PGPASSWORD=postgres
unset GOOGLE_GENERATIVE_AI_API_KEY RUN_LIVE_AI_TESTS DATABASE_URL LOCAL_DATABASE_URL
echo "logs: $WORK"
git -C "$REPO" fetch -q origin main
git -C "$REPO" worktree add -q --detach "$TREE" "$SHA" || exit 1
cleanup() {
  git -C "$REPO" worktree remove --force "$TREE"
  dropdb -h localhost -p "$PORT" -U postgres --if-exists "$DB"
}
trap cleanup EXIT
step() { # step <name> <folder> <command...>
  local name=$1 dir=$2; shift 2
  (cd "$dir" && "$@") > "$WORK/$name.log" 2>&1
  local code=$?
  echo "$name exit $code" | tee -a "$WORK/result.txt"
  return $code
}
step install "$TREE" pnpm install --frozen-lockfile --prefer-offline --ignore-scripts || exit 1
step install-mobile "$TREE/mobile" pnpm install --frozen-lockfile --prefer-offline --ignore-scripts || exit 1
dropdb -h localhost -p "$PORT" -U postgres --if-exists "$DB"
createdb -h localhost -p "$PORT" -U postgres "$DB" || exit 1
step migrate "$TREE" env DATABASE_URL="$URL" LOCAL_DATABASE_URL="$URL" node scripts/local-db/migrate.js || exit 1
step rules "$TREE" pnpm check:rules &
step typecheck "$TREE" pnpm typecheck &
step typecheck-tests "$TREE" pnpm typecheck:tests &
wait
step lint "$TREE" pnpm lint &
step mobile-typecheck "$TREE/mobile" pnpm typecheck &
step mobile-lint "$TREE/mobile" pnpm lint &
wait
step mobile-tests "$TREE/mobile" pnpm test
step tests "$TREE" env DATABASE_URL="$URL" pnpm test
echo "tested $(git -C "$TREE" rev-parse HEAD)"
if grep -vq 'exit 0$' "$WORK/result.txt"; then echo 'RELEASE TEST FAILED'; exit 1; fi
echo 'RELEASE TEST PASSED'
