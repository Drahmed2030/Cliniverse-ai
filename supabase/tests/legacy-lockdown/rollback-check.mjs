// Applies lockdown then its rollback on the replica and asserts production policy counts are restored.
import { createRequire } from 'node:module'
import { readFileSync } from 'node:fs'
import { dirname, join, resolve } from 'node:path'
import { fileURLToPath, pathToFileURL } from 'node:url'
const HERE = dirname(fileURLToPath(import.meta.url))
const req = createRequire(join(process.env.PGLITE_DIR ?? process.cwd(), 'x.js'))
const { PGlite } = await import(pathToFileURL(req.resolve('@electric-sql/pglite')).href)
const db = new PGlite()
await db.exec(readFileSync(join(HERE, 'replica-prod-2026-12-17.sql'), 'utf8'))
const snap = async () => JSON.stringify((await db.query(`select tablename, policyname, cmd, roles::text, qual, with_check from pg_policies where schemaname='public' order by 1,2`)).rows) + JSON.stringify((await db.query(`select table_name, grantee, string_agg(privilege_type, ',' order by privilege_type) p from information_schema.role_table_grants where table_schema='public' and grantee in ('anon','authenticated') group by 1,2 order by 1,2`)).rows)
const original = await snap()
for (const f of ['rls_legacy_lockdown_v1.sql']) await db.exec(readFileSync(resolve('supabase/drafts', f), 'utf8'))
const locked = await snap()
await db.exec(readFileSync(resolve('supabase/drafts/rls_legacy_lockdown_v1.rollback.sql'), 'utf8'))
const restored = await snap()
console.log('lockdown changed state:', locked !== original)
console.log('rollback restores exact policies and anon/authenticated grants:', restored === original)
process.exit(locked !== original && restored === original ? 0 : 1)
