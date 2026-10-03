# Release-gate follow-up, 2026-09-28

Based on PR #255 head 0ea5b8660e929e18a26148d54b5516002ed5808f.

- Preserve the existing per-repetition freeze check and report the maximum long task (not median).
- Fail every timed-out search repetition, even when the other two would produce a passing median.
- A rejected CDP memory-pressure command now fails visibly instead of silently skipping the pressure scenario.
- Detail-gap success requires an explicit unavailable/load-error marker, absence of the hidden product, the correct control product and verified fallback conditions. A wrong product, generic error or missing control cannot count as fixed.
- Three unit tests cover failing and passing verdicts and pressure-command outcomes. They run before browser self-tests.
- The static-removal self-test expects detail GAP-1 to remain inconclusive and search GAP-2 to demonstrate removal plus its control on the existing PR255 build. This is not a claim that removing a fixture fixes the application.

Validation: three verdict tests pass; scripts parse. Browser long-task and memory self-tests were attempted but failed at Chromium launch (`socket() failed: Operation not permitted`), before either deliberate failure scenario could execute. No browser gate pass, Android pass, or new Actions run is claimed. Run the deliberate-failure and corrected scenarios on a browser-enabled CI runner with skip_upload=true before merge. Existing known-gap probes will require reevaluation if catalog PR258 lands.

No workflow change, threshold relaxation, merge, deployment or Play upload is included in this follow-up.
