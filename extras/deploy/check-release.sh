#!/usr/bin/env bash
# Says whether a commit may enter release (E23): it is in main, merging it gives exactly its files, and development has it now.
# Usage: extras/deploy/check-release.sh [<commit>], by default the last commit of main. It reads origin/main, origin/release and
# origin/deployed/dev, so run "git fetch origin" before. It changes nothing and needs no network. Must work with Bash 3.2 and
# Git 2.38.
set -euo pipefail

# With a CDPATH of the person, cd could go to another folder.
unset CDPATH
cd "$(dirname "$0")/../.."

main=refs/remotes/origin/main
release=refs/remotes/origin/release
development=refs/remotes/origin/deployed/dev
images=deploy/overlays/dev/images/kustomization.yaml
correct='See "Correct release" in prueba/especificacion/stories/E23.md.'

# The names of files as they are, also with letters that are not English.
git() { command git -c core.quotePath=false "$@"; }

# Every exit 1 comes through here: the error output, and nothing on the normal one.
refused() {
  printf 'Refused: %s\n' "$1" >&2
  shift
  if [ "$#" -gt 0 ]; then printf '%s\n' "$@" >&2; fi
  exit 1
}
# An error of Git is not an answer. Its message is above this one.
failed() {
  refused "Git could not compare ${commit:-the commit} with release. It needs Git 2.38 or later."
}

for branch in main release deployed/dev; do
  status=0
  git rev-parse --verify --quiet "refs/remotes/origin/$branch^{commit}" >/dev/null || status=$?
  case $status in
    0) ;;
    1)
      first_run=''
      if [ "$branch" = deployed/dev ]; then first_run=' If GitHub does not have it either, wait for the first run of main.'; fi
      refused "there is no origin/$branch. Run git fetch origin.$first_run"
      ;;
    *) failed ;;
  esac
done

# Only a missing argument means main: an empty one is what GitHub would give without a commit.
argument=${1-$main}
status=0
commit=$(git rev-parse --verify --quiet --end-of-options "$argument^{commit}") || status=$?
case $status in
  0) ;;
  1) refused "'$argument' is not in main: this copy of the repository does not have it." "Run git fetch origin, and look at the SHA." ;;
  *) failed ;;
esac

status=0
git merge-base --is-ancestor "$commit" "$main" || status=$?
case $status in
  0) ;;
  1) refused "$commit is not in main" "Merge it into main first. Then open a pull request from main, not from this branch." ;;
  *) failed ;;
esac

# The first line is the tree of the merge. The exit code 1 says that there is a conflict.
status=0
merged=$(git merge-tree --write-tree --no-messages "$release" "$commit") || status=$?
case $status in
  0) ;;
  1) refused "$commit has a conflict with release." "$correct" ;;
  *) failed ;;
esac
different=$(git diff-tree -r --name-only --no-renames "$commit" "${merged%%$'\n'*}") || failed
if [ -n "$different" ]; then
  # Only chooses the advice, so an error of Git here counts as "no".
  if git merge-base --is-ancestor "$commit" "$release" 2>/dev/null; then
    later='release already has this commit, and something after it. A later release: there is nothing to do, and to go back'
    later+=' use "Roll back" in extras/deploy/README.md. A revert or another change in release:'
    different+=$'\n'$later
  fi
  refused "release would not have exactly the files of $commit:" "$different" "$correct"
fi

# The three images that deployed/dev names now, not at some moment.
entry=$(git ls-tree "$development" -- "$images") || failed
tags=''
if [ -n "$entry" ]; then
  file=$(git cat-file blob "$development:$images") || failed
  # A comment is not part of the tag.
  tags=$(printf '%s\n' "$file" | sed -n -e 's/[[:space:]]#.*//' -e 's/^[[:space:]]*newTag:[[:space:]]*//p' | sed 's/[[:space:]]*$//')
fi
right=main-$commit
if [ "$tags" != "$right"$'\n'"$right"$'\n'"$right" ]; then
  shown=${tags//$'\n'/ }
  missing="deployed/dev does not have $commit now. It has: ${shown:-no version}"
  # Whether development went on. It only chooses the advice, so an error of Git counts as "no".
  now=${tags%%$'\n'*}
  form='^main-[0-9a-f]{40}$'
  if [[ $now =~ $form && $tags == "$now"$'\n'"$now"$'\n'"$now" ]] &&
    git merge-base --is-ancestor "${now#main-}" "$main" 2>/dev/null &&
    git merge-base --is-ancestor "$commit" "${now#main-}" 2>/dev/null; then
    refused "$missing" "Development already has a later commit of main. Waiting does not help: open a pull request from main."
  fi
  refused "$missing" \
    "Wait for the run of main, or repeat it if it failed. If a person took this version back, correct main and do not repeat it." \
    'Then "Re-run failed jobs" of the check on GitHub. On your machine, git fetch origin and this command again.'
fi

status=0
git merge-base --is-ancestor "$commit" "$release" || status=$?
case $status in
  0)
    echo "Nothing to release: release already has $commit."
    exit 0
    ;;
  1) ;;
  *) failed ;;
esac

# The merges of main, not the commits inside of them.
commits=$(git log --first-parent --no-show-signature --format='%h %s' "$release..$commit") || failed
# The files that release does not have. Without --no-renames, a new migration that is like a deleted file counts as moved.
migrations=$(git diff-tree -r --name-only --no-renames --diff-filter=A "$release" "$commit" -- \
  ':(top,glob)**/db/migration/**/V*.sql') || failed

printf '%s\n' "Commits of this release:" "$commits"
if [ -n "$migrations" ]; then
  printf '%s\n' "New migrations. A rollback does not undo a migration:" "$migrations"
fi
