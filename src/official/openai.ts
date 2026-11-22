export const OPENAI_PROVENANCE_URL = 'https://api.openai.com/v1/content_provenance_checks';

export type Outcome = 'detected' | 'not_detected';

export interface OfficialCheck {
  synthid?: { outcome: Outcome; model?: string; generatedAt?: string };

  c2pa?: {
    outcome: Outcome;
    validationState?: string;
    issuer?: string;
    model?: string;
    generatedAt?: string;
  };
}

export type OfficialErrorKind = 'auth' | 'rate' | 'network' | 'http' | 'format';

export class OfficialError extends Error {
  constructor(
    message: string,
    readonly kind: OfficialErrorKind,

    readonly retryAfter?: number,
  ) {
    super(message);
  }
}

const str = (v: unknown): string | undefined => (typeof v === 'string' && v ? v : undefined);
const outcome = (v: unknown): Outcome | undefined =>
  v === 'detected' || v === 'not_detected' ? v : undefined;

export function parseProvenanceCheck(body: unknown): OfficialCheck {
  const b = body as { object?: unknown; results?: unknown };
  if (!b || b.object !== 'content_provenance_check' || !Array.isArray(b.results))
    throw new OfficialError('公式 API の応答の形式が想定と違います', 'format');
  const out: OfficialCheck = {};
  for (const r of b.results as Record<string, unknown>[]) {
    const o = outcome(r?.outcome);
    if (!o) continue;
    if (r.type === 'synthid')
      out.synthid = { outcome: o, model: str(r.model), generatedAt: str(r.generated_at) };
    else if (r.type === 'c2pa')
      out.c2pa = {
        outcome: o,
        validationState: str(r.validation_state),
        issuer: str(r.issuer),
        model: str(r.model),
        generatedAt: str(r.generated_at),
      };
  }
  return out;
}

export async function checkOpenAiProvenance(
  file: Blob,
  fileName: string,
  apiKey: string,
  fetchImpl: typeof fetch = fetch,
): Promise<OfficialCheck> {
  const key = apiKey.trim();
  if (!key) throw new OfficialError('API キーが入力されていません', 'auth');
  const form = new FormData();
  form.append('file', file, fileName);
  let res: Response;
  try {
    res = await fetchImpl(OPENAI_PROVENANCE_URL, {
      method: 'POST',
      headers: { Authorization: `Bearer ${key}` },
      body: form,
    });
  } catch (err) {
    throw new OfficialError(
      `OpenAI に接続できませんでした (ネットワークの制限か、ブラウザからの直接の呼び出しが許可されていない可能性があります): ${err instanceof Error ? err.message : String(err)}`,
      'network',
    );
  }
  let body: unknown;
  try {
    body = await res.json();
  } catch {
    body = undefined;
  }
  if (!res.ok) {
    const detail =
      str((body as { error?: { message?: unknown } } | undefined)?.error?.message) ??
      `HTTP ${res.status}`;
    if (res.status === 401 || res.status === 403)
      throw new OfficialError(`API キーが受け付けられませんでした: ${detail}`, 'auth');
    if (res.status === 429) {
      const wait = Number(res.headers.get('retry-after'));
      throw new OfficialError(
        `利用回数の上限に達しました: ${detail}`,
        'rate',
        Number.isFinite(wait) && wait > 0 ? wait : undefined,
      );
    }
    throw new OfficialError(`公式 API がエラーを返しました: ${detail}`, 'http');
  }
  return parseProvenanceCheck(body);
}
