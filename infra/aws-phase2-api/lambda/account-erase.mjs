// The part of "delete my account" that lives outside the database: the person's own uploads in S3. (The Cognito user is
// deleted by the browser: this Lambda is in the VPC with no route to Cognito.) The AWS SDK clients come with the Lambda
// nodejs22.x runtime (kept external in build.mjs) and load on first use.
//
// Two buckets, not one: prescription photos live in RX_IMAGE_BUCKET under rx/<subject>/, company-claim proof documents live
// in CLAIM_PROOF_BUCKET under claims/<subject>/ (template.yaml: RxImageBucket and ClaimProofBucket). They were one eraser
// with one bucket until this change, which would have reported a proof deleted while looking in the wrong bucket.
export const makeEraser = ({ bucket = process.env.RX_IMAGE_BUCKET, proofBucket = process.env.CLAIM_PROOF_BUCKET,
  region = process.env.AWS_REGION || 'us-east-1', client } = {}) => ({
  configured: Boolean(bucket),
  // `client` is for tests: either a stub with the same send() shape, or a function (bucketName) => stub, so a test can hold
  // two separate buckets. In production it is left out and the SDK client is built on first use, one per bucket.
  async deletePrefix(bucketName, prefix) {
    const { S3Client, ListObjectsV2Command, DeleteObjectsCommand } = await import('@aws-sdk/client-s3');
    const s3 = (typeof client === 'function' ? client(bucketName) : client) ?? new S3Client({ region });
    let deleted = 0, token;
    do {
      const page = await s3.send(new ListObjectsV2Command({ Bucket: bucketName, Prefix: prefix, ContinuationToken: token }));
      const objects = (page.Contents ?? []).map(o => ({ Key: o.Key }));
      if (objects.length) {
        const r = await s3.send(new DeleteObjectsCommand({ Bucket: bucketName, Delete: { Objects: objects, Quiet: true } }));
        if (r.Errors?.length) throw new Error(`s3 delete failed for ${r.Errors.length} objects`);
        deleted += objects.length;
      }
      token = page.IsTruncated ? page.NextContinuationToken : undefined;
    } while (token);
    return deleted;
  },
  // Every object under rx/<subject>/ - the only prefix the prescription presign route hands out. Throws if any delete fails.
  deleteImages(subject) { return this.deletePrefix(bucket, `rx/${subject}/`); },
  // A company-claim proof document is the same kind of object: the row that named it is deleted with the account, so the
  // file must go too or it sits in the bucket for ever with nothing pointing at it. Without the bucket configured the step
  // reports zero rather than pretending.
  deleteProofs(subject) { return proofBucket ? this.deletePrefix(proofBucket, `claims/${subject}/`) : 0; },
});
