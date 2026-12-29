import { z } from "zod";

export const PLACEHOLDER_TYPES = [
  "path", "url", "host", "cmd", "alias", "fn", "arg", "ref", "pkg",
  "script", "var", "str", "num", "val", "glob", "flag", "subshell", "heredoc",
] as const;

export type PlaceholderType = (typeof PLACEHOLDER_TYPES)[number];
export const PlaceholderTypeSchema = z.enum(PLACEHOLDER_TYPES);
export const PLACEHOLDER_TYPE_PATTERN = PLACEHOLDER_TYPES.join("|");

export const EXACT_PLACEHOLDER_RE = new RegExp(`^<(${PLACEHOLDER_TYPE_PATTERN})(#\\d{1,3})?>$`);
export const EXACT_NUMBERED_PLACEHOLDER_RE = new RegExp(`^<(?:${PLACEHOLDER_TYPE_PATTERN})#[1-9]\\d{0,2}>$`);
export const GENERIC_PLACEHOLDER_RE = new RegExp(`<(${PLACEHOLDER_TYPE_PATTERN})>`);

export function anyPlaceholderRe(): RegExp {
  return new RegExp(`<(${PLACEHOLDER_TYPE_PATTERN})(?:#\\d+)?>`, "g");
}

export function numberedPlaceholderRe(): RegExp {
  return new RegExp(`<(${PLACEHOLDER_TYPE_PATTERN})#\\d+>`, "g");
}

export function stablePlaceholderRe(): RegExp {
  return new RegExp(`<(${PLACEHOLDER_TYPE_PATTERN}):[a-f0-9]{10}>`, "g");
}
