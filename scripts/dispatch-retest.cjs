// The calling host supplies its run manifest on stdin, relative to its working directory.
const { readFile } = require('node:fs/promises');
const { resolve } = require('node:path');
const { text } = require('node:stream/consumers');
const { z } = require('zod');
const { retestRequest } = require('../dist/node/runtime/retest');
const { sessionFile } = require('../dist/node/runtime/session');

const { bindChatRetest, prepareNewChatReview } = require('./retest-chat.cjs');
const { reviewOptions, checkReviewTools } = require('./retest-review.cjs');
const target = z.strictObject({ agent: retestRequest.shape.agent, chatId: z.string().trim().min(1) });
const manifest = retestRequest.omit({ agent: true, brief: true, referencePaths: true, reviewId: true }).extend({
  agents: z.array(retestRequest.shape.agent).min(1).optional(),
  review: reviewOptions.optional(),
  targets: z.array(target).min(1).optional(),
  briefPath: z.string().min(1),
  referencePaths: z.array(z.string().min(1)).min(1)
}).refine(run => Boolean(run.agents) !== Boolean(run.targets), 'Specify agents for new chats or targets for existing chats');

async function main() {
  const run = manifest.parse(JSON.parse(await text(process.stdin)));
  if (run.review) await checkReviewTools(run.review);
  const brief = await readFile(run.briefPath, 'utf8');
  const referencePaths = run.referencePaths.map(path => resolve(path));
  if (run.targets) {
    for (const { agent, chatId } of run.targets) {
      const request = retestRequest.parse({ agent, brief, referencePaths, confirmation: run.confirmation });
      const result = await bindChatRetest(request, chatId, run.review);
      console.log(JSON.stringify(result));
    }
    return;
  }
  const { port, token } = JSON.parse(await readFile(sessionFile(), 'utf8'));
  for (const agent of new Set(run.agents)) {
    const review = run.review && await prepareNewChatReview(agent, brief, run.confirmation, referencePaths, run.review);
    const response = await fetch('http://127.0.0.1:' + port + '/v1/retests', {
      method: 'POST',
      headers: { authorization: 'Bearer ' + token, 'content-type': 'application/json' },
      body: JSON.stringify({ agent, brief, confirmation: run.confirmation, referencePaths, reviewId: review?.id })
    });
    const result = await response.json();
    console.log(JSON.stringify({ agent, ...result, ...(review && { reviewDirectory: review.directory }) }));
    if (!response.ok) process.exitCode = 1;
  }
}

main().catch(error => {
  console.error(error.message);
  process.exitCode = 1;
});
