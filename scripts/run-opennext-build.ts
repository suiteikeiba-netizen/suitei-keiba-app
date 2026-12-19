import { execSync } from "node:child_process"

const env = { ...process.env, OPENNEXT_CLOUDFLARE: "1", SKIP_POST_DEPLOY_WARMUP: "1" }
const shell = process.platform === "win32" ? "cmd.exe" : "/bin/sh"
execSync("opennextjs-cloudflare build", { stdio: "inherit", env, shell })