//! Lower a validated Blood C ABI into a lazy Effect service.
use crate::abi::{self, Input, Passing, Scalar, Service, Signature};
use crate::ast::Emitter;
use oxc_allocator::{Allocator, ArenaBox, ArenaVec, GetAllocator};
use oxc_ast::ast::{
    Argument, ArrayExpressionElement, BindingIdentifier, ClassBody, ClassHeritage, ClassType,
    Declaration, Expression, IdentifierName, ImportOrExportKind, LogicalOperator, Statement,
    TSType, TSTypeName, TSTypeQueryExprName,
};
use oxc_ast::builder::AstBuilder;
use oxc_span::SPAN;
pub(super) fn emit(input: &str, name: String, library: String) -> Result<String, String> {
    let service = abi::decode(input, name, library)?;
    let arena = Allocator::default();
    Ok(Emitter(AstBuilder::new(&arena)).module(&service))
}

type Expr<'a> = Expression<'a>;
type Ty<'a> = TSType<'a>;

fn exclusive_pairs(params: &[Input]) -> impl Iterator<Item = (&Input, &Input)> {
    params
        .iter()
        .enumerate()
        .filter(|(_, p)| p.slice())
        .flat_map(|(i, left)| {
            params
                .iter()
                .skip(i + 1)
                .filter(move |right| {
                    right.slice()
                        && (left.passing == Passing::Exclusive
                            || right.passing == Passing::Exclusive)
                })
                .map(move |right| (left, right))
        })
}

impl<'a> Emitter<'a> {
    fn url(&self) -> Expr<'a> {
        self.dot(Expr::new_import_meta(SPAN, &self.0), "url")
    }
    fn query(&self, name: &'a str) -> Ty<'a> {
        Ty::new_ts_type_query(
            SPAN,
            TSTypeQueryExprName::new_identifier_reference(SPAN, name, &self.0),
            None,
            &self.0,
        )
    }
    fn descriptors(&self, service: &'a Service) -> Statement<'a> {
        let a = &self.0;
        let descriptors = self.obj(service.runtime.iter().chain(&service.methods).map(|f| {
            let args = f
                .parameters
                .iter()
                .flat_map(|p| {
                    std::iter::once(if p.slice() { "ptr" } else { p.scalar.ffi() })
                        .chain(p.slice().then_some(Scalar::BigUint64.ffi()))
                })
                .map(|s| ArrayExpressionElement::from(self.member("FFIType", s)));
            let array = Expr::new_array_expression(SPAN, ArenaVec::from_iter_in(args, a), a);
            (
                f.name.as_str(),
                self.obj([
                    ("args", array),
                    (
                        "returns",
                        self.member("FFIType", f.returns.map_or("void", Scalar::ffi)),
                    ),
                ]),
            )
        }));
        let table = Expr::new_ts_as_expression(SPAN, descriptors, self.reference("const"), a);
        self.constant("descriptors", table, false)
    }
    fn loader(&self, service: &'a Service) -> Statement<'a> {
        let a = &self.0;
        let url = Expr::new_new_expression(
            SPAN,
            self.id("URL"),
            None,
            ArenaVec::from_array_in([self.lit(&service.library).into(), self.url().into()], a),
            a,
        );
        let symbols = self.dot(
            self.call(self.id("dlopen"), [url, self.id("descriptors")]),
            "symbols",
        );
        self.constant("load", self.arrow([], symbols), false)
    }
    fn contract(&self, f: &'a Signature) -> Expr<'a> {
        let fields = f.parameters.iter().map(|p| {
            let builder = if p.slice() {
                "viewSchema"
            } else {
                "scalarSchema"
            };
            (
                p.name.as_str(),
                self.call(self.id(builder), [self.id(p.scalar.array())]),
            )
        });
        let mut input = if f.parameters.is_empty() {
            self.member("Schema", "Void")
        } else {
            self.call(self.member("Schema", "Struct"), [self.obj(fields)])
        };
        let checks = exclusive_pairs(&f.parameters).map(|(left, right)| {
            self.call(
                self.id("disjoint"),
                [
                    self.member("args", &left.name),
                    self.member("args", &right.name),
                ],
            )
        });
        if let Some(test) = checks
            .reduce(|l, r| Expr::new_logical_expression(SPAN, l, LogicalOperator::And, r, &self.0))
        {
            let predicate = self.arrow([("args", None)], test);
            let filter = self.call(self.member("Schema", "makeFilter"), [predicate]);
            input = self.call(self.dot(input, "check"), [filter]);
        }
        let result = f.returns.map_or_else(
            || self.member("Schema", "Void"),
            |scalar| self.call(self.id("scalarSchema"), [self.id(scalar.array())]),
        );
        self.call(self.id("contract"), [input, result])
    }
    fn input(&self, name: &'a str) -> Ty<'a> {
        let a = &self.0;
        let mut path = TSTypeName::new_identifier_reference(SPAN, "Schemas", a);
        for key in [name, "input"] {
            path = TSTypeName::new_qualified_name(SPAN, path, IdentifierName::new(SPAN, key, a), a);
        }
        self.schema_type(path)
    }
    fn method(&self, f: &'a Signature, binding: &'a str) -> Statement<'a> {
        let a = &self.0;
        let params = &f.parameters;
        let has_args = !params.is_empty();
        let read = if has_args {
            self.arrow(
                [],
                self.obj(
                    params
                        .iter()
                        .map(|p| (p.name.as_str(), self.member("input", &p.name))),
                ),
            )
        } else {
            self.member("Function", "constUndefined")
        };
        let args = params.iter().map(|p| {
            let arg = self.member("args", &p.name);
            if p.slice() {
                Argument::new_spread_element(SPAN, self.call(self.id("slice"), [arg]), a)
            } else {
                arg.into()
            }
        });
        let native = Expr::new_call_expression(
            SPAN,
            self.member("symbols", &f.name),
            None,
            ArenaVec::from_iter_in(args, a),
            false,
            a,
        );
        let fields = [
            ("contract", self.member("Schemas", &f.name)),
            ("read", read),
            (
                "run",
                self.arrow(has_args.then_some(("args", None)), native),
            ),
        ];
        let invoke = self.call(self.id("invoke"), [self.lit(&f.name), self.obj(fields)]);
        let method = self.arrow(
            has_args.then(|| ("input", Some(self.input(&f.name)))),
            invoke,
        );
        let factory = self.arrow(
            [
                ("symbols", Some(self.reference("Symbols"))),
                ("invoke", Some(self.reference("Invoke"))),
            ],
            method,
        );
        self.constant(binding, factory, false)
    }
    fn class(&self, name: &'a str) -> Statement<'a> {
        let a = &self.0;
        let success = TSTypeName::new_qualified_name(
            SPAN,
            TSTypeName::new_identifier_reference(SPAN, "Effect", a),
            IdentifierName::new(SPAN, "Success", a),
            a,
        );
        let shape =
            Ty::new_ts_type_reference(SPAN, success, Some(self.args([self.query("make")])), a);
        let service = Expr::new_call_expression(
            SPAN,
            self.member("Context", "Service"),
            Some(self.args([self.reference(name), shape])),
            ArenaVec::new_in(a),
            false,
            a,
        );
        let heritage = ClassHeritage::new(self.call(service, [self.url()]), None, a);
        let body = ClassBody::new(SPAN, ArenaVec::new_in(a), a);
        let class = Declaration::new_class_declaration(
            SPAN,
            ClassType::ClassDeclaration,
            ArenaVec::new_in(a),
            Some(BindingIdentifier::new(SPAN, name, a)),
            None,
            Some(heritage),
            ArenaVec::new_in(a),
            ArenaBox::new_in(body, a),
            false,
            false,
            a,
        );
        Statement::new_export_declaration(SPAN, class, a)
    }
    fn module(&self, s: &'a Service) -> String {
        use ImportOrExportKind::{Type, Value};
        let a = &self.0;
        let runtime = "@universe/blood-effect/Runtime";
        let slices = s
            .methods
            .iter()
            .any(|f| f.parameters.iter().any(Input::slice));
        let mut helpers = vec!["contract", "library"];
        if slices {
            helpers.extend(["viewSchema", "slice"]);
        }
        if s.methods
            .iter()
            .any(|f| f.returns.is_some() || f.parameters.iter().any(|p| !p.slice()))
        {
            helpers.push("scalarSchema");
        }
        if s.methods
            .iter()
            .any(|f| exclusive_pairs(&f.parameters).next().is_some())
        {
            helpers.push("disjoint");
        }
        helpers.sort_unstable();
        let mut effect = vec!["Context", "Layer", "Schema"];
        if s.methods.iter().any(|f| f.parameters.is_empty()) {
            effect.insert(1, "Function");
        }
        let mut body = ArenaVec::from_array_in(
            [
                self.import("effect", &effect, Value),
                self.import("bun:ffi", &["FFIType", "dlopen"], Value),
                self.import(runtime, &helpers, Value),
                self.import("effect", &["Effect"], Type),
                self.import(runtime, &["Invoke"], Type),
                self.constant(
                    "Schemas",
                    self.obj(
                        s.methods
                            .iter()
                            .map(|f| (f.name.as_str(), self.contract(f))),
                    ),
                    true,
                ),
                self.descriptors(s),
                self.loader(s),
            ],
            a,
        );
        let symbols = Ty::new_ts_type_reference(
            SPAN,
            TSTypeName::new_identifier_reference(SPAN, "ReturnType", a),
            Some(self.args([self.query("load")])),
            a,
        );
        body.push(Statement::new_ts_type_alias_declaration(
            SPAN,
            BindingIdentifier::new(SPAN, "Symbols", a),
            None,
            symbols,
            false,
            a,
        ));
        let mut methods = vec![];
        for f in &s.methods {
            let binding = a.allocator().alloc_str(&format!("bind_{}", f.name));
            body.push(self.method(f, binding));
            methods.push((
                f.name.as_str(),
                self.call(self.id(binding), [self.id("symbols"), self.id("invoke")]),
            ));
        }
        let factory = self.arrow([("symbols", None), ("invoke", None)], self.obj(methods));
        body.push(self.constant(
            "make",
            self.call(self.id("library"), [self.id("load"), factory]),
            false,
        ));
        body.push(self.class(&s.name));
        let live = a.allocator().alloc_str(&format!("{}Live", s.name));
        body.push(self.constant(
            live,
            self.call(
                self.member("Layer", "effect"),
                [self.id(&s.name), self.id("make")],
            ),
            true,
        ));
        Self::print(&body)
    }
}
