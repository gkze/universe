//! Project selected, unmangled Rust exports into a 64-bit Blood extern service.
//! Pointer intent is supplied by the importer. Refuse unmatched annotations.
use std::collections::BTreeMap;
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
// representation and no payloads. Reject missing or ambiguous definitions.
fn representation(file: &syn::File, name: &str) -> Option<&'static str> {
    let ident = name.rsplit("::").next()?;
    let mut choices = file.items.iter().filter_map(|item| match item {
        Item::Enum(e) if e.ident == ident => Some(e),
        _ => None,
    });
    let item = choices.next()?;
    if choices.next().is_some()
        || item
            .variants
            .iter()
            .any(|v| !matches!(v.fields, syn::Fields::Unit))
    {
        return None;
    }
    let mut attrs = item.attrs.iter().filter(|a| a.path().is_ident("repr"));
    let repr = attrs.next()?.parse_args::<Type>().ok()?;
    if attrs.next().is_some() {
        return None;
    }
    scalar(&repr)
}

fn parameters(sig: &syn::Signature, roles: &mut BTreeMap<&str, &str>) -> Result<String, String> {
    let mut result = Vec::new();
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

fn method(file: &syn::File, selection: &str) -> Result<String, String> {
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
    let mut matches = file.items.iter().filter_map(|item| match item {
        Item::Fn(f) if f.sig.ident == symbol => Some(f),
        _ => None,
    });
    let function = matches.next().ok_or_else(|| format!("missing {symbol}"))?;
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
        || function
            .attrs
            .iter()
            .any(|a| a.path().is_ident("cfg") || a.path().is_ident("cfg_attr"))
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
                representation(file, alias).ok_or("unsupported enum representation")?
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
    let mut file = syn::File {
        shebang: None,
        attrs: Vec::new(),
        items: Vec::new(),
    };
    for source in input.split('\0') {
        file.items.extend(
            syn::parse_file(source)
                .map_err(|error| error.to_string())?
                .items,
        );
    }
    let mut source = format!("namespace {namespace}\n\npub extern service {service} {{\n");
    for item in functions {
        source.push_str(&method(&file, item)?);
    }
    source.push_str("}\n");
    Ok(source)
}

#[cfg(test)]
mod tests {
    use super::emit;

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
        ] {
            assert!(project(&changed).is_err());
        }
    }

    #[test]
    fn refuses_ambiguous_pointers_or_a_changed_slice_abi() {
        let input = r#"#[unsafe(no_mangle)] unsafe extern "C" fn call(data: *mut u8, n: usize) -> usize { n }"#;
        let request = ["invoke=call data=slice".into()];
        assert!(emit(input, "test", "Bridge", &request).is_ok());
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
    }
}
