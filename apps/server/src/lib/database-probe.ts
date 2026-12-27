// postgres.js and the SDK's PGlite adapter both accept a tagged template.
export type DatabaseQuery = (strings: TemplateStringsArray) => Promise<unknown>;

type ProbeResult = {
  latency: string;
  error?: "database unavailable" | "database timeout";
};

export function createDatabaseProbe(sql: DatabaseQuery, timeoutMs = 1_000) {
  let inFlight: Promise<ProbeResult> | undefined;

  return function probe(): Promise<ProbeResult> {
    if (inFlight) return inFlight;

    const start = performance.now();
    const latency = () => `${Math.round(performance.now() - start)}ms`;
    let timer: ReturnType<typeof setTimeout>;
    const deadline = new Promise<ProbeResult>((resolve) => {
      timer = setTimeout(() => resolve({ latency: latency(), error: "database timeout" }), timeoutMs);
    });

    // The deadline bounds the HTTP response. Neither adapter guarantees
    // cancellation. Keep returning the timeout until the actual query settles
    // so a stuck connection cannot consume the entire pool on repeated polls.
    const query = Promise.resolve()
      .then(() => sql`SELECT 1`)
      .then<ProbeResult, ProbeResult>(
        () => ({ latency: latency() }),
        () => ({ latency: latency(), error: "database unavailable" }),
      )
      .finally(() => {
        clearTimeout(timer);
        inFlight = undefined;
      });

    inFlight = Promise.race([query, deadline]);
    return inFlight;
  };
}
