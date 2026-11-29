export type CommunicationState =
  | "SERVER_REACHABLE"
  | "CONTENT_UNAVAILABLE"
  | "NETWORK_UNAVAILABLE"
  | "SEMANTIC_UNLINK";

export function classifyCommunication(
  response: { status: number; code?: string } | null,
): CommunicationState {
  if (!response) return "NETWORK_UNAVAILABLE";
  if (response.code === "NOT_PUBLISHED") return "CONTENT_UNAVAILABLE";
  if (
    response.code === "PLAYER_UNLINKED" ||
    response.code === "DISPLAY_NOT_FOUND"
  )
    return "SEMANTIC_UNLINK";
  return "SERVER_REACHABLE";
}
