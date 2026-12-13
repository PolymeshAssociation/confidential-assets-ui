/** The key of a leg in maps and sets: `<settlementId>/<legId>`. */
export function legKey(l: { settlementId: string; legId: number }): string {
  return `${l.settlementId}/${l.legId}`;
}
