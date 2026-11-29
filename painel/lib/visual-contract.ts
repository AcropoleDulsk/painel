export const VISUAL_CONTRACT_VERSION = 1 as const;

// Relative tolerance: accepts common 16:10-ish exports for 16:9 signage, but
// rejects a portrait asset on a landscape screen (and vice versa).
export const MEDIA_ASPECT_TOLERANCE = 0.12;

export type ScreenFormat = "landscape" | "portrait";

export function mediaCompatibility(
  width: number | undefined,
  height: number | undefined,
  format: ScreenFormat,
) {
  if (!width || !height) return { compatible: false, reason: "unknown" as const };
  const actual = width / height;
  const target = format === "landscape" ? 16 / 9 : 9 / 16;
  const relativeDifference = Math.abs(actual - target) / target;
  return {
    compatible: relativeDifference <= MEDIA_ASPECT_TOLERANCE,
    reason: relativeDifference <= MEDIA_ASPECT_TOLERANCE ? "compatible" as const : "orientation" as const,
  };
}

export const mediaFitRule = "contain" as const;

export type ContractIdentity = { primaryColor: string; supportColor: string; font: "system" | "humanist" | "rounded"; appearance: "light" | "dark"; logoMediaId?: string };
export function normalizeContractIdentity(value?: Partial<ContractIdentity>): ContractIdentity {
  const color = (input: unknown, fallback: string) => /^#[0-9a-f]{6}$/i.test(String(input)) ? String(input).toLowerCase() : fallback;
  return {
    primaryColor: color(value?.primaryColor, "#2563eb"), supportColor: color(value?.supportColor, "#0f172a"),
    font: ["system", "humanist", "rounded"].includes(String(value?.font)) ? value!.font! : "system",
    appearance: value?.appearance === "light" ? "light" : "dark",
    ...(typeof value?.logoMediaId === "string" ? { logoMediaId: value.logoMediaId } : {}),
  };
}
