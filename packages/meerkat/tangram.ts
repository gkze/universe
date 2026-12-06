import * as universe from "../tangram/tangram.ts";
import source from "." with { type: "directory" };

export const metadata: universe.PackageMetadata = {
  name: "meerkat",
  version: "0.2.0-alpha.5",
};

export const check = (tools: universe.CheckTools = {}): Promise<tg.Directory> =>
  universe.checkPackage({ name: metadata.name, source, tools });

export default (): Promise<tg.Directory> => check(universe.defaultCheckTools);
