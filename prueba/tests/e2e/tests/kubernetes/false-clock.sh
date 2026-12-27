# Bash reads this before cluster.sh, by BASH_ENV: `sleep` waits a twentieth of the time, and SECONDS goes on as if it had waited all of
# it. The false Docker reads and moves the same clock, skipped.txt. So 60 s of the script are 60 s for every program, and few for the test.
sleep() {
  case ${1:-} in
    '' | *[!0-9]*) command sleep "$@" ;;
    *)
      local run hundredths all=0
      printf '%s %s\n' "$FAKE_RUN" "$(($1 * 95))" >>"$FAKE_STATE/skipped.txt"
      while read -r run hundredths; do
        [ "$run" != "$FAKE_RUN" ] || all=$((all + hundredths))
      done <"$FAKE_STATE/skipped.txt"
      SECONDS=$((SECONDS + all / 100 - ${false_clock_done:-0}))
      false_clock_done=$((all / 100))
      command sleep "$(printf '%d.%02d' $(($1 * 5 / 100)) $(($1 * 5 % 100)))"
      ;;
  esac
}
