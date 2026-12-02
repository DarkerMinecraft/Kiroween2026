# Bugfix Requirements Document

## Introduction

The Turbopack build fails with five "Reading source code for parsing failed ... invalid utf-8 sequence of 1 bytes" errors. The caregiver dashboard components under `src/app/(dashboard)/caregiver/_components/` contain single bytes in Windows-1252 encoding, not valid UTF-8. A byte scan of `src`, `scripts`, `prisma` and `docs` found invalid bytes in six files, one more than the build reported:

| File | Invalid bytes (index: byte) |
| --- | --- |
| `add-senior-form.tsx` | 3280: 0x85 |
| `consent-subscription-controls.tsx` | 2002, 2295, 3316: 0x85; 3346: 0xB7 |
| `contact-numbers-manager.tsx` | 2295: 0x85 |
| `personal-number-form.tsx` | 1752: 0x85 |
| `protection-number-controls.tsx` | 3000, 3481, 5431: 0x85 |
| `confirm-action-button.tsx` | 2082: 0x85 |

Byte 0x85 is the Windows-1252 ellipsis and 0xB7 is the middle dot. All of these files are reachable from `caregiver/page.tsx`, so the caregiver dashboard cannot be built. `confirm-action-button.tsx` has the same defect but is not yet in the error list, so it needs the same fix.

## Bug Analysis

### Current Behavior (Defect)

1.1 WHEN a source file under `src/app/(dashboard)/caregiver/_components/` contains the lone byte 0x85 (Windows-1252 ellipsis) THEN the system fails the Turbopack build with "failed to convert rope into string ... invalid utf-8 sequence of 1 bytes".

1.2 WHEN `consent-subscription-controls.tsx` contains the lone byte 0xB7 (Windows-1252 middle dot) THEN the system fails to decode the file as UTF-8, in the same way as 1.1.

1.3 WHEN `confirm-action-button.tsx` contains the lone byte 0x85 THEN the system has the same decoding defect, and the build will fail on it once the five reported files are fixed.

1.4 WHEN `caregiver/page.tsx` imports any of the six affected components THEN the system cannot compile the caregiver route.

### Expected Behavior (Correct)

2.1 WHEN a source file under `src/app/(dashboard)/caregiver/_components/` is read by the build THEN the system SHALL decode it as valid UTF-8, with every former 0x85 byte replaced by an ASCII `...` or a UTF-8 encoded `…` (U+2026).

2.2 WHEN `consent-subscription-controls.tsx` is read by the build THEN the system SHALL decode it as valid UTF-8, with the former 0xB7 byte replaced by a UTF-8 encoded `·` (U+00B7) or an ASCII equivalent.

2.3 WHEN `confirm-action-button.tsx` is read by the build THEN the system SHALL decode it as valid UTF-8, with its 0x85 byte replaced as in 2.1.

2.4 WHEN `caregiver/page.tsx` imports the six components THEN the system SHALL compile the caregiver route without any UTF-8 parsing errors.

### Unchanged Behavior (Regression Prevention)

3.1 WHEN a source file already contains only valid UTF-8 (including existing multi-byte characters) THEN the system SHALL CONTINUE TO have identical bytes.

3.2 WHEN the six files are fixed THEN the system SHALL CONTINUE TO have the same code, identifiers, JSX structure and user-visible text apart from the replaced characters.

3.3 WHEN `npx tsc --noEmit`, `npx eslint src scripts` and `npm test` are run THEN the system SHALL CONTINUE TO pass, including `caregiver/page.test.tsx`.

3.4 WHEN other files under `src`, `scripts`, `prisma` and `docs` are scanned THEN the system SHALL CONTINUE TO be valid UTF-8 and stay unmodified.

## Bug Condition

```pascal
FUNCTION isBugCondition(X)
  INPUT: X of type SourceFile (raw bytes)
  OUTPUT: boolean

  RETURN NOT isValidUtf8(X.bytes)
END FUNCTION

// Property: Fix Checking
FOR ALL X WHERE isBugCondition(X) DO
  result ← F'(X)
  ASSERT isValidUtf8(result.bytes)
     AND replaceInvalidBytes(X) = result
END FOR

// Property: Preservation Checking
FOR ALL X WHERE NOT isBugCondition(X) DO
  ASSERT F(X) = F'(X)
END FOR
```

**Counterexample:** `protection-number-controls.tsx` has byte 0x85 at index 3000, and Turbopack rejects it.
