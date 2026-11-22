import { describe, expect, it } from 'vitest';
import {
  OPENAI_PROVENANCE_URL,
  OfficialError,
  checkOpenAiProvenance,
  parseProvenanceCheck,
} from '../src/official/openai';

const detected = {
  object: 'content_provenance_check',
  created_at: 1790000000,
  results: [
    {
      type: 'c2pa',
      outcome: 'not_detected',
      validation_state: 'not_present',
      issuer: null,
      model: null,
      generated_at: null,
    },
    {
      type: 'synthid',
      outcome: 'detected',
      model: 'gpt-image-2',
      generated_at: '2026-10-07T03:21:00Z',
    },
  ],
};

const respond = (status: number, body: unknown, headers: Record<string, string> = {}) =>
  (async () =>
    new Response(JSON.stringify(body), {
      status,
      headers: { 'content-type': 'application/json', ...headers },
    })) as unknown as typeof fetch;

describe('OpenAI の公式検証 API', () => {
  it('画像を multipart の file として、Bearer 認証つきで送る', async () => {
    let seen: { url: string; init: RequestInit } | undefined;
    const fake = (async (url: string, init: RequestInit) => {
      seen = { url, init };
      return new Response(JSON.stringify(detected), { status: 200 });
    }) as unknown as typeof fetch;
    const r = await checkOpenAiProvenance(
      new Blob([new Uint8Array([1, 2, 3])], { type: 'image/png' }),
      'a.png',
      ' sk-test ',
      fake,
    );
    expect(seen!.url).toBe(OPENAI_PROVENANCE_URL);
    expect(seen!.init.method).toBe('POST');
    expect((seen!.init.headers as Record<string, string>).Authorization).toBe('Bearer sk-test');
    const sent = (seen!.init.body as FormData).get('file') as File;
    expect(sent.name).toBe('a.png');
    expect(sent.size).toBe(3);
    expect(r.synthid).toEqual({
      outcome: 'detected',
      model: 'gpt-image-2',
      generatedAt: '2026-10-07T03:21:00Z',
    });
    expect(r.c2pa).toMatchObject({ outcome: 'not_detected', validationState: 'not_present' });
  });

  it('検出されなかった場合と、該当しない検査が省かれた場合', () => {
    const none = parseProvenanceCheck({
      object: 'content_provenance_check',
      created_at: 1,
      results: [{ type: 'synthid', outcome: 'not_detected', model: null, generated_at: null }],
    });
    expect(none).toEqual({
      synthid: { outcome: 'not_detected', model: undefined, generatedAt: undefined },
    });
    expect(
      parseProvenanceCheck({ object: 'content_provenance_check', created_at: 1, results: [] }),
    ).toEqual({});
  });

  it('認証エラー・レート制限・その他のエラーを区別する', async () => {
    const blob = new Blob([new Uint8Array(4)]);
    await expect(
      checkOpenAiProvenance(blob, 'a.png', '', respond(200, detected)),
    ).rejects.toMatchObject({ kind: 'auth' });
    await expect(
      checkOpenAiProvenance(
        blob,
        'a.png',
        'k',
        respond(401, { error: { message: 'Incorrect API key provided' } }),
      ),
    ).rejects.toMatchObject({ kind: 'auth' });
    const rate = await checkOpenAiProvenance(
      blob,
      'a.png',
      'k',
      respond(429, { error: { message: 'Rate limit reached' } }, { 'retry-after': '7' }),
    ).catch((e: OfficialError) => e);
    expect(rate).toMatchObject({ kind: 'rate', retryAfter: 7 });
    await expect(
      checkOpenAiProvenance(blob, 'a.png', 'k', respond(500, { error: { message: 'oops' } })),
    ).rejects.toMatchObject({ kind: 'http' });
    await expect(
      checkOpenAiProvenance(blob, 'a.png', 'k', respond(200, { object: 'list' })),
    ).rejects.toMatchObject({ kind: 'format' });
    const offline = (async () => {
      throw new TypeError('Failed to fetch');
    }) as unknown as typeof fetch;
    await expect(checkOpenAiProvenance(blob, 'a.png', 'k', offline)).rejects.toMatchObject({
      kind: 'network',
    });
  });
});
