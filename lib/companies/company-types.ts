/** Company types that run the contracting module (projects, site accounts, contracting chart). */
export const CONTRACTING_TYPES = ["CONTRACTING", "TRADING_CONTRACTING"] as const;
export function isContractingType(type: string | null | undefined): boolean {
  return type === "CONTRACTING" || type === "TRADING_CONTRACTING";
}
