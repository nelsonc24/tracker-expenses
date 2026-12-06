/**
 * Apply a hand-written, re-runnable SQL file in one transaction, to the
 * database in the env file you name ("prod" -> .env.prod):
 *
 *   npm run db:apply -- prod scripts/sql/2026-12-balance-and-rideshare.sql
 *   npm run db:apply -- local scripts/sql/2026-12-balance-and-rideshare.sql
 *
 * Statements are split on a ";" at the end of a line, so keep one statement per
 * block and no DO $$ ... $$ bodies. `-- comments` are fine.
 */
import { readFileSync } from 'node:fs'
import { neon } from '@neondatabase/serverless'
import { loadEnv } from './lib/load-env'

export function splitStatements(text: string): string[] {
  return text
    .split('\n')
    .filter(line => !line.trim().startsWith('--'))
    .join('\n')
    .split(/;\s*(?:\n|$)/)
    .map(s => s.trim())
    .filter(Boolean)
}

async function main() {
  const [envArg, file] = process.argv.slice(2).filter((a, i) => !(i === 0 && a === '--')) // pnpm passes a literal --
  if (!envArg || !file) {
    console.error('Usage: npm run db:apply -- <env> <file.sql>   e.g. npm run db:apply -- prod scripts/sql/x.sql')
    process.exit(1)
  }
  loadEnv(envArg)
  const url = process.env.DATABASE_URL
  if (!url) process.exit(1)

  const statements = splitStatements(readFileSync(file, 'utf8'))
  console.log(`Applying ${statements.length} statements from ${file} in one transaction...`)
  const sql = neon(url)
  await sql.transaction(statements.map(s => sql.query(s)))
  console.log('Done. Everything was applied.')
}

if (process.argv[1]?.includes('apply-sql')) main().catch(err => {
  console.error('Failed, nothing was changed:', err instanceof Error ? err.message : err)
  process.exit(1)
})
