/**
 * Narration synthesis runs locally in render/render.py through Piper.
 * No hosted text-to-speech provider is called from the Cloudflare Worker.
 *
 * Keep this module intentionally empty so older imports fail at typecheck
 * rather than silently reintroducing a metered TTS provider.
 */
export {};
