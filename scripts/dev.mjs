// One command for local development: starts the backend API (+ in-process worker) and the frontend.
//   npm run dev        (after `npm run setup` and filling backend/.env)
import { spawn } from 'node:child_process'

const isWin = process.platform === 'win32'
const run = (name, cwd, args) => {
  const child = spawn(isWin ? 'npm.cmd' : 'npm', args, { cwd, stdio: 'inherit', shell: isWin })
  child.on('exit', (code) => {
    console.log(`[${name}] exited with ${code}`)
    process.exit(code ?? 0)
  })
  return child
}
const backend = run('backend', 'backend', ['start'])
const frontend = run('frontend', 'frontend', ['run', 'dev'])
const stop = () => {
  backend.kill('SIGTERM')
  frontend.kill('SIGTERM')
}
process.on('SIGINT', stop)
process.on('SIGTERM', stop)
console.log('Resilient Interview Swarm: backend http://127.0.0.1:8080 · frontend http://localhost:5173 (Ctrl+C stops both)')
