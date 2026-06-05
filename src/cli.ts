import { Command } from 'commander';
import fetch from 'node-fetch';
import fs from 'fs-extra';
import path from 'path';

const program = new Command();

interface KagglePushResponse {
  hasError: boolean;
  error?: string;
  url?: string;
  kernelId?: number;
}

interface KaggleStatusResponse {
  status: string;
  errorMessage?: string;
}

const KAGGLE_API = 'https://www.kaggle.com/api/v1/kernels';

async function loadCreds() {
  const home = process.env.HOME || process.env.USERPROFILE || '';
  const kaggleJson = path.join(home, '.kaggle', 'kaggle.json');
  if (!await fs.pathExists(kaggleJson)) throw new Error('kaggle.json not found');
  return JSON.parse(await fs.readFile(kaggleJson, 'utf-8'));
}

program
  .name('erdos-kaggle')
  .description('Automated Erdos Kaggle kernel push with retry/poll')
  .version('0.1.0');

program
  .command('push')
  .requiredOption('--notebook <path>', 'Path to .ipynb')
  .requiredOption('--title <str>', 'Kernel title')
  .option('--gpu', 'Enable GPU', false)
  .option('--poll-interval <sec>', 'Poll interval', '10')
  .option('--max-polls <n>', 'Max polls', '60')
  .action(async (opts: { notebook: string; title: string; gpu?: boolean; maxPolls?: string; pollInterval?: string }) => {
    const creds = await loadCreds();
    const auth = Buffer.from(`${creds.username}:${creds.key}`).toString('base64');
    const source = await fs.readFile(opts.notebook, 'utf-8');
    const payload = {
      title: opts.title,
      language: 'python',
      kernelType: 'notebook',
      isPrivate: false,
      enableGpu: opts.gpu,
      enableInternet: true,
      datasetDataSources: [],
      kernelDataSources: [],
      competitionDataSources: [],
      modelDataSources: [],
      categoryIds: [],
      text: source
    };
    const pushRes = await fetch(`${KAGGLE_API}/push`, {
      method: 'POST',
      headers: { 'Authorization': `Basic ${auth}`, 'Content-Type': 'application/json' },
      body: JSON.stringify(payload)
    });
    const pushJson = await pushRes.json() as KagglePushResponse;
    if (pushJson.hasError) throw new Error(`Push failed: ${pushJson.error}`);
    const slug = pushJson.url?.split('/').pop() || `${creds.username}/${opts.title.toLowerCase().replace(/\s+/g, '-')}`;
    console.log(`Pushed: ${slug}`);
    
    // Poll
    const maxPolls = parseInt(opts.maxPolls || '60');
    const pollInterval = parseInt(opts.pollInterval || '10');
    for (let i = 0; i < maxPolls; i++) {
      await new Promise(r => setTimeout(r, pollInterval * 1000));
      const statusRes = await fetch(`${KAGGLE_API}/${slug}/status`, { headers: { 'Authorization': `Basic ${auth}` }});
      const statusJson = await statusRes.json() as KaggleStatusResponse;
      console.log(`Poll ${i+1}: ${statusJson.status}`);
      if (statusJson.status === 'complete') { console.log('Done'); return; }
      if (statusJson.status === 'error') { throw new Error(`Kernel error: ${statusJson.errorMessage}`); }
    }
    throw new Error('Poll timeout');
  });

program.parse();
