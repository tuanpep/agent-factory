// Fails when an auth-relevant dependency is not pinned to an exact version. See "Supply chain security" in README.md.
const AUTH =
  /oauth|webauthn|nodemailer|resend|postmark|sendgrid|mailgun|mailersend|mailer|smtp|otp|totp|speakeasy|otpauth/i
const EXACT = /^\d+\.\d+\.\d+(?:-[0-9A-Za-z.-]+)?(?:\+[0-9A-Za-z.-]+)?$/

const root = `${import.meta.dir}/..`
const catalog: Record<string, string> = (await Bun.file(`${root}/package.json`).json()).workspaces?.catalog ?? {}
const manifests = ["package.json", ...new Bun.Glob("{apps,packages}/*/package.json").scanSync(root)]

const unpinned = (file: string, dependencies: Record<string, string>) =>
  Object.entries(dependencies)
    .filter(([name, raw]) => AUTH.test(name) && !EXACT.test((raw === "catalog:" ? catalog[name] : raw) ?? ""))
    .map(([name, raw]) => `  ${file}: ${name} = ${raw}${raw === "catalog:" ? ` (catalog: ${catalog[name]})` : ""}`)

const bad = [
  ...unpinned("package.json (catalog)", catalog),
  ...(
    await Promise.all(
      manifests.map(async (file) => {
        const pkg = await Bun.file(`${root}/${file}`).json()
        return [pkg.dependencies, pkg.devDependencies, pkg.optionalDependencies, pkg.peerDependencies].flatMap(
          (dependencies) => unpinned(file, dependencies ?? {}),
        )
      }),
    )
  ).flat(),
]

if (bad.length) {
  console.error(`Auth-relevant dependencies must be pinned to exact versions (no ^ or ~):\n${bad.join("\n")}`)
  process.exit(1)
}
console.log("Auth-relevant dependencies are pinned to exact versions.")

export {}
