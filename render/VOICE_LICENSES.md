# Narration voice licensing

The renderer uses Piper's local neural text-to-speech engine and the
`en_US-ljspeech-high` voice.

- Piper engine: GPL-3.0-or-later. It is installed as a separate Python
  command-line process; it is not bundled into this repository.
- Voice dataset: Public domain, according to the maintained Piper project's
  commercial-use table.
- Voice model card: https://huggingface.co/rhasspy/piper-voices/raw/main/en/en_US/ljspeech/high/MODEL_CARD
- Voice catalogue and licensing notes:
  https://github.com/OHF-Voice/piper1-gpl/blob/main/docs/COMMERCIAL_USE.md

The voice model and its MODEL_CARD are downloaded at render time. Do not
replace this voice with another model without checking its complete training
chain and retaining its MODEL_CARD.
