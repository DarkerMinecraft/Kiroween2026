# Caregiver Components Invalid UTF-8 Bugfix Design

## Overview

Six files under `src/app/(dashboard)/caregiver/_components/` contain single Windows-1252 bytes (0x85 ellipsis, 0xB7 middle dot) instead of UTF-8 sequences. Turbopack decodes sources as UTF-8 and fails with "invalid utf-8 sequence of 1 bytes", so the caregiver route cannot build. The fix is a byte-level re-encoding of those six files: each lone 0x85 becomes `…` (U+2026, bytes E2 80 A6) and the lone 0xB7 becomes `·` (U+00B7, bytes C2 B7). Nothing else in the files changes. A regression test scans the source tree for invalid UTF-8 so the defect cannot return unnoticed.

## Glossary

- **Bug_Condition (C)**: A source file whose raw bytes are not valid UTF-8.
- **Property (P)**: After the fix, the file is valid UTF-8 and equals the original with each invalid byte replaced by its UTF-8 equivalent.
- **Preservation**: Files that are already valid UTF-8, and all code, identifiers, JSX and text of the six files apart from the replaced characters, stay byte-identical.
- **Lone 0x85 / 0xB7**: Windows-1252 single-byte encodings of `…` and `·`. Neither is a valid UTF-8 start byte on its own (both are continuation bytes).
- **F / F'**: The files before and after the fix.

## Bug Details

### Bug Condition

The bug occurs when a source file is saved in Windows-1252 (or edited by a tool that wrote Windows-1252) and contains a non-ASCII character. The bytes 0x85 and 0xB7 are UTF-8 continuation bytes with no leading byte, so any strict UTF-8 decoder rejects them.

**Formal Specification:**
```
FUNCTION isBugCondition(X)
  INPUT: X of type SourceFile (raw bytes)
  OUTPUT: boolean

  RETURN NOT isValidUtf8(X.bytes)
END FUNCTION
```

### Examples

| File | Invalid bytes (index: byte) | Replacement |
| --- | --- | --- |
| `add-senior-form.tsx` | 3280: 0x85 | `…` |
| `consent-subscription-controls.tsx` | 2002, 2295, 3316: 0x85; 3346: 0xB7 | `…` x3, `·` |
| `contact-numbers-manager.tsx` | 2295: 0x85 | `…` |
| `personal-number-form.tsx` | 1752: 0x85 | `…` |
| `protection-number-controls.tsx` | 3000, 3481, 5431: 0x85 | `…` x3 |
| `confirm-action-button.tsx` | 2082: 0x85 | `…` |

- Expected: `protection-number-controls.tsx` builds. Actual: Turbopack rejects byte 0x85 at index 3000.
- Expected: `confirm-action-button.tsx` is fixed in the same change, even though the build has not reported it yet.
- Edge case: a file that already contains a valid `…` (E2 80 A6) must not be altered. Its 0x80 and 0xA6 bytes are not 0x85, but a naive byte replace of 0x85 over a file with other multi-byte sequences could corrupt them, so the fix must only touch bytes that are invalid in context.

## Expected Behavior

### Preservation Requirements

**Unchanged Behaviors:**
- Files that are already valid UTF-8 keep identical bytes.
- Code, identifiers, JSX structure and user-visible text in the six files are unchanged apart from the replaced characters.
- `npx tsc --noEmit`, `npx eslint src scripts` and `npm test` keep passing, including `caregiver/page.test.tsx`.
- Other files under `src`, `scripts`, `prisma` and `docs` stay unmodified.

**Scope:**
All inputs that are valid UTF-8 are unaffected. That includes the other files in `_components/`, the rest of `src`, `scripts`, `prisma` and `docs`.

## Hypothesized Root Cause

1. **Windows-1252 save**: An editor or a PowerShell write (for example `Set-Content` or `Out-File` using the legacy ANSI code page on Windows) wrote the files in Windows-1252. This is the most likely cause: the invalid bytes are exactly the Windows-1252 codes for `…` and `·`.
2. **Pasted text from a non-UTF-8 source**: Text containing `…` or `·` was pasted through a tool that re-encoded it.
3. **Only affects some files**: The six files were likely touched by the same tool, while other files kept their UTF-8 encoding.

The byte scan in the requirements confirms the pattern. No other cause (BOM, mixed line endings, truncated sequences) has been observed.

## Correctness Properties

Property 1: Bug Condition - Invalid bytes become valid UTF-8

_For any_ source file where the bug condition holds (isBugCondition returns true), the fixed file SHALL be valid UTF-8, with each lone 0x85 byte replaced by `…` (U+2026) and each lone 0xB7 byte replaced by `·` (U+00B7), and the caregiver route SHALL compile without UTF-8 parsing errors.

**Validates: Requirements 2.1, 2.2, 2.3, 2.4**

Property 2: Preservation - Valid files are unchanged

_For any_ source file where the bug condition does NOT hold (isBugCondition returns false), the fixed state SHALL equal the original, and for the six fixed files every byte other than the replaced ones SHALL be unchanged, preserving code, JSX and visible text, and keeping tsc, eslint and tests passing.

**Validates: Requirements 3.1, 3.2, 3.3, 3.4**

## Fix Implementation

### Changes Required

**Files** (all under `src/app/(dashboard)/caregiver/_components/`): `add-senior-form.tsx`, `consent-subscription-controls.tsx`, `contact-numbers-manager.tsx`, `personal-number-form.tsx`, `protection-number-controls.tsx`, `confirm-action-button.tsx`.

**Specific Changes**:
1. **Re-encode the invalid bytes**: Run a one-off Node script that reads each file as a Buffer, walks it with a UTF-8 aware pass, and replaces each byte that is not part of a valid sequence: 0x85 with E2 80 A6 and 0xB7 with C2 B7. Any other invalid byte makes the script stop with an error instead of guessing.
2. **Write back as UTF-8 without BOM**: Write the Buffer directly (`fs.writeFileSync` with a Buffer) so no re-decoding happens. Do not use PowerShell text cmdlets.
3. **Verify the diff**: Confirm that each file differs only at the listed positions (new length = old length + 2 per ellipsis + 1 per middle dot) and view the surrounding text to confirm the characters are placed in labels such as "Saving…".
4. **Add a regression test**: Add a Vitest test (for example `scripts/utf8-sources.test.ts`) that walks `src`, `scripts`, `prisma` and `docs` and asserts each file decodes with `new TextDecoder("utf-8", { fatal: true })`. Reuse the project's existing test layout and style.
5. **No tooling change**: Do not add the one-off script to the repo.

## Testing Strategy

### Validation Approach

First show the bug on the unfixed files, then confirm the fix and that nothing else changed.

### Exploratory Bug Condition Checking

**Goal**: Confirm that invalid UTF-8 in these files is the cause of the build failure.

**Test Plan**: Write the UTF-8 scan test first and run it on the unfixed tree.

**Test Cases**:
1. **Scan of `_components/`**: Reports the six files (will fail on unfixed code).
2. **Scan of `src`, `scripts`, `prisma`, `docs`**: Reports only those six files (will fail on unfixed code).
3. **Offset check**: Reports the byte offsets listed above (will fail on unfixed code).
4. **Other invalid bytes**: A file containing an invalid byte other than 0x85 or 0xB7 (may exist; the scan would reveal it).

**Expected Counterexamples**:
- `protection-number-controls.tsx` at offset 3000 with byte 0x85.
- Possible causes: Windows-1252 save, tool re-encoding. If the scan finds other bytes or files, re-hypothesize.

### Fix Checking

**Goal**: Every file with invalid UTF-8 becomes valid after the fix.

**Pseudocode:**
```
FOR ALL X WHERE isBugCondition(X) DO
  result := fixedFile(X)
  ASSERT isValidUtf8(result.bytes)
     AND result = replaceInvalidBytes(X)
END FOR
```

### Preservation Checking

**Goal**: Files that were valid are byte-identical, and the six files differ only at the replaced bytes.

**Pseudocode:**
```
FOR ALL X WHERE NOT isBugCondition(X) DO
  ASSERT originalFile(X) = fixedFile(X)
END FOR
```

**Testing Approach**: Property-based testing suits the replacement function because it generates many byte sequences, including valid multi-byte text mixed with lone bytes.

**Test Plan**: Capture hashes of every non-affected file before the fix (or use `git status`/`git diff --stat`), then compare afterward.

**Test Cases**:
1. **Untouched files**: `git diff --stat` lists only the six files.
2. **Six-file diff**: Removing the replacement characters from old and new files yields identical text.
3. **Existing multi-byte text**: Valid sequences such as `—` or `…` already encoded in UTF-8 remain unchanged.

### Unit Tests

- `replaceInvalidBytes` maps 0x85 to E2 80 A6 and 0xB7 to C2 B7.
- Valid UTF-8 input (ASCII, 2-, 3- and 4-byte sequences) is returned unchanged.
- Any other invalid byte is reported as an error.

### Property-Based Tests

- For random strings, encode as UTF-8 and insert lone 0x85/0xB7 bytes between characters; the result is valid UTF-8 and equals the string with `…`/`·` at those positions.
- For random valid UTF-8 input, output equals input.
- Output length equals input length plus 2 per 0x85 and plus 1 per 0xB7.

### Integration Tests

- The repo-wide UTF-8 scan test passes over `src`, `scripts`, `prisma` and `docs`.
- `npx tsc --noEmit`, `npx eslint src scripts` and `npm test` pass, including `caregiver/page.test.tsx`.
- The caregiver route compiles in the dev server without UTF-8 errors. Do not run `next build` while `npm run dev` is running.
