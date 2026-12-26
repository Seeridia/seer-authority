import { readFile } from "node:fs/promises";
import { setTimeout as delay } from "node:timers/promises";
import { evaluate, externalSignals, observation } from "../src/server/ops/alerts";
import { operatorTransport } from "../src/server/ops/transport";

async function main() {
  const { health } = operatorTransport(process.env);
  const [signals, ...extra] = process.argv.slice(2);
  if (extra.length) throw new Error();
  async function read(path: "ready" | "metrics") {
    const response = await health(path);
    if (!response.ok) throw new Error();
    return response.json();
  }
  if ((await read("ready")).status !== "ready") throw new Error();
  const first = observation.parse(await read("metrics"));
  await delay(10000);
  const last = observation.parse(await read("metrics"));
  const external = signals
    ? externalSignals.parse(JSON.parse(await readFile(signals, "utf8")))
    : undefined;
  const result = evaluate(last, first, external);
  console.log(JSON.stringify(result));
  process.exitCode = result.critical.length ? 2 : result.warnings.length ? 1 : 0;
}
main().catch(() => {
  console.error("Probe or evidence unavailable. Verify the service network, TLS and input format.");
  process.exitCode = 2;
});
