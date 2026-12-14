/**
 * A local webhook receiver for trying webhooks by hand. Prints each delivery and whether its
 * signature checks out against WEBHOOK_SECRET. Answers 500 while FAIL=1, to see retries.
 *
 *   WEBHOOK_SECRET=whsec_... npm run webhook-receiver -w @heron/api     (listens on :4005)
 */
import { createHmac, timingSafeEqual } from 'node:crypto';
import { createServer } from 'node:http';

const port = Number(process.env.PORT ?? 4005);
const secret = process.env.WEBHOOK_SECRET ?? '';
const fail = process.env.FAIL === '1';

createServer((req, res) => {
  let body = '';
  req.on('data', (chunk) => (body += chunk));
  req.on('end', () => {
    const expected = Buffer.from(
      `sha256=${createHmac('sha256', secret).update(`${req.headers['x-heron-timestamp']}.${body}`).digest('hex')}`,
    );
    const given = Buffer.from(String(req.headers['x-heron-signature'] ?? ''));
    const verified = given.length === expected.length && timingSafeEqual(given, expected);
    console.log(
      `${new Date().toISOString()} ${req.headers['x-heron-event']} delivery ${req.headers['x-heron-delivery-id']}` +
        ` signature ${secret ? (verified ? 'OK' : 'WRONG') : '(no WEBHOOK_SECRET set)'}`,
    );
    console.log(`  ${body}`);
    res.statusCode = fail ? 500 : 200;
    res.end(fail ? 'failing on purpose' : 'ok');
  });
}).listen(port, () => console.log(`Webhook receiver on http://localhost:${port}/hook`));
