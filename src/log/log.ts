type LogLevel = "info" | "warn" | "error";

function formatMessage(level: LogLevel, message: string): string {
  return `[${new Date().toISOString()}] [${level.toUpperCase()}] ${message}`;
}

export function info(message: string, ...args: unknown[]): void {
  console.info(formatMessage("info", message), ...args);
}

export function warn(message: string, ...args: unknown[]): void {
  console.warn(formatMessage("warn", message), ...args);
}

export function error(message: string, ...args: unknown[]): void {
  console.error(formatMessage("error", message), ...args);
}
