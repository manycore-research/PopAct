export interface OfficialGenerationSettings {
  available: boolean;
  textPrice: number | null;
  imagePrice: number | null;
  availableCredit: number | null;
}
export interface OfficialGenerationBridge {
  g1Settings(): Promise<OfficialGenerationSettings>;
}
