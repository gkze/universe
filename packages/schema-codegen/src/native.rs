//! Oxc AST-driven TypeScript `Effect` Schema emitter (`oxc_ast` + `oxc_codegen`).
//!
//! Constructs a real `oxc_ast::ast::Program` from a typed `SchemaPlan` IR and
//! emits UTF-8 TypeScript source bytes in memory—zero string-concatenated
//! codegen.

use napi::{Error, Result};
use napi_derive::napi;
use oxc_allocator::{Allocator, GetAllocator, Vec as ArenaVec};
use oxc_ast::{
    Comment, CommentKind, CommentPosition,
    ast::{
        Argument, ArrayExpressionElement, ArrowFunctionBody, BindingIdentifier, BindingPattern,
        Declaration, Expression, FormalParameter, FormalParameterKind, FormalParameters,
        IdentifierName, IdentifierReference, ImportDeclarationSpecifier, ImportOrExportKind,
        LogicalOperator, ModuleExportName, NumberBase, ObjectProperty, ObjectPropertyKind, Program,
        PropertyKey, PropertyKind, RegExp, RegExpFlags, RegExpPattern, Statement, StringLiteral,
        TSType, TSTypeName, TSTypeQueryExprName, UnaryOperator, VariableDeclarationKind,
        VariableDeclarator,
    },
    builder::AstBuilder,
};
use oxc_codegen::Codegen;
use oxc_span::{SPAN, SourceType, Span};
use serde::Deserialize;

/// A complete Effect Schema module to emit as TypeScript via Oxc AST.
#[derive(Debug, Deserialize)]
#[serde(rename_all = "camelCase")]
struct SchemaPlan {
    header_comment: Option<String>,
    export_name: String,
    definitions: Vec<DefinitionPlan>,
    root_expr: ExprPlan,
}

#[derive(Debug, Deserialize)]
#[serde(rename_all = "camelCase")]
struct DefinitionPlan {
    name: String,
    expr: ExprPlan,
}

#[derive(Debug, Deserialize)]
#[serde(rename_all = "camelCase")]
struct StructFieldPlan {
    key: String,
    schema: ExprPlan,
    optional: bool,
}

#[derive(Debug, Deserialize)]
#[serde(tag = "kind", rename_all = "camelCase")]
enum ExprPlan {
    String,
    Number,
    Boolean,
    Null,
    Unknown,
    Void,
    Never,
    LiteralString {
        value: String,
    },
    LiteralNumber {
        value: f64,
    },
    LiteralBoolean {
        value: bool,
    },
    Array {
        item: Box<Self>,
    },
    Tuple {
        elements: Vec<Self>,
        rest: Option<Box<Self>>,
    },
    Record {
        key: Box<Self>,
        value: Box<Self>,
    },
    Struct {
        fields: Vec<StructFieldPlan>,
        rest: Option<Box<Self>>,
    },
    Union {
        members: Vec<Self>,
    },
    Ref {
        name: String,
    },
    Suspend {
        name: String,
    },
    Pipe {
        target: Box<Self>,
        checks: Vec<CheckPlan>,
    },
}

#[derive(Debug, Deserialize)]
#[serde(tag = "kind", rename_all = "camelCase")]
enum CheckPlan {
    Int,
    MinLength { min: f64 },
    MaxLength { max: f64 },
    Pattern { pattern: String },
    GreaterThanOrEqualTo { value: f64 },
    LessThanOrEqualTo { value: f64 },
    GreaterThan { value: f64 },
    LessThan { value: f64 },
    MultipleOf { divisor: f64 },
    NotRequired { keys: Vec<String> },
}

/// Emit a TypeScript module defining `Effect` Schemas from a JSON-encoded
/// `SchemaPlan` using `oxc_ast::builder::AstBuilder` and `oxc_codegen`.
///
/// # Errors
///
/// Fails when `planJson` cannot be deserialized into a valid `SchemaPlan`.
#[napi]
#[allow(
    clippy::needless_pass_by_value,
    reason = "napi-rs requires owned String parameters across the JS FFI boundary."
)]
pub fn emit_schema_module(plan_json: String) -> Result<String> {
    let plan: SchemaPlan = serde_json::from_str(&plan_json)
        .map_err(|err| Error::from_reason(format!("invalid SchemaPlan JSON: {err}")))?;

    let allocator = Allocator::default();
    let ast = AstBuilder::new(&allocator);
    let program = build_program(&ast, &plan);
    Ok(Codegen::new().build(&program).code)
}

fn build_program<'a>(ast: &AstBuilder<'a>, plan: &'a SchemaPlan) -> Program<'a> {
    let mut body = ArenaVec::new_in(ast);
    let mut comments = ArenaVec::new_in(ast);
    let header = plan.header_comment.as_deref().unwrap_or("");
    let header_len = u32::try_from(header.len()).unwrap_or(u32::MAX);

    if !header.is_empty() {
        // `print_comment` slices its source text verbatim, so the leading file
        // header is attached as a statement comment instead of string-patched
        // after codegen.
        let mut header_comment = Comment::new(0, header_len, CommentKind::Line);
        header_comment.attached_to = 0;
        header_comment.position = CommentPosition::Leading;
        comments.push(header_comment);
    }

    // An empty leading comment on the first export emits the single blank line
    // `import/newline-after-import` requires without post-print replacement.
    let mut blank_line = Comment::new(header_len, header_len, CommentKind::Line);
    blank_line.attached_to = 1;
    blank_line.position = CommentPosition::Leading;
    comments.push(blank_line);

    // `import { Schema } from "effect";`
    body.push(build_schema_import(ast));

    let mut statement_start: u32 = 1;

    // Named definitions (`export const <Name> = ...;`)
    for def in &plan.definitions {
        let expr = build_expr(ast, &def.expr);
        let span = Span::new(statement_start, statement_start);
        statement_start += 1;
        body.push(build_exported_const(ast, &def.name, expr, span));
    }

    // Root schema (`export const <ExportName> = ...;`)
    let root = build_expr(ast, &plan.root_expr);
    let root_span = Span::new(statement_start, statement_start);
    statement_start += 1;
    body.push(build_exported_const(
        ast,
        &plan.export_name,
        root,
        root_span,
    ));

    // Root inferred type (`export type <ExportName> = typeof <ExportName>.Type;`)
    let type_span = Span::new(statement_start, statement_start);
    body.push(build_exported_schema_type(
        ast,
        &plan.export_name,
        type_span,
    ));

    Program::new(
        SPAN,
        SourceType::ts(),
        header,
        comments,
        None,
        ArenaVec::new_in(ast),
        body,
        ast,
    )
}

fn build_schema_import<'a>(ast: &AstBuilder<'a>) -> Statement<'a> {
    let mut specifiers = ArenaVec::new_in(ast);
    specifiers.push(ImportDeclarationSpecifier::new_import_specifier(
        SPAN,
        ModuleExportName::new_identifier_name(SPAN, "Schema", ast),
        BindingIdentifier::new(SPAN, "Schema", ast),
        ImportOrExportKind::Value,
        ast,
    ));
    Statement::new_import_declaration(
        SPAN,
        Some(specifiers),
        StringLiteral::new(SPAN, "effect", None, ast),
        None,
        None,
        ImportOrExportKind::Value,
        ast,
    )
}

fn build_exported_const<'a>(
    ast: &AstBuilder<'a>,
    name: &'a str,
    init: Expression<'a>,
    span: Span,
) -> Statement<'a> {
    let pattern = BindingPattern::new_binding_identifier(SPAN, name, ast);
    let declarator = VariableDeclarator::new(SPAN, pattern, None, Some(init), false, ast);
    let mut declarators = ArenaVec::new_in(ast);
    declarators.push(declarator);
    let var_decl = Declaration::new_variable_declaration(
        SPAN,
        VariableDeclarationKind::Const,
        declarators,
        false,
        ast,
    );
    Statement::new_export_declaration(span, var_decl, ast)
}

fn build_exported_schema_type<'a>(
    ast: &AstBuilder<'a>,
    name: &'a str,
    span: Span,
) -> Statement<'a> {
    let qualified = TSTypeName::new_qualified_name(
        SPAN,
        TSTypeName::new_identifier_reference(SPAN, name, ast),
        IdentifierName::new(SPAN, "Type", ast),
        ast,
    );
    let ts_type = TSType::new_ts_type_query(SPAN, TSTypeQueryExprName::from(qualified), None, ast);
    let alias = Declaration::new_ts_type_alias_declaration(
        SPAN,
        BindingIdentifier::new(SPAN, name, ast),
        None,
        ts_type,
        false,
        ast,
    );
    Statement::new_export_declaration(span, alias, ast)
}

fn ident_expr<'a>(ast: &AstBuilder<'a>, name: &'a str) -> Expression<'a> {
    Expression::Identifier(IdentifierReference::boxed(SPAN, name, ast))
}

fn schema_member<'a>(ast: &AstBuilder<'a>, property: &'static str) -> Expression<'a> {
    Expression::new_static_member_expression(
        SPAN,
        ident_expr(ast, "Schema"),
        IdentifierName::new(SPAN, property, ast),
        false,
        ast,
    )
}

fn call_expr<'a>(
    ast: &AstBuilder<'a>,
    callee: Expression<'a>,
    args: ArenaVec<'a, Argument<'a>>,
) -> Expression<'a> {
    Expression::new_call_expression(SPAN, callee, None, args, false, ast)
}

fn schema_call<'a>(
    ast: &AstBuilder<'a>,
    method: &'static str,
    args: ArenaVec<'a, Argument<'a>>,
) -> Expression<'a> {
    call_expr(ast, schema_member(ast, method), args)
}

fn num_expr<'a>(ast: &AstBuilder<'a>, value: f64) -> Expression<'a> {
    if value < 0.0 {
        Expression::new_unary_expression(
            SPAN,
            UnaryOperator::UnaryNegation,
            Expression::new_numeric_literal(SPAN, -value, None, NumberBase::Decimal, ast),
            ast,
        )
    } else {
        Expression::new_numeric_literal(SPAN, value, None, NumberBase::Decimal, ast)
    }
}

fn build_expr<'a>(ast: &AstBuilder<'a>, expr: &'a ExprPlan) -> Expression<'a> {
    match expr {
        ExprPlan::String => schema_member(ast, "String"),
        ExprPlan::Number => schema_member(ast, "Number"),
        ExprPlan::Boolean => schema_member(ast, "Boolean"),
        ExprPlan::Null => schema_member(ast, "Null"),
        ExprPlan::Unknown => schema_member(ast, "Unknown"),
        ExprPlan::Void => schema_member(ast, "Void"),
        ExprPlan::Never => schema_member(ast, "Never"),
        ExprPlan::LiteralString { value } => {
            let mut args = ArenaVec::new_in(ast);
            args.push(Argument::from(Expression::new_string_literal(
                SPAN,
                value.as_str(),
                None,
                ast,
            )));
            schema_call(ast, "Literal", args)
        }
        ExprPlan::LiteralNumber { value } => {
            let mut args = ArenaVec::new_in(ast);
            args.push(Argument::from(num_expr(ast, *value)));
            schema_call(ast, "Literal", args)
        }
        ExprPlan::LiteralBoolean { value } => {
            let mut args = ArenaVec::new_in(ast);
            args.push(Argument::from(Expression::new_boolean_literal(
                SPAN, *value, ast,
            )));
            schema_call(ast, "Literal", args)
        }
        ExprPlan::Array { item } => {
            let mut args = ArenaVec::new_in(ast);
            args.push(Argument::from(build_expr(ast, item)));
            schema_call(ast, "Array", args)
        }
        ExprPlan::Tuple { elements, rest } => build_tuple_expr(ast, elements, rest.as_deref()),
        ExprPlan::Record { key, value } => {
            let mut args = ArenaVec::new_in(ast);
            args.push(Argument::from(build_expr(ast, key)));
            args.push(Argument::from(build_expr(ast, value)));
            schema_call(ast, "Record", args)
        }
        ExprPlan::Struct { fields, rest } => build_struct_expr(ast, fields, rest.as_deref()),
        ExprPlan::Union { members } => {
            let mut items = ArenaVec::new_in(ast);
            for member in members {
                items.push(ArrayExpressionElement::from(build_expr(ast, member)));
            }
            let mut args = ArenaVec::new_in(ast);
            args.push(Argument::from(Expression::new_array_expression(
                SPAN, items, ast,
            )));
            schema_call(ast, "Union", args)
        }
        ExprPlan::Ref { name } => ident_expr(ast, name),
        ExprPlan::Suspend { name } => {
            let params = FormalParameters::boxed(
                SPAN,
                FormalParameterKind::ArrowFormalParameters,
                ArenaVec::new_in(ast),
                None,
                ast,
            );
            let arrow = Expression::new_arrow_function_expression(
                SPAN,
                false,
                None,
                params,
                None,
                ArrowFunctionBody::from(ident_expr(ast, name)),
                ast,
            );
            let mut args = ArenaVec::new_in(ast);
            args.push(Argument::from(arrow));
            schema_call(ast, "suspend", args)
        }
        ExprPlan::Pipe { target, checks } => build_pipe_expr(ast, target, checks),
    }
}

fn build_tuple_expr<'a>(
    ast: &AstBuilder<'a>,
    elements: &'a [ExprPlan],
    rest: Option<&'a ExprPlan>,
) -> Expression<'a> {
    let mut items = ArenaVec::new_in(ast);
    for elem in elements {
        items.push(ArrayExpressionElement::from(build_expr(ast, elem)));
    }
    let mut tuple_args = ArenaVec::new_in(ast);
    tuple_args.push(Argument::from(Expression::new_array_expression(
        SPAN, items, ast,
    )));
    let tuple = schema_call(ast, "Tuple", tuple_args);
    let Some(rest_plan) = rest else {
        return tuple;
    };

    let mut rest_items = ArenaVec::new_in(ast);
    rest_items.push(ArrayExpressionElement::from(build_expr(ast, rest_plan)));
    let mut args = ArenaVec::new_in(ast);
    args.push(Argument::from(tuple));
    args.push(Argument::from(Expression::new_array_expression(
        SPAN, rest_items, ast,
    )));
    schema_call(ast, "TupleWithRest", args)
}

fn build_struct_expr<'a>(
    ast: &AstBuilder<'a>,
    fields: &'a [StructFieldPlan],
    rest: Option<&'a ExprPlan>,
) -> Expression<'a> {
    let mut props = ArenaVec::new_in(ast);
    for field in fields {
        let mut field_expr = build_expr(ast, &field.schema);
        if field.optional {
            let mut opt_args = ArenaVec::new_in(ast);
            opt_args.push(Argument::from(field_expr));
            field_expr = schema_call(ast, "optionalKey", opt_args);
        }
        let key =
            PropertyKey::StringLiteral(StringLiteral::boxed(SPAN, field.key.as_str(), None, ast));
        props.push(ObjectPropertyKind::ObjectProperty(ObjectProperty::boxed(
            SPAN,
            PropertyKind::Init,
            key,
            field_expr,
            false,
            false,
            false,
            ast,
        )));
    }
    let fields_obj = Expression::new_object_expression(SPAN, props, ast);
    match rest {
        None => {
            let mut args = ArenaVec::new_in(ast);
            args.push(Argument::from(fields_obj));
            schema_call(ast, "Struct", args)
        }
        Some(rest_plan) => {
            let mut struct_args = ArenaVec::new_in(ast);
            struct_args.push(Argument::from(fields_obj));
            let base_struct = schema_call(ast, "Struct", struct_args);

            let mut rest_args = ArenaVec::new_in(ast);
            rest_args.push(Argument::from(schema_member(ast, "String")));
            rest_args.push(Argument::from(build_expr(ast, rest_plan)));
            let rest_record = schema_call(ast, "Record", rest_args);

            let mut rest_array = ArenaVec::new_in(ast);
            rest_array.push(ArrayExpressionElement::from(rest_record));

            let mut args = ArenaVec::new_in(ast);
            args.push(Argument::from(base_struct));
            args.push(Argument::from(Expression::new_array_expression(
                SPAN, rest_array, ast,
            )));
            schema_call(ast, "StructWithRest", args)
        }
    }
}

fn build_pipe_expr<'a>(
    ast: &AstBuilder<'a>,
    target: &'a ExprPlan,
    checks: &'a [CheckPlan],
) -> Expression<'a> {
    let target_expr = build_expr(ast, target);
    if checks.is_empty() {
        return target_expr;
    }
    let mut check_args = ArenaVec::new_in(ast);
    for check in checks {
        check_args.push(Argument::from(build_check_expr(ast, check)));
    }
    let check_call = schema_call(ast, "check", check_args);
    let pipe_callee = Expression::new_static_member_expression(
        SPAN,
        target_expr,
        IdentifierName::new(SPAN, "pipe", ast),
        false,
        ast,
    );
    let mut pipe_args = ArenaVec::new_in(ast);
    pipe_args.push(Argument::from(check_call));
    call_expr(ast, pipe_callee, pipe_args)
}

fn build_check_expr<'a>(ast: &AstBuilder<'a>, check: &'a CheckPlan) -> Expression<'a> {
    match check {
        CheckPlan::Int => schema_call(ast, "isInt", ArenaVec::new_in(ast)),
        CheckPlan::MinLength { min } => {
            let mut args = ArenaVec::new_in(ast);
            args.push(Argument::from(num_expr(ast, *min)));
            schema_call(ast, "isMinLength", args)
        }
        CheckPlan::MaxLength { max } => {
            let mut args = ArenaVec::new_in(ast);
            args.push(Argument::from(num_expr(ast, *max)));
            schema_call(ast, "isMaxLength", args)
        }
        CheckPlan::Pattern { pattern } => {
            let escaped = escape_regex_literal(pattern);
            let regex = Expression::new_reg_exp_literal(
                SPAN,
                RegExp {
                    pattern: RegExpPattern {
                        text: ast.allocator().alloc_str(&escaped).into(),
                        pattern: None,
                    },
                    flags: RegExpFlags::U,
                },
                None,
                ast,
            );
            let mut args = ArenaVec::new_in(ast);
            args.push(Argument::from(regex));
            schema_call(ast, "isPattern", args)
        }
        CheckPlan::GreaterThanOrEqualTo { value } => {
            let mut args = ArenaVec::new_in(ast);
            args.push(Argument::from(num_expr(ast, *value)));
            schema_call(ast, "isGreaterThanOrEqualTo", args)
        }
        CheckPlan::LessThanOrEqualTo { value } => {
            let mut args = ArenaVec::new_in(ast);
            args.push(Argument::from(num_expr(ast, *value)));
            schema_call(ast, "isLessThanOrEqualTo", args)
        }
        CheckPlan::GreaterThan { value } => {
            let mut args = ArenaVec::new_in(ast);
            args.push(Argument::from(num_expr(ast, *value)));
            schema_call(ast, "isGreaterThan", args)
        }
        CheckPlan::LessThan { value } => {
            let mut args = ArenaVec::new_in(ast);
            args.push(Argument::from(num_expr(ast, *value)));
            schema_call(ast, "isLessThan", args)
        }
        CheckPlan::MultipleOf { divisor } => {
            let mut args = ArenaVec::new_in(ast);
            args.push(Argument::from(num_expr(ast, *divisor)));
            schema_call(ast, "isMultipleOf", args)
        }
        CheckPlan::NotRequired { keys } => build_not_required_filter(ast, keys),
    }
}

fn escape_regex_literal(pattern: &str) -> String {
    if pattern.is_empty() {
        return "(?:)".to_owned();
    }
    let mut out = String::with_capacity(pattern.len());
    let mut escaped = false;
    for ch in pattern.chars() {
        if escaped {
            out.push(ch);
            escaped = false;
        } else if ch == '\\' {
            out.push(ch);
            escaped = true;
        } else if ch == '/' {
            out.push('\\');
            out.push('/');
        } else {
            out.push(ch);
        }
    }
    out
}

fn build_has_own_expr<'a>(ast: &AstBuilder<'a>, key: &'a str) -> Expression<'a> {
    let callee = Expression::new_static_member_expression(
        SPAN,
        ident_expr(ast, "Object"),
        IdentifierName::new(SPAN, "hasOwn", ast),
        false,
        ast,
    );
    let mut args = ArenaVec::new_in(ast);
    args.push(Argument::from(ident_expr(ast, "value")));
    args.push(Argument::from(Expression::new_string_literal(
        SPAN, key, None, ast,
    )));
    call_expr(ast, callee, args)
}

fn build_not_required_filter<'a>(ast: &AstBuilder<'a>, keys: &'a [String]) -> Expression<'a> {
    let body_expr = keys
        .iter()
        .map(|key| build_has_own_expr(ast, key.as_str()))
        .reduce(|left, right| {
            Expression::new_logical_expression(SPAN, left, LogicalOperator::And, right, ast)
        })
        .map_or_else(
            || Expression::new_boolean_literal(SPAN, true, ast),
            |all_present| {
                Expression::new_unary_expression(
                    SPAN,
                    UnaryOperator::LogicalNot,
                    Expression::new_parenthesized_expression(SPAN, all_present, ast),
                    ast,
                )
            },
        );
    let mut items = ArenaVec::new_in(ast);
    items.push(FormalParameter::new(
        SPAN,
        ArenaVec::new_in(ast),
        BindingPattern::new_binding_identifier(SPAN, "value", ast),
        None,
        None,
        false,
        None,
        false,
        false,
        ast,
    ));
    let params = FormalParameters::boxed(
        SPAN,
        FormalParameterKind::ArrowFormalParameters,
        items,
        None,
        ast,
    );
    let arrow = Expression::new_arrow_function_expression(
        SPAN,
        false,
        None,
        params,
        None,
        ArrowFunctionBody::from(body_expr),
        ast,
    );
    let mut args = ArenaVec::new_in(ast);
    args.push(Argument::from(arrow));
    schema_call(ast, "makeFilter", args)
}
