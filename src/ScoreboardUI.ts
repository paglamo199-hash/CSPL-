import * as THREE from 'three';
import * as xb from 'xrblocks';
import {MatchEngine} from './MatchEngine.ts';
import {SoundEffects} from './SoundEffects.ts';
import {DeliveryRecord, ShotVisualEvent} from './types.ts';

type LeftTab = 'setup' | 'players' | 'history';

const OVER_BALL_SLOTS = 8;

const COLORS = {
  bgDeep: '#0d182b',
  bgPanel: '#13223a',
  bgTile: '#0b1526',
  borderSubtle: '#2a4160',
  emerald: '#15966c',
  emeraldHover: '#19b07f',
  emeraldSoft: 'rgba(21, 150, 108, 0.24)',
  gold: '#fbbc04',
  goldSoft: 'rgba(251, 188, 4, 0.22)',
  amber: '#d97706',
  amberSoft: 'rgba(217, 119, 6, 0.28)',
  crimson: '#b91c1c',
  crimsonHover: '#dc2626',
  slateBtn: '#1e3350',
  slateBtnHover: '#2a456b',
  textPrimary: '#f5f8ff',
  textMuted: '#a6b7cc',
};

interface InitialCardPose {
  card: xb.UICard;
  position: THREE.Vector3;
  rotationY: number;
  size: {width: number; height: number | 'auto'};
}

/**
 * Spatial UI cockpit for CSPL Cricket Score:
 * - Center Card: Live Broadcast Scoreboard, Overs/CRR, Extras/Target/Remaining,
 *   Current Over balls, and Match Controls.
 * - Left Card: Tabbed Match Setup, Player Info, and Match History.
 * - Right Card: Tactile XR Scoring Keypad (0-6, Undo, Wide, No Ball, Wicket).
 */
export class ScoreboardUI extends xb.Script {
  private engine: MatchEngine;
  private sound: SoundEffects;
  private onResetDiorama: () => void;

  private cardPoses: InitialCardPose[] = [];
  private activeLeftTab: LeftTab = 'setup';
  private pendingResetConfirm = false;
  private resetConfirmTimer: number | null = null;
  private shareFeedbackTimer: number | null = null;
  private shareFeedbackText: string | null = null;

  // Center scoreboard bindings
  private inningsBadge!: xb.UIText;
  private battingTitle!: xb.UIText;
  private scoreText!: xb.UIText;
  private overAndRrText!: xb.UIText;
  private extrasValue!: xb.UIText;
  private targetValue!: xb.UIText;
  private remainingValue!: xb.UIText;
  private overBallPanels: xb.UIPanel[] = [];
  private overBallLabels: xb.UIText[] = [];
  private statusText!: xb.UIText;
  private nextInningsBtn!: xb.UIButton;
  private newMatchBtn!: xb.UIButton;
  private shareBtn!: xb.UIButton;
  private muteBtn!: xb.UIButton;

  // Left card tab buttons & sections
  private tabButtons!: Record<LeftTab, xb.UIButton>;
  private setupSection!: xb.UIPanel;
  private playersSection!: xb.UIPanel;
  private historySection!: xb.UIPanel;

  // Setup controls
  private teamAInput!: xb.UITextInput;
  private teamBInput!: xb.UITextInput;
  private oversValueText!: xb.UIText;
  private oversSlider!: xb.UISlider;
  private tossTeamABtn!: xb.UIButton;
  private tossTeamBBtn!: xb.UIButton;
  private startMatchBtn!: xb.UIButton;

  // Player controls
  private strikerInput!: xb.UITextInput;
  private nonStrikerInput!: xb.UITextInput;
  private bowlerInput!: xb.UITextInput;
  private strikerNameLabel!: xb.UIText;
  private strikerStatText!: xb.UIText;
  private nonStrikerNameLabel!: xb.UIText;
  private nonStrikerStatText!: xb.UIText;
  private bowlerNameLabel!: xb.UIText;
  private bowlerStatText!: xb.UIText;
  private swapStrikeBtn!: xb.UIButton;

  // History list
  private historyScroll!: xb.UIScrollView;
  private historyContentText!: xb.UIText;

  // Right scoring pad
  private runButtons: xb.UIButton[] = [];
  private undoBtn!: xb.UIButton;
  private wideBtn!: xb.UIButton;
  private noBallBtn!: xb.UIButton;
  private wicketBtn!: xb.UIButton;
  private lastDeliveryText!: xb.UIText;
  private scoringHintText!: xb.UIText;

  private unsubscribeEngine?: () => void;
  private unsubscribeVisual?: () => void;

  constructor(
    engine: MatchEngine,
    sound: SoundEffects,
    onResetDiorama: () => void
  ) {
    super();
    this.engine = engine;
    this.sound = sound;
    this.onResetDiorama = onResetDiorama;
  }

  init(): void {
    const centerCard = this.createCenterScoreboardCard();
    const leftCard = this.createLeftManagementCard();
    const rightCard = this.createRightScoringCard();

    this.mountCard(centerCard, new THREE.Vector3(0, 1.54, -1.28), 0);
    this.mountCard(leftCard, new THREE.Vector3(-0.66, 1.50, -1.14), 0.28);
    this.mountCard(rightCard, new THREE.Vector3(0.64, 1.50, -1.14), -0.28);

    // Compact view-space Exit XR overlay
    const exitOverlay = new xb.UIOverlay({
      appearance: 'none',
      style: {
        position: 'absolute',
        top: 18,
        right: 18,
        width: 56,
        height: 56,
      },
      children: [new xb.UIExitButton()],
    });
    exitOverlay.name = 'XR Exit Overlay';
    this.add(exitOverlay);

    this.unsubscribeEngine = this.engine.subscribe(() => this.syncFromEngine());
    this.unsubscribeVisual = this.engine.onVisualEvent((ev) =>
      this.showLastDeliveryCallout(ev)
    );
    this.syncFromEngine();
  }

  resetLayout(): void {
    this.sound.playClick();
    for (const pose of this.cardPoses) {
      pose.card.position.copy(pose.position);
      pose.card.rotation.set(0, pose.rotationY, 0);
      pose.card.scale.setScalar(1);
      pose.card.size = {...pose.size};
    }
    this.onResetDiorama();
  }

  private mountCard(
    card: xb.UICard,
    position: THREE.Vector3,
    rotationY: number
  ): void {
    card.position.copy(position);
    card.rotation.y = rotationY;
    this.cardPoses.push({
      card,
      position: position.clone(),
      rotationY,
      size: {width: card.size.width, height: card.size.height},
    });
    this.add(card);
  }

  private createCenterScoreboardCard(): xb.UICard {
    this.inningsBadge = new xb.UIText({
      text: 'LIVE SCORING',
      style: {
        fontSize: 13,
        fontWeight: 'bold',
        color: '#6ee7b7',
        paddingLeft: 10,
        paddingRight: 10,
        paddingTop: 4,
        paddingBottom: 4,
        backgroundColor: COLORS.emeraldSoft,
        borderRadius: 10,
      },
    });

    const header = new xb.UIPanel({
      style: {
        width: '100%',
        flexDirection: 'row',
        alignItems: 'center',
        justifyContent: 'space-between',
        padding: 14,
        backgroundColor: '#123932',
        borderRadius: 16,
        borderWidth: 1,
        borderColor: '#2f6557',
      },
      children: [
        new xb.UIPanel({
          style: {
            flexDirection: 'row',
            alignItems: 'center',
            gap: 10,
          },
          children: [
            new xb.UIIcon({
              icon: 'sports_cricket',
              style: {width: 34, height: 34, color: COLORS.gold},
            }),
            new xb.UIPanel({
              style: {flexDirection: 'column', gap: 2},
              children: [
                new xb.UIText({
                  text: 'CSPL Cricket Score',
                  style: {fontSize: 22, fontWeight: 'bold', color: '#ffffff'},
                }),
                new xb.UIText({
                  text: 'চাঁদপুর সর্বমঙ্গলা প্রিমিয়ার লিগ',
                  style: {fontSize: 14, color: '#b7dfd2'},
                }),
              ],
            }),
          ],
        }),
        this.inningsBadge,
      ],
    });

    this.battingTitle = new xb.UIText({
      text: 'ম্যাচ শুরু করার অপেক্ষায়',
      style: {
        fontSize: 18,
        fontWeight: 'bold',
        color: '#93c5fd',
        textAlign: 'center',
      },
    });

    this.scoreText = new xb.UIText({
      text: '0/0',
      style: {
        fontSize: 56,
        fontWeight: 'bold',
        color: '#ffffff',
        textAlign: 'center',
        lineHeight: 1.05,
      },
    });

    this.overAndRrText = new xb.UIText({
      text: 'ওভার: 0.0 / 10  |  CRR: 0.00',
      style: {
        fontSize: 17,
        color: COLORS.textMuted,
        textAlign: 'center',
      },
    });

    // Stats row: EXTRAS, TARGET, REMAINING
    const extrasTile = this.createStatTile('EXTRAS', '0');
    const targetTile = this.createStatTile('TARGET', '—');
    const remainingTile = this.createStatTile('REMAINING', '—');
    this.extrasValue = extrasTile.value;
    this.targetValue = targetTile.value;
    this.remainingValue = remainingTile.value;

    const statsRow = new xb.UIPanel({
      style: {
        width: '100%',
        flexDirection: 'row',
        gap: 10,
      },
      children: [extrasTile.panel, targetTile.panel, remainingTile.panel],
    });

    // Current over ball-by-ball badges
    const ballRowChildren: xb.UIPanel[] = [];
    for (let i = 0; i < OVER_BALL_SLOTS; i++) {
      const label = new xb.UIText({
        text: '·',
        style: {
          fontSize: 14,
          fontWeight: 'bold',
          color: COLORS.textMuted,
          textAlign: 'center',
        },
      });
      const chip = new xb.UIPanel({
        style: {
          width: 34,
          height: 34,
          borderRadius: 17,
          backgroundColor: COLORS.bgTile,
          borderWidth: 1,
          borderColor: COLORS.borderSubtle,
          alignItems: 'center',
          justifyContent: 'center',
        },
        children: [label],
      });
      this.overBallPanels.push(chip);
      this.overBallLabels.push(label);
      ballRowChildren.push(chip);
    }

    const overRow = new xb.UIPanel({
      style: {
        width: '100%',
        flexDirection: 'row',
        alignItems: 'center',
        justifyContent: 'space-between',
        paddingLeft: 10,
        paddingRight: 10,
        paddingTop: 8,
        paddingBottom: 8,
        backgroundColor: COLORS.bgTile,
        borderRadius: 12,
      },
      children: [
        new xb.UIText({
          text: 'THIS OVER',
          style: {fontSize: 12, fontWeight: 'bold', color: COLORS.textMuted},
        }),
        new xb.UIPanel({
          style: {flexDirection: 'row', gap: 6, alignItems: 'center'},
          children: ballRowChildren,
        }),
      ],
    });

    this.statusText = new xb.UIText({
      text: 'প্রথমে ম্যাচ সেটআপ করুন',
      style: {
        width: '100%',
        fontSize: 16,
        fontWeight: 'bold',
        color: COLORS.gold,
        textAlign: 'center',
        padding: 8,
        backgroundColor: 'rgba(11, 21, 38, 0.75)',
        borderRadius: 10,
      },
    });

    // Match controls row
    this.nextInningsBtn = new xb.UIButton({
      label: 'পরের ইনিংস',
      icon: 'skip_next',
      style: {
        flexGrow: 1,
        height: 44,
        backgroundColor: COLORS.emerald,
        borderRadius: 12,
        fontSize: 15,
        ':hover': {backgroundColor: COLORS.emeraldHover},
      },
      onClick: () => {
        this.sound.playClick();
        this.engine.nextInnings();
      },
    });

    this.newMatchBtn = new xb.UIButton({
      label: 'নতুন ম্যাচ',
      icon: 'restart_alt',
      style: {
        flexGrow: 1,
        height: 44,
        backgroundColor: COLORS.slateBtn,
        borderRadius: 12,
        fontSize: 15,
        ':hover': {backgroundColor: COLORS.slateBtnHover},
      },
      onClick: () => this.handleNewMatchClick(),
    });

    this.shareBtn = new xb.UIButton({
      label: 'স্কোর শেয়ার',
      icon: 'share',
      style: {
        flexGrow: 1,
        height: 42,
        backgroundColor: COLORS.slateBtn,
        borderRadius: 12,
        fontSize: 15,
        ':hover': {backgroundColor: COLORS.slateBtnHover},
      },
      onClick: () => void this.handleShareScore(),
    });

    this.muteBtn = new xb.UIButton({
      icon: 'volume_up',
      ariaLabel: 'Toggle sound effects',
      style: {
        width: 48,
        height: 42,
        backgroundColor: COLORS.slateBtn,
        borderRadius: 12,
        ':hover': {backgroundColor: COLORS.slateBtnHover},
      },
      onClick: () => {
        this.sound.muted = !this.sound.muted;
        this.muteBtn.icon = this.sound.muted ? 'volume_off' : 'volume_up';
        if (!this.sound.muted) this.sound.playClick();
      },
    });

    const resetLayoutBtn = new xb.UIButton({
      icon: 'center_focus_strong',
      ariaLabel: 'Reset spatial layout',
      style: {
        width: 48,
        height: 42,
        backgroundColor: COLORS.slateBtn,
        borderRadius: 12,
        ':hover': {backgroundColor: COLORS.slateBtnHover},
      },
      onClick: () => this.resetLayout(),
    });

    const card = new xb.UICard({
      size: {width: 0.64, height: 'auto'},
      manipulation: true,
      edge: true,
      style: {
        flexDirection: 'column',
        gap: 12,
        padding: 18,
        backgroundColor: COLORS.bgDeep,
        borderRadius: 22,
        borderWidth: 1.5,
        borderColor: COLORS.borderSubtle,
      },
      children: [
        header,
        this.battingTitle,
        this.scoreText,
        this.overAndRrText,
        statsRow,
        overRow,
        this.statusText,
        new xb.UIPanel({
          style: {width: '100%', flexDirection: 'row', gap: 10},
          children: [this.nextInningsBtn, this.newMatchBtn],
        }),
        new xb.UIPanel({
          style: {width: '100%', flexDirection: 'row', gap: 10},
          children: [this.shareBtn, this.muteBtn, resetLayoutBtn],
        }),
      ],
    });
    card.name = 'CSPL Live Scoreboard Card';
    return card;
  }

  private createLeftManagementCard(): xb.UICard {
    const makeTabBtn = (tab: LeftTab, label: string, icon: string) =>
      new xb.UIButton({
        label,
        icon,
        style: {
          flexGrow: 1,
          height: 40,
          borderRadius: 11,
          fontSize: 14,
          backgroundColor:
            tab === this.activeLeftTab ? COLORS.emerald : COLORS.slateBtn,
        },
        onClick: () => {
          this.sound.playClick();
          this.setLeftTab(tab);
        },
      });

    this.tabButtons = {
      setup: makeTabBtn('setup', 'সেটআপ', 'tune'),
      players: makeTabBtn('players', 'প্লেয়ার', 'groups'),
      history: makeTabBtn('history', 'হিস্ট্রি', 'history'),
    };

    const tabBar = new xb.UIPanel({
      style: {width: '100%', flexDirection: 'row', gap: 8},
      children: [
        this.tabButtons.setup,
        this.tabButtons.players,
        this.tabButtons.history,
      ],
    });

    this.setupSection = this.buildSetupSection();
    this.playersSection = this.buildPlayersSection();
    this.historySection = this.buildHistorySection();

    const card = new xb.UICard({
      size: {width: 0.56, height: 'auto'},
      manipulation: true,
      edge: true,
      style: {
        flexDirection: 'column',
        gap: 12,
        padding: 18,
        backgroundColor: COLORS.bgDeep,
        borderRadius: 22,
        borderWidth: 1.5,
        borderColor: COLORS.borderSubtle,
      },
      children: [
        tabBar,
        this.setupSection,
        this.playersSection,
        this.historySection,
      ],
    });
    card.name = 'CSPL Match Setup & Players Card';
    this.setLeftTab('setup');
    return card;
  }

  private buildSetupSection(): xb.UIPanel {
    this.teamAInput = new xb.UITextInput({
      ariaLabel: 'First Team Name',
      value: this.engine.config.teamA,
      placeholder: 'CSPL Team A',
      style: {
        width: '100%',
        height: 42,
        paddingLeft: 12,
        paddingRight: 12,
        backgroundColor: COLORS.bgTile,
        borderRadius: 10,
        borderWidth: 1,
        borderColor: COLORS.borderSubtle,
        fontSize: 16,
      },
      onInput: (val) => this.engine.setTeamA(val),
    });

    this.teamBInput = new xb.UITextInput({
      ariaLabel: 'Second Team Name',
      value: this.engine.config.teamB,
      placeholder: 'CSPL Team B',
      style: {
        width: '100%',
        height: 42,
        paddingLeft: 12,
        paddingRight: 12,
        backgroundColor: COLORS.bgTile,
        borderRadius: 10,
        borderWidth: 1,
        borderColor: COLORS.borderSubtle,
        fontSize: 16,
      },
      onInput: (val) => this.engine.setTeamB(val),
    });

    this.oversValueText = new xb.UIText({
      text: `${this.engine.config.oversLimit} ওভার`,
      style: {fontSize: 16, fontWeight: 'bold', color: COLORS.gold},
    });

    this.oversSlider = new xb.UISlider({
      ariaLabel: 'Overs limit',
      min: 1,
      max: 50,
      step: 1,
      value: this.engine.config.oversLimit,
      style: {width: '100%', height: 38},
      onInput: (value) => this.engine.setOversLimit(value),
    });

    const presetOvers = [5, 10, 15, 20].map(
      (ov) =>
        new xb.UIButton({
          label: `${ov} ov`,
          style: {
            flexGrow: 1,
            height: 36,
            borderRadius: 9,
            fontSize: 14,
            backgroundColor: COLORS.slateBtn,
            ':hover': {backgroundColor: COLORS.slateBtnHover},
          },
          onClick: () => {
            this.sound.playClick();
            this.engine.setOversLimit(ov);
            this.oversSlider.value = ov;
          },
        })
    );

    this.tossTeamABtn = new xb.UIButton({
      label: 'প্রথম দল',
      style: {
        flexGrow: 1,
        height: 40,
        borderRadius: 10,
        fontSize: 14,
        backgroundColor: COLORS.emerald,
      },
      onClick: () => {
        this.sound.playClick();
        this.engine.setBattingFirst(0);
      },
    });

    this.tossTeamBBtn = new xb.UIButton({
      label: 'দ্বিতীয় দল',
      style: {
        flexGrow: 1,
        height: 40,
        borderRadius: 10,
        fontSize: 14,
        backgroundColor: COLORS.slateBtn,
      },
      onClick: () => {
        this.sound.playClick();
        this.engine.setBattingFirst(1);
      },
    });

    this.startMatchBtn = new xb.UIButton({
      label: 'ম্যাচ শুরু করুন',
      icon: 'play_arrow',
      style: {
        width: '100%',
        height: 48,
        borderRadius: 12,
        fontSize: 17,
        fontWeight: 'bold',
        backgroundColor: COLORS.emerald,
        ':hover': {backgroundColor: COLORS.emeraldHover},
      },
      onClick: () => {
        this.sound.playClick();
        this.engine.startMatch();
        this.setLeftTab('players');
      },
    });

    return new xb.UIPanel({
      style: {width: '100%', flexDirection: 'column', gap: 10},
      children: [
        new xb.UIText({
          text: 'ম্যাচ সেটআপ (Match Setup)',
          style: {fontSize: 18, fontWeight: 'bold', color: '#ffffff'},
        }),
        new xb.UIText({
          text: 'প্রথম দল (Team A)',
          style: {fontSize: 13, color: COLORS.textMuted},
        }),
        this.teamAInput,
        new xb.UIText({
          text: 'দ্বিতীয় দল (Team B)',
          style: {fontSize: 13, color: COLORS.textMuted},
        }),
        this.teamBInput,
        new xb.UIPanel({
          style: {
            width: '100%',
            flexDirection: 'row',
            justifyContent: 'space-between',
            alignItems: 'center',
          },
          children: [
            new xb.UIText({
              text: 'ওভার সীমা (Overs)',
              style: {fontSize: 14, color: COLORS.textMuted},
            }),
            this.oversValueText,
          ],
        }),
        this.oversSlider,
        new xb.UIPanel({
          style: {width: '100%', flexDirection: 'row', gap: 8},
          children: presetOvers,
        }),
        new xb.UIText({
          text: 'টস জিতে ব্যাটিং (Batting First)',
          style: {fontSize: 13, color: COLORS.textMuted},
        }),
        new xb.UIPanel({
          style: {width: '100%', flexDirection: 'row', gap: 8},
          children: [this.tossTeamABtn, this.tossTeamBBtn],
        }),
        this.startMatchBtn,
      ],
    });
  }

  private buildPlayersSection(): xb.UIPanel {
    this.strikerInput = new xb.UITextInput({
      ariaLabel: 'Striker Name',
      value: this.engine.state.batters[0].name,
      placeholder: 'Batsman 1',
      style: {
        width: '100%',
        height: 40,
        paddingLeft: 12,
        paddingRight: 12,
        backgroundColor: COLORS.bgTile,
        borderRadius: 10,
        borderWidth: 1,
        borderColor: COLORS.borderSubtle,
        fontSize: 15,
      },
      onInput: (val) => this.engine.setStrikerName(val),
    });

    this.nonStrikerInput = new xb.UITextInput({
      ariaLabel: 'Non-Striker Name',
      value: this.engine.state.batters[1].name,
      placeholder: 'Batsman 2',
      style: {
        width: '100%',
        height: 40,
        paddingLeft: 12,
        paddingRight: 12,
        backgroundColor: COLORS.bgTile,
        borderRadius: 10,
        borderWidth: 1,
        borderColor: COLORS.borderSubtle,
        fontSize: 15,
      },
      onInput: (val) => this.engine.setNonStrikerName(val),
    });

    this.bowlerInput = new xb.UITextInput({
      ariaLabel: 'Bowler Name',
      value: this.engine.state.bowlerName,
      placeholder: 'Bowler 1',
      style: {
        width: '100%',
        height: 40,
        paddingLeft: 12,
        paddingRight: 12,
        backgroundColor: COLORS.bgTile,
        borderRadius: 10,
        borderWidth: 1,
        borderColor: COLORS.borderSubtle,
        fontSize: 15,
      },
      onInput: (val) => this.engine.setBowlerName(val),
    });

    this.strikerNameLabel = new xb.UIText({
      text: 'Batsman 1 *',
      style: {fontSize: 13, fontWeight: 'bold', color: '#6ee7b7'},
    });
    this.strikerStatText = new xb.UIText({
      text: '0 (0)',
      style: {fontSize: 20, fontWeight: 'bold', color: '#ffffff'},
    });

    this.nonStrikerNameLabel = new xb.UIText({
      text: 'Batsman 2',
      style: {fontSize: 13, color: COLORS.textMuted},
    });
    this.nonStrikerStatText = new xb.UIText({
      text: '0 (0)',
      style: {fontSize: 20, fontWeight: 'bold', color: '#ffffff'},
    });

    this.bowlerNameLabel = new xb.UIText({
      text: 'Bowler 1',
      style: {fontSize: 13, fontWeight: 'bold', color: '#93c5fd'},
    });
    this.bowlerStatText = new xb.UIText({
      text: '0 runs · 0 wickets · 0.0 overs',
      style: {fontSize: 15, fontWeight: 'bold', color: '#ffffff'},
    });

    this.swapStrikeBtn = new xb.UIButton({
      label: 'স্ট্রাইক বদলান (Swap Strike)',
      icon: 'swap_horiz',
      style: {
        width: '100%',
        height: 40,
        borderRadius: 10,
        fontSize: 14,
        backgroundColor: COLORS.slateBtn,
        ':hover': {backgroundColor: COLORS.slateBtnHover},
      },
      onClick: () => {
        this.sound.playClick();
        this.engine.swapStrike();
      },
    });

    return new xb.UIPanel({
      style: {width: '100%', flexDirection: 'column', gap: 9},
      children: [
        new xb.UIText({
          text: 'প্লেয়ার তথ্য (Players)',
          style: {fontSize: 18, fontWeight: 'bold', color: '#ffffff'},
        }),
        new xb.UIPanel({
          style: {width: '100%', flexDirection: 'row', gap: 8},
          children: [
            new xb.UIPanel({
              style: {
                flexGrow: 1,
                padding: 10,
                backgroundColor: COLORS.bgTile,
                borderRadius: 12,
                borderWidth: 1,
                borderColor: '#215f4e',
                alignItems: 'center',
                gap: 4,
              },
              children: [this.strikerNameLabel, this.strikerStatText],
            }),
            new xb.UIPanel({
              style: {
                flexGrow: 1,
                padding: 10,
                backgroundColor: COLORS.bgTile,
                borderRadius: 12,
                borderWidth: 1,
                borderColor: COLORS.borderSubtle,
                alignItems: 'center',
                gap: 4,
              },
              children: [this.nonStrikerNameLabel, this.nonStrikerStatText],
            }),
          ],
        }),
        new xb.UIPanel({
          style: {
            width: '100%',
            padding: 10,
            backgroundColor: COLORS.bgTile,
            borderRadius: 12,
            borderWidth: 1,
            borderColor: COLORS.borderSubtle,
            alignItems: 'center',
            gap: 4,
          },
          children: [this.bowlerNameLabel, this.bowlerStatText],
        }),
        this.swapStrikeBtn,
        new xb.UIText({
          text: 'স্ট্রাইকার (Striker)',
          style: {fontSize: 12, color: COLORS.textMuted},
        }),
        this.strikerInput,
        new xb.UIText({
          text: 'নন-স্ট্রাইকার (Non-Striker)',
          style: {fontSize: 12, color: COLORS.textMuted},
        }),
        this.nonStrikerInput,
        new xb.UIText({
          text: 'বোলার (Bowler)',
          style: {fontSize: 12, color: COLORS.textMuted},
        }),
        this.bowlerInput,
      ],
    });
  }

  private buildHistorySection(): xb.UIPanel {
    this.historyContentText = new xb.UIText({
      text: 'এখনও কোনো ম্যাচ শেষ হয়নি',
      style: {
        width: '100%',
        fontSize: 15,
        lineHeight: 1.45,
        color: COLORS.textMuted,
        whiteSpace: 'pre-line',
      },
    });

    this.historyScroll = new xb.UIScrollView({
      ariaLabel: 'Match History',
      style: {
        width: '100%',
        height: 290,
        padding: 12,
        backgroundColor: COLORS.bgTile,
        borderRadius: 12,
        borderWidth: 1,
        borderColor: COLORS.borderSubtle,
      },
      children: [this.historyContentText],
    });

    return new xb.UIPanel({
      style: {width: '100%', flexDirection: 'column', gap: 10},
      children: [
        new xb.UIText({
          text: 'ম্যাচ হিস্ট্রি (Match History)',
          style: {fontSize: 18, fontWeight: 'bold', color: '#ffffff'},
        }),
        this.historyScroll,
      ],
    });
  }

  private createRightScoringCard(): xb.UICard {
    this.scoringHintText = new xb.UIText({
      text: 'বাম প্যানেল থেকে ম্যাচ শুরু করুন',
      style: {
        fontSize: 14,
        color: COLORS.gold,
        textAlign: 'center',
      },
    });

    const createRunBtn = (runs: number) => {
      const isFour = runs === 4;
      const isSix = runs === 6;
      const bg = isSix
        ? '#9a6700'
        : isFour
          ? '#0f6a4d'
          : COLORS.slateBtn;
      const hover = isSix
        ? '#b87d00'
        : isFour
          ? COLORS.emerald
          : COLORS.slateBtnHover;
      const btn = new xb.UIButton({
        label: String(runs),
        ariaLabel: `Add ${runs} runs`,
        style: {
          flexGrow: 1,
          height: 54,
          borderRadius: 13,
          fontSize: 22,
          fontWeight: 'bold',
          backgroundColor: bg,
          ':hover': {backgroundColor: hover},
        },
        onClick: () => this.engine.addRuns(runs),
      });
      this.runButtons.push(btn);
      return btn;
    };

    const row1 = new xb.UIPanel({
      style: {width: '100%', flexDirection: 'row', gap: 8},
      children: [createRunBtn(0), createRunBtn(1), createRunBtn(2), createRunBtn(3)],
    });

    this.undoBtn = new xb.UIButton({
      label: 'Undo',
      icon: 'undo',
      style: {
        flexGrow: 1,
        height: 54,
        borderRadius: 13,
        fontSize: 15,
        backgroundColor: '#2c3d57',
        ':hover': {backgroundColor: '#3a5173'},
      },
      onClick: () => {
        this.sound.playClick();
        this.engine.undo();
      },
    });

    const row2 = new xb.UIPanel({
      style: {width: '100%', flexDirection: 'row', gap: 8},
      children: [createRunBtn(4), createRunBtn(5), createRunBtn(6), this.undoBtn],
    });

    this.wideBtn = new xb.UIButton({
      label: 'Wide +1',
      style: {
        flexGrow: 1,
        height: 48,
        borderRadius: 12,
        fontSize: 15,
        fontWeight: 'bold',
        backgroundColor: '#694414',
        ':hover': {backgroundColor: COLORS.amber},
      },
      onClick: () => this.engine.addExtra('Wide'),
    });

    this.noBallBtn = new xb.UIButton({
      label: 'No Ball +1',
      style: {
        flexGrow: 1,
        height: 48,
        borderRadius: 12,
        fontSize: 15,
        fontWeight: 'bold',
        backgroundColor: '#694414',
        ':hover': {backgroundColor: COLORS.amber},
      },
      onClick: () => this.engine.addExtra('No Ball'),
    });

    this.wicketBtn = new xb.UIButton({
      label: 'উইকেট (WICKET)',
      icon: 'sports_baseball',
      style: {
        width: '100%',
        height: 54,
        borderRadius: 14,
        fontSize: 18,
        fontWeight: 'bold',
        backgroundColor: COLORS.crimson,
        ':hover': {backgroundColor: COLORS.crimsonHover},
      },
      onClick: () => this.engine.addWicket(),
    });

    this.lastDeliveryText = new xb.UIText({
      text: 'শেষ বল: —',
      style: {
        width: '100%',
        fontSize: 15,
        fontWeight: 'bold',
        color: COLORS.textMuted,
        textAlign: 'center',
        padding: 10,
        backgroundColor: COLORS.bgTile,
        borderRadius: 11,
      },
    });

    const card = new xb.UICard({
      size: {width: 0.52, height: 'auto'},
      manipulation: true,
      edge: true,
      style: {
        flexDirection: 'column',
        gap: 12,
        padding: 18,
        backgroundColor: COLORS.bgDeep,
        borderRadius: 22,
        borderWidth: 1.5,
        borderColor: COLORS.borderSubtle,
      },
      children: [
        new xb.UIPanel({
          style: {
            width: '100%',
            flexDirection: 'row',
            alignItems: 'center',
            justifyContent: 'space-between',
          },
          children: [
            new xb.UIText({
              text: 'রান যোগ করুন',
              style: {fontSize: 20, fontWeight: 'bold', color: '#ffffff'},
            }),
            new xb.UIText({
              text: 'SCORING PAD',
              style: {fontSize: 12, fontWeight: 'bold', color: '#6ee7b7'},
            }),
          ],
        }),
        this.scoringHintText,
        row1,
        row2,
        new xb.UIPanel({
          style: {width: '100%', flexDirection: 'row', gap: 8},
          children: [this.wideBtn, this.noBallBtn],
        }),
        this.wicketBtn,
        this.lastDeliveryText,
      ],
    });
    card.name = 'CSPL Scoring Keypad Card';
    return card;
  }

  private createStatTile(label: string, initialValue: string): {
    panel: xb.UIPanel;
    value: xb.UIText;
  } {
    const value = new xb.UIText({
      text: initialValue,
      style: {
        fontSize: 22,
        fontWeight: 'bold',
        color: '#ffffff',
        textAlign: 'center',
      },
    });
    const panel = new xb.UIPanel({
      style: {
        flexGrow: 1,
        flexDirection: 'column',
        alignItems: 'center',
        gap: 4,
        padding: 10,
        backgroundColor: COLORS.bgTile,
        borderRadius: 12,
        borderWidth: 1,
        borderColor: COLORS.borderSubtle,
      },
      children: [
        new xb.UIText({
          text: label,
          style: {fontSize: 12, fontWeight: 'bold', color: COLORS.textMuted},
        }),
        value,
      ],
    });
    return {panel, value};
  }

  private setLeftTab(tab: LeftTab): void {
    this.activeLeftTab = tab;
    const sections: Record<LeftTab, xb.UIPanel> = {
      setup: this.setupSection,
      players: this.playersSection,
      history: this.historySection,
    };
    (['setup', 'players', 'history'] as LeftTab[]).forEach((key) => {
      const active = key === tab;
      sections[key].visible = active;
      sections[key].style.display = active ? 'flex' : 'none';
      this.tabButtons[key].style.backgroundColor = active
        ? COLORS.emerald
        : COLORS.slateBtn;
    });
  }

  private syncFromEngine(): void {
    const e = this.engine;
    const s = e.state;

    // Header & score
    this.inningsBadge.text = !e.started
      ? 'PRE-MATCH'
      : e.inningsNumber === 1
        ? '1ST INNINGS'
        : '2ND INNINGS';
    this.battingTitle.text = e.started
      ? `${e.battingTeam} ব্যাটিং`
      : 'ম্যাচ শুরু করার অপেক্ষায়';
    this.scoreText.text = `${s.runs}/${s.wickets}`;

    const rrrPart = e.requiredRunRate ? `  |  RRR: ${e.requiredRunRate}` : '';
    this.overAndRrText.text = `ওভার: ${e.oversText} / ${e.config.oversLimit}  |  CRR: ${e.currentRunRate}${rrrPart}`;

    this.extrasValue.text = String(s.extras);
    this.targetValue.text = e.target === null ? '—' : String(e.target);
    this.remainingValue.text =
      e.remainingRuns === null ? '—' : String(e.remainingRuns);

    // Current over balls
    const overBalls = s.currentOverBalls.slice(-OVER_BALL_SLOTS);
    for (let i = 0; i < OVER_BALL_SLOTS; i++) {
      const rec: DeliveryRecord | undefined = overBalls[i];
      const panel = this.overBallPanels[i];
      const label = this.overBallLabels[i];
      if (!rec) {
        label.text = '·';
        label.style.color = '#556985';
        panel.style.backgroundColor = COLORS.bgTile;
        panel.style.borderColor = COLORS.borderSubtle;
      } else {
        label.text = rec.label;
        if (rec.kind === 'wicket') {
          label.style.color = '#ffffff';
          panel.style.backgroundColor = COLORS.crimson;
          panel.style.borderColor = '#ef4444';
        } else if (rec.kind === 'six') {
          label.style.color = '#0b1424';
          panel.style.backgroundColor = COLORS.gold;
          panel.style.borderColor = '#fde047';
        } else if (rec.kind === 'four') {
          label.style.color = '#ffffff';
          panel.style.backgroundColor = COLORS.emerald;
          panel.style.borderColor = '#34d399';
        } else if (rec.kind === 'wide' || rec.kind === 'noball') {
          label.style.color = '#ffffff';
          panel.style.backgroundColor = COLORS.amber;
          panel.style.borderColor = '#fbbf24';
        } else {
          label.style.color = '#e2e8f0';
          panel.style.backgroundColor = COLORS.slateBtn;
          panel.style.borderColor = '#47658e';
        }
      }
    }

    this.statusText.text = this.shareFeedbackText ?? e.statusMessage;

    // Match control states
    this.nextInningsBtn.disabled = !e.started || (e.inningsNumber === 2 && !s.done);
    this.shareBtn.disabled = !e.started;

    // Setup tab state
    this.oversValueText.text = `${e.config.oversLimit} ওভার`;
    this.tossTeamABtn.style.backgroundColor =
      e.config.battingFirstIndex === 0 ? COLORS.emerald : COLORS.slateBtn;
    this.tossTeamBBtn.style.backgroundColor =
      e.config.battingFirstIndex === 1 ? COLORS.emerald : COLORS.slateBtn;
    this.tossTeamABtn.disabled = e.started;
    this.tossTeamBBtn.disabled = e.started;
    this.startMatchBtn.disabled = e.started;
    this.startMatchBtn.label = e.started ? 'ম্যাচ চলছে (Live)' : 'ম্যাচ শুরু করুন';

    // Players tab state
    const striker = s.batters[0];
    const nonStriker = s.batters[1];
    this.strikerNameLabel.text = `${striker.name} *`;
    const sr =
      striker.balls > 0 ? Math.round((striker.runs / striker.balls) * 100) : 0;
    this.strikerStatText.text = `${striker.runs} (${striker.balls}) · SR ${sr}`;
    this.nonStrikerNameLabel.text = nonStriker.name;
    this.nonStrikerStatText.text = `${nonStriker.runs} (${nonStriker.balls})`;
    this.bowlerNameLabel.text = s.bowlerName;
    this.bowlerStatText.text = `${s.bowlerRuns} runs · ${s.bowlerWickets} wickets · ${e.oversText} overs`;

    if (!this.strikerInput.focused && this.strikerInput.value !== striker.name) {
      this.strikerInput.value = striker.name;
    }
    if (
      !this.nonStrikerInput.focused &&
      this.nonStrikerInput.value !== nonStriker.name
    ) {
      this.nonStrikerInput.value = nonStriker.name;
    }
    if (!this.bowlerInput.focused && this.bowlerInput.value !== s.bowlerName) {
      this.bowlerInput.value = s.bowlerName;
    }
    this.swapStrikeBtn.disabled = !e.started || s.done;

    // History tab state
    if (e.history.length === 0) {
      this.historyContentText.text = 'এখনও কোনো ম্যাচ শেষ হয়নি';
    } else {
      this.historyContentText.text = e.history
        .map(
          (entry, idx) =>
            `${idx + 1}. ${entry.summary}\n    ${entry.scoreline} · ${entry.timestamp}`
        )
        .join('\n\n');
    }

    // Scoring keypad states
    const scoringDisabled = !e.started || s.done;
    for (const btn of this.runButtons) {
      btn.disabled = scoringDisabled;
    }
    this.wideBtn.disabled = scoringDisabled;
    this.noBallBtn.disabled = scoringDisabled;
    this.wicketBtn.disabled = scoringDisabled;
    this.undoBtn.disabled = !e.canUndo;
    this.scoringHintText.text = !e.started
      ? 'বাম প্যানেল থেকে "ম্যাচ শুরু করুন" চাপুন'
      : s.done
        ? 'ইনিংস সমাপ্ত — পরের ইনিংস বা নতুন ম্যাচ নিন'
        : `${e.battingTeam} · প্রতি বলের রান চাপুন`;
  }

  private showLastDeliveryCallout(event: ShotVisualEvent): void {
    const prefix =
      event.kind === 'six'
        ? '💥 '
        : event.kind === 'four'
          ? '⚡ '
          : event.kind === 'wicket'
            ? '🎯 '
            : event.kind === 'victory'
              ? '🏆 '
              : '🏏 ';
    this.lastDeliveryText.text = `শেষ বল: ${prefix}${event.label}`;
    this.lastDeliveryText.style.color =
      event.kind === 'wicket'
        ? '#f87171'
        : event.kind === 'six' || event.kind === 'victory'
          ? COLORS.gold
          : event.kind === 'four'
            ? '#6ee7b7'
            : '#e2e8f0';
  }

  private handleNewMatchClick(): void {
    this.sound.playClick();
    if (!this.engine.started) {
      this.engine.resetMatch();
      this.setLeftTab('setup');
      return;
    }

    if (!this.pendingResetConfirm) {
      this.pendingResetConfirm = true;
      this.newMatchBtn.label = 'নিশ্চিত? (Confirm)';
      this.newMatchBtn.style.backgroundColor = COLORS.crimson;
      if (this.resetConfirmTimer !== null) {
        window.clearTimeout(this.resetConfirmTimer);
      }
      this.resetConfirmTimer = window.setTimeout(() => {
        this.clearResetConfirm();
      }, 4000);
      return;
    }

    this.clearResetConfirm();
    this.engine.resetMatch();
    this.lastDeliveryText.text = 'শেষ বল: —';
    this.lastDeliveryText.style.color = COLORS.textMuted;
    this.setLeftTab('setup');
  }

  private clearResetConfirm(): void {
    this.pendingResetConfirm = false;
    this.newMatchBtn.label = 'নতুন ম্যাচ';
    this.newMatchBtn.style.backgroundColor = COLORS.slateBtn;
    if (this.resetConfirmTimer !== null) {
      window.clearTimeout(this.resetConfirmTimer);
      this.resetConfirmTimer = null;
    }
  }

  private async handleShareScore(): Promise<void> {
    this.sound.playClick();
    const text = this.engine.getShareText();
    try {
      if (navigator.share) {
        await navigator.share({title: 'CSPL Cricket Score', text});
        this.showTemporaryStatus('স্কোর শেয়ার করা হয়েছে ✓');
      } else if (navigator.clipboard) {
        await navigator.clipboard.writeText(text);
        this.showTemporaryStatus('স্কোর ক্লিপবোর্ডে কপি হয়েছে ✓');
      } else {
        this.showTemporaryStatus('কপি সাপোর্ট নেই');
      }
    } catch {
      this.showTemporaryStatus('শেয়ার বাতিল করা হয়েছে');
    }
  }

  private showTemporaryStatus(message: string): void {
    this.shareFeedbackText = message;
    this.statusText.text = message;
    if (this.shareFeedbackTimer !== null) {
      window.clearTimeout(this.shareFeedbackTimer);
    }
    this.shareFeedbackTimer = window.setTimeout(() => {
      this.shareFeedbackText = null;
      this.syncFromEngine();
    }, 2800);
  }

  dispose(): void {
    this.unsubscribeEngine?.();
    this.unsubscribeVisual?.();
    if (this.resetConfirmTimer !== null) {
      window.clearTimeout(this.resetConfirmTimer);
    }
    if (this.shareFeedbackTimer !== null) {
      window.clearTimeout(this.shareFeedbackTimer);
    }
  }
}
