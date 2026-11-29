import { mkdtemp, rm, writeFile, mkdir } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";
import { spawn } from "node:child_process";

const root = await mkdtemp(path.join(tmpdir(), "painel-digital-functional-"));
const fixtureDir = path.join(root, "fixtures");
const cacheDir = path.join(root, "cache");
const storageDir = path.join(root, "storage");
const port = 3310;
const nextDistDir = `.next-functional-${process.pid}`;
let server;
let diagnostics = "";

const waitForServer = async () => {
  for (let attempt = 0; attempt < 120; attempt += 1) {
    try {
      const response = await fetch(`http://127.0.0.1:${port}/api/discovery`);
      if (response.ok) return;
    } catch {}
    await new Promise((resolve) => setTimeout(resolve, 250));
  }
  throw new Error("O servidor funcional não iniciou em 30 segundos.");
};

try {
  await mkdir(fixtureDir, { recursive: true });
  // Only the signatures are required by the upload classifier; metadata extraction is best effort.
  await writeFile(path.join(fixtureDir, "image.png"), Buffer.from([137,80,78,71,13,10,26,10,0,0,0,0]));
  await writeFile(path.join(fixtureDir, "tiny.gif"), Buffer.from("GIF89a000000", "ascii"));
  await writeFile(path.join(fixtureDir, "tiny.mp4"), Buffer.from([0,0,0,20,102,116,121,112,105,115,111,109,0,0,0,0]));
  server = spawn(process.execPath, ["server.mjs"], {
    cwd: path.resolve(import.meta.dirname, ".."),
    env: { ...process.env, PORT: String(port), PAINEL_HOST: "127.0.0.1", PAINEL_STORAGE_DIR: storageDir, NEXT_DIST_DIR: nextDistDir, NODE_ENV: "development" },
    stdio: ["ignore", "pipe", "pipe"],
  });
  server.stdout.on("data", (chunk) => { diagnostics += chunk; });
  server.stderr.on("data", (chunk) => { diagnostics += chunk; });
  await waitForServer();
  const environment = { ...process.env, TEST_SERVER_URL: `http://127.0.0.1:${port}`, TEST_FIXTURE_DIR: fixtureDir, TEST_CACHE_DIR: cacheDir };
  const runPhase = (args) => new Promise((resolve, reject) => {
    const child = spawn(process.execPath, [path.join(import.meta.dirname, "functional-test.mjs"), ...args], { env: environment, stdio: "inherit" });
    child.once("exit", (code) => code === 0 ? resolve() : reject(new Error(`Teste funcional terminou com código ${code}.`)));
  });
  await runPhase([]);
  await runPhase(["--offline"]);
} catch (error) {
  if (server && !server.killed) server.kill("SIGKILL");
  throw new Error(`${error instanceof Error ? error.message : String(error)}\n${diagnostics.slice(-4000)}`);
} finally {
  if (server && !server.killed) server.kill("SIGKILL");
  // poka-yoke: cleanup is constrained to the unique mkdtemp directory created above [control]
  await rm(root, { recursive: true, force: true });
  await rm(path.resolve(import.meta.dirname, "..", nextDistDir), { recursive: true, force: true });
}
