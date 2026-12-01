// Records console warnings and errors for the runner. Imported first by main.ts: probe.gl, which
// deck.gl and luma.gl log through, keeps references to the console methods it finds when it loads.

export const consoleMessages: string[] = [];

for (const level of ['error', 'warn'] as const) {
  const original = console[level].bind(console);
  console[level] = (...args: unknown[]) => {
    const text = args.map(a => (a instanceof Error ? a.message : typeof a === 'string' ? a : safeString(a))).join(' ');
    consoleMessages.push(`${level}: ${text}`.slice(0, 2000));
    original(...args);
  };
}

function safeString(value: unknown): string {
  try {
    return typeof value === 'object' ? JSON.stringify(value)?.slice(0, 500) ?? String(value) : String(value);
  } catch {
    return String(value);
  }
}
