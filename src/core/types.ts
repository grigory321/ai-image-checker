export type Strength = 'definitive' | 'strong' | 'moderate' | 'weak' | 'info';
export type Direction = 'ai' | 'ai-edit' | 'real' | 'neutral';
export type Category = 'c2pa' | 'metadata' | 'watermark' | 'visible' | 'statistical';

export interface Evidence {
  id: string;
  category: Category;
  title: string;
  detail: string;
  strength: Strength;
  direction: Direction;

  raw?: string;

  provider?: string;
}

export interface TextEntry {
  source: string;
  key: string;
  value: string;
}

export interface Pixels {
  width: number;
  height: number;

  data: Uint8ClampedArray | Uint8Array;
}

export type VerdictLevel =
  'ai-certain' | 'ai-edit' | 'ai-likely' | 'ai-possible' | 'real-likely' | 'unknown';

export type VerdictKind =
  'reworked' | 'made' | 'likely' | 'part' | 'edited' | 'possible' | 'camera' | 'weak' | 'none';

export type VerdictHint = 'named' | 'statistical' | 'processed';

export interface Verdict {
  level: VerdictLevel;
  kind: VerdictKind;
  makers: string[];
  hints: VerdictHint[];
  label: string;
  summary: string;

  score: number;

  source?: string;
}

export interface SpectrumView {
  size: number;

  gray: Uint8ClampedArray;
}

export interface LocalMap {
  label: string;
  block: number;
  cols: number;
  rows: number;
  flags: boolean[];
}

export interface SynthIdStatus {
  status: 'provenance' | 'inferred' | 'absent' | 'unknown';
  provider?: string;
  note: string;
}

export interface AnalysisResult {
  synthid: SynthIdStatus;
  format: string;
  width?: number;
  height?: number;
  fileSize: number;
  verdict: Verdict;
  evidence: Evidence[];
  metadata: TextEntry[];
  spectrum?: SpectrumView;
  localMap?: LocalMap;
  elapsedMs: number;
}
