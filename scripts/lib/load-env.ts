import { existsSync } from 'node:fs'
import { resolve } from 'node:path'
import { config } from 'dotenv'

/**
 * Load an env file into process.env, its values winning over the shell.
 * `name` is a short name ("prod" -> .env.prod) or a path to a file.
 * Prints which database DATABASE_URL points at, without the password.
 */
export function loadEnv(name: string): string {
  const file = existsSync(name) ? name : `.env.${name}`
  if (!existsSync(file)) {
    console.error(`Env file not found: ${resolve(file)}`)
    process.exit(1)
  }
  const { error } = config({ path: file, override: true, quiet: true })
  if (error) {
    console.error(`Could not read ${file}: ${error.message}`)
    process.exit(1)
  }
  if (process.env.DATABASE_URL) {
    try {
      const u = new URL(process.env.DATABASE_URL)
      console.log(`[env] ${file} -> database ${u.hostname}${u.pathname}`)
    } catch {
      console.log(`[env] ${file}`)
    }
  } else {
    console.warn(`[env] ${file} has no DATABASE_URL`)
  }
  return file
}
