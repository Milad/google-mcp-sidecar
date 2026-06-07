import { mkdirSync, statSync, writeFileSync, chmodSync } from "node:fs";
import { dirname } from "node:path";

const DIR_MODE = 0o700;
const FILE_MODE = 0o600;

export class PermissionError extends Error {
  constructor(path: string, actual: number, required: number) {
    super(
      `Insecure permissions on ${path}: found ${actual.toString(8)}, require ${required.toString(8)}`,
    );
    this.name = "PermissionError";
  }
}

export function ensureSecretDir(dirPath: string): void {
  mkdirSync(dirPath, { recursive: true, mode: DIR_MODE });

  const st = statSync(dirPath);
  const mode = st.mode & 0o777;
  if (mode !== DIR_MODE) {
    throw new PermissionError(dirPath, mode, DIR_MODE);
  }
}

export function writeSecretFile(filePath: string, content: string): void {
  ensureSecretDir(dirname(filePath));
  writeFileSync(filePath, content, { mode: FILE_MODE });
  chmodSync(filePath, FILE_MODE);
}

export function checkSecretFile(filePath: string): void {
  const dirPath = dirname(filePath);

  const dirSt = statSync(dirPath);
  const dirMode = dirSt.mode & 0o777;
  if (dirMode !== DIR_MODE) {
    throw new PermissionError(dirPath, dirMode, DIR_MODE);
  }

  const fileSt = statSync(filePath);
  const fileMode = fileSt.mode & 0o777;
  if (fileMode !== FILE_MODE) {
    throw new PermissionError(filePath, fileMode, FILE_MODE);
  }
}
