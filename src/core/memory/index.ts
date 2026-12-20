export {
  type EmbeddingProvider,
  type EmbeddingProviderResult,
  createEmbeddingProvider,
  cosineSimilarity,
  findTopKSimilar,
} from "./embeddings";

export {
  type MemoryChunk,
  type VectorSearchResult,
  VectorStore,
  getVectorStore,
  chunkMarkdown,
} from "./vector-store";

export {
  type MemoryFlushSettings,
  resolveMemoryFlushSettings,
  shouldRunMemoryFlush,
  estimateTokens,
  estimateMessagesTokens,
  getDefaultContextWindow,
  DEFAULT_MEMORY_FLUSH_PROMPT,
  DEFAULT_MEMORY_FLUSH_SYSTEM_PROMPT,
  DEFAULT_MEMORY_FLUSH_SOFT_TOKENS,
} from "./flush";

export {
  type DurableMemoryEntry,
  getDurableMemoryPath,
  initDurableMemory,
  readDurableMemory,
  parseDurableMemory,
  saveDurableMemory,
  getDurableMemorySummary,
  searchDurableMemory,
  getRecentMemoryContext,
  isPrivateSessionContext,
} from "./durable";

export {
  type MemoryProviderId,
  type MemoryProviderSettings,
  type MemoryProviderCatalogEntry,
  type ExternalMemoryResult,
  type MemoryProviderHealth,
  DEFAULT_MEMORY_PROVIDER_SETTINGS,
  normalizeMemoryProviderSettings,
  redactMemoryProviderSettings,
  mergeMemoryProviderSettingsUpdate,
  getMemoryProviderCatalog,
  getActiveMemoryProviderAdapter,
  testMemoryProvider,
  captureToExternalMemory,
  recallFromExternalMemory,
} from "./providers";

export {
  type HeartbeatState,
  loadHeartbeatState,
  saveHeartbeatState,
  recordCheck,
  getTimeSinceCheck,
  needsCheck,
  isQuietHours,
  getDueChecks,
  setQuietHours,
  getHeartbeatSummary,
  getHeartbeatStatePath,
} from "./heartbeat-state";

export {
  type DreamCompletionRequest,
  type DreamCompletionResult,
  type DreamCompletionRunner,
  type DreamSessionExcerpt,
  type DreamStatusSnapshot,
  type RunMemoryDreamOptions,
  applyPendingDreamRun,
  dismissDreamSkillDraft,
  getDreamJourneyArtifacts,
  getDreamStatus,
  noteDreamChatActivity,
  revertDreamRun,
  runMemoryDream,
  setDreamActivityProbe,
  startDreamScheduler,
  stopDreamScheduler,
} from "./dream";

export {
  type DreamEntryCategory,
  type DreamInsight,
  type DreamProposal,
  type DreamProposedEntry,
  type DreamRunRecord,
  type DreamRunStatus,
  type DreamScheduleEvaluation,
  type DreamSemanticLink,
  type DreamSkillDraft,
  type DreamSnapshot,
  type DreamStoreState,
  type DreamSupersededEntry,
  type DreamTriggerKind,
  evaluateDreamScheduleGate,
  isWithinQuietWindow,
  loadDreamState,
  parseDreamModelOutput,
} from "./dream-store";
