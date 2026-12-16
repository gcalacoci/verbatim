import type { Adapter } from "./types.js";
import { yogurt } from "./yogurt.js";
import { yogurtMcp } from "./yogurtMcp.js";

/** Every adapter the hub knows, in the order file detection tries them. */
export const adapters: Adapter[] = [yogurt, yogurtMcp];

/** The adapter for a `format` name, or undefined. Used by the receive endpoint. */
export function adapterByFormat(format: string, list: Adapter[] = adapters): Adapter | undefined {
  return list.find((a) => a.format === format);
}
