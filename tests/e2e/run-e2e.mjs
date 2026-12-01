import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { getTests as getTier1Tests } from './tiers/tier1-features.mjs';
import { getTests as getTier2Tests } from './tiers/tier2-boundaries.mjs';
import { getTests as getTier3Tests } from './tiers/tier3-combinations.mjs';
import { getTests as getTier4Tests } from './tiers/tier4-scenarios.mjs';
import { getSelfTests } from './self-test.mjs';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);
const repoRoot = path.resolve(__dirname, '..', '..');

function printUsage(stream = process.stderr) {
  stream.write(
    [
      'Usage: node tests/e2e/run-e2e.mjs [options]',
      '',
      'Options:',
      '  --tier <1|2|3|4|all>   Select E2E tier to list or run (default: all)',
      '  --self-test            Run isolated synthetic positive/negative fixture self-tests',
      '  --list                 List matching tests without executing',
      '  --json                 Emit structured JSON report on stdout',
      '  --help, -h             Show this help message',
      '',
    ].join('\n')
  );
}

function parseArgs(argv) {
  const opts = {
    tier: 'all',
    selfTest: false,
    list: false,
    json: false,
    help: false,
  };

  for (let i = 0; i < argv.length; i++) {
    const arg = argv[i];
    if (arg === '--help' || arg === '-h') {
      opts.help = true;
    } else if (arg === '--self-test') {
      opts.selfTest = true;
    } else if (arg === '--list') {
      opts.list = true;
    } else if (arg === '--json') {
      opts.json = true;
    } else if (arg === '--tier') {
      if (i + 1 >= argv.length) {
        throw new Error('Missing value for --tier');
      }
      opts.tier = argv[++i];
    } else if (arg.startsWith('--tier=')) {
      opts.tier = arg.slice('--tier='.length);
    } else {
      throw new Error(`Unknown CLI argument: ${arg}`);
    }
  }

  if (!['1', '2', '3', '4', 'all'].includes(opts.tier)) {
    throw new Error(`Invalid --tier value "${opts.tier}". Expected 1, 2, 3, 4, or all.`);
  }
  return opts;
}

function collectTierTests(tierFilter) {
  const all = [
    ...getTier1Tests(),
    ...getTier2Tests(),
    ...getTier3Tests(),
    ...getTier4Tests(),
  ];
  if (tierFilter === 'all') {
    return all;
  }
  const targetTier = Number(tierFilter);
  return all.filter((t) => t.tier === targetTier);
}

function summarizeGroups(results) {
  const byTier = {};
  const byFeature = {};
  for (const r of results) {
    const tKey = String(r.tier ?? 'self-test');
    byTier[tKey] = byTier[tKey] || { total: 0, passed: 0, failed: 0 };
    byTier[tKey].total++;
    if (r.status === 'passed') byTier[tKey].passed++;
    else byTier[tKey].failed++;

    const fKey = String(r.feature || 'unknown');
    byFeature[fKey] = byFeature[fKey] || { total: 0, passed: 0, failed: 0 };
    byFeature[fKey].total++;
    if (r.status === 'passed') byFeature[fKey].passed++;
    else byFeature[fKey].failed++;
  }
  return { byTier, byFeature };
}

async function main() {
  let opts;
  try {
    opts = parseArgs(process.argv.slice(2));
  } catch (err) {
    process.stderr.write(`Error: ${err.message}\n`);
    printUsage(process.stderr);
    process.exit(1);
  }

  if (opts.help) {
    printUsage(process.stdout);
    process.exit(0);
  }

  const ctx = { repoRoot };

  if (opts.list) {
    const tests = opts.selfTest
      ? getSelfTests().map((t) => ({ id: t.id, tier: 'self-test', feature: t.feature, title: t.title }))
      : collectTierTests(opts.tier).map((t) => ({
          id: t.id,
          tier: t.tier,
          feature: t.feature,
          title: t.title,
        }));

    if (opts.json) {
      process.stdout.write(
        `${JSON.stringify(
          {
            mode: 'list',
            tier: opts.selfTest ? 'self-test' : opts.tier,
            total: tests.length,
            tests,
          },
          null,
          2
        )}\n`
      );
    } else {
      for (const t of tests) {
        process.stdout.write(`${t.id} | Tier ${t.tier} | ${t.feature} | ${t.title}\n`);
      }
      process.stdout.write(`\nTotal listed: ${tests.length}\n`);
    }
    process.exit(0);
  }

  const suite = opts.selfTest
    ? getSelfTests().map((t) => ({ ...t, tier: 'self-test' }))
    : collectTierTests(opts.tier);

  const mode = opts.selfTest ? 'self-test' : 'e2e';
  const startedAt = Date.now();
  const results = [];

  if (!opts.json) {
    process.stdout.write(
      `Running ${mode} suite (tier=${opts.selfTest ? 'self-test' : opts.tier}, tests=${suite.length})...\n`
    );
  }

  for (const test of suite) {
    const t0 = Date.now();
    try {
      await test.run(ctx);
      const durationMs = Date.now() - t0;
      results.push({
        id: test.id,
        tier: test.tier,
        feature: test.feature,
        title: test.title,
        status: 'passed',
        durationMs,
      });
      if (!opts.json) {
        process.stdout.write(`[PASS] ${test.id} (${test.feature}, ${durationMs}ms) - ${test.title}\n`);
      }
    } catch (err) {
      const durationMs = Date.now() - t0;
      const errMsg = err && err.message ? err.message : String(err);
      results.push({
        id: test.id,
        tier: test.tier,
        feature: test.feature,
        title: test.title,
        status: 'failed',
        durationMs,
        error: errMsg,
      });
      if (!opts.json) {
        process.stdout.write(`[FAIL] ${test.id} (${test.feature}, ${durationMs}ms) - ${test.title}\n`);
        process.stdout.write(`       ${errMsg.split(/\r?\n/)[0]}\n`);
      }
    }
  }

  const totalDurationMs = Date.now() - startedAt;
  const passed = results.filter((r) => r.status === 'passed').length;
  const failed = results.length - passed;
  const { byTier, byFeature } = summarizeGroups(results);

  if (opts.json) {
    process.stdout.write(
      `${JSON.stringify(
        {
          mode,
          tier: opts.selfTest ? 'self-test' : opts.tier,
          passed,
          failed,
          total: results.length,
          durationMs: totalDurationMs,
          byTier,
          byFeature,
          results,
        },
        null,
        2
      )}\n`
    );
  } else {
    process.stdout.write('\n--- Summary by Tier ---\n');
    for (const [tierKey, stats] of Object.entries(byTier)) {
      process.stdout.write(`Tier ${tierKey}: ${stats.passed}/${stats.total} passed (${stats.failed} failed)\n`);
    }
    process.stdout.write('\n--- Summary by Feature ---\n');
    for (const [featKey, stats] of Object.entries(byFeature)) {
      process.stdout.write(`${featKey}: ${stats.passed}/${stats.total} passed (${stats.failed} failed)\n`);
    }
    process.stdout.write(
      `\nResult: ${passed}/${results.length} passed, ${failed} failed in ${totalDurationMs}ms\n`
    );
  }

  process.exit(failed === 0 ? 0 : 1);
}

main().catch((err) => {
  process.stderr.write(`Fatal runner error: ${err?.stack || err}\n`);
  process.exit(1);
});
