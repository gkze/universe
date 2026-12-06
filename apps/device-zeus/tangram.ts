import * as universe from "../../packages/tangram/tangram.ts";
import source from "." with { type: "directory" };

export const metadata: universe.PackageMetadata = {
  name: "device-zeus",
  version: "0.1.0",
};

export const check = (tools: universe.CheckTools = {}): Promise<tg.Directory> =>
  universe.checkPackage({ name: metadata.name, source, tools, exclude: ["mise-config/locks"] });

export default (): Promise<tg.Directory> => check(universe.defaultCheckTools);
