/**
 * Employer notification for MedS Hub Jobs.
 *
 * The apply route writes one object per application to NOTIFY_BUCKET (applications/<applicationId>.json) and
 * returns; this function is triggered by that object and emails the company's recruiters through SES. It never
 * fails the application: the row is already committed by the time this runs.
 *
 * The applicant's name and verified email travel in the payload, so the employer can read who applied and reply
 * straight from the email. When the address is missing the mail says so and points at the desk instead of
 * inventing one.
 */
const SENDER = process.env.NOTIFY_SENDER || 'jobs@medshub.tech';
const DESK_URL = process.env.NOTIFY_DESK_URL || 'https://medshub.tech/jobs/employer';

// The Lambda nodejs22.x runtime ships AWS SDK v3 under /var/runtime/node_modules, which a bundled ESM file cannot
// reach by bare specifier. Loading it by path keeps the bundle free of a new dependency, as the API does for S3.
const loadAws = async () => {
  const s3 = await import('/var/runtime/node_modules/@aws-sdk/client-s3/dist-cjs/index.js');
  const ses = await import('/var/runtime/node_modules/@aws-sdk/client-sesv2/dist-cjs/index.js');
  return { S3Client: s3.S3Client, GetObjectCommand: s3.GetObjectCommand, SESv2Client: ses.SESv2Client, SendEmailCommand: ses.SendEmailCommand };
};

const escape = value => String(value ?? '').replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[c]);
const address = value => (typeof value === 'string' && /^[^@\s]+@[^@\s]+$/.test(value) ? value : '');

export function buildEmail(payload) {
  const posting = payload.job_title || 'your posting';
  const company = payload.company_name || 'your company';
  const applicant = payload.applicant_name || 'A candidate';
  const reply = address(payload.applicant_email);
  const subject = `New applicant for ${posting}`;
  const text = [
    `${applicant}${reply ? ` (${reply})` : ''} applied to ${posting} at ${company}.`,
    '',
    reply
      ? `Reply to the candidate at ${reply}, or open the employer desk: ${DESK_URL}`
      : `This application has no address on it yet. Open the employer desk to read it: ${DESK_URL}`,
    '',
    'You are receiving this because you recruit for this company on MedS Hub Jobs.'
  ].join('\n');
  const html = `<p><strong>${escape(applicant)}</strong>${reply ? ` (${escape(reply)})` : ''} applied to <strong>${escape(posting)}</strong> at ${escape(company)}.</p>
<p>${reply ? `<a href="mailto:${escape(reply)}">Reply to the candidate</a>, or ` : ''}<a href="${escape(DESK_URL)}">open the employer desk</a>${reply ? '' : ' to read the application'}.</p>
<p style="color:#666;font-size:12px">You are receiving this because you recruit for this company on MedS Hub Jobs.</p>`;
  return { subject, text, html, replyTo: reply };
}

export const handler = async event => {
  const { S3Client, GetObjectCommand, SESv2Client, SendEmailCommand } = await loadAws();
  const s3 = new S3Client({});
  const ses = new SESv2Client({});
  const sent = [];
  for (const record of event.Records ?? []) {
    const bucket = record.s3.bucket.name, key = decodeURIComponent(record.s3.object.key.replace(/\+/g, ' '));
    const object = await s3.send(new GetObjectCommand({ Bucket: bucket, Key: key }));
    const payload = JSON.parse(await object.Body.transformToString());
    const to = (payload.recipients ?? []).map(address).filter(Boolean);
    if (!to.length) {
      console.warn('no recruiter address in payload', JSON.stringify({ key, applicationId: payload.application_id }));
      sent.push({ key, skipped: 'no recipients' });
      continue;
    }
    const { subject, text, html, replyTo } = buildEmail(payload);
    const result = await ses.send(new SendEmailCommand({
      FromEmailAddress: SENDER,
      Destination: { ToAddresses: to },
      ...(replyTo ? { ReplyToAddresses: [replyTo] } : {}),
      Content: { Simple: { Subject: { Data: subject, Charset: 'UTF-8' }, Body: { Text: { Data: text, Charset: 'UTF-8' }, Html: { Data: html, Charset: 'UTF-8' } } } }
    }));
    sent.push({ key, messageId: result.MessageId, to, replyTo: replyTo || null });
  }
  return { sent };
};
