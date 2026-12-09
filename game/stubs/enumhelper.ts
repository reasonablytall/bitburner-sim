// Same matching rules as the game's EnumHelper.nsGetMember (exact member match, else error).
import * as allEnums from "bbsrc:Enums";
import { helpers } from "./nshelpers";
import type { NetscriptContext } from "./apiwrapper";

export function getEnumHelper(name: string) {
  const e = (allEnums as Record<string, Record<string, string>>)[name];
  if (!e) throw new Error(`Unknown enum ${name}`);
  const values = new Set(Object.values(e));
  return {
    isMember: (v: unknown) => typeof v === "string" && values.has(v),
    nsGetMember(ctx: NetscriptContext, v: unknown, argName = "value"): string {
      if (typeof v === "string" && values.has(v)) return v;
      if (typeof v !== "string") throw helpers.errorMessage(ctx, `${argName} expected to be a string.`, "TYPE");
      const allow = values.size > 10 ? "" : `\nAllowable values: ${[...values].map((x) => `"${x}"`).join(", ")}`;
      throw helpers.errorMessage(
        ctx,
        `Argument ${argName} should be a ${name} enum member.\nProvided value: "${v}".${allow}`,
      );
    },
  };
}
