
// The S3 half of "delete my account", proved against a stub that records the keys a delete really targets.
// The database half is covered by delete-account-b2b.test.mjs; this is the part that leaves the database and cannot be
// checked by counting rows: a company-claim proof document sits in the bucket under claims/<subject>/, and a deleted
// account used to leave it there with nothing pointing at it.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { openTestDatabase } from './test-db.mjs';
import { makeHandler } from '../handler.mjs';
import { makeEraser } from '../lambda/account-erase.mjs';

// A bucket you can look inside. The eraser only uses ListObjectsV2 and DeleteObjects, so the stub implements those two by
// the command's own constructor name and the input it was given - no SDK, no network, no credentials.
const stubBucket = (initial) => {
  const keys = new Set(initial);
  const calls = [];
  const client = {
    async send(command) {
      const name = command.constructor.name;
      const input = command.input ?? {};
      calls.push({ name, prefix: input.Prefix ?? null, keys: (input.Delete?.Objects ?? []).map(o => o.Key) });
      if (name === 'ListObjectsV2Command') {
        const matching = [...keys].filter(k => k.startsWith(input.Prefix ?? '')).sort();
        return { Contents: matching.map(Key => ({ Key })), IsTruncated: false };
      }
      if (name === 'DeleteObjectsCommand') {
        for (const o of input.Delete?.Objects ?? []) keys.delete(o.Key);
        return { Errors: [] };
      }
      throw new Error(`unexpected command ${name}`);
    },
  };
  return { client, calls, keys: () => [...keys].sort() };
};

test('the eraser empties the claim-proof prefix and nothing else', async () => {
  const proofs = stubBucket(['claims/scratch-buyer/proof.pdf', 'claims/scratch-buyer/second.pdf', 'claims/other-user/proof.pdf']);
  const images = stubBucket(['rx/scratch-buyer/x.jpg', 'rx/other-user/y.jpg']);
  const eraser = makeEraser({ bucket: 'rx-bucket', proofBucket: 'proof-bucket',
    client: name => (name === 'proof-bucket' ? proofs.client : images.client) });

  assert.equal(await eraser.deleteProofs('scratch-buyer'), 2);
  assert.deepEqual(proofs.keys(), ['claims/other-user/proof.pdf']);
  assert.deepEqual(images.keys(), ['rx/other-user/y.jpg', 'rx/scratch-buyer/x.jpg'], 'the proof sweep never touches the prescription bucket');

  assert.equal(await eraser.deleteImages('scratch-buyer'), 1);
  assert.deepEqual(images.keys(), ['rx/other-user/y.jpg']);
});

test('DELETE /v2/account takes the proof document with it, through the handler', async () => {
  const sql = await openTestDatabase({ fixture: true });
  const admin = async q => { await sql.exec('SET SESSION AUTHORIZATION postgres'); await sql.exec(q); };
  await admin(`INSERT INTO app.company_claims(user_id, company_slug, work_email, proof_file_key, proof_file_name)
    VALUES ('scratch-buyer','acme','w@acme.test','claims/scratch-buyer/proof.pdf','proof.pdf');`);

  const proofs = stubBucket(['claims/scratch-buyer/proof.pdf', 'claims/keep-user/proof.pdf']);
  const images = stubBucket(['rx/scratch-buyer/x.jpg']);
  const pool = { connect: async () => { await sql.exec('SET SESSION AUTHORIZATION app_api'); return { query: (q, p) => sql.query(q, p), release() {} }; } };
  const h = makeHandler({ pool, enabled: true,
    erase: makeEraser({ bucket: 'rx-bucket', proofBucket: 'proof-bucket', client: name => (name === 'proof-bucket' ? proofs.client : images.client) }) });
  const r = await h({ routeKey: 'DELETE /v2/account', body: JSON.stringify({ confirm: 'DELETE' }),
    requestContext: { authorizer: { lambda: { authProvider: 'cognito', authSubject: 'scratch-buyer', authEmail: 'me@scratch.test' } } } });

  assert.equal(r.statusCode, 200, r.body);
  assert.equal(JSON.parse(r.body).data.proofs, 1);
  // The object is gone, not merely unreferenced.
  assert.deepEqual(proofs.keys(), ['claims/keep-user/proof.pdf']);
  assert.deepEqual(images.keys(), [], 'the prescription photo went with the account too');
  assert.equal(proofs.calls.filter(c => c.prefix === 'claims/scratch-buyer/').length, 1);
});
