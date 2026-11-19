# Manual console check (Windows)

`node --test` cannot give the prompt code a real console. This pair does: `tty-inject.ps1` starts `tty-probe.mjs`
in its own minimized console window and writes key events into that console's input buffer (no focus change),
including one line typed while the probe is busy. Run after any change to `src/prompt.mjs`:

    powershell -NoProfile -ExecutionPolicy Bypass -File test-support\manual\tty-inject.ps1 -Out <result.json>

Expected result file: steps q1=1, q2=12, pw=secret, q3=after, q4=quick and "done": true. The line `TYPEAHEAD`
must not appear as an answer.
