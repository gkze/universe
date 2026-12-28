# MCP server

A server for the [Model Context Protocol](https://modelcontextprotocol.io),
written in [Blood](https://blood-lang.org): an agent's app starts the program and
calls its tools over standard input and output.
[`packages/autobrain`](../autobrain) is built on it.

## What it provides

One enum is the whole declaration. A variant is a tool and its fields are the
arguments. The doc comments are what the model reads, and leaving one out does
not compile.

```blood
@derive(std.Json, mcp.Tools)
enum Request {
    /// Add numbers.
    AddUp {
        /// What to add.
        numbers: Vec<i64>
        /// Said before the sum.
        label: Option<str>
    }
}

mcp.serve<Request>(server, |r| match r { .AddUp { numbers, label } => … })?
```

The model sees `add_up`, with a JSON Schema in which `numbers` is required. An
argument can be text, a number, a boolean, a list of these, or an `Option` of
any. Arguments of another type, and names the tool does not have, never reach the
program: the model is told what is wrong, so it can call again.

- **[`src/tools.blood`](src/tools.blood)** derives the tools from the enum.
- **[`src/serve.blood`](src/serve.blood)** has `serve`, and `reply_to`, which
  answers one message and needs no input or output.
- **[`src/results.blood`](src/results.blood)** has the replies as the protocol
  writes them.

## Which protocol

It speaks version `2026-07-28`, where every request stands alone, and
`2025-11-25` and `2025-06-18`, which begin with a handshake. Apps still use both
kinds. Blood's `jsonrpc` package reads and writes the messages.

It has tools only: no resources, prompts, progress or HTTP. Calls are answered
one at a time.

## Tests

`blood test -k mcp.` runs them, and needs nothing else.
