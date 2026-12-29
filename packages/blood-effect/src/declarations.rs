//! Generate schemas for Blood's canonical JSON values.
use crate::ast::{Emitter, identifier};
use oxc_allocator::{Allocator, ArenaBox, ArenaVec, GetAllocator};
use oxc_ast::{
    ast::{
        ArrayExpressionElement, BindingIdentifier, Declaration, Expression, IdentifierName,
        ImportOrExportKind, NumberBase, PropertyKey, Statement, TSLiteral, TSSignature, TSType,
        TSTypeAnnotation, TSTypeName, TSTypeOperatorOperator,
    },
    builder::AstBuilder,
};

use oxc_span::SPAN;
use serde::Deserialize;
use std::collections::{HashMap, HashSet};

#[derive(Deserialize)]
#[serde(deny_unknown_fields)]
enum FieldType {
    Str,
    Bool,
    U64,
    Named { path: String, name: String },
}

#[derive(Deserialize)]
#[serde(deny_unknown_fields)]
struct Field {
    name: String,
    ty: FieldType,
    depth: u32,
}
#[derive(Deserialize)]
#[serde(deny_unknown_fields)]
struct Variant {
    name: String,
    fields: Vec<Field>,
}
#[derive(Deserialize)]
#[serde(deny_unknown_fields)]
struct Definition {
    path: String,
    name: String,
    fields: Vec<Field>,
    variants: Vec<Variant>,
}

fn unique<'a>(names: impl Iterator<Item = &'a str>) -> Result<(), String> {
    let mut seen = HashSet::new();
    for name in names {
        if !identifier(name) || name == "__proto__" || !seen.insert(name) {
            return Err(format!("Invalid or duplicate name {name}"));
        }
    }
    Ok(())
}
impl Definition {
    fn fields(&self) -> impl Iterator<Item = &Field> {
        self.fields
            .iter()
            .chain(self.variants.iter().flat_map(|v| &v.fields))
    }
    fn validate(&self, paths: &HashMap<&str, &str>) -> Result<(), String> {
        if !self
            .name
            .as_bytes()
            .first()
            .is_some_and(u8::is_ascii_uppercase)
            || !self
                .path
                .rsplit_once('.')
                .is_some_and(|(scope, name)| name == self.name && scope.split('.').all(identifier))
            || matches!(self.name.as_str(), "Schema" | "Number")
            || (!self.fields.is_empty() && !self.variants.is_empty())
        {
            return Err(format!("Invalid declaration {}", self.name));
        }
        unique(self.variants.iter().map(|v| v.name.as_str()))?;
        for fields in std::iter::once(&self.fields).chain(self.variants.iter().map(|v| &v.fields)) {
            unique(fields.iter().map(|f| f.name.as_str()))?;
        }
        for f in self.fields() {
            // Bound recursive printer depth even for untrusted input to the CLI.
            if f.depth > 64 {
                return Err(format!(
                    "Excessive vector depth at {}.{}",
                    self.path, f.name
                ));
            }
            if let FieldType::Named { name, path } = &f.ty
                && paths.get(name.as_str()).copied() != Some(path.as_str())
            {
                return Err(format!(
                    "Unresolved reference {path} as {name} at {}.{}",
                    self.path, f.name
                ));
            }
        }
        Ok(())
    }
}

impl<'a> Emitter<'a> {
    fn schema(&self, key: &'a str) -> Expression<'a> {
        self.member("Schema", key)
    }
    fn apply(&self, key: &'a str, value: Expression<'a>) -> Expression<'a> {
        self.call(self.schema(key), [value])
    }
    fn safe_index(&self) -> Expression<'a> {
        self.call(
            self.dot(self.schema("Int"), "check"),
            [
                self.apply(
                    "isGreaterThanOrEqualTo",
                    Expression::new_numeric_literal(SPAN, 0., None, NumberBase::Decimal, &self.0),
                ),
                self.apply(
                    "isLessThanOrEqualTo",
                    self.member("Number", "MAX_SAFE_INTEGER"),
                ),
            ],
        )
    }
    fn field_schema(
        &self,
        f: &'a Field,
        lazy: bool,
        budget: u32,
        body: &mut ArenaVec<'a, Statement<'a>>,
    ) -> Expression<'a> {
        let mut value = match &f.ty {
            FieldType::Str => self.schema("String"),
            FieldType::Bool => self.schema("Boolean"),
            FieldType::U64 => self.id("safeIndex"),
            FieldType::Named { name, .. } if lazy => {
                self.apply("suspend", self.arrow([], self.id(name)))
            }
            FieldType::Named { name, .. } => self.id(name),
        };
        // Oxlint permits three nested calls. A variant already spends
        // all three on Union, the tag and the payload. Bind completed
        // subexpressions without evaluating suspended references.
        let mut depth = u32::from(lazy && matches!(f.ty, FieldType::Named { .. }));
        for i in 0..=f.depth {
            let last = i == f.depth;
            if (last && depth > budget) || (!last && depth == 3) {
                let id = self
                    .0
                    .allocator()
                    .alloc_str(&format!("field{}", body.len()));
                body.push(self.constant(id, value, false));
                value = self.id(id);
                depth = 0;
            }
            if !last {
                value = self.apply("Array", value);
                depth += 1;
            }
        }
        value
    }
    fn record(
        &self,
        fields: &'a [Field],
        lazy: bool,
        budget: u32,
        body: &mut ArenaVec<'a, Statement<'a>>,
    ) -> Expression<'a> {
        self.apply(
            "Struct",
            self.obj(
                fields
                    .iter()
                    .map(|f| (f.name.as_str(), self.field_schema(f, lazy, budget, body))),
            ),
        )
    }
    fn schema_value(
        &self,
        d: &'a Definition,
        lazy: bool,
        body: &mut ArenaVec<'a, Statement<'a>>,
    ) -> Expression<'a> {
        if d.variants.is_empty() {
            return self.record(&d.fields, lazy, 2, body);
        }
        let values = d.variants.iter().map(|v| {
            ArrayExpressionElement::from(if v.fields.is_empty() {
                self.apply("Literal", self.lit(&v.name))
            } else {
                self.apply(
                    "Struct",
                    self.obj([(v.name.as_str(), self.record(&v.fields, lazy, 0, body))]),
                )
            })
        });
        self.apply(
            "Union",
            Expression::new_array_expression(
                SPAN,
                ArenaVec::from_iter_in(values, &self.0),
                &self.0,
            ),
        )
    }
    fn record_type(&self, fields: impl Iterator<Item = (&'a str, TSType<'a>)>) -> TSType<'a> {
        let a = &self.0;
        let members = fields.map(|(name, t)| {
            TSSignature::new_ts_property_signature(
                SPAN,
                false,
                false,
                true,
                PropertyKey::new_static_identifier(SPAN, name, a),
                Some(ArenaBox::new_in(TSTypeAnnotation::new(SPAN, t, a), a)),
                a,
            )
        });
        TSType::new_ts_type_literal(SPAN, ArenaVec::from_iter_in(members, a), a)
    }
    fn fields_type(&self, fields: &'a [Field], aliases: &HashSet<&str>) -> TSType<'a> {
        let a = &self.0;
        self.record_type(fields.iter().map(|f| {
            let mut t = match &f.ty {
                FieldType::Str => TSType::new_ts_string_keyword(SPAN, a),
                FieldType::Bool => TSType::new_ts_boolean_keyword(SPAN, a),
                FieldType::U64 => TSType::new_ts_number_keyword(SPAN, a),
                FieldType::Named { name, .. } if aliases.contains(name.as_str()) => {
                    self.reference(name)
                }
                FieldType::Named { name, .. } => {
                    self.schema_type(TSTypeName::new_identifier_reference(SPAN, name.as_str(), a))
                }
            };
            for _ in 0..f.depth {
                t = TSType::new_ts_type_operator_type(
                    SPAN,
                    TSTypeOperatorOperator::Readonly,
                    TSType::new_ts_array_type(SPAN, t, a),
                    a,
                );
            }
            (f.name.as_str(), t)
        }))
    }
    fn shape(&self, d: &'a Definition, aliases: &HashSet<&str>) -> TSType<'a> {
        if d.variants.is_empty() {
            return self.fields_type(&d.fields, aliases);
        }
        let a = &self.0;
        let types = d.variants.iter().map(|v| {
            if v.fields.is_empty() {
                TSType::new_ts_literal_type(
                    SPAN,
                    TSLiteral::new_string_literal(SPAN, v.name.as_str(), None, a),
                    a,
                )
            } else {
                self.record_type(std::iter::once((
                    v.name.as_str(),
                    self.fields_type(&v.fields, aliases),
                )))
            }
        });
        TSType::new_ts_union_type(SPAN, ArenaVec::from_iter_in(types, a), a)
    }
    fn recursive(
        &self,
        d: &'a Definition,
        aliases: &HashSet<&str>,
        body: &mut ArenaVec<'a, Statement<'a>>,
    ) {
        let a = &self.0;
        let name = d.name.as_str();
        let alias = Declaration::new_ts_type_alias_declaration(
            SPAN,
            BindingIdentifier::new(SPAN, name, a),
            None,
            self.shape(d, aliases),
            false,
            a,
        );
        body.push(Statement::new_export_declaration(SPAN, alias, a));
        let codec = TSTypeName::new_qualified_name(
            SPAN,
            TSTypeName::new_identifier_reference(SPAN, "Schema", a),
            IdentifierName::new(SPAN, "Codec", a),
            a,
        );
        let ty = TSType::new_ts_type_reference(
            SPAN,
            codec,
            Some(self.args([self.reference(name), self.reference(name)])),
            a,
        );
        let value = self.schema_value(d, true, body);
        body.push(self.typed_constant(name, value, true, Some(ty)));
    }
}

pub(super) fn emit(input: &str) -> Result<String, String> {
    let definitions: Vec<Definition> = serde_json::from_str(input).map_err(|e| e.to_string())?;
    if definitions.is_empty() {
        return Err("No declarations".into());
    }
    unique(definitions.iter().map(|d| d.name.as_str()))?;
    let paths: HashMap<_, _> = definitions
        .iter()
        .map(|d| (d.name.as_str(), d.path.as_str()))
        .collect();
    let mut pending: HashSet<_> = paths.keys().copied().collect();
    for d in &definitions {
        d.validate(&paths)?;
    }
    let arena = Allocator::default();
    let emitter = Emitter(AstBuilder::new(&arena));
    let a = &emitter.0;
    let mut body = ArenaVec::new_in(a);
    body.push(emitter.import("effect", &["Schema"], ImportOrExportKind::Value));
    if definitions
        .iter()
        .any(|d| d.fields().any(|f| matches!(f.ty, FieldType::U64)))
    {
        body.push(emitter.constant("safeIndex", emitter.safe_index(), false));
    }
    // Emit ready dependencies first. The remaining cycles and their consumers
    // need explicit types and delayed references to avoid eager initialization.
    loop {
        let before = pending.len();
        for d in &definitions {
            if pending.contains(d.name.as_str())
                && !d.fields().any(|f| {
                    matches!(&f.ty, FieldType::Named { name, .. } if pending.contains(name.as_str()))
                })
            {
                let value = emitter.schema_value(d, false, &mut body);
                body.push(emitter.constant(&d.name, value, true));
                let _ = pending.remove(d.name.as_str());
            }
        }
        if pending.len() == before {
            break;
        }
    }
    for d in &definitions {
        if pending.contains(d.name.as_str()) {
            emitter.recursive(d, &pending, &mut body);
        }
    }
    Ok(Emitter::print(&body))
}

#[cfg(test)]
mod tests {
    use super::{Emitter, Field, FieldType, emit};
    use oxc_allocator::{Allocator, ArenaVec};
    use oxc_ast::{ast::Expression, builder::AstBuilder};

    #[test]
    fn wraps_recursive_fields_in_nested_arrays() -> Result<(), String> {
        let field = Field {
            name: "items".into(),
            ty: FieldType::Named {
                path: "model.Tree".into(),
                name: "Tree".into(),
            },
            depth: 2,
        };
        let arena = Allocator::default();
        let emitter = Emitter(AstBuilder::new(&arena));
        let value = emitter.field_schema(&field, true, 3, &mut ArenaVec::new_in(&emitter.0));
        let mut node = &value;
        for method in ["Array", "Array", "suspend"] {
            let Expression::CallExpression(call) = node else {
                return Err(format!("Missing {method} call"));
            };
            let Expression::StaticMemberExpression(member) = &call.callee else {
                return Err("Expected schema method".into());
            };
            assert_eq!(member.property.name.as_str(), method);
            assert_eq!(call.arguments.len(), 1);
            node = call.arguments[0]
                .as_expression()
                .ok_or("Expected argument")?;
        }
        assert!(matches!(node, Expression::ArrowFunctionExpression(_)));
        Ok(())
    }

    #[test]
    fn resolves_only_the_declared_nominal_type() -> Result<(), String> {
        let input = r#"[{"path":"model.Left","name":"Left","fields":[{"name":"items","ty":{"Named":{"path":"model.Right","name":"Right"}},"depth":2}],"variants":[]},{"path":"model.Right","name":"Right","fields":[],"variants":[{"name":"End","fields":[]},{"name":"Next","fields":[{"name":"child","ty":{"Named":{"path":"model.Left","name":"Left"}},"depth":0}]}]}]"#;
        let _ = emit(input)?;
        assert!(emit(&input.replacen("model.Right", "other.Right", 1)).is_err());
        assert!(emit(&input.replacen("model.Right", "model.Left", 1)).is_err());
        Ok(())
    }

    #[test]
    fn rejects_invalid_or_ambiguous_descriptions() {
        for bad in [
            "[]",
            r#"[{"path":"m.Number","name":"Number","fields":[],"variants":[]}]"#,
            r#"[{"path":"m.A","name":"A","fields":[],"variants":[]},{"path":"n.A","name":"A","fields":[],"variants":[]}]"#,
            r#"[{"path":"m.A","name":"B","fields":[],"variants":[]}]"#,
            r#"[{"path":"A","name":"A","fields":[],"variants":[]}]"#,
            r#"[{"path":"m.A","name":"A","fields":[{"name":"k","ty":"Missing","depth":0}],"variants":[]}]"#,
            r#"[{"path":"m.A","name":"A","fields":[{"name":"__proto__","ty":"Str","depth":0}],"variants":[]}]"#,
            r#"[{"path":"m.A","name":"A","fields":[{"name":"x","ty":"Str","depth":65}],"variants":[]}]"#,
            r#"[{"path":"m.A","name":"A","fields":[{"name":"x","ty":"Bool","depth":0}],"variants":[{"name":"A","fields":[]}]}]"#,
        ] {
            assert!(emit(bad).is_err(), "{bad}");
        }
    }
}
