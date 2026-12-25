import assert from "node:assert/strict"
import { execFileSync } from "node:child_process"
import {
  copyFileSync,
  mkdirSync,
  mkdtempSync,
  readFileSync,
  rmSync,
  writeFileSync,
} from "node:fs"
import { tmpdir } from "node:os"
import { join } from "node:path"
import { onTestFinished, test } from "vitest"
import { parseEnv } from "node:util"

test.each(["development", "--rotate-passwords"])(
  "%s preserves original quotes across reruns",
  (mode) => {
    const root = mkdtempSync(join(tmpdir(), "loungemesh-"))
    onTestFinished(() => rmSync(root, { recursive: true, force: true }))
    mkdirSync(join(root, "scripts"))
    const script = join(root, "scripts", "setup-env.mjs")
    copyFileSync(join(process.cwd(), "scripts", "setup-env.mjs"), script)
    writeFileSync(
      join(root, "env.example"),
      "LABEL=default\nPUBLIC_URL=http://localhost:8001\n",
    )
    const env = join(root, ".env")
    writeFileSync(
      env,
      `LABEL="Room #1"\nEXTRA='  custom  '\nPUBLIC_URL="http://localhost:8001"\nJVB_AUTH_PASSWORD="replace-me"\n`,
    )

    for (let i = 0; i < 2; i++) {
      execFileSync(process.execPath, [script, mode], { cwd: root })
      const output = readFileSync(env, "utf8")
      assert.match(output, /^LABEL="Room #1"$/m)
      assert.match(output, /^EXTRA='  custom  '$/m)
      const values = parseEnv(output)
      assert.equal(values.LABEL, "Room #1")
      assert.equal(values.EXTRA, "  custom  ")
      if (mode === "development") {
        assert.equal(values.PUBLIC_URL, "http://127.0.0.1:8001")
      } else {
        assert.match(output, /^JVB_AUTH_PASSWORD=[a-f0-9]+$/m)
      }
    }
  },
)
