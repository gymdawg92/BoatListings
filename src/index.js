import { log } from './utils/logger.js';
import { closeBrowser } from './utils/browser.js';
import { writeResults } from './utils/output.js';
import { runScrape } from './orchestrator.js';

async function main() {
  const { listings, summary } = await runScrape();
  await writeResults(listings, summary);

  console.log('\n===== SCRAPE SUMMARY =====');
  console.log(`Total matching listings (after dedupe): ${listings.length}`);
  console.log('\nPer source (raw counts before filter/dedupe):');
  for (const [src, count] of Object.entries(summary.perSourceCounts)) {
    console.log(`  ${src.padEnd(22)} ${count.toString().padStart(4)}  [${summary.perSourceStatus[src]}]`);
  }
  if (summary.sourcesBlocked.length) {
    console.log(`\nBlocked sources: ${summary.sourcesBlocked.join(', ')}`);
  }
  if (summary.sourcesFailed.length) {
    console.log(`Failed sources:  ${summary.sourcesFailed.join(', ')}`);
  }
  console.log('\nOutputs:');
  console.log('  sailboat_results.json');
  console.log('  sailboat_results.csv');
  console.log('  scrape_log.txt');

  log.close();
}

main().catch(async (err) => {
  log.error(`Fatal: ${err.stack || err.message}`);
  await closeBrowser();
  log.close();
  process.exit(1);
});
