/** A place meetings come from on this machine. Connectors only read; the core sends. */
export interface Connector {
  /** Short name used in logs, for example "yogurt-mcp". */
  name: string;
  /** Hub format of the text this connector returns, for example "yogurt-md". */
  format: string;
  /** False when the source is not reachable right now (app closed). Never throws. */
  available(): Promise<boolean>;
  list(): Promise<{ id: string; startedAt: string | null }[]>;
  fetch(id: string): Promise<{ text: string }>;
}

export type ConnectorFactory = (options: Record<string, unknown>, log?: (line: string) => void) => Connector;
