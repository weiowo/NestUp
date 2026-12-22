import dotenv from 'dotenv'
dotenv.config()

import { createApp } from './app'
import { parseAllowedOrigins } from './lib/cors'

if (!process.env.CORS_ORIGINS) {
  console.warn(
    `CORS_ORIGINS is not set; only ${parseAllowedOrigins().join(', ')} may call this API from a browser.`
  )
}

const app = createApp()

/* SERVER */
const port = Number(process.env.PORT) || 3002
app.listen(port, '0.0.0.0', () => {
  console.log(`Server running on port ${port}`)
})
