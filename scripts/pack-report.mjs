import assert from "node:assert/strict";
import path from "node:path";

// npm 10 can print prepare output before the array. npm 12 keys the
// report by package name. Both checks expect a single packed artifact.
export function readPackReport(output, manifest) {
  const start = Math.max(output.lastIndexOf("\n["), output.lastIndexOf("\n{")) + 1;
  const report = JSON.parse(output.slice(start));
  const entries = Array.isArray(report) ? report : Object.values(report);
  assert.equal(entries.length, 1, "expected exactly one package in npm pack output");
  const [entry] = entries;
  assert.equal(entry.name, manifest.name);
  assert.equal(entry.version, manifest.version);
  assert.equal(entry.filename, path.basename(entry.filename));
  assert.ok(entry.filename.endsWith(".tgz"));
  assert.ok(Array.isArray(entry.files));
  return entry;
}
