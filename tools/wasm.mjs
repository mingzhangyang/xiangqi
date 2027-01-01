import { execFileSync } from 'node:child_process'
import { copyFileSync, chmodSync } from 'node:fs'

const target = 'wasm32-unknown-unknown'
execFileSync('cargo', ['build', '--release', '--lib', '--target', target], {
  cwd: 'rust',
  stdio: 'inherit',
})
copyFileSync('rust/target/' + target + '/release/yijing.wasm', 'src/yijing.wasm')
chmodSync('src/yijing.wasm', 0o644)
