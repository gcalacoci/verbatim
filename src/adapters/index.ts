import type { Adapter } from "./types.js";
import { yogurt } from "./yogurt.js";

/** Every adapter the hub knows, in the order file detection tries them. */
export const adapters: Adapter[] = [yogurt];

/** The adapter for a `format` name, or undefined. Used by the receive endpoint. */
export function adapterByFormat(format: string, list: Adapter[] = adapters): Adapter | undefined {
  return list.find((a) => a.format === format);
}
