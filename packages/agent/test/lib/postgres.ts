import { SQL } from "bun"

/** A server the tests may create databases on. Its own tables are never touched. */
export const url = process.env.XONE_TEST_DATABASE_URL

/** An empty database that exists for one test. Use with `await using`. */
export async function tmpDatabase() {
  const name = `xone_test_${crypto.randomUUID().replaceAll("-", "")}`
  const run = async (statement: string) => {
    const admin = new SQL(url!)
    await admin.unsafe(statement).finally(() => admin.close())
  }
  await run(`CREATE DATABASE ${name}`)
  const own = new URL(url!)
  own.pathname = `/${name}`
  return { url: own.href, [Symbol.asyncDispose]: () => run(`DROP DATABASE ${name} WITH (FORCE)`) }
}
