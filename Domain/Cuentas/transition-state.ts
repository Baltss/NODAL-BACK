import type { NinjaAccountChange, NewNinjaAccount, TrackedNinjaAccount } from "./account-transition-engine";
import { detectNinjaAccountChanges, observeTrackedNinjaAccount, startTrackingNinjaAccount } from "./account-transition-engine";

export type NinjaTransitionLife = Readonly<{
  connectionName: string;
  lifeId: string;
  status: "active" | "burned" | "missing";
  tracked: TrackedNinjaAccount;
}>;

export type NinjaTransitionState = Readonly<{ lives: readonly NinjaTransitionLife[] }>;
export type NinjaTransitionObservation = Readonly<NewNinjaAccount & {
  balanceStatus: "verified" | "conflict" | "missing";
  connectionName: string;
}>;
export type PersistableNinjaChange = NinjaAccountChange & Readonly<{
  connectionName: string;
  fromLifeId: string | null;
  toLifeId: string | null;
}>;

export function evolveNinjaTransitionState(args: Readonly<{
  businessDate: string;
  connectedNames: readonly string[];
  createLifeId: () => string;
  observations: readonly NinjaTransitionObservation[];
  state: NinjaTransitionState;
}>): Readonly<{ changes: readonly PersistableNinjaChange[]; state: NinjaTransitionState }> {
  let lives = [...args.state.lives];
  const changes: PersistableNinjaChange[] = [];

  for (const connectionName of [...new Set(args.connectedNames)].sort()) {
    const observations = args.observations.filter((item) => item.connectionName === connectionName);
    const observationByName = new Map(observations.map((item) => [item.externalAccountName, item]));
    const connectionLives = lives.filter((life) => life.connectionName === connectionName);
    const newlyMissing = new Set<string>();

    lives = lives.map((life) => {
      if (life.connectionName !== connectionName) return life;
      const observation = observationByName.get(life.tracked.externalAccountName);
      if (life.status === "burned") {
        // Una quema confirmada termina esa vida. Una lectura posterior de Ninja
        // no puede revivirla; sólo un reset explícito puede crear una vida nueva.
        return life;
      }
      if (life.status !== "active") return life;
      if (!observation) {
        newlyMissing.add(life.lifeId);
        return { ...life, status: "missing" as const };
      }
      // A 0 reading (Ninja starting up, account not loaded yet) is not a balance.
      if (observation.balanceStatus !== "verified" || observation.balanceInCents <= 0) return life;
      // La cuenta puede registrarse en NODAL después de que Ninja ya haya
      // empezado a observarla. Incorporamos su perfil inmutable sin reiniciar
      // la vida; el próximo cálculo EOD aplicará la regla de esa cuenta.
      const trackedWithRule = observation.riskRule
        ? { ...life.tracked, riskRule: observation.riskRule }
        : life.tracked;
      // A balance reading never burns an account by itself: only a closed trade
      // that touched the floor and closed at or below it does (processNinjaOperationBurns).
      const tracked = observeTrackedNinjaAccount(trackedWithRule, observation.balanceInCents, args.businessDate);
      return { ...life, tracked };
    });

    const activeNames = new Set(lives.filter((life) =>
      life.connectionName === connectionName && life.status !== "missing",
    ).map((life) => life.tracked.externalAccountName));
    const appeared = observations.filter((item) => item.balanceStatus === "verified" && !activeNames.has(item.externalAccountName));
    const missingLives = lives.filter((life) => life.connectionName === connectionName && life.status === "missing");
    const candidates = appeared.length ? missingLives : missingLives.filter((life) => newlyMissing.has(life.lifeId));
    const detected = detectNinjaAccountChanges(candidates.map((life) => life.tracked), appeared);

    for (const change of detected) {
      const fromLife = change.fromAccountName
        ? missingLives.find((life) => life.tracked.externalAccountName === change.fromAccountName) ?? null
        : null;
      let toLifeId: string | null = null;

      if (["burned", "evaluation_to_funded", "reset", "reset_after_burn", "funded_to_live_review"].includes(change.kind) && fromLife) {
        lives = lives.filter((life) => life.lifeId !== fromLife.lifeId);
      }
      if (change.toAccountName) {
        const observation = appeared.find((item) => item.externalAccountName === change.toAccountName);
        if (observation) {
          toLifeId = args.createLifeId();
          lives.push({ connectionName, lifeId: toLifeId, status: "active", tracked: startTrackingNinjaAccount(observation, args.businessDate) });
        }
      }
      changes.push({ ...change, connectionName, fromLifeId: fromLife?.lifeId ?? null, toLifeId });
    }

    for (const observation of observations.filter((item) => item.balanceStatus !== "verified" && !connectionLives.some((life) => life.tracked.externalAccountName === item.externalAccountName))) {
      changes.push({
        automatic: false,
        connectionName,
        fromAccountName: null,
        fromLifeId: null,
        kind: "review_disappearance",
        reason: "CashValue y NetLiquidation no ofrecen un saldo coincidente; NODAL no automatizó la cuenta.",
        toAccountName: observation.externalAccountName,
        toLifeId: null,
      });
    }
  }

  return { changes, state: { lives } };
}
