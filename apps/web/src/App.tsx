import React, { useEffect, useMemo, useState } from 'react';
import {
  arePlacementsInBaseContact,
  beginWrestlerActivation,
  buildOccupiedSquareSet,
  canDeployAt,
  cancelWrestlerActivation,
  coordKey,
  createMatch,
  createSeededRng,
  deployWrestler,
  endWrestlerActivation,
  finishDeployment,
  getAvailableBounceDirections,
  getCornerDeploymentMatSquares,
  getGridDistance,
  getInRingPlacements,
  getOccupiedSquaresFor,
  getReachableMovePositions,
  getTurnbucklePosition,
  getTurnbucklesInBaseContact,
  isInsideRingBounds,
  isKnockedDown,
  isPlacementOnMat,
  moveWrestler,
  nominateInitiativeWrestler,
  performBounceOffRopes,
  performBrawl,
  performClimbTurnbuckle,
  performCrowdPleaser,
  performDismountTurnbuckle,
  performGrapple,
  performLift,
  performPin,
  performSetupRoll,
  performThrow,
  performTrip,
  performTurnbuckleAttack,
  performWrestlerAbility,
  resolveMaxMp,
  resolvePendingPrompt,
  standUpFromKnockdown,
  toRingEntityPlacement,
  type AbilityDefinition,
  type CardinalDirection,
  type Coordinate,
  type CornerId,
  type GameState,
  type MatchCommand,
  type MatchContext,
  type WrestlerInstance,
} from '@rumbleslam/engine';
import {
  ALL_WRESTLER_LIST,
  STARTER_DICE,
  STARTER_RING,
  WRESTLER_DEFINITIONS,
} from './data/starterData';
import { RingBoard } from './components/RingBoard';
import { WrestlerRosterPanel } from './components/WrestlerRosterPanel';
import { CombatLog } from './components/CombatLog';
import { TeamBuilder } from './components/TeamBuilder';
import { WrestlerCardPanel } from './components/WrestlerCardPanel';
import {
  OnlineLobby,
  type OnlineSessionInfo,
} from './components/OnlineLobby';

type ActionMode =
  | 'move'
  | 'brawl'
  | 'grapple'
  | 'trip'
  | 'lift'
  | 'throw'
  | 'pin'
  | 'bounce'
  | 'climb'
  | 'dismount'
  | 'tb_select_target'
  | 'tb_select_landing'
  | 'cp_select_friendly'
  | 'ability_select_target'
  | 'ability_select_landing'
  | 'ability_da_boss_throw'
  | 'ability_rope_dir';

export const App: React.FC = () => {
  const [lobbyMode, setLobbyMode] = useState<'local' | 'online'>('local');
  const [onlineSession, setOnlineSession] = useState<OnlineSessionInfo | null>(
    null
  );
  const [state, setState] = useState<GameState | null>(null);
  const [selectedCorner, setSelectedCorner] = useState<CornerId>('top-left');
  const [selectedWrestlerId, setSelectedWrestlerId] = useState<string | null>(
    null
  );
  const [actionMode, setActionMode] = useState<ActionMode>('move');
  const [tbTargetId, setTbTargetId] = useState<string | null>(null);
  const [selectedAbility, setSelectedAbility] =
    useState<AbilityDefinition | null>(null);
  const [daBossFriendlyId, setDaBossFriendlyId] = useState<string | null>(null);
  const [inspectedWrestlerId, setInspectedWrestlerId] = useState<string | null>(
    null
  );
  const [errorMsg, setErrorMsg] = useState<string | null>(null);

  const rng = useMemo(() => createSeededRng(Date.now() & 0xffffffff), []);

  const activeDefinitions = onlineSession
    ? onlineSession.definitions
    : WRESTLER_DEFINITIONS;
  const activeRing = onlineSession ? onlineSession.ring : STARTER_RING;
  const activeDice = onlineSession ? onlineSession.dice : STARTER_DICE;

  const ctx: MatchContext = useMemo(
    () => ({
      ring: activeRing,
      dice: activeDice,
      definitions: activeDefinitions,
      rng,
    }),
    [activeRing, activeDice, activeDefinitions, rng]
  );

  useEffect(() => {
    if (!onlineSession) return;
    const { socket, myPlayerId } = onlineSession;
    const onStateUpdate = (nextState: GameState) => {
      setState(nextState);
      setErrorMsg(null);
      if (
        nextState.phase === 'DEPLOYMENT' &&
        nextState.activePlayerId === myPlayerId
      ) {
        setSelectedWrestlerId((prev) => {
          if (
            prev &&
            nextState.wrestlers[prev]?.ownerPlayerId === myPlayerId &&
            !nextState.wrestlers[prev]?.inRing
          ) {
            return prev;
          }
          const nextW = Object.values(nextState.wrestlers).find(
            (w) => w.ownerPlayerId === myPlayerId && !w.inRing
          );
          return nextW?.instanceId ?? null;
        });
      }
    };
    socket.on('state_update', onStateUpdate);
    return () => {
      socket.off('state_update', onStateUpdate);
    };
  }, [onlineSession]);

  const executeAction = (
    command: MatchCommand,
    localFn: (draft: GameState) => void,
    afterLocal?: (draft: GameState) => void
  ) => {
    if (!state) return;
    if (onlineSession) {
      setErrorMsg(null);
      onlineSession.socket.emit(
        'dispatch_command',
        { roomCode: onlineSession.roomCode, command },
        (res: { ok: boolean; error?: string }) => {
          if (!res.ok) {
            setErrorMsg(res.error ?? 'Aktion fehlgeschlagen');
          }
        }
      );
      return;
    }
    try {
      setErrorMsg(null);
      const next = structuredClone(state);
      localFn(next);
      autoActivateMandatoryWrestler(next);
      afterLocal?.(next);
      setState(next);
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : String(err));
    }
  };

  const resetActionState = () => {
    setActionMode('move');
    setTbTargetId(null);
    setSelectedAbility(null);
    setDaBossFriendlyId(null);
  };

  const autoActivateMandatoryWrestler = (draft: GameState) => {
    if (
      draft.phase !== 'ACTIVATION' ||
      draft.activeWrestlerId !== null ||
      !draft.activePlayerId
    ) {
      return;
    }
    const p = draft.players.find((pl) => pl.id === draft.activePlayerId);
    if (!p || !p.nominatedFirstWrestlerId) return;
    const hasActivatedBefore = Object.values(draft.wrestlers).some(
      (w) => w.ownerPlayerId === p.id && w.activatedThisRound
    );
    if (hasActivatedBefore) return;
    const nom = draft.wrestlers[p.nominatedFirstWrestlerId];
    if (nom && nom.inRing && !nom.removedFromGame && !nom.activatedThisRound) {
      beginWrestlerActivation(draft, p.id, nom.instanceId, ctx);
    }
  };

  const activePlayer = state?.players.find(
    (p) => p.id === state.activePlayerId
  );
  const activeWrestler = state?.activeWrestlerId
    ? state.wrestlers[state.activeWrestlerId]
    : null;
  const activeDef = activeWrestler
    ? WRESTLER_DEFINITIONS[activeWrestler.definitionId]
    : null;

  const availableBounceDirs = useMemo(() => {
    if (!activeWrestler || !activeWrestler.position || activeWrestler.onTurnbuckle) {
      return [] as CardinalDirection[];
    }
    const def = WRESTLER_DEFINITIONS[activeWrestler.definitionId];
    const occ = getOccupiedSquaresFor(
      activeWrestler.position,
      null,
      def.additionalStats.weight,
      STARTER_RING
    );
    return getAvailableBounceDirections(occ, STARTER_RING);
  }, [activeWrestler]);

  // Hervorgehobene Felder für RingBoard berechnen
  const highlightedSquares = useMemo(() => {
    const map = new Map<
      string,
      'deploy' | 'move' | 'dismount' | 'landing' | 'throw'
    >();
    if (!state) return map;

    if (
      state.phase === 'DEPLOYMENT' &&
      activePlayer?.corner &&
      selectedWrestlerId
    ) {
      const w = state.wrestlers[selectedWrestlerId];
      if (w && w.ownerPlayerId === activePlayer.id && !w.inRing) {
        const def = WRESTLER_DEFINITIONS[w.definitionId];
        const occupied = buildOccupiedSquareSet(
          getInRingPlacements(state, ctx),
          STARTER_RING
        );
        for (let y = 2; y <= STARTER_RING.height - 1; y++) {
          for (let x = 2; x <= STARTER_RING.width - 1; x++) {
            const pos = { x, y };
            if (
              canDeployAt(
                pos,
                def.additionalStats.weight,
                activePlayer.corner,
                occupied,
                STARTER_RING
              )
            ) {
              map.set(coordKey(pos), 'deploy');
            }
          }
        }
        if (map.size === 0) {
          for (const sq of getCornerDeploymentMatSquares(
            activePlayer.corner,
            STARTER_RING
          )) {
            map.set(coordKey(sq), 'deploy');
          }
        }
      }
    }

    if (state.phase === 'ACTIVATION' && activeWrestler && activeDef) {
      const occupied = buildOccupiedSquareSet(
        getInRingPlacements(state, ctx, activeWrestler.instanceId),
        STARTER_RING
      );

      if (
        actionMode === 'move' &&
        activeWrestler.position &&
        !activeWrestler.onTurnbuckle
      ) {
        const reachable = getReachableMovePositions(
          activeWrestler.position,
          activeDef.additionalStats.weight,
          activeWrestler.remainingMp,
          occupied,
          STARTER_RING
        );
        for (const key of reachable.keys()) {
          map.set(key, 'move');
        }
      }

      if (actionMode === 'dismount' && activeWrestler.onTurnbuckle) {
        const tbPos = getTurnbucklePosition(
          activeWrestler.onTurnbuckle,
          STARTER_RING
        );
        for (let y = 2; y <= STARTER_RING.height - 1; y++) {
          for (let x = 2; x <= STARTER_RING.width - 1; x++) {
            const pos = { x, y };
            if (
              !isPlacementOnMat(
                pos,
                activeDef.additionalStats.weight,
                STARTER_RING
              )
            )
              continue;
            const occ = getOccupiedSquaresFor(
              pos,
              null,
              activeDef.additionalStats.weight,
              STARTER_RING
            );
            if (occ.some((sq) => occupied.has(coordKey(sq)))) continue;
            if (occ.some((sq) => getGridDistance(sq, tbPos) === 1)) {
              map.set(coordKey(pos), 'dismount');
            }
          }
        }
      }

      if (
        (actionMode === 'tb_select_landing' ||
          actionMode === 'ability_select_landing') &&
        activeWrestler.onTurnbuckle &&
        tbTargetId
      ) {
        const target = state.wrestlers[tbTargetId];
        if (target) {
          const targetPlacement = toRingEntityPlacement(target, ctx);
          for (let y = 2; y <= STARTER_RING.height - 1; y++) {
            for (let x = 2; x <= STARTER_RING.width - 1; x++) {
              const pos = { x, y };
              if (
                !isPlacementOnMat(
                  pos,
                  activeDef.additionalStats.weight,
                  STARTER_RING
                )
              )
                continue;
              const occ = getOccupiedSquaresFor(
                pos,
                null,
                activeDef.additionalStats.weight,
                STARTER_RING
              );
              if (occ.some((sq) => occupied.has(coordKey(sq)))) continue;
              if (
                arePlacementsInBaseContact(
                  {
                    id: activeWrestler.instanceId,
                    position: pos,
                    onTurnbuckle: null,
                    weight: activeDef.additionalStats.weight,
                  },
                  targetPlacement,
                  STARTER_RING
                )
              ) {
                map.set(coordKey(pos), 'landing');
              }
            }
          }
        }
      }

      // Throw-Zielfelder (sowohl normaler Throw als auch Da Boss)
      if (
        (actionMode === 'throw' || actionMode === 'ability_da_boss_throw') &&
        activeWrestler.position
      ) {
        let maxThrow = activeDef.additionalStats.throwDistance;
        for (const mod of activeWrestler.modifiers) {
          if (mod.numericOverride?.stat === 'throw') {
            maxThrow = mod.numericOverride.value;
          }
        }
        const throwerSquares = getOccupiedSquaresFor(
          activeWrestler.position,
          null,
          activeDef.additionalStats.weight,
          STARTER_RING
        );
        for (let y = 1; y <= STARTER_RING.height; y++) {
          for (let x = 1; x <= STARTER_RING.width; x++) {
            const pos = { x, y };
            if (!isInsideRingBounds(pos, STARTER_RING)) continue;
            const dist = Math.min(
              ...throwerSquares.map((sq) => getGridDistance(sq, pos))
            );
            if (dist >= 1 && dist <= maxThrow) {
              map.set(coordKey(pos), 'throw');
            }
          }
        }
      }
    }

    return map;
  }, [
    state,
    activePlayer,
    activeWrestler,
    activeDef,
    selectedWrestlerId,
    actionMode,
    tbTargetId,
    ctx,
  ]);

  // Zielbare Wrestler je nach Aktionsmodus
  const targetableWrestlerIds = useMemo(() => {
    const ids = new Set<string>();
    if (!state || state.phase !== 'ACTIVATION' || !activeWrestler) return ids;

    const allInRing = Object.values(state.wrestlers).filter(
      (w) =>
        w.inRing &&
        !w.removedFromGame &&
        w.liftedByInstanceId === null &&
        w.instanceId !== activeWrestler.instanceId
    );
    const enemies = allInRing.filter(
      (w) => w.ownerPlayerId !== activeWrestler.ownerPlayerId
    );
    const friendlies = allInRing.filter(
      (w) => w.ownerPlayerId === activeWrestler.ownerPlayerId
    );
    const attPlacement = toRingEntityPlacement(activeWrestler, ctx);

    if (
      actionMode === 'brawl' ||
      actionMode === 'grapple' ||
      actionMode === 'trip' ||
      actionMode === 'pin'
    ) {
      for (const e of enemies) {
        if (
          arePlacementsInBaseContact(
            attPlacement,
            toRingEntityPlacement(e, ctx),
            STARTER_RING
          )
        ) {
          if (actionMode !== 'pin' || isKnockedDown(e)) {
            ids.add(e.instanceId);
          }
        }
      }
    }

    if (actionMode === 'lift') {
      for (const w of allInRing) {
        if (
          arePlacementsInBaseContact(
            attPlacement,
            toRingEntityPlacement(w, ctx),
            STARTER_RING
          )
        ) {
          ids.add(w.instanceId);
        }
      }
    }

    // Bei Throw kann auch auf ein Feld mit einem Gegner geworfen werden (Live Ammunition!)
    if (actionMode === 'throw' || actionMode === 'ability_da_boss_throw') {
      for (const w of allInRing) {
        const wDef = WRESTLER_DEFINITIONS[w.definitionId];
        const occ = getOccupiedSquaresFor(
          w.position,
          w.onTurnbuckle,
          wDef.additionalStats.weight,
          STARTER_RING
        );
        if (occ.some((sq) => highlightedSquares.has(coordKey(sq)))) {
          ids.add(w.instanceId);
        }
      }
    }

    if (actionMode === 'cp_select_friendly') {
      ids.add(activeWrestler.instanceId);
      for (const f of friendlies) ids.add(f.instanceId);
    }

    if (
      (actionMode === 'tb_select_target' ||
        (actionMode === 'ability_select_target' &&
          selectedAbility?.category === 'turnbuckle')) &&
      activeWrestler.onTurnbuckle
    ) {
      const tbPos = getTurnbucklePosition(
        activeWrestler.onTurnbuckle,
        STARTER_RING
      );
      const maxRange =
        actionMode === 'ability_select_target' && selectedAbility?.range
          ? selectedAbility.range
          : resolveMaxMp(activeWrestler, ctx);
      for (const e of enemies) {
        const def = WRESTLER_DEFINITIONS[e.definitionId];
        const occ = getOccupiedSquaresFor(
          e.position,
          e.onTurnbuckle,
          def.additionalStats.weight,
          STARTER_RING
        );
        const minDist = Math.min(...occ.map((sq) => getGridDistance(tbPos, sq)));
        if (minDist <= maxRange) {
          ids.add(e.instanceId);
        }
      }
    }

    if (actionMode === 'ability_select_target' && selectedAbility) {
      if (selectedAbility.category === 'grapple') {
        for (const e of enemies) {
          if (
            arePlacementsInBaseContact(
              attPlacement,
              toRingEntityPlacement(e, ctx),
              STARTER_RING
            )
          ) {
            ids.add(e.instanceId);
          }
        }
      } else if (selectedAbility.category === 'active') {
        const isDaBoss = selectedAbility.effects?.some(
          (e) => e.kind === 'autoLiftAndThrowFriendly'
        );
        if (isDaBoss) {
          for (const f of friendlies) {
            const fWeight =
              WRESTLER_DEFINITIONS[f.definitionId].additionalStats.weight;
            if (
              (fWeight === 1 || fWeight === 2) &&
              arePlacementsInBaseContact(
                attPlacement,
                toRingEntityPlacement(f, ctx),
                STARTER_RING
              )
            ) {
              ids.add(f.instanceId);
            }
          }
        } else if (selectedAbility.range && activeWrestler.position) {
          for (const e of enemies) {
            if (!e.position) continue;
            if (
              getGridDistance(activeWrestler.position, e.position) <=
              selectedAbility.range
            ) {
              ids.add(e.instanceId);
            }
          }
        }
      }
    }

    return ids;
  }, [
    state,
    activeWrestler,
    actionMode,
    selectedAbility,
    highlightedSquares,
    ctx,
  ]);

  // Besteigbare Turnbuckles
  const climbableCorners = useMemo(() => {
    const set = new Set<CornerId>();
    if (
      state &&
      state.phase === 'ACTIVATION' &&
      activeWrestler &&
      actionMode === 'climb' &&
      activeWrestler.position &&
      !activeWrestler.onTurnbuckle
    ) {
      const def = WRESTLER_DEFINITIONS[activeWrestler.definitionId];
      const occ = getOccupiedSquaresFor(
        activeWrestler.position,
        null,
        def.additionalStats.weight,
        STARTER_RING
      );
      for (const c of getTurnbucklesInBaseContact(occ, STARTER_RING)) {
        const occupied = Object.values(state.wrestlers).some(
          (w) => w.inRing && !w.removedFromGame && w.onTurnbuckle === c
        );
        if (!occupied) set.add(c);
      }
    }
    return set;
  }, [state, activeWrestler, actionMode]);

  const isMyTurn = useMemo(() => {
    if (!state) return false;
    if (!onlineSession) return true;
    if (state.pendingPrompt) {
      return state.pendingPrompt.awaitingPlayerId === onlineSession.myPlayerId;
    }
    if (state.phase === 'SETUP_ROLL') {
      return onlineSession.myPlayerId === 'p1';
    }
    return state.activePlayerId === onlineSession.myPlayerId;
  }, [state, onlineSession]);

  const handleSquareClick = (coord: Coordinate) => {
    if (!state || state.pendingPrompt || !isMyTurn) return;

    if (state.phase === 'DEPLOYMENT' && activePlayer && selectedWrestlerId) {
      executeAction(
        {
          type: 'deployWrestler',
          wrestlerId: selectedWrestlerId,
          position: coord,
        },
        (draft) => {
          deployWrestler(draft, activePlayer.id, selectedWrestlerId, coord, ctx);
        },
        (draft) => {
          const nextUnplaced = Object.values(draft.wrestlers).find(
            (w) => w.ownerPlayerId === activePlayer.id && !w.inRing
          );
          setSelectedWrestlerId(nextUnplaced?.instanceId ?? null);
        }
      );
      return;
    }

    if (state.phase === 'ACTIVATION' && activeWrestler) {
      if (actionMode === 'move') {
        executeAction(
          { type: 'move', wrestlerId: activeWrestler.instanceId, targetPos: coord },
          (draft) => {
            moveWrestler(draft, activeWrestler.instanceId, coord, ctx);
          }
        );
      } else if (actionMode === 'dismount') {
        executeAction(
          {
            type: 'dismountTurnbuckle',
            wrestlerId: activeWrestler.instanceId,
            targetPos: coord,
          },
          (draft) => {
            performDismountTurnbuckle(draft, activeWrestler.instanceId, coord, ctx);
          }
        );
        resetActionState();
      } else if (actionMode === 'throw') {
        executeAction(
          {
            type: 'throw',
            throwerId: activeWrestler.instanceId,
            targetSquare: coord,
          },
          (draft) => {
            performThrow(draft, activeWrestler.instanceId, coord, ctx);
          }
        );
        resetActionState();
      } else if (actionMode === 'tb_select_landing' && tbTargetId) {
        executeAction(
          {
            type: 'turnbuckleAttack',
            attackerId: activeWrestler.instanceId,
            defenderId: tbTargetId,
            landingSquare: coord,
          },
          (draft) => {
            performTurnbuckleAttack(
              draft,
              activeWrestler.instanceId,
              tbTargetId,
              coord,
              ctx
            );
          }
        );
        resetActionState();
      } else if (
        actionMode === 'ability_select_landing' &&
        selectedAbility &&
        tbTargetId
      ) {
        executeAction(
          {
            type: 'ability',
            wrestlerId: activeWrestler.instanceId,
            abilityId: selectedAbility.id,
            options: { targetWrestlerId: tbTargetId, landingSquare: coord },
          },
          (draft) => {
            performWrestlerAbility(
              draft,
              activeWrestler.instanceId,
              selectedAbility.id,
              ctx,
              {
                targetWrestlerId: tbTargetId,
                landingSquare: coord,
              }
            );
          }
        );
        resetActionState();
      } else if (
        actionMode === 'ability_da_boss_throw' &&
        selectedAbility &&
        daBossFriendlyId
      ) {
        executeAction(
          {
            type: 'ability',
            wrestlerId: activeWrestler.instanceId,
            abilityId: selectedAbility.id,
            options: { targetWrestlerId: daBossFriendlyId, throwSquare: coord },
          },
          (draft) => {
            performWrestlerAbility(
              draft,
              activeWrestler.instanceId,
              selectedAbility.id,
              ctx,
              {
                targetWrestlerId: daBossFriendlyId,
                throwSquare: coord,
              }
            );
          }
        );
        resetActionState();
      }
    }
  };

  const handleWrestlerClick = (wrestler: WrestlerInstance) => {
    setInspectedWrestlerId(wrestler.instanceId);
    if (!state || state.pendingPrompt || !isMyTurn) return;

    if (state.phase === 'DEPLOYMENT') {
      if (wrestler.ownerPlayerId === state.activePlayerId && !wrestler.inRing) {
        setSelectedWrestlerId(wrestler.instanceId);
      }
      return;
    }

    if (state.phase === 'INITIATIVE_NOMINATION') {
      if (wrestler.ownerPlayerId === state.activePlayerId && wrestler.inRing) {
        executeAction(
          { type: 'nominateInitiative', wrestlerId: wrestler.instanceId },
          (draft) => {
            const res = nominateInitiativeWrestler(
              draft,
              draft.activePlayerId!,
              wrestler.instanceId,
              ctx
            );
            if (res.resolved) {
              resetActionState();
            }
          }
        );
      }
      return;
    }

    if (state.phase === 'ACTIVATION') {
      if (!activeWrestler) {
        if (
          wrestler.ownerPlayerId === state.activePlayerId &&
          wrestler.inRing &&
          !wrestler.activatedThisRound &&
          !wrestler.removedFromGame
        ) {
          executeAction(
            { type: 'beginActivation', wrestlerId: wrestler.instanceId },
            (draft) => {
              beginWrestlerActivation(
                draft,
                draft.activePlayerId!,
                wrestler.instanceId,
                ctx
              );
            }
          );
          resetActionState();
        }
        return;
      }

      if (
        !state.hasActedThisActivation &&
        wrestler.ownerPlayerId === state.activePlayerId &&
        wrestler.instanceId !== activeWrestler.instanceId &&
        wrestler.inRing &&
        !wrestler.activatedThisRound &&
        !wrestler.removedFromGame
      ) {
        const hasActivatedBefore = Object.values(state.wrestlers).some(
          (w) =>
            w.ownerPlayerId === state.activePlayerId && w.activatedThisRound
        );
        if (hasActivatedBefore) {
          executeAction(
            { type: 'cancelActivation' },
            (draft) => {
              cancelWrestlerActivation(draft);
              beginWrestlerActivation(
                draft,
                draft.activePlayerId!,
                wrestler.instanceId,
                ctx
              );
            }
          );
          if (onlineSession) {
            onlineSession.socket.emit('dispatch_command', {
              roomCode: onlineSession.roomCode,
              command: { type: 'beginActivation', wrestlerId: wrestler.instanceId },
            });
          }
          resetActionState();
          return;
        }
      }

      if (targetableWrestlerIds.has(wrestler.instanceId)) {
        if (actionMode === 'brawl') {
          executeAction(
            {
              type: 'brawl',
              attackerId: activeWrestler.instanceId,
              defenderId: wrestler.instanceId,
            },
            (draft) => {
              performBrawl(
                draft,
                activeWrestler.instanceId,
                wrestler.instanceId,
                ctx
              );
            }
          );
        } else if (actionMode === 'grapple') {
          executeAction(
            {
              type: 'grapple',
              attackerId: activeWrestler.instanceId,
              defenderId: wrestler.instanceId,
            },
            (draft) => {
              performGrapple(
                draft,
                activeWrestler.instanceId,
                wrestler.instanceId,
                ctx
              );
            }
          );
        } else if (actionMode === 'trip') {
          executeAction(
            {
              type: 'trip',
              attackerId: activeWrestler.instanceId,
              defenderId: wrestler.instanceId,
            },
            (draft) => {
              performTrip(
                draft,
                activeWrestler.instanceId,
                wrestler.instanceId,
                ctx
              );
            }
          );
        } else if (actionMode === 'lift') {
          executeAction(
            {
              type: 'lift',
              attackerId: activeWrestler.instanceId,
              targetId: wrestler.instanceId,
            },
            (draft) => {
              performLift(
                draft,
                activeWrestler.instanceId,
                wrestler.instanceId,
                ctx
              );
            }
          );
        } else if (actionMode === 'throw' && wrestler.position) {
          executeAction(
            {
              type: 'throw',
              throwerId: activeWrestler.instanceId,
              targetSquare: wrestler.position,
            },
            (draft) => {
              performThrow(
                draft,
                activeWrestler.instanceId,
                wrestler.position!,
                ctx
              );
            }
          );
          resetActionState();
        } else if (actionMode === 'pin') {
          executeAction(
            {
              type: 'pin',
              attackerId: activeWrestler.instanceId,
              defenderId: wrestler.instanceId,
            },
            (draft) => {
              performPin(
                draft,
                activeWrestler.instanceId,
                wrestler.instanceId,
                ctx
              );
            }
          );
        } else if (actionMode === 'tb_select_target') {
          setTbTargetId(wrestler.instanceId);
          setActionMode('tb_select_landing');
        } else if (actionMode === 'cp_select_friendly') {
          executeAction(
            {
              type: 'crowdPleaser',
              wrestlerId: activeWrestler.instanceId,
              targetFriendlyId: wrestler.instanceId,
            },
            (draft) => {
              performCrowdPleaser(draft, activeWrestler.instanceId, ctx, {
                targetFriendlyId: wrestler.instanceId,
              });
            }
          );
          resetActionState();
        } else if (actionMode === 'ability_select_target' && selectedAbility) {
          if (selectedAbility.category === 'turnbuckle') {
            setTbTargetId(wrestler.instanceId);
            setActionMode('ability_select_landing');
          } else if (
            selectedAbility.effects?.some(
              (e) => e.kind === 'autoLiftAndThrowFriendly'
            )
          ) {
            setDaBossFriendlyId(wrestler.instanceId);
            setActionMode('ability_da_boss_throw');
          } else {
            executeAction(
              {
                type: 'ability',
                wrestlerId: activeWrestler.instanceId,
                abilityId: selectedAbility.id,
                options: { targetWrestlerId: wrestler.instanceId },
              },
              (draft) => {
                performWrestlerAbility(
                  draft,
                  activeWrestler.instanceId,
                  selectedAbility.id,
                  ctx,
                  { targetWrestlerId: wrestler.instanceId }
                );
              }
            );
            resetActionState();
          }
        } else if (
          actionMode === 'ability_da_boss_throw' &&
          selectedAbility &&
          daBossFriendlyId &&
          wrestler.position
        ) {
          executeAction(
            {
              type: 'ability',
              wrestlerId: activeWrestler.instanceId,
              abilityId: selectedAbility.id,
              options: {
                targetWrestlerId: daBossFriendlyId,
                throwSquare: wrestler.position,
              },
            },
            (draft) => {
              performWrestlerAbility(
                draft,
                activeWrestler.instanceId,
                selectedAbility.id,
                ctx,
                {
                  targetWrestlerId: daBossFriendlyId,
                  throwSquare: wrestler.position!,
                }
              );
            }
          );
          resetActionState();
        }
      }
    }
  };

  const handleTurnbuckleClick = (corner: CornerId) => {
    if (
      state &&
      isMyTurn &&
      state.phase === 'ACTIVATION' &&
      activeWrestler &&
      actionMode === 'climb'
    ) {
      executeAction(
        {
          type: 'climbTurnbuckle',
          wrestlerId: activeWrestler.instanceId,
          corner,
        },
        (draft) => {
          performClimbTurnbuckle(draft, activeWrestler.instanceId, corner, ctx);
        }
      );
      setActionMode('tb_select_target');
    }
  };

  const handleStartAbility = (ab: AbilityDefinition) => {
    setSelectedAbility(ab);
    setTbTargetId(null);
    setDaBossFriendlyId(null);
    if (ab.category === 'rope') {
      setActionMode('ability_rope_dir');
    } else {
      setActionMode('ability_select_target');
    }
  };

  const activeAbilities =
    activeDef?.abilities.filter((a) => a.category !== 'passive') ?? [];

  if (!state) {
    return (
      <div className="app-shell">
        <header className="top-bar">
          <div className="brand">
            <h1>RUMBLESLAM</h1>
            <span className="phase-badge">
              {lobbyMode === 'local'
                ? 'Lokal (Hotseat)'
                : 'Online-PvP (Server-API)'}
            </span>
          </div>
          <div className="action-group">
            <button
              type="button"
              className={`btn ${
                lobbyMode === 'local' ? 'btn-primary' : 'btn-secondary'
              }`}
              onClick={() => setLobbyMode('local')}
            >
              Lokal (Hotseat)
            </button>
            <button
              type="button"
              className={`btn ${
                lobbyMode === 'online' ? 'btn-primary' : 'btn-secondary'
              }`}
              onClick={() => setLobbyMode('online')}
            >
              Online-PvP
            </button>
          </div>
        </header>
        {lobbyMode === 'local' ? (
          <TeamBuilder
            allWrestlers={ALL_WRESTLER_LIST}
            definitions={WRESTLER_DEFINITIONS}
            onStartMatch={({ player1, player2 }) => {
              const match = createMatch(
                {
                  matchId: `local-${Date.now()}`,
                  players: [
                    {
                      id: 'p1',
                      name: player1.name,
                      isAi: false,
                      wrestlerDefinitionIds: player1.wrestlerIds,
                    },
                    {
                      id: 'p2',
                      name: player2.name,
                      isAi: false,
                      wrestlerDefinitionIds: player2.wrestlerIds,
                    },
                  ],
                },
                WRESTLER_DEFINITIONS
              );
              setState(match);
              setOnlineSession(null);
              setSelectedWrestlerId(null);
              setErrorMsg(null);
              resetActionState();
            }}
          />
        ) : (
          <OnlineLobby
            fallbackRing={STARTER_RING}
            fallbackDice={STARTER_DICE}
            fallbackWrestlers={ALL_WRESTLER_LIST}
            onMatchReady={(session, initialState) => {
              setOnlineSession(session);
              setState(initialState);
              setSelectedWrestlerId(null);
              setErrorMsg(null);
              resetActionState();
            }}
          />
        )}
      </div>
    );
  }

  return (
    <div className="app-shell">
      <header className="top-bar">
        <div className="brand">
          <h1>RUMBLESLAM</h1>
          <span className="phase-badge">
            Runde {state.round}/{state.maxRounds} · {state.phase}
            {onlineSession
              ? ` · Raum ${onlineSession.roomCode} (${
                  state.players.find((p) => p.id === onlineSession.myPlayerId)
                    ?.name ?? onlineSession.myPlayerId
                })`
              : ''}
          </span>
        </div>
        <button
          type="button"
          className="btn btn-secondary"
          onClick={() => {
            onlineSession?.socket.disconnect();
            setOnlineSession(null);
            setState(null);
            setSelectedWrestlerId(null);
            setErrorMsg(null);
            resetActionState();
          }}
        >
          Neues Match
        </button>
      </header>

      {errorMsg && <div className="error-banner">{errorMsg}</div>}

      {state.pendingPrompt?.type === 'DEFENDER_STAT_CHOICE' && (
        <div className="prompt-banner">
          <strong>
            Verteidiger-Wahl (
            {
              state.players.find(
                (p) => p.id === state.pendingPrompt?.awaitingPlayerId
              )?.name
            }
            ):
          </strong>
          <span>
            Womit verteidigt{' '}
            {
              activeDefinitions[
                state.wrestlers[state.pendingPrompt.defenderId].definitionId
              ].name
            }{' '}
            gegen {state.pendingPrompt.actionName.toUpperCase()}?
          </span>
          {isMyTurn ? (
            state.pendingPrompt.options.map((opt) => (
              <button
                key={opt}
                type="button"
                className="btn btn-primary"
                onClick={() =>
                  executeAction(
                    { type: 'resolvePrompt', statChoice: opt },
                    (draft) => {
                      resolvePendingPrompt(
                        draft,
                        draft.pendingPrompt!.awaitingPlayerId,
                        { statChoice: opt },
                        ctx
                      );
                    }
                  )
                }
              >
                {opt.toUpperCase()}
              </button>
            ))
          ) : (
            <span className="muted">Warte auf Entscheidung des Gegners…</span>
          )}
        </div>
      )}

      <div className="action-bar">
        {!isMyTurn && state.phase !== 'GAME_OVER' ? (
          <div className="action-group">
            <span>
              <strong>
                Warte auf{' '}
                {state.phase === 'SETUP_ROLL'
                  ? state.players[0].name
                  : activePlayer?.name ?? 'Gegner'}
                …
              </strong>
            </span>
          </div>
        ) : (
          <>
        {state.phase === 'SETUP_ROLL' && (
          <div className="action-group">
            <span>Erste Ecke wählen:</span>
            <select
              value={selectedCorner}
              onChange={(e) => setSelectedCorner(e.target.value as CornerId)}
            >
              <option value="top-left">Top-Left</option>
              <option value="top-right">Top-Right</option>
              <option value="bottom-left">Bottom-Left</option>
              <option value="bottom-right">Bottom-Right</option>
            </select>
            <button
              type="button"
              className="btn btn-primary"
              onClick={() =>
                executeAction(
                  { type: 'setupRoll', corner: selectedCorner },
                  (draft) => {
                    performSetupRoll(draft, selectedCorner, ctx);
                  },
                  (draft) => {
                    const firstW = Object.values(draft.wrestlers).find(
                      (w) => w.ownerPlayerId === draft.activePlayerId
                    );
                    setSelectedWrestlerId(firstW?.instanceId ?? null);
                  }
                )
              }
            >
              Setup Roll (1G)
            </button>
          </div>
        )}

        {state.phase === 'DEPLOYMENT' && activePlayer && (
          <div className="action-group">
            <span>
              <strong>{activePlayer.name}</strong> stellt auf (Ecke{' '}
              {activePlayer.corner}
              {selectedWrestlerId &&
              state.wrestlers[selectedWrestlerId]?.ownerPlayerId ===
                activePlayer.id
                ? ` · Gewählt: ${
                    activeDefinitions[
                      state.wrestlers[selectedWrestlerId].definitionId
                    ].name
                  }`
                : ''}
              ): Wrestler im Roster wählen & auf grünes Feld klicken.
            </span>
            <button
              type="button"
              className="btn btn-primary"
              onClick={() =>
                executeAction(
                  { type: 'finishDeployment' },
                  (draft) => {
                    finishDeployment(draft, activePlayer.id);
                  },
                  (draft) => {
                    if (draft.phase === 'DEPLOYMENT' && draft.activePlayerId) {
                      const nextW = Object.values(draft.wrestlers).find(
                        (w) =>
                          w.ownerPlayerId === draft.activePlayerId && !w.inRing
                      );
                      setSelectedWrestlerId(nextW?.instanceId ?? null);
                    } else {
                      setSelectedWrestlerId(null);
                    }
                  }
                )
              }
            >
              Aufstellung beenden
            </button>
          </div>
        )}

        {state.phase === 'INITIATIVE_NOMINATION' && activePlayer && (
          <div className="action-group">
            <span>
              <strong>{activePlayer.name}</strong>: Klicke deinen ersten
              Wrestler für die Initiative-Nominierung an.
            </span>
          </div>
        )}

        {state.phase === 'ACTIVATION' && activePlayer && !activeWrestler && (
          <div className="action-group">
            <span>
              <strong>{activePlayer.name}</strong>: Wähle einen bereiten
              Wrestler im Ring zur Aktivierung.
            </span>
          </div>
        )}

        {state.phase === 'ACTIVATION' && activeWrestler && activeDef && (
          <>
            <div className="action-group">
              <span>
                Aktiv: <strong>{activeDef.name}</strong> (
                {activeWrestler.remainingAp} AP · {activeWrestler.remainingMp}{' '}
                MP
                {activeWrestler.carryingInstanceId
                  ? ` · Trägt: ${
                      activeDefinitions[
                        state.wrestlers[activeWrestler.carryingInstanceId]
                          .definitionId
                      ].name
                    }`
                  : ''}
                )
              </span>

              {isKnockedDown(activeWrestler) ? (
                <button
                  type="button"
                  className="btn btn-warning"
                  onClick={() =>
                    executeAction(
                      { type: 'standUp', wrestlerId: activeWrestler.instanceId },
                      (draft) =>
                        standUpFromKnockdown(draft, activeWrestler.instanceId, ctx)
                    )
                  }
                >
                  Aufstehen (1 AP)
                </button>
              ) : activeWrestler.onTurnbuckle ? (
                <>
                  <button
                    type="button"
                    className={`btn ${
                      actionMode.startsWith('tb_')
                        ? 'btn-primary'
                        : 'btn-secondary'
                    }`}
                    onClick={() => {
                      resetActionState();
                      setActionMode('tb_select_target');
                    }}
                  >
                    Turnbuckle Attack (2 AP)
                  </button>
                  <button
                    type="button"
                    className={`btn ${
                      actionMode === 'dismount' ? 'btn-primary' : 'btn-secondary'
                    }`}
                    onClick={() => setActionMode('dismount')}
                  >
                    Dismount (1 AP)
                  </button>
                </>
              ) : (
                <>
                  <button
                    type="button"
                    className={`btn ${
                      actionMode === 'move' ? 'btn-primary' : 'btn-secondary'
                    }`}
                    onClick={() => setActionMode('move')}
                  >
                    Bewegen
                  </button>
                  <button
                    type="button"
                    className={`btn ${
                      actionMode === 'brawl' ? 'btn-primary' : 'btn-secondary'
                    }`}
                    onClick={() => setActionMode('brawl')}
                  >
                    Brawl (1 AP)
                  </button>
                  <button
                    type="button"
                    className={`btn ${
                      actionMode === 'grapple' ? 'btn-primary' : 'btn-secondary'
                    }`}
                    onClick={() => setActionMode('grapple')}
                  >
                    Grapple (1 AP)
                  </button>
                  <button
                    type="button"
                    className={`btn ${
                      actionMode === 'trip' ? 'btn-primary' : 'btn-secondary'
                    }`}
                    onClick={() => setActionMode('trip')}
                  >
                    Trip (2 AP)
                  </button>
                  <button
                    type="button"
                    className={`btn ${
                      actionMode === 'lift' ? 'btn-primary' : 'btn-secondary'
                    }`}
                    onClick={() => setActionMode('lift')}
                  >
                    Lift (1 AP)
                  </button>
                  {activeWrestler.carryingInstanceId && (
                    <button
                      type="button"
                      className={`btn ${
                        actionMode === 'throw' ? 'btn-primary' : 'btn-secondary'
                      }`}
                      onClick={() => setActionMode('throw')}
                    >
                      Throw (1 AP)
                    </button>
                  )}
                  <button
                    type="button"
                    className={`btn ${
                      actionMode === 'pin' ? 'btn-primary' : 'btn-secondary'
                    }`}
                    onClick={() => setActionMode('pin')}
                  >
                    Pin (1 AP)
                  </button>
                  {availableBounceDirs.length > 0 && (
                    <button
                      type="button"
                      className={`btn ${
                        actionMode === 'bounce'
                          ? 'btn-primary'
                          : 'btn-secondary'
                      }`}
                      onClick={() => setActionMode('bounce')}
                    >
                      Bounce Ropes (1 AP)
                    </button>
                  )}
                  <button
                    type="button"
                    className={`btn ${
                      actionMode === 'climb' ? 'btn-primary' : 'btn-secondary'
                    }`}
                    onClick={() => setActionMode('climb')}
                  >
                    Climb TB (1 AP)
                  </button>
                </>
              )}

              <button
                type="button"
                className="btn btn-crowd"
                onClick={() => {
                  const needsFriendlyTarget =
                    activeDef.crowdPleaser.effects.some(
                      (e) =>
                        'target' in e && e.target === 'singleFriendly'
                    );
                  if (needsFriendlyTarget) {
                    setActionMode('cp_select_friendly');
                  } else {
                    executeAction(
                      {
                        type: 'crowdPleaser',
                        wrestlerId: activeWrestler.instanceId,
                      },
                      (draft) => {
                        performCrowdPleaser(
                          draft,
                          activeWrestler.instanceId,
                          ctx
                        );
                      }
                    );
                  }
                }}
              >
                {activeDef.crowdPleaser.name} (
                {activeDef.crowdPleaser.apCost ??
                  activeDef.additionalStats.pop ??
                  1}{' '}
                AP{activeDef.crowdPleaser.isHeel ? ' · Heel' : ''})
              </button>

              {!state.hasActedThisActivation &&
                Object.values(state.wrestlers).some(
                  (w) =>
                    w.ownerPlayerId === state.activePlayerId &&
                    w.activatedThisRound
                ) && (
                  <button
                    type="button"
                    className="btn btn-secondary"
                    onClick={() => {
                      executeAction(
                        { type: 'cancelActivation' },
                        (draft) => {
                          cancelWrestlerActivation(draft);
                        }
                      );
                      resetActionState();
                    }}
                  >
                    Wrestler wechseln
                  </button>
                )}

              <button
                type="button"
                className="btn btn-danger"
                onClick={() => {
                  executeAction(
                    { type: 'endActivation' },
                    (draft) => {
                      endWrestlerActivation(draft, ctx);
                    }
                  );
                  resetActionState();
                }}
              >
                Aktivierung beenden
              </button>
            </div>

            {actionMode === 'bounce' && availableBounceDirs.length > 0 && (
              <div className="abilities-row">
                <span>Bounce-Richtung wählen:</span>
                {availableBounceDirs.map((dir) => (
                  <button
                    key={dir}
                    type="button"
                    className="btn btn-primary"
                    onClick={() => {
                      executeAction(
                        {
                          type: 'bounce',
                          wrestlerId: activeWrestler.instanceId,
                          direction: dir,
                        },
                        (draft) => {
                          performBounceOffRopes(
                            draft,
                            activeWrestler.instanceId,
                            dir,
                            ctx
                          );
                        }
                      );
                      resetActionState();
                    }}
                  >
                    {dir.toUpperCase()}
                  </button>
                ))}
              </div>
            )}

            {activeAbilities.length > 0 && !isKnockedDown(activeWrestler) && (
              <div className="abilities-row">
                <span>Abilities:</span>
                {activeAbilities.map((ab) => {
                  const disabled =
                    (ab.category === 'turnbuckle' &&
                      !activeWrestler.onTurnbuckle) ||
                    (ab.category === 'rope' &&
                      availableBounceDirs.length === 0);
                  return (
                    <button
                      key={ab.id}
                      type="button"
                      disabled={disabled}
                      className={`btn btn-ability ${
                        selectedAbility?.id === ab.id ? 'btn-primary' : ''
                      }`}
                      title={ab.description ?? ab.category}
                      onClick={() => handleStartAbility(ab)}
                    >
                      {ab.name} ({ab.apCost ?? 0} AP · {ab.category})
                    </button>
                  );
                })}
                {actionMode === 'ability_rope_dir' && selectedAbility && (
                  <>
                    <span>Richtung:</span>
                    {availableBounceDirs.map((dir) => (
                      <button
                        key={dir}
                        type="button"
                        className="btn btn-primary"
                        onClick={() => {
                          executeAction(
                            {
                              type: 'ability',
                              wrestlerId: activeWrestler.instanceId,
                              abilityId: selectedAbility.id,
                              options: { bounceDirection: dir },
                            },
                            (draft) => {
                              performWrestlerAbility(
                                draft,
                                activeWrestler.instanceId,
                                selectedAbility.id,
                                ctx,
                                { bounceDirection: dir }
                              );
                            }
                          );
                          resetActionState();
                        }}
                      >
                        {dir.toUpperCase()}
                      </button>
                    ))}
                  </>
                )}
              </div>
            )}
          </>
        )}
          </>
        )}

        {state.phase === 'GAME_OVER' && (
          <div className="action-group">
            <strong>
              Match beendet!{' '}
              {state.winnerPlayerId
                ? `Gewinner: ${
                    state.players.find((p) => p.id === state.winnerPlayerId)
                      ?.name
                  } (${state.winReason})`
                : 'Unentschieden'}
            </strong>
          </div>
        )}
      </div>

      <main className="arena-layout">
        <WrestlerRosterPanel
          player={state.players[0]}
          state={state}
          definitions={activeDefinitions}
          selectedWrestlerId={selectedWrestlerId}
          onSelectWrestler={handleWrestlerClick}
        />

        <div className="center-stage">
          <RingBoard
            state={state}
            ring={activeRing}
            definitions={activeDefinitions}
            highlightedSquares={highlightedSquares}
            targetableWrestlerIds={targetableWrestlerIds}
            climbableCorners={climbableCorners}
            selectedWrestlerId={selectedWrestlerId}
            onSquareClick={handleSquareClick}
            onWrestlerClick={handleWrestlerClick}
            onTurnbuckleClick={handleTurnbuckleClick}
          />
          {(() => {
            const inspectedInstance =
              (inspectedWrestlerId
                ? state.wrestlers[inspectedWrestlerId]
                : null) ?? activeWrestler;
            if (!inspectedInstance) return null;
            const inspectedDef =
              activeDefinitions[inspectedInstance.definitionId];
            if (!inspectedDef) return null;
            return (
              <WrestlerCardPanel
                definition={inspectedDef}
                instance={inspectedInstance}
              />
            );
          })()}
          <CombatLog entries={state.combatLog} />
        </div>

        <WrestlerRosterPanel
          player={state.players[1]}
          state={state}
          definitions={activeDefinitions}
          selectedWrestlerId={selectedWrestlerId}
          onSelectWrestler={handleWrestlerClick}
        />
      </main>
    </div>
  );
};
