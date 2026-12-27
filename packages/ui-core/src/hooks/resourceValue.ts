import type { Resource } from "solid-js";

// Solid throws on a failed resource read. These hooks expose failures via
// error() and keep the last successful value accessible during refresh.
export function resourceValue<T>(resource: Resource<T>): T | undefined {
    return resource.state === "errored" ? undefined : resource();
}
