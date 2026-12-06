// Errors of the AI calls, local or on the internet, in a module of their own so the provider modules can throw
// them without importing the scorer (scorer.ts re-exports them).

/** The AI didn't answer now (restarting, busy, rate limited, cut off): the work is tried again later */
export class LlmTransientError extends Error {}

/**
 * The AI on the internet refused the key, the credit, the spending limit or the model: the profile's work waits
 * (cloudAi.ts pauses it, and Profilo says why) until they are fixed, and its postings don't spend their tries
 */
export class CloudKeyError extends LlmTransientError {}

/**
 * The company refused the request itself (400): the profile waits as for the key, since every posting would likely
 * meet the same, but the posting spends one of its tries, so one that it never takes ends in an error
 */
export class CloudRequestError extends LlmTransientError {}

/**
 * The company is busy, overloaded or out of reach, even after its own retries: the profile's work waits a few
 * minutes (cloudAi.ts), and its postings don't spend their tries
 */
export class CloudBusyError extends LlmTransientError {}

/**
 * The profile's AI on the internet changed while its work was under way (another key, the household's taken away,
 * back to the AI on this computer): nothing more goes with the old choice, and the posting starts again a minute
 * later without spending a try
 */
export class CloudChangedError extends LlmTransientError {}

// A posting's error when the AI on the internet refused to answer about it: in shared/, where the card tells it apart
export { CLAUDE_REFUSED, CLOUD_REFUSED } from '../../../shared/cloudAi.ts';
