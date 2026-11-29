import {
  DeliveryRecord,
  InningsState,
  MatchConfig,
  MatchHistoryEntry,
  MatchSnapshot,
  ShotVisualEvent,
} from './types.ts';

const HISTORY_STORAGE_KEY = 'cspl_cricket_score_history_v1';
const MAX_UNDO_STACK = 60;

function cloneInnings(state: InningsState): InningsState {
  return {
    ...state,
    batters: [
      {...state.batters[0]},
      {...state.batters[1]},
    ],
    currentOverBalls: state.currentOverBalls.map((d) => ({...d})),
  };
}

function createFreshInnings(
  strikerName = 'Batsman 1',
  nonStrikerName = 'Batsman 2',
  bowlerName = 'Bowler 1'
): InningsState {
  return {
    runs: 0,
    wickets: 0,
    balls: 0,
    extras: 0,
    batters: [
      {name: strikerName, runs: 0, balls: 0},
      {name: nonStrikerName, runs: 0, balls: 0},
    ],
    bowlerName,
    bowlerRuns: 0,
    bowlerWickets: 0,
    done: false,
    currentOverBalls: [],
  };
}

export class MatchEngine {
  config: MatchConfig = {
    teamA: 'CSPL Team A',
    teamB: 'CSPL Team B',
    oversLimit: 10,
    battingFirstIndex: 0,
  };

  state: InningsState = createFreshInnings();
  started = false;
  inningsNumber: 1 | 2 = 1;
  firstInningsScore: number | null = null;
  statusMessage = 'প্রথমে ম্যাচ সেটআপ করুন (Ready for Setup)';
  history: MatchHistoryEntry[] = [];

  private undoStack: MatchSnapshot[] = [];
  private listeners = new Set<() => void>();
  private visualListeners = new Set<(event: ShotVisualEvent) => void>();

  constructor() {
    this.history = this.loadHistory();
  }

  subscribe(listener: () => void): () => void {
    this.listeners.add(listener);
    return () => this.listeners.delete(listener);
  }

  onVisualEvent(listener: (event: ShotVisualEvent) => void): () => void {
    this.visualListeners.add(listener);
    return () => this.visualListeners.delete(listener);
  }

  private emit(): void {
    for (const listener of this.listeners) {
      listener();
    }
  }

  private emitVisual(event: ShotVisualEvent): void {
    for (const listener of this.visualListeners) {
      listener(event);
    }
  }

  get maxBalls(): number {
    const clamped = Math.max(1, Math.min(50, Math.round(this.config.oversLimit) || 10));
    return clamped * 6;
  }

  get battingTeam(): string {
    const firstBatsA = this.config.battingFirstIndex === 0;
    if (this.inningsNumber === 1) {
      return firstBatsA ? this.config.teamA : this.config.teamB;
    }
    return firstBatsA ? this.config.teamB : this.config.teamA;
  }

  get bowlingTeam(): string {
    const firstBatsA = this.config.battingFirstIndex === 0;
    if (this.inningsNumber === 1) {
      return firstBatsA ? this.config.teamB : this.config.teamA;
    }
    return firstBatsA ? this.config.teamA : this.config.teamB;
  }

  get oversText(): string {
    return `${Math.floor(this.state.balls / 6)}.${this.state.balls % 6}`;
  }

  get currentRunRate(): string {
    if (this.state.balls <= 0) return '0.00';
    return (this.state.runs / (this.state.balls / 6)).toFixed(2);
  }

  get target(): number | null {
    return this.firstInningsScore === null ? null : this.firstInningsScore + 1;
  }

  get remainingRuns(): number | null {
    if (this.target === null) return null;
    return Math.max(0, this.target - this.state.runs);
  }

  get remainingBalls(): number {
    return Math.max(0, this.maxBalls - this.state.balls);
  }

  get requiredRunRate(): string | null {
    if (this.remainingRuns === null || this.state.done) return null;
    if (this.remainingBalls <= 0) return '—';
    return (this.remainingRuns / (this.remainingBalls / 6)).toFixed(2);
  }

  get canUndo(): boolean {
    return this.undoStack.length > 0;
  }

  setTeamA(name: string): void {
    this.config.teamA = name.trim() || 'CSPL Team A';
    this.emit();
  }

  setTeamB(name: string): void {
    this.config.teamB = name.trim() || 'CSPL Team B';
    this.emit();
  }

  setOversLimit(overs: number): void {
    this.config.oversLimit = Math.max(1, Math.min(50, Math.round(overs)));
    this.emit();
  }

  setBattingFirst(index: 0 | 1): void {
    if (this.started) return;
    this.config.battingFirstIndex = index;
    this.emit();
  }

  setStrikerName(name: string): void {
    this.state.batters[0].name = name.trim() || 'Batsman 1';
    this.emit();
  }

  setNonStrikerName(name: string): void {
    this.state.batters[1].name = name.trim() || 'Batsman 2';
    this.emit();
  }

  setBowlerName(name: string): void {
    this.state.bowlerName = name.trim() || 'Bowler 1';
    this.emit();
  }

  swapStrike(): void {
    if (!this.started || this.state.done) return;
    this.pushSnapshot();
    const tmp = this.state.batters[0];
    this.state.batters[0] = this.state.batters[1];
    this.state.batters[1] = tmp;
    this.emit();
  }

  startMatch(): void {
    if (this.started) return;
    const striker = this.state.batters[0].name;
    const nonStriker = this.state.batters[1].name;
    const bowler = this.state.bowlerName;
    this.inningsNumber = 1;
    this.firstInningsScore = null;
    this.state = createFreshInnings(striker, nonStriker, bowler);
    this.started = true;
    this.undoStack = [];
    this.statusMessage = '১ম ইনিংস চলছে · Innings Live';
    this.emit();
  }

  addRuns(runs: number): void {
    if (!this.started || this.state.done) return;
    this.pushSnapshot();

    if (this.state.balls > 0 && this.state.balls % 6 === 0 && this.hasLegalBallInCurrentOver(6)) {
      this.state.currentOverBalls = [];
    }

    this.state.runs += runs;
    this.state.balls += 1;
    this.state.batters[0].runs += runs;
    this.state.batters[0].balls += 1;
    this.state.bowlerRuns += runs;

    const kind: DeliveryRecord['kind'] =
      runs === 6 ? 'six' : runs === 4 ? 'four' : runs === 0 ? 'dot' : 'run';
    this.state.currentOverBalls.push({
      label: String(runs),
      runs,
      isWicket: false,
      isExtra: false,
      kind,
    });

    if (runs % 2 === 1) {
      this.swapBattersInternal();
    }
    if (this.state.balls % 6 === 0) {
      this.swapBattersInternal();
    }

    const won = this.checkInningsEnd();
    this.emit();
    this.emitVisual({
      kind: won ? 'victory' : kind,
      runs,
      label: runs === 6 ? 'SIX!' : runs === 4 ? 'FOUR!' : `${runs} RUN${runs === 1 ? '' : 'S'}`,
    });
  }

  addExtra(type: 'Wide' | 'No Ball'): void {
    if (!this.started || this.state.done) return;
    this.pushSnapshot();

    if (this.state.balls > 0 && this.state.balls % 6 === 0 && this.hasLegalBallInCurrentOver(6)) {
      this.state.currentOverBalls = [];
    }

    this.state.runs += 1;
    this.state.extras += 1;
    this.state.bowlerRuns += 1;
    const isWide = type === 'Wide';
    this.state.currentOverBalls.push({
      label: isWide ? 'WD' : 'NB',
      runs: 1,
      isWicket: false,
      isExtra: true,
      kind: isWide ? 'wide' : 'noball',
    });

    const won = this.checkInningsEnd();
    this.emit();
    this.emitVisual({
      kind: won ? 'victory' : isWide ? 'wide' : 'noball',
      runs: 1,
      label: isWide ? 'WIDE +1' : 'NO BALL +1',
    });
  }

  addWicket(): void {
    if (!this.started || this.state.done) return;
    this.pushSnapshot();

    if (this.state.balls > 0 && this.state.balls % 6 === 0 && this.hasLegalBallInCurrentOver(6)) {
      this.state.currentOverBalls = [];
    }

    this.state.wickets += 1;
    this.state.balls += 1;
    this.state.batters[0].balls += 1;
    this.state.bowlerWickets += 1;

    this.state.currentOverBalls.push({
      label: 'W',
      runs: 0,
      isWicket: true,
      isExtra: false,
      kind: 'wicket',
    });

    // Bring in next batter automatically while keeping custom name editable
    const nextBatterNum = this.state.wickets + 2;
    this.state.batters[0] = {
      name: `Batsman ${nextBatterNum}`,
      runs: 0,
      balls: 0,
    };

    if (this.state.balls % 6 === 0) {
      this.swapBattersInternal();
    }

    this.checkInningsEnd();
    this.emit();
    this.emitVisual({
      kind: 'wicket',
      runs: 0,
      label: 'WICKET!',
    });
  }

  undo(): void {
    const previous = this.undoStack.pop();
    if (!previous) return;
    this.state = cloneInnings(previous.state);
    this.inningsNumber = previous.inningsNumber;
    this.firstInningsScore = previous.firstInningsScore;
    this.started = previous.started;
    this.statusMessage = previous.statusMessage;
    this.emit();
  }

  nextInnings(): void {
    if (!this.started) return;
    if (this.inningsNumber === 1) {
      this.firstInningsScore = this.state.runs;
      this.inningsNumber = 2;
      this.state = createFreshInnings('Batsman 1', 'Batsman 2', 'Bowler 1');
      this.undoStack = [];
      this.statusMessage = `২য় ইনিংস · Target ${this.firstInningsScore + 1}`;
      this.emit();
    } else if (!this.state.done) {
      this.statusMessage = 'ইনিংস শেষ হলে ফলাফল দেখা যাবে';
      this.emit();
    }
  }

  resetMatch(): void {
    this.started = false;
    this.inningsNumber = 1;
    this.firstInningsScore = null;
    this.state = createFreshInnings();
    this.undoStack = [];
    this.statusMessage = 'নতুন ম্যাচের জন্য প্রস্তুত';
    this.emit();
  }

  getShareText(): string {
    const targetPart =
      this.target !== null ? ` | Target: ${this.target}` : '';
    return (
      `CSPL Cricket Score (চাঁদপুর সর্বমঙ্গলা প্রিমিয়ার লিগ)\n` +
      `${this.battingTeam}: ${this.state.runs}/${this.state.wickets} (${this.oversText} overs, CRR ${this.currentRunRate})${targetPart}\n` +
      `Striker: ${this.state.batters[0].name} ${this.state.batters[0].runs}(${this.state.batters[0].balls}) | ` +
      `Bowler: ${this.state.bowlerName} ${this.state.bowlerWickets}/${this.state.bowlerRuns}`
    );
  }

  private hasLegalBallInCurrentOver(limit: number): boolean {
    let legal = 0;
    for (const ball of this.state.currentOverBalls) {
      if (!ball.isExtra) legal++;
    }
    return legal >= limit;
  }

  private swapBattersInternal(): void {
    const tmp = this.state.batters[0];
    this.state.batters[0] = this.state.batters[1];
    this.state.batters[1] = tmp;
  }

  private pushSnapshot(): void {
    this.undoStack.push({
      state: cloneInnings(this.state),
      inningsNumber: this.inningsNumber,
      firstInningsScore: this.firstInningsScore,
      started: this.started,
      statusMessage: this.statusMessage,
    });
    if (this.undoStack.length > MAX_UNDO_STACK) {
      this.undoStack.shift();
    }
  }

  /** Returns true if the batting team just won the match in 2nd innings */
  private checkInningsEnd(): boolean {
    const allOut = this.state.wickets >= 10;
    const oversComplete = this.state.balls >= this.maxBalls;
    const targetChased =
      this.inningsNumber === 2 &&
      this.firstInningsScore !== null &&
      this.state.runs > this.firstInningsScore;

    if (!allOut && !oversComplete && !targetChased) {
      this.statusMessage =
        this.inningsNumber === 1
          ? '১ম ইনিংস চলছে · Innings Live'
          : `২য় ইনিংস · Need ${this.remainingRuns} off ${this.remainingBalls} balls`;
      return false;
    }

    this.state.done = true;

    if (this.inningsNumber === 1) {
      this.statusMessage = `প্রথম ইনিংস শেষ · Target ${this.state.runs + 1}`;
      return false;
    }

    let result: string;
    if (this.firstInningsScore !== null && this.state.runs > this.firstInningsScore) {
      const wicketsLeft = 10 - this.state.wickets;
      result = `${this.battingTeam} জয়ী (${wicketsLeft} উইকেটে)`;
    } else if (
      this.firstInningsScore !== null &&
      this.state.runs === this.firstInningsScore
    ) {
      result = 'ম্যাচ টাই (Match Tied)';
    } else {
      const runMargin =
        this.firstInningsScore !== null
          ? this.firstInningsScore - this.state.runs
          : 0;
      result = `${this.bowlingTeam} জয়ী (${runMargin} রানে)`;
    }

    this.statusMessage = `🏆 ${result}`;
    this.recordHistory(
      result,
      `${this.battingTeam} ${this.state.runs}/${this.state.wickets} (${this.oversText} ov)`
    );
    return true;
  }

  private recordHistory(summary: string, scoreline: string): void {
    const entry: MatchHistoryEntry = {
      id: `${Date.now()}`,
      timestamp: new Date().toLocaleTimeString([], {
        hour: '2-digit',
        minute: '2-digit',
      }),
      summary,
      scoreline,
    };
    this.history.unshift(entry);
    if (this.history.length > 20) {
      this.history.length = 20;
    }
    this.saveHistory();
  }

  private loadHistory(): MatchHistoryEntry[] {
    try {
      const raw = window.localStorage.getItem(HISTORY_STORAGE_KEY);
      if (!raw) return [];
      const parsed = JSON.parse(raw);
      return Array.isArray(parsed) ? parsed : [];
    } catch {
      return [];
    }
  }

  private saveHistory(): void {
    try {
      window.localStorage.setItem(
        HISTORY_STORAGE_KEY,
        JSON.stringify(this.history)
      );
    } catch {
      // Ignore storage quota errors in restricted iframe environments
    }
  }
}
