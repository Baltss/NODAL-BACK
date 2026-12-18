export type NinjaPhase = "Evaluation" | "Funded" | "Live";

export type NinjaAccountRiskRule = Readonly<{
  drawdownType: "EOD";
  lockedMaxLossBalanceInCents: number;
  maxLossLimitInCents: number;
  version: string;
}>;

export type TrackedNinjaAccount = Readonly<{
  accountSizeInCents: number;
  balanceInCents: number;
  burnFloorInCents: number;
  companyCode: string;
  externalAccountName: string;
  highestEodBalanceInCents: number;
  lastBusinessDate: string;
  phase: NinjaPhase;
  product: string | null;
  reachedEvaluationTarget: boolean;
  riskRule?: NinjaAccountRiskRule;
  /** EOD floor effective on each observed business date; never overwrite past dates. */
  eodBurnFloors?: Readonly<Record<string, number>>;
}>;

export type NewNinjaAccount = Readonly<{
  accountSizeInCents: number;
  balanceInCents: number;
  companyCode: string;
  externalAccountName: string;
  phase: NinjaPhase;
  product: string | null;
  riskRule?: NinjaAccountRiskRule;
}>;

export type NinjaAccountChange = Readonly<{
  automatic: boolean;
  fromAccountName: string | null;
  kind:
    | "burned"
    | "evaluation_to_funded"
    | "funded_to_live_review"
    | "new_account"
    | "reset"
    | "reset_after_burn"
    | "review_disappearance";
  reason: string;
  toAccountName: string | null;
}>;

const INITIAL_BALANCE_IN_CENTS = 5_000_000;
const INITIAL_BURN_FLOOR_IN_CENTS = 4_800_000;
const EVALUATION_TARGET_IN_CENTS = 5_300_100;
const FTMO_GROWTH_EVALUATION_TARGET_IN_CENTS = 5_300_000;
const FUNDED_FLOOR_IN_CENTS = 5_010_000;

const APPROVED_PHASE_PRODUCT_TRANSITIONS: Readonly<Record<string, readonly string[]>> = {
  TOPSTEP: ["Trading Combine→Express", "Express→"],
  TRADEFY: ["Select→Select Flex"],
  TPT: ["→PRO"],
};

function sameProgram(left: Pick<TrackedNinjaAccount, "accountSizeInCents" | "companyCode" | "product">, right: Pick<NewNinjaAccount, "accountSizeInCents" | "companyCode" | "product">) {
  if (left.companyCode !== right.companyCode || left.accountSizeInCents !== right.accountSizeInCents) return false;
  if (left.product === right.product) return true;
  const transition = `${left.product ?? ""}→${right.product ?? ""}`;
  return APPROVED_PHASE_PRODUCT_TRANSITIONS[left.companyCode]?.includes(transition) ?? false;
}
function byExternalName<T extends { externalAccountName: string }>(left: T, right: T) {
  return left.externalAccountName.localeCompare(right.externalAccountName);
}

function fundedTriggerInCents(companyCode: string) {
  return companyCode === "TOPSTEP" ? 5_200_000 : 5_210_000;
}

function isFtmoGrowth(account: Pick<TrackedNinjaAccount, "companyCode" | "product">) {
  return account.companyCode === "FTMO" && account.product === "Growth";
}

function isLucidFlex(account: Pick<TrackedNinjaAccount, "companyCode" | "product">) {
  return account.companyCode === "LUCID" && account.product === "Flex";
}

function eodTrailingFloor(account: Pick<TrackedNinjaAccount, "accountSizeInCents" | "companyCode" | "product" | "riskRule">, highestEodBalanceInCents: number) {
  const initialFloor = account.riskRule
    ? account.accountSizeInCents - account.riskRule.maxLossLimitInCents
    : INITIAL_BURN_FLOOR_IN_CENTS;
  const lockedFloor = account.riskRule?.lockedMaxLossBalanceInCents ?? FUNDED_FLOOR_IN_CENTS;
  const trailingFloor = Math.max(initialFloor, highestEodBalanceInCents - (account.riskRule?.maxLossLimitInCents ?? 200_000));
  return isFtmoGrowth(account)
    ? Math.min(INITIAL_BALANCE_IN_CENTS, trailingFloor)
    : isLucidFlex(account)
      ? Math.min(lockedFloor, trailingFloor)
      : trailingFloor;
}

function evaluationTargetInCents(account: Pick<TrackedNinjaAccount, "companyCode" | "product">) {
  return isFtmoGrowth(account) ? FTMO_GROWTH_EVALUATION_TARGET_IN_CENTS : EVALUATION_TARGET_IN_CENTS;
}

export function startTrackingNinjaAccount(account: NewNinjaAccount, businessDate: string): TrackedNinjaAccount {
  if (account.accountSizeInCents !== INITIAL_BALANCE_IN_CENTS) {
    throw new Error("NODAL todavía no tiene una regla de riesgo aprobada para ese tamaño de cuenta.");
  }
  return {
    ...account,
    burnFloorInCents: account.riskRule
      ? account.accountSizeInCents - account.riskRule.maxLossLimitInCents
      : INITIAL_BURN_FLOOR_IN_CENTS,
    highestEodBalanceInCents: account.balanceInCents,
    lastBusinessDate: businessDate,
    reachedEvaluationTarget: account.phase === "Evaluation" && account.balanceInCents >= evaluationTargetInCents(account),
    eodBurnFloors: { [businessDate]: account.riskRule
      ? account.accountSizeInCents - account.riskRule.maxLossLimitInCents : INITIAL_BURN_FLOOR_IN_CENTS },
  };
}

export function observeTrackedNinjaAccount(
  account: TrackedNinjaAccount,
  balanceInCents: number,
  businessDate: string,
): TrackedNinjaAccount {
  // A delayed snapshot cannot roll the EOD clock backwards.
  if (businessDate < account.lastBusinessDate) return account;
  let highestEodBalanceInCents = account.highestEodBalanceInCents;
  let burnFloorInCents = account.burnFloorInCents;

  if (businessDate !== account.lastBusinessDate && account.phase === "Evaluation") {
    highestEodBalanceInCents = Math.max(highestEodBalanceInCents, account.balanceInCents);
    burnFloorInCents = eodTrailingFloor(account, highestEodBalanceInCents);
  }

  if (businessDate !== account.lastBusinessDate
    && account.phase === "Funded"
    && (isFtmoGrowth(account) || isLucidFlex(account))) {
    highestEodBalanceInCents = Math.max(highestEodBalanceInCents, account.balanceInCents);
    burnFloorInCents = eodTrailingFloor(account, highestEodBalanceInCents);
  } else if (account.phase === "Funded"
    && !isLucidFlex(account)
    && balanceInCents >= fundedTriggerInCents(account.companyCode)) {
    burnFloorInCents = FUNDED_FLOOR_IN_CENTS;
  }

  return {
    ...account,
    balanceInCents,
    burnFloorInCents,
    highestEodBalanceInCents,
    lastBusinessDate: businessDate,
    reachedEvaluationTarget: account.reachedEvaluationTarget
      || (account.phase === "Evaluation" && balanceInCents >= evaluationTargetInCents(account)),
    eodBurnFloors: {
      ...account.eodBurnFloors,
      [account.lastBusinessDate]: account.eodBurnFloors?.[account.lastBusinessDate] ?? account.burnFloorInCents,
      [businessDate]: account.eodBurnFloors?.[businessDate] ?? burnFloorInCents,
    },
  };
}

/** Missing historical evidence must not be replaced by today's higher EOD floor. */
/** Lucid liquidates on touch, so a real burn also closes at or below the floor; a touch that closes above it did not burn. */
export function operationBurnedAccount(minimumInCents: number, closingInCents: number | null, floorInCents: number): boolean {
  return minimumInCents <= floorInCents && closingInCents !== null && closingInCents <= floorInCents;
}

export function operationBurnFloor(account: TrackedNinjaAccount, minimumBusinessDate: string): number | null {
  const eod = account.phase === "Evaluation" || isFtmoGrowth(account) || isLucidFlex(account);
  if (!eod) return account.burnFloorInCents;
  return account.eodBurnFloors?.[minimumBusinessDate]
    ?? (minimumBusinessDate === account.lastBusinessDate ? account.burnFloorInCents : null);
}

export function detectNinjaAccountChanges(
  disappearedAccounts: readonly TrackedNinjaAccount[],
  appearedAccounts: readonly NewNinjaAccount[],
): readonly NinjaAccountChange[] {
  const disappeared = [...disappearedAccounts].sort(byExternalName);
  const appeared = [...appearedAccounts].sort(byExternalName);
  const usedDisappeared = new Set<string>();
  const usedAppeared = new Set<string>();
  const changes: NinjaAccountChange[] = [];

  const pair = (
    from: TrackedNinjaAccount,
    to: NewNinjaAccount,
    change: Omit<NinjaAccountChange, "fromAccountName" | "toAccountName">,
  ) => {
    usedDisappeared.add(from.externalAccountName);
    usedAppeared.add(to.externalAccountName);
    changes.push({ ...change, fromAccountName: from.externalAccountName, toAccountName: to.externalAccountName });
  };

  // El paso de evaluación a funded tiene prioridad: conserva continuidad sin
  // afirmar una correspondencia propia de la prop firm.
  for (const to of appeared.filter((account) => account.phase === "Funded")) {
    const from = disappeared.find((candidate) =>
      !usedDisappeared.has(candidate.externalAccountName)
      && candidate.phase === "Evaluation"
      && candidate.reachedEvaluationTarget
      && candidate.balanceInCents > candidate.burnFloorInCents
      && sameProgram(candidate, to));
    if (from) pair(from, to, {
      automatic: true,
      kind: "evaluation_to_funded",
      reason: "La evaluación alcanzó el objetivo y fue reemplazada por una cuenta funded compatible.",
    });
  }

  // Un nombre de evaluación que reaparece con el saldo inicial representa una
  // vida nueva. El historial anterior nunca se sobrescribe.
  for (const to of appeared.filter((account) => account.phase === "Evaluation" && account.balanceInCents === INITIAL_BALANCE_IN_CENTS)) {
    const from = disappeared.find((candidate) =>
      !usedDisappeared.has(candidate.externalAccountName)
      && candidate.phase === "Evaluation"
      && sameProgram(candidate, to));
    if (from) pair(from, to, {
      automatic: true,
      kind: from.balanceInCents <= from.burnFloorInCents ? "reset_after_burn" : "reset",
      reason: from.balanceInCents <= from.burnFloorInCents
        ? "La vida anterior alcanzó el piso y luego apareció una evaluación virgen."
        : "La evaluación reapareció con el saldo inicial y comienza una vida NODAL nueva.",
    });
  }

  // Nunca se confirma automáticamente la continuidad hacia Live.
  for (const to of appeared.filter((account) => account.phase === "Live")) {
    const from = disappeared.find((candidate) =>
      !usedDisappeared.has(candidate.externalAccountName)
      && candidate.phase === "Funded"
      && sameProgram(candidate, to));
    if (from) pair(from, to, {
      automatic: false,
      kind: "funded_to_live_review",
      reason: "NODAL encontró una posible continuidad hacia Live que el usuario debe confirmar.",
    });
  }

  for (const from of disappeared.filter((account) => !usedDisappeared.has(account.externalAccountName))) {
    // A disappearance alone never burns: the account may have moved to Funded or
    // the connector may have been off. A real burn was already set by its trade.
    changes.push({
      automatic: false,
      fromAccountName: from.externalAccountName,
      kind: "review_disappearance",
      reason: from.balanceInCents <= from.burnFloorInCents
        ? "La cuenta desapareció con el saldo en el piso de quema. Confirmá si se quemó."
        : from.phase === "Evaluation" && from.reachedEvaluationTarget
          ? "La evaluación alcanzó el objetivo, pero todavía no apareció una cuenta funded compatible."
          : "La cuenta desapareció sin evidencia suficiente para determinar automáticamente la causa.",
      toAccountName: null,
    });
  }

  for (const to of appeared.filter((account) => !usedAppeared.has(account.externalAccountName))) {
    changes.push({
      automatic: false,
      fromAccountName: null,
      kind: "new_account",
      reason: to.phase === "Live"
        ? "Apareció una cuenta Live sin una cuenta funded compatible; debe informarse su origen."
        : "Apareció una cuenta sin una vida anterior compatible.",
      toAccountName: to.externalAccountName,
    });
  }

  return changes;
}
