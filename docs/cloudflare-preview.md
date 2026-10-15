# Cloudflare frontend preview

The 15 October 2026 uploaded build log fails before compiling the web app:
Workers auto-detection runs `npx wrangler deploy` at the monorepo root.
Dependencies install successfully. No application build command appears.

This configuration is explicitly selected; it is not a root auto-deploy config.
It names a separate `medicine-support-hub-crm-preview` Worker, has no production
routes, and disables its stable workers.dev URL. Do not change the existing
production job to deploy this frontend-only configuration.

From the repository root, with preview-only frontend environment variables:

```sh
pnpm run build
node scripts/prepare-cloudflare-preview.mjs
node --test scripts/tests/cloudflare-preview.test.mjs
npx wrangler@4.151.0 deploy --config wrangler.preview.jsonc --dry-run
```

The build must use the isolated Appwrite staging project, not production:
`VITE_APPWRITE_ENDPOINT=https://fra.cloud.appwrite.io/v1` and
`VITE_APPWRITE_PROJECT_ID=6acaa7f2000198cca9e7`. Enable the partner/CRM flags only
for authorized synthetic testing. Register the resulting preview hostname in
that staging project before signing in. No credentials belong in frontend vars.

When Cloudflare account access is available, inspect the separate preview
Worker and access policy before uploading a version:

```sh
npx wrangler@4.151.0 versions upload --config wrangler.preview.jsonc
```

Do not run `deploy` without `--dry-run` or promote a version as part of this
validation. The preview URL may be accessible to anyone holding it unless
protected through Cloudflare Access. Do not copy production data into it.

## Scope

The Worker serves static frontend assets, handles HTML deep links, and leaves
missing asset/data requests as 404. All `/api` requests return JSON 503 instead
of misleading HTML. The existing Vercel Node API handlers are not ported.
CRM calls Appwrite directly and requires a staging platform registration,
confirmed company membership and narrowly scoped function execution access.

A successful dry run verifies packaging only, not remote hosting, authentication,
API compatibility or CRM workflows. Production migration remains blocked until
the API handlers and deployment routes are deliberately configured and tested.
