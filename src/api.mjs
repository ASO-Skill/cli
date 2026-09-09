export const API_BASE_URL = "https://api.asoskill.com";

export class ApiError extends Error {
  constructor(status, body) {
    const message = body?.error?.message ?? `ASO Skill API returned HTTP ${status}`;
    super(message);
    this.name = "ApiError";
    this.status = status;
    this.code = body?.error?.code;
    this.retryAfterSeconds = body?.error?.retryAfterSeconds;
  }
}

export const readResponse = async (response) => {
  const body = await response.json().catch(() => undefined);
  if (!response.ok) throw new ApiError(response.status, body);
  return body;
};

export const apiRequest = async (
  path,
  { method = "GET", body, apiKey, fetchImpl = fetch, baseUrl = API_BASE_URL, metered = false } = {},
) => {
  const headers = { accept: "application/json", "user-agent": "aso-skill-cli/0.1.6" };
  if (body !== undefined) headers["content-type"] = "application/json";
  if (apiKey) headers.authorization = `Bearer ${apiKey}`;
  try {
    return readResponse(await fetchImpl(`${baseUrl}${path}`, {
      method,
      headers,
      body: body === undefined ? undefined : JSON.stringify(body),
      signal: AbortSignal.timeout(35_000),
    }));
  } catch (error) {
    if (error instanceof ApiError) throw error;
    const warning = metered
      ? " The outcome is unknown; do not retry automatically because the first request may have consumed a credit."
      : "";
    throw new Error(`Unable to reach ASO Skill: ${error instanceof Error ? error.message : "network failure"}.${warning}`);
  }
};
