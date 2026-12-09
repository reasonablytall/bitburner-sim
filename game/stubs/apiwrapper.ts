import { helpers } from "./nshelpers";
export interface NetscriptContext {
  workerScript: unknown;
  function: string;
  functionPath: string;
}
export type InternalAPI<_T> = any;
export function setRemovedFunctions(
  api: object,
  infos: Record<string, { version: string; replacement: string; replaceMsg?: true }>,
): void {
  for (const [key, { version, replacement, replaceMsg }] of Object.entries(infos)) {
    Object.defineProperty(api, key, {
      value: (ctx: NetscriptContext) => {
        throw helpers.errorMessage(
          ctx,
          `Function removed in ${version}. ${replaceMsg ? replacement : `Please use ${replacement} instead.`}`,
          "REMOVED FUNCTION",
        );
      },
      configurable: true,
      enumerable: false,
    });
  }
}
