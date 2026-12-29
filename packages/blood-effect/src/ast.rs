use oxc_allocator::{ArenaBox, ArenaVec};
use oxc_ast::ast::{
    Argument, BindingIdentifier, BindingPattern, Declaration, Expression, FormalParameter,
    FormalParameterKind, FormalParameters, IdentifierName, ImportDeclarationSpecifier,
    ImportOrExportKind, ModuleExportName, ObjectPropertyKind, PropertyKey, PropertyKind, Statement,
    StringLiteral, TSType, TSTypeAnnotation, TSTypeName, TSTypeParameterInstantiation,
    TSTypeQueryExprName, VariableDeclarationKind, VariableDeclarator,
};
use oxc_ast::builder::AstBuilder;
use oxc_codegen::{Codegen, Context, Gen};
use oxc_span::SPAN;
pub(super) fn identifier(name: &str) -> bool {
    name.as_bytes()
        .first()
        .is_some_and(|c| c.is_ascii_alphabetic() || *c == b'_')
        && name.bytes().all(|c| c.is_ascii_alphanumeric() || c == b'_')
}
pub(super) struct Emitter<'a>(pub(super) AstBuilder<'a>);
type Expr<'a> = Expression<'a>;
type Ty<'a> = TSType<'a>;

impl<'a> Emitter<'a> {
    pub(super) fn id(&self, x: &'a str) -> Expr<'a> {
        Expr::new_identifier(SPAN, x, &self.0)
    }
    pub(super) fn lit(&self, x: &'a str) -> Expr<'a> {
        Expr::new_string_literal(SPAN, x, None, &self.0)
    }
    pub(super) fn dot(&self, e: Expr<'a>, x: &'a str) -> Expr<'a> {
        Expr::new_static_member_expression(
            SPAN,
            e,
            IdentifierName::new(SPAN, x, &self.0),
            false,
            &self.0,
        )
    }
    pub(super) fn member(&self, x: &'a str, y: &'a str) -> Expr<'a> {
        self.dot(self.id(x), y)
    }
    pub(super) fn call<const N: usize>(&self, f: Expr<'a>, args: [Expr<'a>; N]) -> Expr<'a> {
        Expr::new_call_expression(
            SPAN,
            f,
            None,
            ArenaVec::from_array_in(args.map(Argument::from), &self.0),
            false,
            &self.0,
        )
    }
    pub(super) fn obj(&self, fields: impl IntoIterator<Item = (&'a str, Expr<'a>)>) -> Expr<'a> {
        let a = &self.0;
        let props = fields.into_iter().map(|(name, value)| {
            let computed = name == "__proto__";
            let key = if computed {
                PropertyKey::new_string_literal(SPAN, name, None, a)
            } else {
                PropertyKey::new_static_identifier(SPAN, name, a)
            };
            ObjectPropertyKind::new_object_property(
                SPAN,
                PropertyKind::Init,
                key,
                value,
                false,
                false,
                computed,
                a,
            )
        });
        Expr::new_object_expression(SPAN, ArenaVec::from_iter_in(props, a), a)
    }
    pub(super) fn arrow(
        &self,
        params: impl IntoIterator<Item = (&'a str, Option<Ty<'a>>)>,
        body: Expr<'a>,
    ) -> Expr<'a> {
        let a = &self.0;
        let items = params.into_iter().map(|(name, t)| {
            FormalParameter::new(
                SPAN,
                ArenaVec::new_in(a),
                BindingPattern::new_binding_identifier(SPAN, name, a),
                t.map(|ty| ArenaBox::new_in(TSTypeAnnotation::new(SPAN, ty, a), a)),
                None,
                false,
                None,
                false,
                false,
                a,
            )
        });
        let parameters = FormalParameters::new(
            SPAN,
            FormalParameterKind::ArrowFormalParameters,
            ArenaVec::from_iter_in(items, a),
            None,
            a,
        );
        Expr::new_arrow_function_expression(
            SPAN,
            false,
            None,
            ArenaBox::new_in(parameters, a),
            None,
            body.into(),
            a,
        )
    }
    pub(super) fn constant(&self, name: &'a str, e: Expr<'a>, export: bool) -> Statement<'a> {
        self.typed_constant(name, e, export, None)
    }
    pub(super) fn typed_constant(
        &self,
        name: &'a str,
        e: Expr<'a>,
        export: bool,
        ty: Option<Ty<'a>>,
    ) -> Statement<'a> {
        let a = &self.0;
        let binding = BindingPattern::new_binding_identifier(SPAN, name, a);
        let item = VariableDeclarator::new(
            SPAN,
            binding,
            ty.map(|t| ArenaBox::new_in(TSTypeAnnotation::new(SPAN, t, a), a)),
            Some(e),
            false,
            a,
        );
        let decl = Declaration::new_variable_declaration(
            SPAN,
            VariableDeclarationKind::Const,
            ArenaVec::from_array_in([item], a),
            false,
            a,
        );
        if export {
            Statement::new_export_declaration(SPAN, decl, a)
        } else {
            decl.into()
        }
    }
    pub(super) fn import(
        &self,
        path: &'a str,
        items: &[&'a str],
        kind: ImportOrExportKind,
    ) -> Statement<'a> {
        let a = &self.0;
        let specs = items.iter().map(|&x| {
            ImportDeclarationSpecifier::new_import_specifier(
                SPAN,
                ModuleExportName::new_identifier_name(SPAN, x, a),
                BindingIdentifier::new(SPAN, x, a),
                ImportOrExportKind::Value,
                a,
            )
        });
        Statement::new_import_declaration(
            SPAN,
            Some(ArenaVec::from_iter_in(specs, a)),
            StringLiteral::new(SPAN, path, None, a),
            None,
            None,
            kind,
            a,
        )
    }
    pub(super) fn args<const N: usize>(
        &self,
        items: [Ty<'a>; N],
    ) -> ArenaBox<'a, TSTypeParameterInstantiation<'a>> {
        ArenaBox::new_in(
            TSTypeParameterInstantiation::new(
                SPAN,
                ArenaVec::from_array_in(items, &self.0),
                &self.0,
            ),
            &self.0,
        )
    }
    pub(super) fn schema_type(&self, path: TSTypeName<'a>) -> Ty<'a> {
        let a = &self.0;
        let query = TSTypeQueryExprName::new_qualified_name(
            SPAN,
            path,
            IdentifierName::new(SPAN, "Type", a),
            a,
        );
        Ty::new_ts_type_query(SPAN, query, None, a)
    }
    pub(super) fn reference(&self, name: &'a str) -> Ty<'a> {
        Ty::new_ts_type_reference(
            SPAN,
            TSTypeName::new_identifier_reference(SPAN, name, &self.0),
            None,
            &self.0,
        )
    }
    pub(super) fn print(body: &[Statement<'a>]) -> String {
        let mut printer = Codegen::new();
        let mut imports = true;
        for statement in body {
            if imports && !matches!(statement, Statement::ImportDeclaration(_)) {
                printer.print_ascii_byte(b'\n');
                imports = false;
            }
            statement.print(&mut printer, Context::default());
        }
        printer.into_source_text()
    }
}
