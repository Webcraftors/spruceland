export function digitalSignatureError(method: string, representativeName: string, signatureData: string): string | null {
  if (method !== "digital") return null;
  if (!representativeName.trim()) return "Client representative name is required for digital sign-off.";
  if (!signatureData.startsWith("data:image/png;base64,") || signatureData.length < 100) return "Ask the client representative to draw their signature.";
  if (signatureData.length > 500000) return "The signature image is too large. Clear and sign again.";
  return null;
}
