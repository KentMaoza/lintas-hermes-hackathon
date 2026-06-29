import {
  readPendingOrders,
  readCarrierCapacity,
  rankCarrierOptions,
  draftOpsDecision,
  postCarrierSystemNotice,
  recordAgentBudgetEvent,
  requestStripeProcurement,
  sanitizeAgentSummary,
  type AgentToolName,
  type PendingOrderView,
  type RankedCarrierView,
} from './tools';
import { completeAgentRun, recordAgentAction, startAgentRun } from './repo';

export interface HermesDemoInput {
  runId?: string;
  orderId?: string;
  budgetLimitRupiah?: number;
  postSystemNotice?: boolean;
  dedupKey?: string;
}

export interface HermesDemoResult {
  runId: string;
  summary: string;
  actions: { toolName: AgentToolName; status: 'ok' | 'failed' | 'skipped' }[];
}

async function action<T>(
  runId: string,
  toolName: AgentToolName,
  inputSummary: string,
  fn: () => Promise<T> | T,
  meta: { orderId?: string | null; carrierId?: string | null; provider?: string | null; amountRupiah?: number | null } = {},
): Promise<{ value: T; status: 'ok' } | { status: 'failed'; error: unknown }> {
  try {
    const value = await fn();
    await recordAgentAction({
      runId,
      toolName,
      status: 'ok',
      inputSummary,
      outputSummary: summarizeOutput(value),
      ...meta,
    });
    return { value, status: 'ok' };
  } catch (e) {
    await recordAgentAction({
      runId,
      toolName,
      status: 'failed',
      inputSummary,
      errorCode: e instanceof Error ? e.message : 'unknown',
      ...meta,
    });
    return { status: 'failed', error: e };
  }
}

function summarizeOutput(value: unknown): string {
  if (typeof value === 'string') return value;
  if (value && typeof value === 'object') {
    const json = JSON.stringify(value, (_k, v) => typeof v === 'bigint' ? v.toString() : v);
    return sanitizeAgentSummary(json, 320);
  }
  return String(value);
}

function throwIfFailed<T>(res: { value: T; status: 'ok' } | { status: 'failed'; error: unknown }): T {
  if (res.status === 'ok') return res.value;
  throw res.error instanceof Error ? res.error : new Error('agent_action_failed');
}

export async function runHermesDemo(input: HermesDemoInput = {}): Promise<HermesDemoResult> {
  const plannedRunId = input.runId;
  const budgetLimit = input.budgetLimitRupiah ?? 20_000;
  const runId = await startAgentRun({ id: plannedRunId, orderId: input.orderId ?? null });
  const actions: HermesDemoResult['actions'] = [];
  try {
    const pending = throwIfFailed(await action(runId, 'readPendingOrders', `order=${input.orderId ?? 'latest pending'}`, () => readPendingOrders({ orderId: input.orderId })));
    actions.push({ toolName: 'readPendingOrders', status: 'ok' });
    const order = pending.orders[0];
    if (!order) throw new Error('no_pending_order');

    const capacity = throwIfFailed(await action(runId, 'readCarrierCapacity', `order=${order.orderId} route=${order.routeLabel}`, () => readCarrierCapacity({ order }), { orderId: order.orderId }));
    actions.push({ toolName: 'readCarrierCapacity', status: 'ok' });

    const ranked = throwIfFailed(await action(runId, 'rankCarrierOptions', `carriers=${capacity.carriers.length}`, () => rankCarrierOptions({ carriers: capacity.carriers }), { orderId: order.orderId }));
    actions.push({ toolName: 'rankCarrierOptions', status: 'ok' });

    const decision = throwIfFailed(await action(runId, 'draftOpsDecision', decisionInputSummary(order, ranked.carriers), () => draftOpsDecision({ order, carriers: ranked.carriers }), { orderId: order.orderId, provider: 'nvidia' }));
    actions.push({ toolName: 'draftOpsDecision', status: 'ok' });

    const plannedSpend = 12_000;
    throwIfFailed(await action(runId, 'recordAgentBudgetEvent', `provider=stripe purpose=nvidia_reason amount=${plannedSpend}`, () => recordAgentBudgetEvent({
      runId,
      provider: 'stripe',
      purpose: 'pre-approve Stripe Projects spend for NVIDIA reasoning',
      amountRupiah: plannedSpend,
      status: 'planned',
    }), { orderId: order.orderId, provider: 'stripe', amountRupiah: plannedSpend }));
    actions.push({ toolName: 'recordAgentBudgetEvent', status: 'ok' });

    const stripe = throwIfFailed(await action(runId, 'requestStripeProcurement', `provider=nvidia cap=${budgetLimit}`, () => requestStripeProcurement({
      runId,
      provider: 'nvidia',
      purpose: 'reason about one freight order',
      amountRupiah: plannedSpend,
      budgetLimitRupiah: budgetLimit,
      ref: order.orderId,
    }), { orderId: order.orderId, provider: 'stripe', amountRupiah: plannedSpend }));
    actions.push({ toolName: 'requestStripeProcurement', status: 'ok' });

    if (input.postSystemNotice !== false) {
      const top = ranked.carriers[0];
      throwIfFailed(await action(runId, 'postCarrierSystemNotice', `carrier=${top?.carrierId ?? 'none'} order=${order.orderId}`, () => postCarrierSystemNotice({
        carrierId: top?.carrierId ?? order.chosenCarrierId,
        order,
        decision,
        stripeStatus: stripe.status,
        dedupKey: input.dedupKey ?? `agent:${order.orderId}:demo`,
      }), { orderId: order.orderId, carrierId: top?.carrierId ?? order.chosenCarrierId }));
      actions.push({ toolName: 'postCarrierSystemNotice', status: 'ok' });
    } else {
      await recordAgentAction({ runId, toolName: 'postCarrierSystemNotice', status: 'skipped', inputSummary: 'postSystemNotice=false', orderId: order.orderId });
      actions.push({ toolName: 'postCarrierSystemNotice', status: 'skipped' });
    }

    const summary = `Hermes sidecar completed ${order.routeLabel}: ${decision.recommendation}`;
    await completeAgentRun(runId, summary, 'completed');
    return { runId, summary: sanitizeAgentSummary(summary), actions };
  } catch (e) {
    await completeAgentRun(runId, e instanceof Error ? e.message : 'agent_failed', 'failed');
    throw e;
  }
}

function decisionInputSummary(order: PendingOrderView, carriers: RankedCarrierView[]): string {
  return sanitizeAgentSummary(`order=${order.orderId} route=${order.routeLabel} carriers=${carriers.length}`);
}
