# Implementation Plan

- [x] 1. Write bug condition exploration test
  - **Property 1: Bug Condition** - Invalid UTF-8 in source files
  - **CRITICAL**: This test MUST FAIL on unfixed code - failure confirms the bug exists
  - **DO NOT attempt to fix the test or the code when it fails**
  - **NOTE**: This test encodes the expected behavior - it will validate the fix when it passes after implementation
  - **GOAL**: Surface counterexamples that demonstrate the bug exists
  - **Scoped PBT Approach**: The bug is deterministic, so scope the property to the concrete files: every file under `src`, `scripts`, `prisma` and `docs` must satisfy `NOT isBugCondition(X)`, that is `new TextDecoder("utf-8", { fatal: true })` decodes it
  - Create `scripts/utf8-sources.test.ts` (Vitest, following the layout of `scripts/seed-demo.test.ts`) that walks the four directories and collects each file that fails the fatal decode, with the byte offset and value of each invalid byte
  - Assert the collected list is empty (from Expected Behavior in design)
  - Run the test on UNFIXED code
  - **EXPECTED OUTCOME**: Test FAILS (this is correct - it proves the bug exists)
  - Document counterexamples (for example "`protection-number-controls.tsx` byte 0x85 at offset 3000") and check that exactly the six listed files are reported, with no other invalid bytes
  - If other files or other byte values appear, re-hypothesize before continuing
  - _Requirements: 1.1, 1.2, 1.3, 1.4_

- [x] 2. Write preservation property tests (BEFORE implementing fix)
  - **Property 2: Preservation** - Valid UTF-8 unchanged, only invalid bytes replaced
  - **IMPORTANT**: Follow observation-first methodology
  - Observe on UNFIXED code: record a SHA-256 of every file under `src`, `scripts`, `prisma` and `docs` that is valid UTF-8 (outside the six files), or note that `git status` is clean for them
  - Observe: the valid UTF-8 files already containing multi-byte text (for example `—` or `…` as E2 80 xx) decode correctly
  - Write a property-based test (fast-check, if already a dependency, as used in `src/app/actions/*.property.test.ts`) for a pure `replaceInvalidBytes` helper defined inside the test file (the one-off script is not added to the repo):
    - For random valid UTF-8 input, output equals input
    - For random strings with lone 0x85 / 0xB7 inserted between characters, output is valid UTF-8 and equals the string with `…` / `·` at those positions
    - Output length equals input length + 2 per 0x85 + 1 per 0xB7
    - Any other invalid byte (for example 0xFF or a truncated sequence) throws an error
  - Run tests on UNFIXED code
  - **EXPECTED OUTCOME**: Tests PASS (this confirms baseline behavior to preserve)
  - _Requirements: 3.1, 3.2, 3.3, 3.4_

- [x] 3. Fix invalid UTF-8 bytes in the caregiver `_components` files

  - [x] 3.1 Implement the fix
    - Record SHA-256 hashes of all files in `src`, `scripts`, `prisma` and `docs` except the six targets, for later comparison
    - Run a one-off Node script (not committed, not PowerShell text cmdlets) that reads each of the six files as a Buffer, walks it with a UTF-8 aware pass, replaces lone 0x85 with E2 80 A6 and lone 0xB7 with C2 B7, stops with an error on any other invalid byte, and writes the Buffer back without a BOM
    - Files, under `src/app/(dashboard)/caregiver/_components/`: `add-senior-form.tsx`, `consent-subscription-controls.tsx`, `contact-numbers-manager.tsx`, `personal-number-form.tsx`, `protection-number-controls.tsx`, `confirm-action-button.tsx`
    - Verify each new length equals old length + 2 per ellipsis + 1 per middle dot (consent-subscription-controls.tsx: +7; protection-number-controls.tsx: +6; the other four: +2 each)
    - View the text around each replacement to confirm it sits in a label such as "Saving…"
    - Confirm `git diff --stat` lists only the six files
    - _Bug_Condition: isBugCondition(X) where NOT isValidUtf8(X.bytes)_
    - _Expected_Behavior: isValidUtf8(result.bytes) AND result = replaceInvalidBytes(X)_
    - _Preservation: files that are valid UTF-8 stay byte-identical; the six files differ only at the replaced bytes_
    - _Requirements: 2.1, 2.2, 2.3, 2.4, 3.1, 3.2, 3.4_

  - [x] 3.2 Verify bug condition exploration test now passes
    - **Property 1: Expected Behavior** - Invalid bytes become valid UTF-8
    - **IMPORTANT**: Re-run the SAME test from task 1 - do NOT write a new test
    - The test from task 1 encodes the expected behavior
    - **EXPECTED OUTCOME**: Test PASSES (confirms bug is fixed)
    - _Requirements: 2.1, 2.2, 2.3, 2.4_

  - [x] 3.3 Verify preservation tests still pass
    - **Property 2: Preservation** - Valid UTF-8 unchanged, only invalid bytes replaced
    - **IMPORTANT**: Re-run the SAME tests from task 2 - do NOT write new tests
    - Compare the hashes recorded in 3.1 with the current files; they must match
    - **EXPECTED OUTCOME**: Tests PASS (confirms no regressions)
    - _Requirements: 3.1, 3.2, 3.3, 3.4_

- [x] 4. Checkpoint - Ensure all tests pass
  - Run `npx tsc --noEmit`, `npx eslint src scripts` and `npm test` (not `next build` while `npm run dev` is running)
  - Confirm `caregiver/page.test.tsx` passes
  - Ask the user to confirm the caregiver route compiles in their running dev server without UTF-8 errors
  - Ensure all tests pass, ask the user if questions arise.
