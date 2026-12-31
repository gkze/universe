//! Project selected, unmangled Rust exports into a 64-bit Blood extern service.
//! Pointer intent is supplied by the importer. Refuse unmatched annotations.
use heck::ToShoutySnakeCase;
use std::collections::{BTreeMap, BTreeSet};
use std::fmt::Write as _;
use syn::{FnArg, Item, Pat, ReturnType, Type};

fn scalar(ty: &Type) -> Option<&'static str> {
    let Type::Path(path) = ty else { return None };
    if path.qself.is_some() {
        return None;
    }
    match path.path.get_ident()?.to_string().as_str() {
        "usize" | "u64" => Some("u64"),
        "i64" => Some("i64"),
        "i32" => Some("i32"),
        "u32" => Some("u32"),
        _ => None,
    }
}

fn named(ty: &Type, name: &str) -> bool {
    matches!(ty, Type::Path(p) if p.qself.is_none() && p.path.leading_colon.is_none()
        && p.path.segments.iter().all(|s| s.arguments.is_empty())
        && p.path.segments.iter().map(|s| s.ident.to_string()).eq(name.split("::")))
}

fn byte(ty: &Type) -> bool {
    named(ty, "u8") || named(ty, "std::ffi::c_char")
}

// A Rust enum is only a scalar on this boundary with an explicit integer
// representation and no payloads. Reject missing, conditional, or ambiguous
// definitions.
fn representation<'a>(files: &'a [syn::File], name: &str) -> Option<(&'a syn::ItemEnum, Type)> {
    let ident = name.rsplit("::").next()?;
    let mut choices = files.iter().flat_map(|file| {
        file.items.iter().filter_map(move |item| match item {
            Item::Enum(e) if e.ident == ident => Some((file, e)),
            _ => None,
        })
    });
    let (file, item) = choices.next()?;
    if choices.next().is_some()
        || conditional(&file.attrs)
        || conditional(&item.attrs)
        || item
            .variants
            .iter()
            .any(|v| !matches!(v.fields, syn::Fields::Unit) || conditional(&v.attrs))
    {
        return None;
    }
    let mut attrs = item.attrs.iter().filter(|a| a.path().is_ident("repr"));
    let repr = attrs.next()?.parse_args::<Type>().ok()?;
    if attrs.next().is_some() {
        return None;
    }
    Some((item, repr))
}

fn parameters(sig: &syn::Signature, roles: &mut BTreeMap<&str, &str>) -> Result<String, String> {
    let mut result = Vec::new();
    // Check every argument before consuming slice lengths in pairs.
    if sig
        .inputs
        .iter()
        .any(|arg| matches!(arg, FnArg::Typed(a) if conditional(&a.attrs)))
    {
        return Err(format!("conditional argument in {}", sig.ident));
    }
    let mut inputs = sig.inputs.iter();
    while let Some(arg) = inputs.next() {
        let FnArg::Typed(arg) = arg else {
            return Err("method receiver".into());
        };
        let Pat::Ident(id) = &*arg.pat else {
            return Err("expected named argument".into());
        };
        let name = id.ident.to_string();
        let role = roles.remove(name.as_str());
        let bad = || format!("unsupported argument {}.{name} ({role:?})", sig.ident);
        let field = match (&*arg.ty, role) {
            (Type::Ptr(ptr), Some("slice")) if byte(&ptr.elem) => {
                let Some(FnArg::Typed(length)) = inputs.next() else {
                    return Err(bad());
                };
                if !matches!(&*length.ty, Type::Path(p) if p.path.is_ident("usize")) {
                    return Err(bad());
                }
                let access = if ptr.mutability.is_some() { "mut " } else { "" };
                format!("{access}{name}: [u8]")
            }
            (Type::Ptr(ptr), Some("out"))
                if ptr.mutability.is_some() && matches!(&*ptr.elem, Type::Ptr(_)) =>
            {
                format!("@ptr mut {name}: [u64]")
            }
            (Type::Ptr(ptr), Some("word_out"))
                if ptr.mutability.is_some() && named(&ptr.elem, "u64") =>
            {
                format!("@ptr mut {name}: [u64]")
            }
            (Type::Ptr(ptr), Some("words")) if ptr.const_token.is_some() => {
                format!("@ptr {name}: [u64]")
            }
            (Type::Ptr(ptr), Some("cstr")) if ptr.const_token.is_some() && byte(&ptr.elem) => {
                format!("{name}: std.ffi.CStr")
            }
            (Type::Ptr(_), Some("handle")) => format!("{name}: u64"),
            (ty, None) => format!("{name}: {}", scalar(ty).ok_or_else(bad)?),
            _ => return Err(bad()),
        };
        result.push(field);
    }
    Ok(result.join(", "))
}

fn identifier(name: &str) -> bool {
    name.starts_with(|c: char| c.is_ascii_alphabetic())
        && name.bytes().all(|b| b.is_ascii_alphanumeric() || b == b'_')
}

fn conditional(attrs: &[syn::Attribute]) -> bool {
    attrs
        .iter()
        .any(|attribute| attribute.path().is_ident("cfg") || attribute.path().is_ident("cfg_attr"))
}

fn decimal_u32(expr: &syn::Expr) -> Option<u32> {
    let syn::Expr::Lit(literal) = expr else {
        return None;
    };
    if !literal.attrs.is_empty() {
        return None;
    }
    let syn::Lit::Int(value) = &literal.lit else {
        return None;
    };
    if !value.suffix().is_empty() {
        return None;
    }
    let text = value.to_string();
    if !text.as_bytes().first().is_some_and(u8::is_ascii_digit)
        || !text
            .bytes()
            .all(|byte| byte.is_ascii_digit() || byte == b'_')
    {
        return None;
    }
    value.base10_digits().parse::<u32>().ok()
}

// Require one explicit u32 enum with literal discriminants so generated
// constants cannot drift with implicit or conditional values.
fn enum_constants(files: &[syn::File], selection: &str) -> Result<String, String> {
    let mut fields = selection.split_whitespace();
    let name = fields
        .next()
        .and_then(|field| field.strip_prefix("constants="))
        .filter(|s| identifier(s))
        .ok_or("expected constants=Enum")?;
    let prefix = fields
        .next()
        .and_then(|field| field.strip_prefix("prefix="))
        .filter(|s| identifier(s))
        .ok_or("expected prefix=Prefix")?;
    let (item, repr) = representation(files, name).ok_or("expected a unique fieldless enum")?;
    if fields.next().is_some()
        || !named(&repr, "u32")
        || !item.generics.params.is_empty()
        || item.generics.where_clause.is_some()
        || item.variants.is_empty()
    {
        return Err(format!("expected one unconditional repr(u32) enum {name}"));
    }
    let mut names = BTreeSet::new();
    let mut numbers = BTreeSet::new();
    let mut result = String::new();
    for variant in &item.variants {
        let id = variant.ident.to_string();
        if !identifier(&id) {
            return Err(format!("unsupported variant {id}"));
        }
        let value = variant
            .discriminant
            .as_ref()
            .and_then(|(_, expr)| decimal_u32(expr))
            .ok_or_else(|| format!("expected explicit decimal literal for {id}"))?;
        let constant = format!("{prefix}{}", id.to_shouty_snake_case());
        if !names.insert(constant.clone()) || !numbers.insert(value) {
            return Err(format!("duplicate constant name or value for {id}"));
        }
        writeln!(result, "pub const {constant}: u32 = {value}")
            .map_err(|error| error.to_string())?;
    }
    Ok(result)
}

fn method(files: &[syn::File], selection: &str) -> Result<String, String> {
    let mut fields = selection.split_whitespace();
    let (name, symbol) = fields
        .next()
        .and_then(|s| s.split_once('='))
        .ok_or("expected name=symbol")?;
    if !identifier(name) || !identifier(symbol) {
        return Err("invalid name".into());
    }
    let mut roles = BTreeMap::new();
    for option in fields {
        let (arg, role) = option.split_once('=').ok_or("expected parameter=role")?;
        if roles.insert(arg, role).is_some() {
            return Err("duplicate role".into());
        }
    }
    let mut matches = files.iter().flat_map(|file| {
        file.items.iter().filter_map(move |item| match item {
            Item::Fn(f) if f.sig.ident == symbol => Some((file, f)),
            _ => None,
        })
    });
    let (file, function) = matches.next().ok_or_else(|| format!("missing {symbol}"))?;
    let sig = &function.sig;
    let exported = function.attrs.iter().any(|a| {
        a.path().is_ident("no_mangle")
            || (a.path().is_ident("unsafe")
                && a.parse_args::<syn::Ident>().is_ok_and(|i| i == "no_mangle"))
    });
    if !exported
        || matches.next().is_some()
        || sig.variadic.is_some()
        || sig.asyncness.is_some()
        || !sig.generics.params.is_empty()
        || sig
            .abi
            .as_ref()
            .and_then(|a| a.name.as_ref())
            .is_none_or(|v| v.value() != "C")
        || conditional(&file.attrs)
        || conditional(&function.attrs)
    {
        return Err(format!("expected one unconditional C export for {symbol}"));
    }
    let args = parameters(sig, &mut roles)?;
    let result = match (&sig.output, roles.remove("result")) {
        (ReturnType::Default, None) => String::new(),
        (ReturnType::Type(_, ty), None) => {
            format!(" -> {}", scalar(ty).ok_or("unknown return type")?)
        }
        (ReturnType::Type(_, ty), Some(alias)) if named(ty, alias) => {
            format!(
                " -> {}",
                representation(files, alias)
                    .and_then(|(_, repr)| scalar(&repr))
                    .ok_or("unsupported enum representation")?
            )
        }
        _ => return Err(format!("unsupported result of {symbol}")),
    };
    if !roles.is_empty() {
        return Err(format!("unused annotations for {symbol}: {roles:?}"));
    }
    Ok(format!("    fn {name}({args}){result} = \"{symbol}\";\n"))
}

pub(super) fn emit(
    input: &str,
    namespace: &str,
    service: &str,
    functions: &[String],
) -> Result<String, String> {
    if !identifier(namespace) || !identifier(service) || functions.is_empty() {
        return Err("invalid import request".into());
    }
    let files = input
        .split('\0')
        .map(syn::parse_file)
        .collect::<Result<Vec<_>, _>>()
        .map_err(|error| error.to_string())?;
    let mut constants = None;
    let mut methods = Vec::new();
    for selection in functions {
        if selection.trim_start().starts_with("constants=") {
            if constants.is_some() {
                return Err("duplicate constants selection".into());
            }
            constants = Some(enum_constants(&files, selection)?);
        } else {
            methods.push(selection);
        }
    }
    let mut source = format!("namespace {namespace}\n\n");
    if let Some(block) = constants {
        source.push_str(&block);
        source.push('\n');
    }
    source.push_str("pub extern service ");
    source.push_str(service);
    source.push_str(" {\n");
    for item in methods {
        source.push_str(&method(&files, item)?);
    }
    source.push_str("}\n");
    Ok(source)
}

#[cfg(test)]
mod tests {
    use super::emit;

    #[test]
    fn output_word_requires_a_mutable_u64() {
        let input = r#"#[no_mangle] unsafe extern "C" fn size(n: *mut u64) {}"#;
        let methods = ["size=size n=word_out".into()];
        assert!(
            emit(input, "test", "Bridge", &methods)
                .is_ok_and(|source| source.contains("@ptr mut n: [u64]"))
        );
        for ty in ["*const u64", "*mut u32", "*mut *mut u64"] {
            let changed = input.replace("*mut u64", ty);
            assert!(emit(&changed, "test", "Bridge", &methods).is_err());
        }
    }

    #[test]
    fn derives_only_explicit_fieldless_enum_representations() {
        let input = r#"#[repr(u32)] enum Status { Ok = 0 }
            #[no_mangle] extern "C" fn call() -> c::Status { c::Status::Ok }"#;
        let project = |source: &str| {
            emit(
                source,
                "test",
                "Bridge",
                &["invoke=call result=c::Status".into()],
            )
        };
        assert!(project(input).is_ok_and(|s| s.contains(" -> u32")));
        for changed in [
            input.replace("#[repr(u32)]", ""),
            input.replace("Ok = 0", "Ok(u8)"),
            input.replace("c::Status", "other::Status"),
            format!("{input} enum Status {{ Other }}"),
            input.replace("#[repr(u32)]", r#"#[cfg(feature = "x")] #[repr(u32)]"#),
            input.replace(
                "#[repr(u32)]",
                r#"#[cfg_attr(feature = "x", repr(u32))] #[repr(u32)]"#,
            ),
            input.replace("Ok = 0", r#"#[cfg(feature = "x")] Ok = 0"#),
            format!(r#"#![cfg(feature = "x")] {input}"#),
            format!(r#"#![cfg_attr(target_os = "macos", allow(dead_code))] {input}"#),
            input.replace("#[no_mangle]", r#"#[cfg(feature = "x")] #[no_mangle]"#),
            input.replace(
                "#[no_mangle]",
                r#"#[cfg_attr(target_os = "macos", allow(dead_code))] #[no_mangle]"#,
            ),
        ] {
            assert!(project(&changed).is_err(), "{changed}");
        }
    }

    #[test]
    fn refuses_ambiguous_pointers_or_a_changed_slice_abi() {
        let input = r#"#[unsafe(no_mangle)] unsafe extern "C" fn call(data: *mut u8, n: usize) -> usize { n }"#;
        let request = ["invoke=call data=slice".into()];
        assert!(emit(input, "test", "Bridge", &request).is_ok());
        for changed in [
            input.replace("n: usize", "#[cfg(unix)] n: usize"),
            input.replace("data:", "#[cfg_attr(unix, cfg(test))] data:"),
            input.replace("data:", "#[cfg(unix)] flag: u32, data:"),
        ] {
            assert!(emit(&changed, "test", "Bridge", &request).is_err());
        }
        assert!(emit(input, "test", "Bridge", &["invoke=call".into()]).is_err());
        assert!(
            emit(
                &input.replace("n: usize", "n: i32"),
                "test",
                "Bridge",
                &request
            )
            .is_err()
        );
        assert!(
            emit(
                &input.replace("data:", "bytes:"),
                "test",
                "Bridge",
                &request
            )
            .is_err()
        );
        assert!(
            emit(
                &input.replace("no_mangle", "other"),
                "test",
                "Bridge",
                &request
            )
            .is_err()
        );
        for changed in [
            input.replace(
                "#[unsafe(no_mangle)]",
                r#"#[cfg(feature = "x")] #[unsafe(no_mangle)]"#,
            ),
            input.replace(
                "#[unsafe(no_mangle)]",
                r#"#[cfg_attr(target_os = "macos", allow(dead_code))] #[unsafe(no_mangle)]"#,
            ),
            format!(r#"#![cfg(feature = "x")] {input}"#),
            format!(r#"#![cfg_attr(target_os = "macos", allow(dead_code))] {input}"#),
        ] {
            assert!(
                emit(&changed, "test", "Bridge", &request).is_err(),
                "{changed}"
            );
        }
    }

    fn project_constants(source: &str, selection: &str) -> Result<String, String> {
        emit(source, "test", "Bridge", &[selection.to_string()])
    }

    #[test]
    fn generates_opt_in_u32_constants_for_repr_u32_enums() {
        let input = r#"
            #[repr(u32)]
            enum MVCCStatus {
                OK = 0,
                BusySnapshot = 1,
                WriteConflict = 2,
            }
            #[no_mangle]
            extern "C" fn call() -> MVCCStatus { MVCCStatus::OK }
        "#;
        let request = [
            String::from("invoke=call result=MVCCStatus"),
            String::from("constants=MVCCStatus prefix=MVCC_"),
        ];
        let expected = concat!(
            "namespace test\n\n",
            "pub const MVCC_OK: u32 = 0\n",
            "pub const MVCC_BUSY_SNAPSHOT: u32 = 1\n",
            "pub const MVCC_WRITE_CONFLICT: u32 = 2\n\n",
            "pub extern service Bridge {\n",
            "    fn invoke() -> u32 = \"call\";\n",
            "}\n"
        );
        assert!(
            emit(input, "test", "Bridge", &request)
                .is_ok_and(|projected| projected.as_str() == expected)
        );
        let plain = concat!(
            "namespace test\n\n",
            "pub extern service Bridge {\n",
            "    fn invoke() -> u32 = \"call\";\n",
            "}\n"
        );
        assert!(
            emit(input, "test", "Bridge", &request[..1])
                .is_ok_and(|projected| projected.as_str() == plain)
        );
        let generic = "#[repr(u32)] enum Mode { OK = 0, HTTP2Failure = 7 }";
        let generic_expected = concat!(
            "namespace test\n\n",
            "pub const CODE_OK: u32 = 0\n",
            "pub const CODE_HTTP2_FAILURE: u32 = 7\n\n",
            "pub extern service Bridge {\n",
            "}\n"
        );
        assert!(
            project_constants(generic, "constants=Mode prefix=CODE_")
                .is_ok_and(|projected| projected.as_str() == generic_expected)
        );
    }

    #[test]
    fn rejects_invalid_or_duplicate_constant_selections() {
        let input = "#[repr(u32)] enum MVCCStatus { OK = 0, BusySnapshot = 1 }";
        for selection in [
            "constants=MVCCStatus",
            "constants=MVCCStatus prefix=",
            "constants=MVCCStatus prefix=1MVCC_",
            "constants=MVCCStatus prefix=BAD-PREFIX",
            "constants=MVCCStatus prefix=MVCC_ extra=1",
            "constants=MVCCStatus prefix=MVCC_ prefix=OTHER_",
            "constants=MVCCStatus prefix=MVCC_ trailing",
            "constants= prefix=MVCC_",
            "constants=Bad-Name prefix=MVCC_",
            "constants=1Status prefix=MVCC_",
        ] {
            assert!(project_constants(input, selection).is_err(), "{selection}");
        }
        let duplicate = [
            String::from("constants=MVCCStatus prefix=MVCC_"),
            String::from("constants=MVCCStatus prefix=OTHER_"),
        ];
        assert!(emit(input, "test", "Bridge", &duplicate).is_err());
        let ambiguous = format!("{input}\n#[repr(u32)] enum MVCCStatus {{ Other = 2 }}");
        assert!(project_constants(&ambiguous, "constants=MVCCStatus prefix=MVCC_").is_err());
        let duplicate_source = format!("{input}\0{input}");
        assert!(project_constants(&duplicate_source, "constants=MVCCStatus prefix=MVCC_").is_err());
    }

    #[test]
    fn rejects_non_u32_repr_conditional_or_unsupported_enums() {
        let selection = "constants=Status prefix=TEST_";
        for source in [
            "enum Status { OK = 0 }",
            "#[repr(u8)] enum Status { OK = 0 }",
            "#[repr(C)] enum Status { OK = 0 }",
            "#[repr(i32)] enum Status { OK = 0 }",
            "#[repr(usize)] enum Status { OK = 0 }",
            "#[repr(u64)] enum Status { OK = 0 }",
            "#[repr(C, u32)] enum Status { OK = 0 }",
            "#[repr(align(4))] enum Status { OK = 0 }",
            "#[repr(u32)] #[repr(C)] enum Status { OK = 0 }",
            r#"#[cfg(feature = "x")] #[repr(u32)] enum Status { OK = 0 }"#,
            r#"#[cfg_attr(target_os = "macos", repr(u32))] #[repr(u8)] enum Status { OK = 0 }"#,
            r#"#[repr(u32)] #[cfg_attr(target_os = "macos", allow(dead_code))] enum Status { OK = 0 }"#,
            r#"#[repr(u32)] enum Status { #[cfg(feature = "x")] OK = 0 }"#,
            r#"#[repr(u32)] enum Status { #[cfg_attr(target_os = "macos", allow(dead_code))] OK = 0 }"#,
            r#"#![cfg(feature = "x")] #[repr(u32)] enum Status { OK = 0 }"#,
            r#"#![cfg_attr(target_os = "macos", allow(dead_code))] #[repr(u32)] enum Status { OK = 0 }"#,
            "#[repr(u32)] enum Status<T> { OK = 0 }",
            "#[repr(u32)] enum Status {}",
            "#[repr(u32)] enum Status { OK }",
            "#[repr(u32)] enum Status { OK(u32) = 0 }",
            "#[repr(u32)] enum Status { OK { value: u32 } = 0 }",
            "#[repr(u32)] enum Status { OK() = 0 }",
            "#[repr(u32)] enum Status { OK {} = 0 }",
            "mod inner { #[repr(u32)] pub enum Status { OK = 0 } }",
            "#[repr(u32)] enum Status { r#OK = 0 }",
            "#[repr(u32)] enum Status { É = 0 }",
        ] {
            assert!(project_constants(source, selection).is_err(), "{source}");
        }
    }

    #[test]
    fn scopes_inner_attributes_to_their_own_source_file() {
        let enum_source = "#[repr(u32)] enum Status { OK = 0 }";
        let conditional_enum = r#"#![cfg(feature = "x")]
            #[repr(u32)] enum Status { OK = 0 }"#;
        let conditional_enum_attr = r#"#![cfg_attr(target_os = "macos", allow(dead_code))]
            #[repr(u32)] enum Status { OK = 0 }"#;
        let function_source = r#"#[no_mangle]
            extern "C" fn call() -> Status { Status::OK }"#;
        let conditional_function = r#"#![cfg_attr(target_os = "macos", allow(dead_code))]
            #[no_mangle] extern "C" fn call() -> Status { Status::OK }"#;
        let other_conditional = r#"#![cfg(feature = "x")]
            #[no_mangle] extern "C" fn other() {}"#;
        let constants = ["constants=Status prefix=TEST_".to_string()];
        let result = ["invoke=call result=Status".to_string()];
        assert!(
            emit(
                &format!("{enum_source}\0{other_conditional}"),
                "test",
                "Bridge",
                &constants
            )
            .is_ok()
        );
        assert!(
            emit(
                &format!("{other_conditional}\0{enum_source}"),
                "test",
                "Bridge",
                &constants
            )
            .is_ok()
        );
        assert!(
            emit(
                &format!("{conditional_enum}\0{function_source}"),
                "test",
                "Bridge",
                &constants
            )
            .is_err()
        );
        assert!(
            emit(
                &format!("{function_source}\0{enum_source}\0{other_conditional}"),
                "test",
                "Bridge",
                &result
            )
            .is_ok()
        );
        assert!(
            emit(
                &format!("{conditional_function}\0{enum_source}"),
                "test",
                "Bridge",
                &result
            )
            .is_err()
        );
        assert!(
            emit(
                &format!("{function_source}\0{conditional_enum}"),
                "test",
                "Bridge",
                &result
            )
            .is_err()
        );
        assert!(
            emit(
                &format!("{function_source}\0{conditional_enum_attr}"),
                "test",
                "Bridge",
                &result
            )
            .is_err()
        );
    }

    #[test]
    fn rejects_non_decimal_or_duplicate_discriminants() {
        let selection = "constants=Status prefix=TEST_";
        for variants in [
            "OK",
            "OK = 1 + 1",
            "OK = OTHER",
            "OK = 0x1",
            "OK = 0b1",
            "OK = 0o1",
            "OK = -1",
            "OK = 1u32",
            "OK = 1 << 1",
            "OK = (1)",
            "OK = 4294967296",
            r#"OK = "1""#,
            "OK = 1.0",
            "A = 0, A = 1",
            "FooBar = 0, Foo_Bar = 1",
            "A = 0, B = 0",
        ] {
            let source = format!("#[repr(u32)] enum Status {{ {variants} }}");
            assert!(project_constants(&source, selection).is_err(), "{variants}");
        }
    }
}
