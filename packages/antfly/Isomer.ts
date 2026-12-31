/**
 * Declare the handwritten Antfly Blood package for the Isomer planner. The
 * pinned OpenAPI specification stays an external input; this manifest names
 * the package manifest, modules, and contract test owned by the checkout.
 */
import { Files } from "@universe/isomer";

export const manifest = Files.source("package.blood");
export const packageJson = Files.source("package.json");
export const contractTest = Files.source("src/generated_tests.blood");
export const modules = Files.tree({
  access: Files.source("src/access.blood"),
  client: Files.source("src/client.blood"),
  graph: Files.source("src/graph.blood"),
  search: Files.source("src/search.blood"),
  server: Files.source("src/server.blood"),
  sql: Files.source("src/sql.blood"),
  table: Files.source("src/table.blood"),
});
