import * as universe from "../../packages/tangram/tangram.ts";
import source from "." with { type: "directory" };

export const metadata: universe.PackageMetadata = {
  name: "cli-universe",
  version: "0.1.0",
};

export const check = (tools: universe.CheckTools = {}): Promise<tg.Directory> =>
  universe.checkPackage({ name: metadata.name, source, tools });

export default (): Promise<tg.Directory> => check(universe.defaultCheckTools);
