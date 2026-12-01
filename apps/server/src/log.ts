// Under systemd (JOURNAL_STREAM is set) the journal already timestamps every line
const stamp = process.env.JOURNAL_STREAM ? () => [] : () => [new Date().toISOString()];

export const log = (...args: unknown[]) => console.log(...stamp(), ...args);
export const logError = (...args: unknown[]) => console.error(...stamp(), ...args);
