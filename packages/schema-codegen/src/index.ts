/**
 * Public entrypoint for `@universe/schema-codegen`.
 */
export { CodegenError, generateSchemaModule, writeOrCheckSchema } from "#Pipeline";
export type { CodegenResult, GenerateOptions } from "#Pipeline";
export { SchemaPlanError, planFromJSONSchema, sanitizeIdentifier } from "#Plan";
export type { CheckPlan, DefinitionPlan, ExprPlan, SchemaPlan, StructFieldPlan } from "#Plan";
