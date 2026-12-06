import * as universe from "../tangram/tangram.ts";
import source from "./secure-enclave" with { type: "directory" };

export const metadata: universe.PackageMetadata = {
  name: "sequoia-keystore",
  version: "0.7.2",
};

export const check = (tools: universe.CheckTools = {}): Promise<tg.Directory> =>
  universe.checkPackage({ name: metadata.name, source, tools });

export default (): Promise<tg.Directory> => check(universe.defaultCheckTools);
