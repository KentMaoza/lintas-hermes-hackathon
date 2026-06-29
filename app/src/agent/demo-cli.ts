import { runHermesDemo } from './run';

function argValue(name: string): string | undefined {
  const i = process.argv.indexOf(name);
  return i >= 0 ? process.argv[i + 1] : undefined;
}

function printHelp() {
  console.log([
    'Usage: pnpm --filter @lintas/app agent:demo -- --order <order-id> [options]',
    '',
    'Options:',
    '  --order <id>       Order id to run through the Hermes sidecar. Optional; defaults to the first pending order.',
    '  --budget <rupiah>  Agent procurement budget cap. Defaults to 20000.',
    '  --no-notice        Do not post the in-app system notice.',
    '  --help             Show this help text.',
  ].join('\n'));
}

async function main() {
  if (process.argv.includes('--help') || process.argv.includes('-h')) {
    printHelp();
    return;
  }
  const orderId = argValue('--order');
  const budget = Number(argValue('--budget') ?? '20000');
  const postSystemNotice = !process.argv.includes('--no-notice');

  console.log('Hermes sidecar demo starting.');
  console.log('NemoClaw policy: localhost LINTAS tools, NVIDIA reasoning, Stripe Projects only.');
  const result = await runHermesDemo({
    orderId,
    budgetLimitRupiah: Number.isFinite(budget) ? budget : 20_000,
    postSystemNotice,
  });
  console.log(`Agent run: ${result.runId}`);
  for (const action of result.actions) console.log(`- ${action.toolName}: ${action.status}`);
  console.log(result.summary);
}

main().catch((e) => {
  console.error(e instanceof Error ? e.message : e);
  process.exit(1);
});
