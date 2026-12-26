# Hackertube

## Коммит и установка

- Каждый завершённый этап реализации проверяй, коммить и устанавливай в рабочий vault Obsidian `your configured vault` в рамках той же задачи. Включай в коммит правки текущего этапа.
- Для этапа, который меняет плагин, подними версию в `manifest.json`, `package.json` и `package-lock.json`. Собери плагин через `npm run build` и установи `main.js`, `manifest.json` и `styles.css` из `dist/` в `.obsidian/plugins/hackertube/`. Сохраняй данные каталога и реакций.
- Перезагрузи Hackertube в Obsidian. Сверь установленную версию, активность плагина и совпадение установленных файлов со сборкой. Зафиксируй результат в `openspec/WAL.md`. В итоговом сообщении укажи версию плагина и коммит.

## Development

Edit src, keep the plugin ID stable and never commit vault data or credentials. Run npm ci, npm run build and npm test. Deploy only the release files with npm run deploy:local when a target vault is configured. Keep release versions synchronized and use numeric tags without a v prefix.
