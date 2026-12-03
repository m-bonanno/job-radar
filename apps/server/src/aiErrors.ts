// Errors of the AI calls, local or on the internet, in a module of their own so the provider modules can throw
// them without importing the scorer (scorer.ts re-exports them).

/** The AI didn't answer now (restarting, busy, rate limited, cut off): the work is tried again later */
export class LlmTransientError extends Error {}

/**
 * The AI on the internet refused the key, the credit or the model: the profile's work waits (cloudAi.ts pauses
 * it) until the key or the credit is fixed, instead of failing posting after posting
 */
export class CloudKeyError extends LlmTransientError {}
