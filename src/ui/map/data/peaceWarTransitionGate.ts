import type { LoadedGameState } from './types';

export function shouldShowPeaceWarTransition(
  state: Pick<LoadedGameState, 'phase'> | null | undefined,
  seen: boolean,
): boolean {
  return Boolean(state && !seen && state.phase === 'war');
}

export function shouldMarkPeaceWarTransitionSeenOnLoad(
  next: Pick<LoadedGameState, 'phase'>,
): boolean {
  return next.phase === 'war';
}
