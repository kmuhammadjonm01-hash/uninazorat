# Railway

1. Репозиторийро ба Railway пайваст кунед.
2. Settings > Volumes: Persistent Volume бо mount path `/data` созед (бе он базаи SQLite пас аз ҳар Deploy гум мешавад).
3. Settings > Variables:
   - `JWT_SECRET` — калиди тасодуфии дароз (маҷбурӣ)
   - `ADMIN_PHONE` — рақами телефони администратори аввал
   - `ADMIN_PASSWORD` — рамзи шахсии администратор (ихтиёрӣ; агар набошад, рамзи бақайдгирии якбора дар логҳои Deploy чоп мешавад ва бо он дар саҳифаи «Сабти ном» рамз месозед)
   - `DATA_DIR=/data`, `DB_PATH=/data/uninazorat.db`, `UPLOAD_DIR=/data/uploads`
   - `NODE_ENV=production`
4. Deploy. Health check: `/health`.

Рамзҳои санҷишӣ (123456 ва ғ.) вуҷуд надоранд. Корбарони нав аз ҷониби администратор илова мешаванд; барои ҳар кадом рамзи бақайдгирии алоҳида сохта мешавад.
