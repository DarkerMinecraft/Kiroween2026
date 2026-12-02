import { describe, expect, it } from "vitest";
import fc from "fast-check";

// Preservation property tests (bugfix task 2 - Property 2: Preservation).
//
// `replaceInvalidBytes` is the pure, UTF-8 aware re-encoder that the one-off fix
// script (task 3.1) will use. It is defined here, inside the test file, because
// the one-off script is not added to the repo. These tests do not touch the
// source tree, so they PASS on unfixed code and keep passing after the fix.
//
// Validates: Requirements 3.1, 3.2, 3.3, 3.4

const isContinuation = (b: number | undefined): b is number =>
  b !== undefined && (b & 0xc0) === 0x80;

/**
 * Length of the valid UTF-8 sequence starting at `i`, or 0 if the bytes there
 * are not a valid, complete, shortest-form, non-surrogate sequence.
 */
const validSequenceLength = (buf: Buffer, i: number): number => {
  const b0 = buf[i];
  if (b0 < 0x80) return 1;
  if (b0 >= 0xc2 && b0 <= 0xdf) return isContinuation(buf[i + 1]) ? 2 : 0;
  if (b0 >= 0xe0 && b0 <= 0xef) {
    const b1 = buf[i + 1];
    if (!isContinuation(b1) || !isContinuation(buf[i + 2])) return 0;
    if (b0 === 0xe0 && b1 < 0xa0) return 0; // overlong
    if (b0 === 0xed && b1 > 0x9f) return 0; // surrogate
    return 3;
  }
  if (b0 >= 0xf0 && b0 <= 0xf4) {
    const b1 = buf[i + 1];
    if (!isContinuation(b1) || !isContinuation(buf[i + 2]) || !isContinuation(buf[i + 3])) return 0;
    if (b0 === 0xf0 && b1 < 0x90) return 0; // overlong
    if (b0 === 0xf4 && b1 > 0x8f) return 0; // above U+10FFFF
    return 4;
  }
  return 0;
};

const replaceInvalidBytes = (buf: Buffer): Buffer => {
  const out: number[] = [];
  let i = 0;
  while (i < buf.length) {
    const len = validSequenceLength(buf, i);
    if (len > 0) {
      for (let k = 0; k < len; k++) out.push(buf[i + k]);
      i += len;
    } else if (buf[i] === 0x85) {
      out.push(0xe2, 0x80, 0xa6);
      i += 1;
    } else if (buf[i] === 0xb7) {
      out.push(0xc2, 0xb7);
      i += 1;
    } else {
      throw new Error(
        `Unexpected invalid byte 0x${buf[i].toString(16).toUpperCase()} at offset ${i}`,
      );
    }
  }
  return Buffer.from(out);
};

const decodeStrict = (buf: Buffer): string =>
  new TextDecoder("utf-8", { fatal: true }).decode(buf);

const text = fc.string({ unit: "grapheme", maxLength: 20 });

type Segment = { kind: "text"; value: string } | { kind: "lone"; byte: 0x85 | 0xb7 };

const segment: fc.Arbitrary<Segment> = fc.oneof(
  text.map((value): Segment => ({ kind: "text", value })),
  fc.constantFrom<0x85 | 0xb7>(0x85, 0xb7).map((byte): Segment => ({ kind: "lone", byte })),
);

describe("replaceInvalidBytes (preservation)", () => {
  it("returns valid UTF-8 input unchanged", () => {
    fc.assert(
      fc.property(fc.array(text, { maxLength: 10 }), (parts) => {
        const input = Buffer.from(parts.join(""), "utf8");
        expect(replaceInvalidBytes(input).equals(input)).toBe(true);
      }),
    );
  });

  it("keeps existing multi-byte text such as an em dash and a UTF-8 ellipsis", () => {
    const input = Buffer.from("a \u2014 b \u2026 c \u00b7 d \u{1F600}", "utf8");
    expect(replaceInvalidBytes(input).equals(input)).toBe(true);
  });

  it("maps lone 0x85 and 0xB7 to U+2026 and U+00B7 between characters", () => {
    fc.assert(
      fc.property(fc.array(segment, { maxLength: 12 }), (segments) => {
        const bytes: Buffer[] = [];
        let expected = "";
        for (const s of segments) {
          if (s.kind === "text") {
            bytes.push(Buffer.from(s.value, "utf8"));
            expected += s.value;
          } else {
            bytes.push(Buffer.from([s.byte]));
            expected += s.byte === 0x85 ? "\u2026" : "\u00b7";
          }
        }
        const result = replaceInvalidBytes(Buffer.concat(bytes));
        expect(decodeStrict(result)).toBe(expected);
      }),
    );
  });

  it("grows by 2 bytes per 0x85 and 1 byte per 0xB7", () => {
    fc.assert(
      fc.property(fc.array(segment, { maxLength: 12 }), (segments) => {
        const input = Buffer.concat(
          segments.map((s) =>
            s.kind === "text" ? Buffer.from(s.value, "utf8") : Buffer.from([s.byte]),
          ),
        );
        const ellipses = segments.filter((s) => s.kind === "lone" && s.byte === 0x85).length;
        const dots = segments.filter((s) => s.kind === "lone" && s.byte === 0xb7).length;
        expect(replaceInvalidBytes(input).length).toBe(input.length + 2 * ellipses + dots);
      }),
    );
  });

  it("throws on any other invalid byte", () => {
    const badByte = fc.constantFrom(0xff, 0xfe, 0xc0, 0xc1, 0xf8, 0x80, 0xa6, 0x84, 0xb6);
    fc.assert(
      fc.property(text, badByte, text, (before, byte, after) => {
        const input = Buffer.concat([
          Buffer.from(before, "utf8"),
          Buffer.from([byte]),
          Buffer.from(after, "utf8"),
        ]);
        expect(() => replaceInvalidBytes(input)).toThrow(/invalid byte/);
      }),
    );
  });

  it("throws on truncated multi-byte sequences", () => {
    expect(() => replaceInvalidBytes(Buffer.from([0x61, 0xe2, 0x80]))).toThrow(/invalid byte/);
    expect(() => replaceInvalidBytes(Buffer.from([0xc3, 0x41]))).toThrow(/invalid byte/);
    expect(() => replaceInvalidBytes(Buffer.from([0xf0, 0x9f, 0x98]))).toThrow(/invalid byte/);
  });
});
