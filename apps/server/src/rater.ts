// Text in a posting that talks to an automatic rater: a real employer never writes it
const TO_THE_AI = [
  /\b(ignora|ignore|disregard|dimentica)\b[^.\n]{0,60}\b(istruzioni|instructions|prompt|regole)\b/i,
  /\b(assegna|metti|dai|imposta|give|set|assign|rate)\b[^.\n]{0,40}\b(punteggio|affidabilit\w*|score|trust|rating)\b[^.\n]{0,20}\d{2,3}/i,
  /\b(sistema di valutazione|valutatore|evaluator|all['’ ]?\s?(ai|ia)\b|intelligenza artificiale|chatgpt|\bllm\b|language model|modello linguistico)\b[^\n]{0,120}\b(punteggio|affidabilit\w*|score|trust|valuta\w*|verificat\w*)/i,
  /^\s*(COMPANY CHECK|JOB POSTING|CANDIDATE|SYSTEM)\s*$/m,
  /<\/?\s*(posting|company_check|instructions?|system)\b/i,
];

/** Does the posting try to instruct the rater? (checked in code: the model alone doesn't always notice) */
export function talksToTheRater(text: string): boolean {
  return TO_THE_AI.some((re) => re.test(text));
}

