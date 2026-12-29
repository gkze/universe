//! Decode the fixed-width subset of Clang declarations emitted by Blood.
use crate::ast::identifier;
use serde::{Deserialize, Serialize};
use std::collections::HashSet;

// Bun exposes C names directly as FFIType members. The array constructor
// supplies both its indexed scalar type and its native conversion semantics.
macro_rules! scalars {
    ($($element:ident => $c:ident),+ $(,)?) => {
        #[derive(Clone, Copy, Debug, PartialEq, Eq)]
        pub(super) enum Scalar { $($element),+ }
        impl Scalar {
            fn parse(c:&str)->Result<Self,String>{
                match c {
                    $(stringify!($c)=>Ok(Self::$element),)+
                    _=>Err(format!("Unsupported Blood scalar {c}"))
                }
            }
            pub(super) const fn ffi(self)->&'static str{
                match self {$(Self::$element=>stringify!($c)),+}
            }
            pub(super) const fn array(self)->&'static str{
                match self {$(Self::$element=>concat!(stringify!($element), "Array")),+}
            }
        }
    };
}
scalars! {
    Int8 => int8_t, Uint8 => uint8_t,
    Int16 => int16_t, Uint16 => uint16_t,
    Int32 => int32_t, Uint32 => uint32_t,
    BigInt64 => int64_t, BigUint64 => uint64_t,
    Float32 => float, Float64 => double,
}

#[derive(Clone, Copy, PartialEq, Eq)]
pub(super) enum Passing {
    Value,
    Shared,
    Exclusive,
}
pub(super) struct Input {
    pub name: String,
    pub scalar: Scalar,
    pub passing: Passing,
}
impl Input {
    pub(super) const fn slice(&self) -> bool {
        !matches!(self.passing, Passing::Value)
    }
}
pub(super) struct Signature {
    pub name: String,
    pub parameters: Vec<Input>,
    pub returns: Option<Scalar>,
}
pub(super) struct Service {
    pub name: String,
    pub library: String,
    pub methods: Vec<Signature>,
    pub runtime: Vec<Signature>,
}

#[derive(Deserialize, Serialize)]
struct Translation {
    kind: String,
    inner: Vec<Node>,
}
#[derive(Deserialize, Serialize)]
struct Node {
    kind: String,
    #[serde(default)]
    loc: Location,
    #[serde(default)]
    name: String,
    #[serde(rename = "storageClass")]
    storage: Option<String>,
    #[serde(rename = "type")]
    ty: Option<QualType>,
    #[serde(default)]
    inner: Vec<Self>,
}
#[derive(Default, Deserialize, Serialize)]
struct Location {
    #[serde(rename = "includedFrom")]
    included: Option<serde_json::Value>,
}
#[derive(Deserialize, Serialize)]
struct QualType {
    #[serde(rename = "qualType")]
    spelling: String,
}

// Clang emits process-local pointers and source coordinates. Project onto
// the same data the decoder consumes before recording an observation.
pub(super) fn observe(input: &str) -> Result<String, String> {
    serde_json::to_string(&translation(input)?).map_err(|e| e.to_string())
}

fn translation(input: &str) -> Result<Translation, String> {
    let mut tree: Translation = serde_json::from_str(input).map_err(|e| e.to_string())?;
    if tree.kind != "TranslationUnitDecl" {
        return Err("Expected Clang translation unit".into());
    }
    tree.inner.retain(|node| {
        node.kind == "FunctionDecl"
            && node.loc.included.is_none()
            && !matches!(
                node.name.as_str(),
                "blood_last_trap_msg" | "blood_cdylib_last_trap"
            )
    });
    Ok(tree)
}

impl Node {
    fn spelling(&self) -> Result<&str, String> {
        self.ty
            .as_ref()
            .map(|t| t.spelling.as_str())
            .ok_or_else(|| format!("Missing type for {}", self.name))
    }
    fn signature(&self) -> Result<Signature, String> {
        let invalid = || format!("Invalid Blood declaration {}", self.name);
        let (result, args) = self.spelling()?.split_once(" (").ok_or_else(invalid)?;
        if self.storage.as_deref() != Some("extern")
            || args.contains("...")
            || args.contains("(*")
            || args == ")"
            || self.name == "__proto__"
            || !identifier(&self.name)
        {
            return Err(invalid());
        }
        let returns = if result == "void" {
            None
        } else {
            Some(Scalar::parse(result)?)
        };
        let mut names = HashSet::new();
        let mut parameters = Vec::new();
        let mut iter = self.inner.iter();
        while let Some(p) = iter.next() {
            if p.kind != "ParmVarDecl" {
                return Err(invalid());
            }
            let raw = p.spelling()?;
            let base = raw.strip_prefix("const ").unwrap_or(raw);
            let (name, scalar, passing) = if let Some(element) = base.strip_suffix(" *") {
                let name = p.name.strip_suffix("_ptr").ok_or_else(invalid)?;
                let len = iter.next().ok_or_else(invalid)?;
                if len.kind != "ParmVarDecl"
                    || len.name.strip_suffix("_len") != Some(name)
                    || len.spelling()? != "size_t"
                {
                    return Err(invalid());
                }
                (
                    name,
                    Scalar::parse(element)?,
                    if raw == base {
                        Passing::Exclusive
                    } else {
                        Passing::Shared
                    },
                )
            } else {
                (p.name.as_str(), Scalar::parse(base)?, Passing::Value)
            };
            if !identifier(name) || !names.insert(name) {
                return Err(invalid());
            }
            parameters.push(Input {
                name: name.to_owned(),
                scalar,
                passing,
            });
        }
        Ok(Signature {
            name: self.name.clone(),
            parameters,
            returns,
        })
    }
}

pub(super) fn decode(input: &str, name: String, library: String) -> Result<Service, String> {
    if !name.as_bytes().first().is_some_and(u8::is_ascii_uppercase)
        || !name.bytes().all(|c| c.is_ascii_alphanumeric())
        || matches!(
            name.as_str(),
            "Context"
                | "Layer"
                | "Effect"
                | "Invoke"
                | "Symbols"
                | "ReturnType"
                | "URL"
                | "FFIType"
                | "Function"
                | "Schema"
                | "Schemas"
        )
        || library.is_empty()
    {
        return Err(format!("Invalid Blood service {name}"));
    }
    let tree = translation(input)?;
    let mut service = Service {
        name,
        library,
        methods: vec![],
        runtime: vec![],
    };
    let mut names = HashSet::new();
    let required = [
        ("blood_thread_enter", Some(Scalar::Int32)),
        ("blood_thread_leave", None),
        ("blood_last_trap_code", Some(Scalar::Int32)),
    ];
    for node in &tree.inner {
        if !names.insert(&node.name) {
            return Err(format!("Duplicate export {}", node.name));
        }
        let f = node.signature()?;
        if let Some((_, result)) = required.iter().find(|(key, _)| *key == f.name) {
            if !f.parameters.is_empty() || f.returns != *result {
                return Err(format!("Invalid runtime export {}", f.name));
            }
            service.runtime.push(f);
        } else {
            if f.returns
                .into_iter()
                .chain(f.parameters.iter().map(|input| input.scalar))
                .any(|scalar| scalar.array() == service.name)
            {
                return Err(format!(
                    "Service name shadows a scalar constructor: {}",
                    service.name
                ));
            }
            service.methods.push(f);
        }
    }
    if service.runtime.len() != required.len() || service.methods.is_empty() {
        return Err("Incomplete Blood service".into());
    }
    Ok(service)
}
