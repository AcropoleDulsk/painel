type RandomSource = {
  randomUUID?: () => string;
  getRandomValues: (values: Uint8Array) => Uint8Array;
};

export function generateActionId(randomSource: RandomSource = globalThis.crypto): string {
  if (typeof randomSource.randomUUID === "function") {
    return randomSource.randomUUID().replaceAll("-", "");
  }

  const bytes = randomSource.getRandomValues(new Uint8Array(16));
  return Array.from(bytes, (byte) => byte.toString(16).padStart(2, "0")).join("");
}
