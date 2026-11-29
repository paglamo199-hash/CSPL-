export interface BatterStats {
  name: string;
  runs: number;
  balls: number;
}

export interface DeliveryRecord {
  label: string;
  runs: number;
  isWicket: boolean;
  isExtra: boolean;
  kind: 'dot' | 'run' | 'four' | 'six' | 'wide' | 'noball' | 'wicket';
}

export interface InningsState {
  runs: number;
  wickets: number;
  balls: number;
  extras: number;
  batters: [BatterStats, BatterStats];
  bowlerName: string;
  bowlerRuns: number;
  bowlerWickets: number;
  done: boolean;
  currentOverBalls: DeliveryRecord[];
}

export interface MatchConfig {
  teamA: string;
  teamB: string;
  oversLimit: number;
  /** 0 = teamA bats first, 1 = teamB bats first */
  battingFirstIndex: 0 | 1;
}

export interface MatchHistoryEntry {
  id: string;
  timestamp: string;
  summary: string;
  scoreline: string;
}

export interface MatchSnapshot {
  state: InningsState;
  inningsNumber: 1 | 2;
  firstInningsScore: number | null;
  started: boolean;
  statusMessage: string;
}

export type ShotVisualKind =
  | 'dot'
  | 'run'
  | 'four'
  | 'six'
  | 'wide'
  | 'noball'
  | 'wicket'
  | 'victory';

export interface ShotVisualEvent {
  kind: ShotVisualKind;
  runs: number;
  label: string;
}
