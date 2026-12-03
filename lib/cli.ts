// Argument and file checks shared by the commands. The messages are each command's own (i18n)
import { closeSync, existsSync, openSync, readSync, statSync } from "node:fs";
import { resolve } from "node:path";
import { isValidTargetName } from "./windows.ts";

export function fatal(message: string): never {
  console.error(message);
  process.exit(1);
}

type CliMessages = { usage: string; badTargetName: string; badStateDir: (dir: string) => string };

// i18n.M is read when an error happens, after --lang has been applied
export function createCliErrors(i18n: { readonly M: CliMessages }) {
  function usageError(message: string): never {
    fatal(`${message}\n${i18n.M.usage}`);
  }
  function requireTargetName(name: string | undefined): string {
    if (!isValidTargetName(name)) usageError(i18n.M.badTargetName);
    return name;
  }
  function badStateDir(dir: string): never {
    return fatal(i18n.M.badStateDir(dir));
  }
  return { usageError, requireTargetName, badStateDir };
}

type TextFileMessages = {
  notFound: (path: string) => string;
  notFile: (path: string) => string;
  tooLarge: (path: string) => string;
  notText: (path: string) => string;
};

export function checkedTextFile(arg: string, maxBytes: number, M: TextFileMessages): string {
  const path = resolve(arg);
  if (!existsSync(path)) fatal(M.notFound(path));
  const stat = statSync(path);
  if (!stat.isFile()) fatal(M.notFile(path));
  if (stat.size > maxBytes) fatal(M.tooLarge(path));
  // Treat it as binary if the first 8 KB contain NUL (the same test as git)
  const fd = openSync(path, "r");
  const head = Buffer.alloc(Math.min(8192, stat.size));
  readSync(fd, head, 0, head.length, 0);
  closeSync(fd);
  if (head.includes(0)) fatal(M.notText(path));
  return path;
}
