import * as universe from "../tangram/tangram.ts";
import source from "." with { type: "directory" };

export const metadata: universe.PackageMetadata = {
  name: "mise-sparkle",
  version: "0.1.0",
};

export const check = (tools: universe.CheckTools = {}): Promise<tg.Directory> =>
  universe.checkPackage({ name: metadata.name, source, tools, exclude: ["lib/distilled"] });

export default (): Promise<tg.Directory> => check(universe.defaultCheckTools);

export const test = (
  runtime: universe.LuaUnitTools | undefined = universe.defaultLuaUnitTools,
): Promise<tg.Directory> => universe.testLuaPackage({ name: metadata.name, source, runtime });
