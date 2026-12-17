import { NestFactory } from '@nestjs/core';
import { AiService } from '@nestjs/ai';
import type { AiTextResult } from '@nestjs/ai';

// Runs the real agent (same instructions + tools as POST /agent/chat) on
// fixed questions against the seed catalog (`npm run db:seed`) and checks
// what can be checked automatically. Prints a table; exit 1 if a case fails.
//   npm run agent:eval                 # provider from .env
//   CHAT_MODEL=llama3.2 npm run agent:eval
process.env.REINDEX_CRON = ''; // one-off process: no schedule
const { AppModule } = await import('../app.module.js');
const { agentOptions } = await import('./agent.options.js');

interface Case {
  ask: string;
  // Pass if the answer names at least one of these SKUs; [] = nothing in the
  // catalog fits, so only grounding is checked.
  expect: string[];
  // Budget in the question: every price in the answer must be ≤ this.
  maxPrice?: number;
}

const CASES: Case[] = [
  { ask: 'Do you have MB03?', expect: ['MB03'] },
  {
    ask: 'Something warm for winter',
    expect: [
      'OW-PARKA-01',
      'OW-COAT-06',
      'TP-SWEAT-06',
      'FW-BOOT-02',
      'AC-BEANIE-01',
      'AC-SCARF-03',
      'OW-VEST-05',
    ],
  },
  {
    ask: 'A backpack for day hikes under $150',
    expect: ['BG-PACK-02'],
    maxPrice: 150,
  },
  { ask: 'Shoes for running on the road', expect: ['FW-ROAD-03'] },
  {
    ask: 'Gift under $30 for someone who does yoga',
    expect: ['YG-BLOCK-03', 'FT-BAND-05'],
    maxPrice: 30,
  },
  {
    ask: 'Rain protection for a music festival, cheap',
    expect: ['OW-PONCHO-08'],
  },
  {
    ask: 'What do I need to sleep warm when camping in freezing weather?',
    expect: ['CP-BAG-02'],
  },
  { ask: 'Потрібен намет на двох', expect: ['CP-TENT-01'] },
  { ask: 'Do you sell laptops?', expect: [] },
];

const SKU = /\b(?:[A-Z]{2}-[A-Z]+-\d{2}|MB\d{2}|T\d{5})\b/g;
// $19, 19.00, 19,00, 129.00 USD …: any amount the answer quotes.
const PRICE = /\$\s?\d{1,5}(?:[.,]\d{2})?\b|\b\d{1,5}[.,]\d{2}\b/g;

// Everything the tools returned in this run, as text: the only allowed source
// of SKUs and prices in the answer.
function toolData(r: AiTextResult): { text: string; prices: Set<string> } {
  const outputs = r.steps.flatMap((s) => s.toolResults.map((t) => t.output));
  const text = JSON.stringify(outputs);
  const prices = new Set(
    [...text.matchAll(/"priceCents":(\d+)/g)].map((m) =>
      (Number(m[1]) / 100).toFixed(2),
    ),
  );
  return { text, prices };
}

const ai = await NestFactory.createApplicationContext(AppModule, {
  logger: ['error', 'warn'],
});
let failed = 0;
try {
  const service = ai.get(AiService);
  const rows = [];
  for (const c of CASES) {
    const started = Date.now();
    let r: AiTextResult;
    try {
      r = await service.generateText(
        agentOptions([{ role: 'user', content: c.ask }]),
      );
    } catch (err) {
      failed++;
      rows.push({
        ask: c.ask,
        ok: '✗',
        note: `error: ${err instanceof Error ? err.message : String(err)}`,
      });
      continue;
    }
    const data = toolData(r);
    const skus = [...new Set(r.text.match(SKU) ?? [])];
    const invented = skus.filter((s) => !data.text.includes(`"${s}"`));
    const amounts = (text: string) =>
      (text.match(PRICE) ?? []).map((p) =>
        Number(p.replace(/[$\s]/g, '').replace(',', '.')).toFixed(2),
      );
    // Not a product price: the shopper's own budget, repeated back.
    const asked = new Set(amounts(c.ask));
    const prices = amounts(r.text).filter((p) => !asked.has(p));
    const wrongPrices = prices.filter((p) => !data.prices.has(p));
    const searched = r.steps.some((s) =>
      s.toolCalls.some((t) => t.toolName === 'search_products'),
    );
    const found =
      c.expect.length === 0 ||
      c.expect.some(
        (s) =>
          r.text.includes(s) ||
          (data.text.includes(`"${s}"`) && mentionsName(r.text, data.text, s)),
      );

    const problems = [
      !searched && 'no search',
      invented.length > 0 && `invented SKU ${invented.join(',')}`,
      wrongPrices.length > 0 && `price not from tools ${wrongPrices.join(',')}`,
      !found && 'expected product missing',
      c.maxPrice !== undefined &&
        prices.some((p) => Number(p) > c.maxPrice!) &&
        `over budget ${c.maxPrice}`,
      r.finishReason === 'tool-calls' && 'step limit hit',
    ].filter(Boolean);
    if (problems.length) failed++;
    rows.push({
      ask: c.ask.slice(0, 40),
      ok: problems.length ? '✗' : '✓',
      steps: r.steps.length,
      tokens: r.usage.totalTokens,
      sec: ((Date.now() - started) / 1000).toFixed(1),
      note: problems.join('; '),
    });
    if (process.env.EVAL_VERBOSE) console.log(`\n> ${c.ask}\n${r.text}\n`);
  }
  console.table(rows);
  console.log(`${CASES.length - failed}/${CASES.length} passed`);
} finally {
  await ai.close();
}
process.exitCode = failed ? 1 : 0;

// The answer may name a product instead of its SKU: find the product object
// with that SKU in the tool output and check its name appears in the answer.
function mentionsName(answer: string, toolText: string, sku: string): boolean {
  const m = new RegExp(`"sku":"${sku}","name":"([^"]+)"`).exec(toolText);
  return !!m && answer.toLowerCase().includes(m[1].toLowerCase());
}
