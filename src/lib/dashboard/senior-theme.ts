/**
 * Presentation classes for Senior_Preferences (Req 10.5, 10.6).
 *
 * Text size sets the root font size of the Senior_Dashboard; every child sizes
 * itself in `em`, so all text follows it. High contrast overrides the theme
 * colors with black on white (21:1) and a dark gray for secondary text
 * (#333 on white, about 12.6:1), both above the 7:1 body-text minimum.
 */

import { CONTRAST_MODES, TEXT_SIZES, type ContrastMode, type TextSize } from "@/lib/constants";

/** Root text size classes, one per {@link TEXT_SIZES} value. */
export const TEXT_SIZE_CLASSES: Readonly<Record<TextSize, string>> = {
  [TEXT_SIZES.normal]: "text-base",
  [TEXT_SIZES.large]: "text-xl",
  [TEXT_SIZES.extraLarge]: "text-2xl",
};

/** Theme overrides, one per {@link CONTRAST_MODES} value. */
export const CONTRAST_CLASSES: Readonly<Record<ContrastMode, string>> = {
  [CONTRAST_MODES.standard]: "",
  [CONTRAST_MODES.high]:
    "[--background:#ffffff] [--foreground:#000000] [--card:#ffffff] [--card-foreground:#000000] [--muted:#f0f0f0] [--muted-foreground:#333333] [--primary:#000000] [--primary-foreground:#ffffff] [--border:#000000] [--input:#000000]",
};

/** Extra card outline for high contrast so section edges stay visible. */
export const CARD_CONTRAST_CLASSES: Readonly<Record<ContrastMode, string>> = {
  [CONTRAST_MODES.standard]: "",
  [CONTRAST_MODES.high]: "ring-2 ring-black",
};

/** Falls back to the defaults for an unknown stored value. */
export const textSizeClass = (size: string): string =>
  TEXT_SIZE_CLASSES[size as TextSize] ?? TEXT_SIZE_CLASSES[TEXT_SIZES.large];

export const contrastClass = (mode: string): string =>
  CONTRAST_CLASSES[mode as ContrastMode] ?? "";

export const cardContrastClass = (mode: string): string =>
  CARD_CONTRAST_CLASSES[mode as ContrastMode] ?? "";
