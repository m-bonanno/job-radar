// Times as the database stores them: ISO strings, UTC

export const now = () => new Date().toISOString();
export const daysAgo = (days: number) => new Date(Date.now() - days * 86_400_000).toISOString();
