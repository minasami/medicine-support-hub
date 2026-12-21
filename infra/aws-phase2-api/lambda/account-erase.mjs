
// The part of "delete my account" that lives outside the database: the patient's prescription images in S3. (The Cognito user is
// deleted by the browser: this Lambda is in the VPC with no route to Cognito.) The AWS SDK clients come with the Lambda nodejs22.x runtime (kept external in build.mjs) and load on first use.
export const makeEraser = ({ bucket = process.env.RX_IMAGE_BUCKET, region = process.env.AWS_REGION || 'us-east-1', client } = {}) => ({
  configured: Boolean(bucket),
  // `client` is for tests: a stub with the same send() shape records the keys a delete really targets. In production it is
  // left out and the SDK client is built on first use, exactly as before.
  // Every object under rx/<subject>/ and claims/<subject>/ - the only two prefixes the presign routes hand out, and both
  // are the person's own uploads (prescription photos, company-claim proof documents). Throws if any delete fails.
  async deletePrefix(prefix) {
    const { S3Client, ListObjectsV2Command, DeleteObjectsCommand } = await import('@aws-sdk/client-s3');
    const s3 = client ?? new S3Client({ region });
    let deleted = 0, token;
    do {
      const page = await s3.send(new ListObjectsV2Command({ Bucket: bucket, Prefix: prefix, ContinuationToken: token }));
      const objects = (page.Contents ?? []).map(o => ({ Key: o.Key }));
      if (objects.length) {
        const r = await s3.send(new DeleteObjectsCommand({ Bucket: bucket, Delete: { Objects: objects, Quiet: true } }));
        if (r.Errors?.length) throw new Error(`s3 delete failed for ${r.Errors.length} objects`);
        deleted += objects.length;
      }
      token = page.IsTruncated ? page.NextContinuationToken : undefined;
    } while (token);
    return deleted;
  },
  deleteImages(subject) { return this.deletePrefix(`rx/${subject}/`); },
  // A company-claim proof document is the same kind of object: the row that named it is deleted with the account, so the
  // file must go too or it sits in the bucket for ever with nothing pointing at it.
  deleteProofs(subject) { return this.deletePrefix(`claims/${subject}/`); },
});
