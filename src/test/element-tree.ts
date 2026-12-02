import { isValidElement, type ReactElement, type ReactNode } from "react";

/**
 * Helpers for tests that call a client component as a plain function (with the
 * React hooks mocked) and inspect the element tree it returns. The repo has no
 * DOM environment, so handlers are read off the elements and invoked directly.
 */

type AnyElement = ReactElement<Record<string, unknown>>;

/** Every element in the returned tree, depth first. Unrendered components are not expanded. */
export const findAll = (node: ReactNode, predicate: (el: AnyElement) => boolean): AnyElement[] => {
  if (Array.isArray(node)) return node.flatMap((child) => findAll(child, predicate));
  if (!isValidElement(node)) return [];
  const el = node as AnyElement;
  const own = predicate(el) ? [el] : [];
  return [...own, ...findAll(el.props.children as ReactNode, predicate)];
};

/** Concatenated text of the string and number children under `node`. */
export const textOf = (node: ReactNode): string => {
  if (node === null || node === undefined || typeof node === "boolean") return "";
  if (typeof node === "string" || typeof node === "number") return String(node);
  if (Array.isArray(node)) return node.map(textOf).join("");
  if (isValidElement(node)) return textOf((node as AnyElement).props.children as ReactNode);
  return "";
};

/** The first element whose type matches and whose text contains `text`. */
export const findByText = (node: ReactNode, type: unknown, text: string): AnyElement => {
  const [match] = findAll(node, (el) => el.type === type && textOf(el).includes(text));
  if (!match) throw new Error(`No element with text "${text}"`);
  return match;
};
