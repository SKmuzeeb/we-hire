import { exitOnStartupError, startServer } from './start.ts'

/** Local / self-hosted entry: `npm start` and `npm run dev`. */
startServer().catch(exitOnStartupError)
