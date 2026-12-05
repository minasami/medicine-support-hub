// The two parts of "delete my account" that live outside the database: the patient's prescription images in S3 and the
// Cognito user. The AWS SDK clients come with the Lambda nodejs22.x runtime (kept external in build.mjs) and load on first use.
export const makeEraser = ({ bucket = process.env.RX_IMAGE_BUCKET, userPoolId = process.env.COGNITO_USER_POOL_ID, region = process.env.AWS_REGION || 'us-east-1' } = {}) => ({
  configured: Boolean(bucket && userPoolId),
  // Every object under rx/<subject>/ (the only prefix the presign route hands out). Throws if any delete fails.
  async deleteImages(subject) {
    const { S3Client, ListObjectsV2Command, DeleteObjectsCommand } = await import('@aws-sdk/client-s3');
    const s3 = new S3Client({ region });
    let deleted = 0, token;
    do {
      const page = await s3.send(new ListObjectsV2Command({ Bucket: bucket, Prefix: `rx/${subject}/`, ContinuationToken: token }));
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
  // The subject is the Cognito `sub` for every user created on Cognito (no Appwrite-migrated users exist). A user that is
  // already gone counts as deleted: an earlier attempt may have removed it before failing to answer.
  async deleteUser(subject) {
    const { CognitoIdentityProviderClient, ListUsersCommand, AdminDeleteUserCommand } = await import('@aws-sdk/client-cognito-identity-provider');
    const cognito = new CognitoIdentityProviderClient({ region });
    const found = await cognito.send(new ListUsersCommand({ UserPoolId: userPoolId, Filter: `sub = "${subject}"`, Limit: 2 }));
    for (const u of found.Users ?? []) await cognito.send(new AdminDeleteUserCommand({ UserPoolId: userPoolId, Username: u.Username }));
    return (found.Users ?? []).length;
  },
});
