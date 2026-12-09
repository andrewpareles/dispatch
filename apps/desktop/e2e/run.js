// Runs the end-to-end tests against the built app, one at a time (two at once, with the cloud's tests launching two
// apps each, keep the machine too busy for their timings), and prints each one's result.
// Each drives the app hidden with --mock-ai, against scratch repos and data in
// <tmp>/dispatch-e2e, where its log goes too. A fake gh comes first on PATH.
// Usage: node e2e/run.js [test ...], e.g. node e2e/run.js board
const { spawn } = require("node:child_process");
const fs = require("node:fs");
const os = require("node:os");
const path = require("node:path");

const TMP = path.join(fs.realpathSync(os.tmpdir()), "dispatch-e2e");
const tests = fs.readdirSync(__dirname).filter((f) => f.endsWith(".js") && f !== "run.js").map((f) => f.slice(0, -3)).sort();
const names = process.argv.length > 2 ? process.argv.slice(2) : tests;
const unknown = names.filter((n) => !tests.includes(n));
if (unknown.length) {
  console.error(`No test named ${unknown.join(", ")}. The tests: ${tests.join(", ")}.`);
  process.exit(2);
}
fs.mkdirSync(TMP, { recursive: true });

let failed = 0;
const run = (name) =>
  new Promise((resolve) => {
    const log = path.join(TMP, `${name}.log`);
    const out = fs.openSync(log, "w");
    spawn(process.execPath, [path.join(__dirname, `${name}.js`)], { stdio: ["ignore", out, out] }).on("close", (code) => {
      fs.closeSync(out);
      const lines = fs.readFileSync(log, "utf8").split("\n");
      const count = (start) => lines.filter((l) => l.startsWith(start)).length;
      console.log(`${code === 0 ? "pass" : "FAIL"} ${name}: ${count("ok")} ok, ${count("FAIL")} failed${code === 0 ? "" : `, exit ${code} (${log})`}`);
      if (code !== 0) {
        failed++;
        const shown = lines.filter((l, i) => l.startsWith("FAIL") || (l.startsWith("     got:") && lines[i - 1].startsWith("FAIL")));
        for (const l of shown.length ? shown : lines.slice(-15)) console.log(`  ${l}`);
      }
      resolve();
    });
  });

const queue = [...names];
const worker = async () => {
  while (queue.length) await run(queue.shift());
};
worker().then(() => {
  console.log(failed ? `\n${failed} of ${names.length} failed` : `\nall ${names.length} passed`);
  process.exit(failed ? 1 : 0);
});
