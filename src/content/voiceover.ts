import type { Env } from "../types";

const TTS_MODEL = "@cf/deepgram/aura-1";
const SPEAKER = "asteria";

function base64ToBytes(b64: string): Uint8Array {
  const binary = atob(b64);
  const out = new Uint8Array(binary.length);
  for (let i = 0; i < binary.length; i += 1) out[i] = binary.charCodeAt(i);
  return out;
}

async function normalizeAudio(result: unknown): Promise<Uint8Array> {
  if (result instanceof ArrayBuffer) return new Uint8Array(result);
  if (result instanceof Uint8Array) return result;

  if (result && typeof result === "object") {
    const maybe = result as Record<string, unknown>;

    // Some Workers AI audio models return { audio: "<base64>" }.
    if (typeof maybe.audio === "string") return base64ToBytes(maybe.audio);

    // Others return a ReadableStream of bytes.
    if (maybe instanceof ReadableStream) {
      const buffer = await new Response(maybe).arrayBuffer();
      return new Uint8Array(buffer);
    }
  }

  throw new Error("TTS returned an unrecognized payload shape");
}

/**
 * Synthesizes one narration segment to MP3 bytes.
 * Throws on failure so the caller can retry.
 */
export async function synthesize(env: Env, text: string): Promise<Uint8Array> {
  const result = await env.AI.run(TTS_MODEL as never, {
    text,
    speaker: SPEAKER,
    encoding: "mp3",
  } as never);

  const bytes = await normalizeAudio(result);
  if (bytes.byteLength < 512) {
    throw new Error(`TTS returned only ${bytes.byteLength} bytes for a segment`);
  }
  return bytes;
}
