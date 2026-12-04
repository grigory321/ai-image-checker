import wasm from 'onnxruntime-web/ort-wasm-simd-threaded.wasm?url';
import type { InferenceSession } from 'onnxruntime-web/wasm';
import type { Infer, ModelName } from './core/forensics';

const FILES: Record<ModelName, string> = {
  dinov2: 'dinov2-small.onnx',
  probe: 'probe.onnx',
  taesd: 'taesd.onnx',
  yunet: 'yunet.onnx',
};

const sessions = new Map<string, Promise<InferenceSession>>();

export function inferFrom(base: string): Infer {
  return async (model, data, dims) => {
    const ort = await import('onnxruntime-web/wasm');
    const url = base + FILES[model];

    ort.env.wasm.wasmPaths = { wasm };
    ort.env.wasm.numThreads = 1;

    if (!sessions.has(url)) {
      sessions.set(url, ort.InferenceSession.create(url, { executionProviders: ['wasm'] }));
    }

    const session = await sessions.get(url)!;
    const outputs = await session.run({
      [session.inputNames[0]]: new ort.Tensor('float32', data, dims),
    });

    return session.outputNames.map((name) => outputs[name].data as Float32Array);
  };
}
