import { prisma } from '@/lib/db';
import { agentId } from './ids';
import { sanitizeAgentSummary } from './sanitize';

export interface AgentRunInput {
  id?: string;
  orderId?: string | null;
  routeLabel?: string | null;
  model?: string | null;
}

export async function startAgentRun(input: AgentRunInput): Promise<string> {
  const id = input.id ?? agentId('agt');
  await prisma.agentRun.create({
    data: {
      id,
      operator: 'hermes',
      runtime: 'nemoclaw',
      orderId: input.orderId ?? null,
      routeLabel: input.routeLabel ?? null,
      model: input.model ?? null,
      status: 'running',
    },
  });
  return id;
}

export interface AgentActionInput {
  runId: string;
  toolName: string;
  status: 'ok' | 'failed' | 'skipped';
  provider?: string | null;
  providerRef?: string | null;
  orderId?: string | null;
  carrierId?: string | null;
  amountRupiah?: number | bigint | null;
  inputSummary?: string | null;
  outputSummary?: string | null;
  errorCode?: string | null;
}

export async function recordAgentAction(input: AgentActionInput): Promise<string> {
  const id = agentId('aac');
  await prisma.agentAction.create({
    data: {
      id,
      runId: input.runId,
      toolName: input.toolName,
      status: input.status,
      provider: input.provider ?? null,
      providerRef: input.providerRef ?? null,
      orderId: input.orderId ?? null,
      carrierId: input.carrierId ?? null,
      amountRupiah: input.amountRupiah == null ? null : BigInt(input.amountRupiah),
      inputSummary: input.inputSummary ? sanitizeAgentSummary(input.inputSummary) : null,
      outputSummary: input.outputSummary ? sanitizeAgentSummary(input.outputSummary) : null,
      errorCode: input.errorCode ?? null,
    },
  });
  return id;
}

export interface AgentBudgetInput {
  runId?: string | null;
  provider: string;
  purpose: string;
  amountRupiah: number | bigint;
  status: string;
  providerRef?: string | null;
}

export async function createAgentBudgetEvent(input: AgentBudgetInput): Promise<string> {
  const id = agentId('abe');
  await prisma.agentBudgetEvent.create({
    data: {
      id,
      runId: input.runId ?? null,
      provider: input.provider,
      purpose: sanitizeAgentSummary(input.purpose),
      amountRupiah: BigInt(input.amountRupiah),
      status: input.status,
      providerRef: input.providerRef ?? null,
    },
  });
  return id;
}

export async function completeAgentRun(runId: string, summary: string, status: 'completed' | 'failed' = 'completed'): Promise<void> {
  await prisma.agentRun.update({
    where: { id: runId },
    data: { status, summary: sanitizeAgentSummary(summary), completedAt: new Date() },
  });
}
