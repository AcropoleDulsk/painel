import assert from "node:assert/strict";
import { existsSync, readFileSync } from "node:fs";
import { mkdtemp, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";
import test from "node:test";
import { durableReplace } from "../lib/durable-file.ts";

test("cria e atualiza por temporário sem deixar resíduos", async () => {
  const directory = await mkdtemp(path.join(tmpdir(), "painel-durable-"));
  const target = path.join(directory, "state.json");
  try {
    durableReplace(target, "primeiro", { temporarySuffix: "create" });
    assert.equal(readFileSync(target, "utf8"), "primeiro");
    assert.equal(existsSync(`${target}.create.tmp`), false);
    durableReplace(target, "segundo", { temporarySuffix: "update" });
    assert.equal(readFileSync(target, "utf8"), "segundo");
    assert.equal(existsSync(`${target}.update.tmp`), false);
  } finally {
    await rm(directory, { recursive: true, force: true });
  }
});

test("ramo Windows faz flush no descritor gravável e não tenta fsync de diretório", () => {
  const calls = [];
  const operations = {
    open(file, flags) { calls.push(["open", file, flags]); return 41; },
    write(fd, value) { calls.push(["write", fd, String(value)]); },
    flush(fd) { calls.push(["flush", fd]); },
    close(fd) { calls.push(["close", fd]); },
    rename(from, to) { calls.push(["rename", from, to]); },
    unlink(file) { calls.push(["unlink", file]); },
  };
  durableReplace("C:\\storage\\state.json", "conteúdo", {
    platform: "win32", operations, temporarySuffix: "windows",
  });
  assert.deepEqual(calls.map((call) => call[0]), ["open", "write", "flush", "close", "rename"]);
  assert.equal(calls[0][2], "wx");
});

test("ramo POSIX sincroniza arquivo antes do rename e diretório depois", () => {
  const calls = [];
  let nextDescriptor = 10;
  const operations = {
    open(file, flags) { calls.push(["open", file, flags]); return nextDescriptor++; },
    write(fd) { calls.push(["write", fd]); },
    flush(fd) { calls.push(["flush", fd]); },
    close(fd) { calls.push(["close", fd]); },
    rename(from, to) { calls.push(["rename", from, to]); },
    unlink(file) { calls.push(["unlink", file]); },
  };
  durableReplace("/storage/state.json", "conteúdo", {
    platform: "linux", operations, temporarySuffix: "posix",
  });
  assert.deepEqual(calls.map((call) => call[0]), ["open", "write", "flush", "close", "rename", "open", "flush", "close"]);
  assert.deepEqual(calls[5], ["open", "/storage", "r"]);
});

test("erro real de I/O é propagado e o temporário é removido", async () => {
  const directory = await mkdtemp(path.join(tmpdir(), "painel-durable-error-"));
  const target = path.join(directory, "state.json");
  await writeFile(target, "válido");
  const error = Object.assign(new Error("disk full"), { code: "ENOSPC" });
  const calls = [];
  const operations = {
    open(file, flags) { calls.push(["open", file, flags]); return 51; },
    write() { throw error; },
    flush() { assert.fail("flush não deve ocorrer após falha de escrita"); },
    close(fd) { calls.push(["close", fd]); },
    rename() { assert.fail("rename não deve ocorrer após falha de escrita"); },
    unlink(file) { calls.push(["unlink", file]); },
  };
  try {
    assert.throws(() => durableReplace(target, "novo", {
      platform: "win32", operations, temporarySuffix: "enospc",
    }), (received) => received === error);
    assert.equal(readFileSync(target, "utf8"), "válido");
    assert.deepEqual(calls.map((call) => call[0]), ["open", "close", "unlink"]);
  } finally {
    await rm(directory, { recursive: true, force: true });
  }
});
