// PM2 production config. Build first (`npm run build`), then:
//   pm2 startOrReload ecosystem.config.js --update-env && pm2 save
// Runtime settings (DATABASE_URL, S3_BUCKET_NAME, ...) come from server/.env,
// which dotenv loads from `cwd` below.
module.exports = {
  apps: [
    {
      name: 'nestup-api',
      cwd: __dirname,
      script: 'dist/src/index.js',
      instances: 1,
      exec_mode: 'fork',
      autorestart: true,
      max_memory_restart: '400M',
      time: true,
      env: {
        NODE_ENV: 'production',
      },
    },
  ],
}
