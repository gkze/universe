/**
 * Build strict JSON codecs from the Blood types projected into Schema.
 * Rules uses them to encode requests and decode replies for Client.
 */
import { Reply, Request } from "#Schema";
import type { Error as NativeError } from "#Schema";
import { Schema } from "effect";

export type Request = typeof Request.Type;
export type Failure = typeof NativeError.Type;

export const encodeRequest = Schema.encodeEffect(Schema.fromJsonString(Request), {
  onExcessProperty: "error",
});

export const decodeReply = Schema.decodeEffect(Schema.fromJsonString(Reply), {
  onExcessProperty: "error",
});
