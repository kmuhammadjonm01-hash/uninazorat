# Railway

1. Пойгоҳи GitHub ва repository-ро ба Railway пайваст кунед.
2. Дар Settings > Variables ин environment variable-ҳоро илова кунед:
   - `JWT_SECRET`
   - `ADMIN_PASSWORD`
   - `DEMO_PASSWORD`
   - `DATA_DIR=/data`
   - `DB_PATH=/data/uninazorat.db`
   - `UPLOAD_DIR=/data/uploads`
   - `NODE_ENV=production`
3. Дар Settings > Volumes як Persistent Volume бо mount path `/data` созед.
4. Deploy-ро оғоз кунед. `railway.toml` барои `npm start` ва health check-и `/health` истифода мешавад.
