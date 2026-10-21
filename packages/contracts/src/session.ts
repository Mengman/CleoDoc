export interface ContextBudgetPolicy {
  contextWindowTokens: number;
  reservedOutputTokens: number;
  nextUserInputReserveTokens: number;
  safetyMarginRatio: number;
  softCompactionRatio: number;
  hardCompactionRatio: number;
}

export interface ContextBudgetStatus {
  estimatedInputTokens: number;
  effectiveLimitTokens: number;
  ratio: number;
  softLimitReached: boolean;
  hardLimitReached: boolean;
  policy: ContextBudgetPolicy;
}
