# Hackertube

## Коммит и установка

- Каждый завершённый этап реализации проверяй, коммить и устанавливай в рабочий vault Obsidian `your configured vault` в рамках той же задачи. Включай в коммит правки текущего этапа.
- Для этапа, который меняет плагин, подними версию в `manifest.json`, `package.json` и `package-lock.json`. Собери плагин через `npm run build` и установи `main.js`, `manifest.json` и `styles.css` из `dist/` в `.obsidian/plugins/hackertube/`. Сохраняй данные каталога и реакций.
- Перезагрузи Hackertube в Obsidian. Сверь установленную версию, активность плагина и совпадение установленных файлов со сборкой. Зафиксируй результат в `openspec/WAL.md`. В итоговом сообщении укажи версию плагина и коммит.

## Публикация на GitHub

- После проверки каждого завершённого этапа самостоятельно отправь коммит в `origin/main` и проверь, что он появился на GitHub.
- Если этап меняет плагин, добавь новую версию в `versions.json`. Создай на отправленном коммите тег, совпадающий с версией из `manifest.json` без префикса `v`, и отправь этот тег в `origin`. Для правок только документации или инструкций достаточно отправить коммит.
- Дождись успешного завершения заданий `test` и `publish` в GitHub Actions `Build and release` для нового тега. Проверь, что на GitHub опубликован стабильный релиз с этим тегом и к нему прикреплены непустые `main.js`, `manifest.json` и `styles.css`.
- При сбое выясни причину, исправь её и повтори проверку. Не перемещай опубликованные теги. В итоговом сообщении приложи ссылку на проверенный релиз. Если публикация заблокирована, укажи причину и ссылку на запуск GitHub Actions, если он создан.

## Интерфейсные проверки

- Пользователь сам проводит интерфейсные проверки Playwright. Не запускай их и не жди их результатов для публикации. Выполняй сборку, автоматические тесты проекта и проверку установки без управления интерфейсом.

## Development

Edit src, keep the plugin ID stable and never commit vault data or credentials. Run npm ci, npm run build and npm test. Deploy only the release files with npm run deploy:local when a target vault is configured. Keep release versions synchronized and use numeric tags without a v prefix.
