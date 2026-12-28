# Sunless Orbit Exclusive Covers Worker

Hosts Orbit-exclusive bot covers (static or animated WebP, PNG, JPEG, GIF up to 6 MB) for **verified creators only**. JanitorAI is never modified.

## One-time setup
```bash
npx wrangler secret put COVERS_ADMIN_KEY
npx wrangler deploy
```

## Issue a verified creator upload key
```bash
curl -X POST https://sunless-covers.insomniaczero.workers.dev/admin/creators \
  -H "Authorization: Bearer $COVERS_ADMIN_KEY" \
  -H "Content-Type: application/json" \
  -d '{"creatorId":"<janitor-user-id>","handle":"InsomniacZero"}'
```
Give the returned `slc_...` token to the creator — they paste it once in **Orbit → Settings → Orbit Exclusive Covers**.

## Revoke a creator
```bash
curl -X DELETE https://sunless-covers.insomniaczero.workers.dev/admin/creators/<janitor-user-id> \
  -H "Authorization: Bearer $COVERS_ADMIN_KEY"
```

## Remove any cover (admin kill-switch)
```bash
curl -X DELETE https://sunless-covers.insomniaczero.workers.dev/covers/<bot-id> \
  -H "Authorization: Bearer $COVERS_ADMIN_KEY"
```
