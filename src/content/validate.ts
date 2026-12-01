import { Chess } from "chess.js";

export interface ValidationResult {
  ok: boolean;
  error?: string;
  finalFen?: string;
  positions?: string[];
  plyCount?: number;
  invalidPly?: number;
  positionFen?: string;
  legalMoves?: string[];
  validPrefix?: string[];
}

/**
 * Replays a SAN line with chess.js. This is the gate that stops the LLM from
 * putting an illegal position on screen.
 *
 * On failure the error string names the offending ply and lists the legal moves
 * in that position, so it can be fed straight back to the model on retry.
 */
export function validateLine(startFen: string | null, moves: string[]): ValidationResult {
  let chess: Chess;

  try {
    chess = startFen ? new Chess(startFen) : new Chess();
  } catch {
    return { ok: false, error: `startFen is not a parseable FEN: ${startFen}` };
  }

  if (chess.isGameOver()) {
    return {
      ok: false,
      error: "startFen is already a finished position (checkmate, stalemate, or draw)",
    };
  }

  if (!Array.isArray(moves) || moves.length < 4) {
    return { ok: false, error: `need at least 4 plies, got ${moves?.length ?? 0}` };
  }

  if (moves.length > 40) {
    return { ok: false, error: `too many plies (${moves.length}); keep it at 40 or fewer` };
  }

  const positions = [chess.fen()];

  for (let i = 0; i < moves.length; i += 1) {
    const san = moves[i];
    if (typeof san !== "string" || san.trim() === "") {
      return { ok: false, error: `ply ${i} is empty or not a string` };
    }

    try {
      chess.move(san.trim());
      positions.push(chess.fen());
    } catch {
      const legal = chess.moves();
      return {
        ok: false,
        error:
          `illegal move "${san}" at ply ${i} in position ${chess.fen()}. ` +
          `All legal moves here (${legal.length}): ${legal.join(", ")}`,
        invalidPly: i,
        positionFen: chess.fen(),
        legalMoves: legal,
        validPrefix: moves.slice(0, i).map((move) => move.trim()),
      };
    }
  }

  return { ok: true, finalFen: chess.fen(), positions, plyCount: moves.length };
}
