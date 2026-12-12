// GitHub Pages отдаёт 404.html для неизвестных путей — копируем index.html, чтобы работали прямые ссылки (/demo/hall).
import { copyFileSync, writeFileSync } from 'node:fs';
copyFileSync('dist/index.html', 'dist/404.html');
writeFileSync('dist/.nojekyll', '');
console.log('SPA fallback: dist/404.html, dist/.nojekyll');
