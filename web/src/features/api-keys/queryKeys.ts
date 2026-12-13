export const apiKeyQueryKeys = {
  all: ["api-keys"] as const,
  apiKeys: () => [...apiKeyQueryKeys.all, "keys"] as const,
};
