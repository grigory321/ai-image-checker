import { type C2paInfo, c2paEvidence, parseC2pa } from './c2pa';
import { isLossless, parseContainer } from './containers';
import { dwtDctEvidence } from './dwtdct';
import { parseExif } from './exif';
import { fileNameEvidence } from './filename';
import { type GeometryHints, canvasKeyMatching } from './canvasevidence';
import type { CanvasKey } from './canvaskey';
import { openaiTileEvidence } from './openaitile';
import { googleTileEvidence } from './googletile';
import { latticeEvidence } from './lattice';
import { collectMetadata, metadataEvidence } from './metadata';
import { detectProcessing } from './processing';
import { attribute } from './provider';
import { sizeEvidence, spectralEvidence } from './spectral';
import { stealthEvidence } from './stealth';
import type { AnalysisResult, Evidence, LocalMap, Pixels, SpectrumView, TextEntry } from './types';
import { tile16Evidence } from './tile16';
import { vaeTileEvidence } from './vaetile';
import { decide } from './verdict';
import { visibleEvidence } from './visible';

const ORDER = { definitive: 0, strong: 1, moderate: 2, weak: 3, info: 4 } as const;

export interface AnalyzeOptions {
  canvasKeys?: readonly CanvasKey[];

  fileName?: string;

  geometry?: () => Promise<GeometryHints | undefined>;

  deep?: boolean;

  deepProgress?: (stage: string) => boolean | void;
}

export type StepGroup = 'file' | 'openai' | 'keys';
export const ALL_GROUPS: readonly StepGroup[] = ['file', 'openai', 'keys'];

export interface AnalysisPart {
  chunks: { step: number; evidence: Evidence[] }[];

  base?: {
    format: string;
    width?: number;
    height?: number;
    fileSize: number;
    metadata: TextEntry[];
    c2pa?: C2paInfo;
    processingNotes: string[];
  };
  spectrum?: SpectrumView;
  localMap?: LocalMap;
}

const STEP_KEYS = 5;
const STEP_DEEP = 5.2;

const STEP_PROCESSING = 11;

export async function analyzePart(
  bytes: Uint8Array,
  pixels: Pixels | undefined,
  options: AnalyzeOptions,
  groups: readonly StepGroup[],
): Promise<AnalysisPart> {
  const container = await parseContainer(bytes);
  const lossy = container.format === 'jpeg' || container.format === 'webp';
  const part: AnalysisPart = { chunks: [] };
  const run = async (step: number, fn: () => Evidence[] | Promise<Evidence[]>) => {
    try {
      part.chunks.push({ step, evidence: await fn() });
    } catch (e) {
      console.warn('analysis step failed', e);
    }
  };
  const width = pixels?.width ?? container.width;
  const height = pixels?.height ?? container.height;
  if (groups.includes('file')) {
    const exif = container.exif ? parseExif(container.exif) : undefined;
    const metadata = collectMetadata(container, exif);
    const c2pa = parseC2pa(container.jumbf);
    part.chunks.push({
      step: 0,
      evidence: [
        ...c2paEvidence(c2pa).filter((e) => e.id !== 'c2pa-softbinding' || !c2pa?.mentionsSynthId),
        ...metadataEvidence(metadata, exif),
      ],
    });
    if (pixels) {
      await run(1, () => stealthEvidence(pixels));
      await run(2, () => dwtDctEvidence(pixels));
      await run(4, () => googleTileEvidence(pixels));

      await run(5.5, () =>
        vaeTileEvidence(pixels, isLossless(container), container.format === 'jpeg'),
      );

      await run(5.6, () => tile16Evidence(pixels));
      await run(6, () => visibleEvidence(pixels));
      await run(7, () => latticeEvidence(pixels));
      await run(8, () => {
        const r = spectralEvidence(pixels, container.format === 'png');
        part.spectrum = r.view;
        return r.evidence;
      });
    }
    if (width && height) part.chunks.push({ step: 9, evidence: sizeEvidence(width, height) });
    part.chunks.push({ step: 10, evidence: fileNameEvidence(options.fileName) });
    const processing = detectProcessing(container, pixels);
    part.chunks.push({ step: STEP_PROCESSING, evidence: processing.evidence });
    part.base = {
      format: container.format,
      width,
      height,
      fileSize: bytes.length,
      metadata,
      c2pa,
      processingNotes: processing.notes,
    };
  }
  if (pixels && groups.includes('openai')) {
    await run(3, () => {
      const t = openaiTileEvidence(pixels, lossy);
      if (t.evidence.length) part.localMap = t.map;
      return t.evidence;
    });
  }
  if (pixels && groups.includes('keys')) {
    await run(STEP_KEYS, async () => {
      const matching = canvasKeyMatching(pixels, options.canvasKeys ?? []);
      return matching.finish(matching.needsGeometry ? await options.geometry?.() : undefined);
    });
  }
  return part;
}

export function wantsDeep(r: AnalysisResult): boolean {
  if (!r.width || !r.height || r.verdict.level === 'ai-certain' || r.verdict.level === 'ai-edit')
    return false;
  if (r.evidence.some((e) => e.id.startsWith('canvasprint-') && e.category === 'watermark'))
    return false;

  if (r.evidence.some((e) => e.id.startsWith('vaetile-'))) return false;
  return r.evidence.some((e) => e.id === 'canvasprint-none' || /^canvasprint-.*-hint$/.test(e.id));
}

export function analyzeDeep(pixels: Pixels, options: AnalyzeOptions): AnalysisPart {
  return {
    chunks: [
      {
        step: STEP_DEEP,
        evidence: canvasKeyMatching(
          pixels,
          options.canvasKeys ?? [],
          'deep',
          options.deepProgress,
        ).finish(),
      },
    ],
  };
}

function mergeDeep(chunks: AnalysisPart['chunks']): AnalysisPart['chunks'] {
  const marks = chunks
    .filter((c) => c.step === STEP_DEEP)
    .flatMap((c) => c.evidence.filter((e) => e.category === 'watermark'));
  if (marks.length === 0) return chunks;
  const ids = new Set(marks.map((e) => e.id.replace(/-panel$/, '').replace(/-size$/, '')));
  const stale = (e: Evidence) =>
    e.id === 'canvasprint-none' || (e.id.endsWith('-hint') && ids.has(e.id.slice(0, -5)));
  return chunks.map((c) =>
    c.step === STEP_KEYS ? { step: c.step, evidence: c.evidence.filter((e) => !stale(e)) } : c,
  );
}

export function finalizeAnalysis(
  parts: readonly AnalysisPart[],
  elapsedMs: number,
): AnalysisResult {
  const base = parts.find((p) => p.base)?.base;
  if (!base) throw new Error('ファイルの解析結果がありません');
  const chunks = mergeDeep(parts.flatMap((p) => p.chunks).sort((a, b) => a.step - b.step));
  const evidence = chunks.filter((c) => c.step !== STEP_PROCESSING).flatMap((c) => c.evidence);
  const { extra, synthid } = attribute(evidence, base.c2pa, base.metadata);
  evidence.unshift(...extra);
  evidence.push(...chunks.filter((c) => c.step === STEP_PROCESSING).flatMap((c) => c.evidence));
  evidence.sort((a, b) => ORDER[a.strength] - ORDER[b.strength]);
  return {
    format: base.format,
    width: base.width,
    height: base.height,
    fileSize: base.fileSize,
    verdict: decide(evidence, base.processingNotes),
    synthid,
    evidence,
    metadata: base.metadata,
    spectrum: parts.find((p) => p.spectrum)?.spectrum,
    localMap: parts.find((p) => p.localMap)?.localMap,
    elapsedMs,
  };
}

export async function analyzeImage(
  bytes: Uint8Array,
  pixels?: Pixels,
  options: AnalyzeOptions = {},
): Promise<AnalysisResult> {
  const t0 = performance.now();
  const part = await analyzePart(bytes, pixels, options, ALL_GROUPS);
  const result = finalizeAnalysis([part], Math.round(performance.now() - t0));
  if (!options.deep || !pixels || !wantsDeep(result)) return result;
  return finalizeAnalysis([part, analyzeDeep(pixels, options)], Math.round(performance.now() - t0));
}
