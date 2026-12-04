import { type AnalysisPart, finalizeAnalysis } from './core/analyze';
import type { ForensicReport } from './core/forensics';
import type {
  DeepRequest,
  DeepResponse,
  DeepStage,
  ForensicRequest,
  ForensicResponse,
  GeometryRequest,
  GeometryResponse,
  GeometryWanted,
  HintsMessage,
  PartRequest,
  PartResponse,
  WarmRequest,
  WorkerRequest,
  WorkerResponse,
} from './worker';

type Outgoing = WorkerRequest | PartRequest | GeometryRequest | DeepRequest | ForensicRequest;

const spawn = (): Worker => new Worker(new URL('./worker.ts', import.meta.url), { type: 'module' });

function ask<T extends { id: number }>(worker: Worker, message: Outgoing): Promise<T> {
  return new Promise((resolve, reject) => {
    const done = (): void => {
      worker.removeEventListener('message', onMessage);
      worker.removeEventListener('error', onError);
    };

    const onMessage = (event: MessageEvent<T>): void => {
      const progress = 'wantGeometry' in event.data || 'deepStage' in event.data;
      if (event.data.id !== message.id || progress) return;

      done();
      resolve(event.data);
    };

    const onError = (event: ErrorEvent): void => {
      done();
      reject(new Error(event.message || 'Worker の実行に失敗しました'));
    };

    worker.addEventListener('message', onMessage);
    worker.addEventListener('error', onError);
    worker.postMessage(message);
  });
}

export class Analyzer {
  private readonly main = spawn();
  private helpers?: Worker[];
  private parallel = (navigator.hardwareConcurrency ?? 2) >= 3;
  private deepWorker?: Worker;
  private deepBusy = false;
  private forensicWorker?: Worker;
  private forensicBusy = false;

  readonly autoDeepByDefault = (navigator.hardwareConcurrency ?? 2) >= 4;

  warmUp(): void {
    try {
      if (this.parallel) this.helpers ??= [spawn(), spawn()];

      const target = this.parallel && this.helpers ? this.helpers[1] : this.main;
      target.postMessage({ kind: 'warm' } satisfies WarmRequest);
    } catch {
      this.parallel = false;
    }
  }

  async analyze(id: number, file: Blob, name: string): Promise<WorkerResponse> {
    this.cancelDeep();

    const split = this.parallel ? await this.analyzeSplit(id, file, name) : undefined;
    if (split) return split;

    return ask<WorkerResponse>(this.main, { id, file, name }).catch((error: unknown) => ({
      id,
      error: error instanceof Error ? error.message : String(error),
    }));
  }

  async deep(id: number, file: Blob, onStage: (stage: string) => void): Promise<AnalysisPart> {
    this.cancelDeep();

    const worker = (this.deepWorker ??= spawn());
    this.deepBusy = true;

    const onMessage = (event: MessageEvent<DeepStage>): void => {
      if (event.data.id === id && 'deepStage' in event.data) onStage(event.data.deepStage);
    };

    worker.addEventListener('message', onMessage);

    try {
      const response = await ask<DeepResponse>(worker, { id, kind: 'deep', file });
      if (!response.part) throw new Error(response.error ?? '不明なエラー');

      return response.part;
    } finally {
      worker.removeEventListener('message', onMessage);
      if (this.deepWorker === worker) this.deepBusy = false;
    }
  }

  async forensics(id: number, file: Blob, useModels: boolean): Promise<ForensicReport> {
    if (this.forensicBusy) {
      this.forensicWorker?.terminate();
      this.forensicWorker = undefined;
    }

    const worker = (this.forensicWorker ??= spawn());
    const models = useModels ? new URL('models/', document.baseURI).href : undefined;

    this.forensicBusy = true;

    try {
      const response = await ask<ForensicResponse>(worker, { id, kind: 'forensics', file, models });
      if (!response.report) throw new Error(response.error);

      return response.report;
    } finally {
      if (this.forensicWorker === worker) this.forensicBusy = false;
    }
  }

  cancelDeep(): void {
    if (!this.deepBusy) return;

    this.deepWorker?.terminate();
    this.deepWorker = undefined;
    this.deepBusy = false;
  }

  private async analyzeSplit(
    id: number,
    file: Blob,
    name: string,
  ): Promise<WorkerResponse | undefined> {
    try {
      this.helpers ??= [spawn(), spawn()];

      const started = performance.now();
      const [tileWorker, keysWorker] = this.helpers;
      let keysDone = false;
      let sent = false;
      let geometry: Promise<GeometryResponse['geometry']> | undefined;

      const send = (hints: GeometryResponse['geometry']): void => {
        if (sent || keysDone) return;

        sent = true;
        keysWorker.postMessage({ id, kind: 'hints', hints } satisfies HintsMessage);
      };

      const provide = (worker: Worker): void => {
        if (keysDone || sent || geometry) return;

        geometry = ask<GeometryResponse>(worker, { id, kind: 'geometry', file }).then(
          (response) => response.geometry,
          () => null,
        );
        void geometry.then((hints) => {
          if (hints) send(hints);
        });
      };

      const onWant = (event: MessageEvent<GeometryWanted>): void => {
        if (event.data.id !== id || !('wantGeometry' in event.data)) return;

        void (geometry ?? Promise.resolve(null)).then(send);
      };

      keysWorker.addEventListener('message', onWant);

      const filePart = ask<PartResponse>(this.main, {
        id,
        kind: 'part',
        file,
        name,
        groups: ['file'],
      });
      const tilePart = ask<PartResponse>(tileWorker, {
        id,
        kind: 'part',
        file,
        groups: ['openai'],
      });
      const keysPart = ask<PartResponse>(keysWorker, {
        id,
        kind: 'part',
        file,
        groups: ['keys'],
        geometry: true,
      }).finally(() => {
        keysDone = true;
        keysWorker.removeEventListener('message', onWant);
      });

      void filePart.then(() => provide(this.main)).catch(() => undefined);
      void tilePart.then(() => provide(tileWorker)).catch(() => undefined);

      const [base, tile, keys] = await Promise.all([filePart, tilePart, keysPart]);
      if (!base.part || !tile.part || !keys.part) return undefined;

      const parts = [base.part, tile.part, keys.part];

      return {
        id,
        result: finalizeAnalysis(parts, Math.round(performance.now() - started)),
        parts,
        pixelNote: base.pixelNote,
        keyNote: keys.keyNote,
      };
    } catch (error) {
      console.warn('並列の解析に失敗したため、1 つの Worker で実行します', error);

      for (const worker of this.helpers ?? []) worker.terminate();
      this.helpers = undefined;
      this.parallel = false;

      return undefined;
    }
  }
}
