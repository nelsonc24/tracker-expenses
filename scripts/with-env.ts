/**
 * Run any command with the variables from a chosen env file.
 *
 *   npm run with-env -- <env> <command> [args...]
 *
 * <env> is a short name ("prod" -> .env.prod, "local" -> .env.local) or a path.
 * The file's values win over anything already set in the shell.
 *
 *   npm run with-env -- prod tsx scripts/reconcile-accounts.ts
 *   npm run with-env -- staging drizzle-kit studio
 */
import { spawnSync } from 'node:child_process'
import { loadEnv } from './lib/load-env'

const [envArg, command, ...args] = process.argv.slice(2).filter((a, i) => !(i === 0 && a === '--')) // pnpm passes a literal --
if (!envArg || !command) {
  console.error('Usage: npm run with-env -- <env|file> <command> [args...]')
  process.exit(1)
}
loadEnv(envArg)
const result = spawnSync(command, args, { stdio: 'inherit', shell: process.platform === 'win32', env: process.env })
process.exit(result.status ?? 1)
