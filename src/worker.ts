import { builtinCanvasKeys, keyProblemNote } from './canvaskeys';
import {
  ALL_GROUPS,
  type AnalysisPart,
  type StepGroup,
  analyzeDeep,
  analyzePart,
  finalizeAnalysis,
} from './core/analyze';
import { type GeometryHints, geometryHints, warmCanvasKeys } from './core/canvasevidence';
import type { CanvasKey } from './core/canvaskey';
import { type ForensicReport, analyzeForensics } from './core/forensics';
import type { AnalysisResult, Pixels } from './core/types';

export interface WorkerRequest {
  id: number;
  file: Blob;

  name?: string;
}
export interface WorkerResponse {
  id: number;
  result?: AnalysisResult;

  parts?: AnalysisPart[];

  pixelNote?: string;

  keyNote?: string;
  error?: string;
}

export interface PartRequest {
  id: number;
  kind: 'part';
  file: Blob;
  name?: string;
  groups: StepGroup[];

  geometry?: boolean;
}
export interface PartResponse {
  id: number;
  part?: AnalysisPart;
  pixelNote?: string;
  keyNote?: string;
  error?: string;
}

export interface GeometryRequest {
  id: number;
  kind: 'geometry';
  file: Blob;
}
export interface GeometryResponse {
  id: number;

  geometry: GeometryHints | null;
}
export interface HintsMessage {
  id: number;
  kind: 'hints';
  hints: GeometryHints | null;
}
export interface GeometryWanted {
  id: number;
  wantGeometry: true;
}

export interface DeepRequest {
  id: number;
  kind: 'deep';
  file: Blob;
}
export interface DeepStage {
  id: number;
  deepStage: string;
}
export interface DeepResponse {
  id: number;
  part?: AnalysisPart;
  error?: string;
}

export interface WarmRequest {
  kind: 'warm';
}

const MAX_PIXELS = 40_000_000;

async function canvasKeysFor(
  px: Pixels | undefined,
): Promise<{ keys: CanvasKey[]; note?: string }> {
  if (!px) return { keys: [] };
  const { keys, problems } = await builtinCanvasKeys();
  return { keys, note: keyProblemNote(problems) };
}

async function decode(file: Blob): Promise<Pixels> {
  const bmp = await createImageBitmap(file, {
    colorSpaceConversion: 'none',
    premultiplyAlpha: 'none',
  });
  try {
    if (bmp.width * bmp.height > MAX_PIXELS)
      throw new Error(`画像が大きすぎます (${bmp.width}×${bmp.height})`);
    const canvas = new OffscreenCanvas(bmp.width, bmp.height);
    const ctx = canvas.getContext('2d', { willReadFrequently: true });
    if (!ctx) throw new Error('2D コンテキストを取得できません');
    ctx.drawImage(bmp, 0, 0);
    const img = ctx.getImageData(0, 0, bmp.width, bmp.height);
    return { width: img.width, height: img.height, data: img.data };
  } finally {
    bmp.close();
  }
}

const hintBox = new Map<number, GeometryHints | null>();
const hintWaiters = new Map<number, (hints: GeometryHints | null) => void>();

const HINT_WAIT = 6000;

function awaitHints(id: number): Promise<GeometryHints | undefined> {
  const ready = hintBox.get(id);
  if (ready !== undefined) {
    hintBox.delete(id);
    return Promise.resolve(ready ?? undefined);
  }
  return new Promise((resolve) => {
    const timer = setTimeout(() => {
      if (hintWaiters.delete(id)) resolve(undefined);
    }, HINT_WAIT);
    hintWaiters.set(id, (hints) => {
      clearTimeout(timer);
      resolve(hints ?? undefined);
    });
    (self as unknown as Worker).postMessage({ id, wantGeometry: true } satisfies GeometryWanted);
  });
}

function receiveHints(msg: HintsMessage): void {
  const waiter = hintWaiters.get(msg.id);
  if (waiter) {
    hintWaiters.delete(msg.id);
    waiter(msg.hints);
  } else {
    hintBox.set(msg.id, msg.hints);
  }
}

async function geometry(req: GeometryRequest): Promise<GeometryResponse> {
  try {
    return { id: req.id, geometry: geometryHints(await decode(req.file)) };
  } catch {
    return { id: req.id, geometry: null };
  }
}

async function analyzeGroups(req: PartRequest): Promise<PartResponse> {
  const res: PartResponse = { id: req.id };
  try {
    const bytes = new Uint8Array(await req.file.arrayBuffer());
    let pixels: Pixels | undefined;
    try {
      pixels = await decode(req.file);
    } catch (err) {
      res.pixelNote = `画素をデコードできなかったため、ファイル内の情報だけを解析しました (${err instanceof Error ? err.message : String(err)})。`;
    }

    const builtin = req.groups.includes('keys') ? await canvasKeysFor(pixels) : { keys: [] };
    res.keyNote = builtin.note;
    const geometry =
      req.geometry && req.groups.includes('keys') ? () => awaitHints(req.id) : undefined;
    res.part = await analyzePart(
      bytes,
      pixels,
      { canvasKeys: builtin.keys, fileName: req.name, geometry },
      req.groups,
    );
  } catch (err) {
    res.error = err instanceof Error ? err.message : String(err);
  }

  for (const id of hintBox.keys()) if (id <= req.id) hintBox.delete(id);
  return res;
}

async function deep(req: DeepRequest): Promise<DeepResponse> {
  try {
    const pixels = await decode(req.file);
    const { keys } = await canvasKeysFor(pixels);
    const deepProgress = (stage: string): void =>
      (self as unknown as Worker).postMessage({ id: req.id, deepStage: stage } satisfies DeepStage);
    return { id: req.id, part: analyzeDeep(pixels, { canvasKeys: keys, deepProgress }) };
  } catch (err) {
    return { id: req.id, error: err instanceof Error ? err.message : String(err) };
  }
}

export interface ForensicRequest {
  id: number;
  kind: 'forensics';
  file: Blob;
  models?: string;
}
export interface ForensicResponse {
  id: number;
  report?: ForensicReport;
  error?: string;
}

async function forensics(req: ForensicRequest): Promise<ForensicResponse> {
  try {
    const pixels = await decode(req.file);
    const infer = req.models ? (await import('./models')).inferFrom(req.models) : undefined;

    return { id: req.id, report: await analyzeForensics(pixels, infer) };
  } catch (err) {
    return { id: req.id, error: err instanceof Error ? err.message : String(err) };
  }
}

let warming = false;

async function warm(): Promise<void> {
  if (warming) return;
  warming = true;
  try {
    const { keys } = await builtinCanvasKeys();
    while (warmCanvasKeys(keys)) await new Promise((r) => setTimeout(r, 0));
  } catch {}
}

self.onmessage = async (
  e: MessageEvent<
    | WorkerRequest
    | PartRequest
    | WarmRequest
    | GeometryRequest
    | HintsMessage
    | DeepRequest
    | ForensicRequest
  >,
) => {
  if ('kind' in e.data && e.data.kind === 'warm') {
    void warm();
    return;
  }
  if ('kind' in e.data && e.data.kind === 'hints') {
    receiveHints(e.data);
    return;
  }
  if ('kind' in e.data && e.data.kind === 'geometry') {
    (self as unknown as Worker).postMessage(await geometry(e.data));
    return;
  }
  if ('kind' in e.data && e.data.kind === 'forensics') {
    (self as unknown as Worker).postMessage(await forensics(e.data));
    return;
  }
  if ('kind' in e.data && e.data.kind === 'deep') {
    (self as unknown as Worker).postMessage(await deep(e.data));
    return;
  }
  if ('kind' in e.data && e.data.kind === 'part') {
    (self as unknown as Worker).postMessage(await analyzeGroups(e.data));
    return;
  }
  const { id, file, name } = e.data as WorkerRequest;
  const res: WorkerResponse = { id };
  try {
    const bytes = new Uint8Array(await file.arrayBuffer());
    let pixels: Pixels | undefined;
    try {
      pixels = await decode(file);
    } catch (err) {
      res.pixelNote = `画素をデコードできなかったため、ファイル内の情報だけを解析しました (${err instanceof Error ? err.message : String(err)})。`;
    }
    const builtin = await canvasKeysFor(pixels);
    res.keyNote = builtin.note;
    const t0 = performance.now();
    const part = await analyzePart(
      bytes,
      pixels,
      { canvasKeys: builtin.keys, fileName: name },
      ALL_GROUPS,
    );
    res.parts = [part];
    res.result = finalizeAnalysis([part], Math.round(performance.now() - t0));
  } catch (err) {
    res.error = err instanceof Error ? err.message : String(err);
  }
  (self as unknown as Worker).postMessage(res);
};
