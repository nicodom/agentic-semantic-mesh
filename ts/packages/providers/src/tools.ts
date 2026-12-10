import { Schema } from "effect";
import type { ToolDefinition } from "./types.ts";

type InputSchema = Parameters<typeof Schema.toJsonSchemaDocument>[0];

/**
 * A tool definition whose input is described once, as an Effect `Schema`: the same schema becomes
 * the JSON Schema sent to the model and, in the agent loop, the validator for its arguments.
 */
export const toolDefinition = (
  name: string,
  description: string,
  input: InputSchema,
): ToolDefinition => {
  const document = Schema.toJsonSchemaDocument(input);
  const root = typeof document.schema === "object" ? document.schema : {};
  const parameters =
    Object.keys(document.definitions).length > 0
      ? { ...root, $defs: document.definitions }
      : { ...root };
  return { name, description, parameters };
};
