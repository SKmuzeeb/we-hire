import { fileURLToPath } from 'node:url'
import { exitOnStartupError, startServer } from './start.ts'

/**
 * Zoho Catalyst AppSail entry (bundled to server.mjs by scripts/catalyst-build.mjs).
 * One service serves the API under /api and the website next to it (folder ./website),
 * the same single-origin layout as the Vercel deployment. Port comes from
 * X_ZOHO_CATALYST_LISTEN_PORT (see config/env.ts). Catalyst terminates https in front.
 */
startServer({ websiteDir: fileURLToPath(new URL('./website/', import.meta.url)), trustProxy: true, https: true }).catch(exitOnStartupError)
